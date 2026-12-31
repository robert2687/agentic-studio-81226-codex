import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createOrchestration } from './orchestration/store.mjs';
import { taskTools } from './orchestration/tools.mjs';

const models=()=>({agent:{name:'Agent routing'},'model:primary':{name:'Primary'},'model:fallback':{name:'Fallback'}});
const task=(agent,key,extra={})=>({key,agent:agent.id,tool:'model',description:'Analyze '+key,expected:'Concise findings',...extra});
const create=(studio,name,extra={})=>studio.saveDefinition({name,model:'model:primary',...extra});
const launch=(studio,entries)=>studio.start({title:'Test run',confirmModel:true,tasks:entries});
async function waitFor(studio,id,predicate){
  for(let count=0;count<200;count++){
    const run=studio.detail(id);
    if(predicate(run))return run;
    await delay(15);
  }
  assert.fail('Timed out waiting for orchestration state.');
}
const complete=run=>['COMPLETED','FAILED','CANCELLED'].includes(run.status);

test('agent definitions persist and can be edited, cloned, disabled, reassigned and deleted',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-agents-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const config={models,runners:{}},path=join(dir,'agents.sqlite');
  let studio=createOrchestration(path,config);
  try{
    const original=create(studio,'Custom agent',{model:'model:primary',fallback:'model:fallback',timeout:60,maxIterations:3});
    assert.throws(()=>create(studio,'Invalid',{model:'model:unknown'}),/Model Registry/);
    const copy=studio.clone(original.id);
    assert.notEqual(copy.id,original.id);
    studio.saveDefinition({enabled:false,description:'Test persistence',model:'agent'},copy.id);
    assert.throws(()=>launch(studio,[task(copy,'disabled')]),/Enable/);
    studio.close();
    studio=createOrchestration(path,config);
    const definitions=studio.overview().agents;
    assert.equal(definitions.length,2);
    assert.equal(definitions.find(item=>item.id===copy.id).model,'agent');
    assert.equal(definitions.find(item=>item.id===copy.id).enabled,false);
    assert.equal(definitions.find(item=>item.id===original.id).fallback,'model:fallback');
    assert.throws(()=>studio.remove(copy.id,false),/Confirm/);
    assert.equal(studio.remove(copy.id,true).deleted,true);
  }finally{studio.close();}
});

test('parallel tasks delegate a scoped handoff after its dependencies complete',async()=>{
  const gates=new Map(),seen=[];
  const studio=createOrchestration(':memory:',{models,runners:{model:async({task,context,onUsage})=>{
    seen.push({key:task.key,context});
    onUsage({model:'Measured model',input:12,output:5,cost:.01});
    if(task.key!=='join')await new Promise(resolve=>gates.set(task.key,resolve));
    return {text:'Output '+task.key};
  }}});
  try{
    const send=create(studio,'Source',{permissions:['sendContext']});
    const receive=create(studio,'Destination',{permissions:['receiveContext']});
    const run=launch(studio,[
      task(receive,'join',{dependsOn:['one','two'],handoff:true}),
      task(send,'one'),task(send,'two')
    ]);
    const active=await waitFor(studio,run.id,current=>current.tasks.filter(item=>item.status==='RUNNING').length===2);
    assert.equal(active.tasks.find(item=>item.key==='join').status,'QUEUED');
    assert.deepEqual(seen.map(item=>item.key).sort(),['one','two']);
    for(const release of gates.values())release();
    const done=await waitFor(studio,run.id,complete);
    assert.equal(done.status,'COMPLETED');
    const joined=done.tasks.find(item=>item.key==='join');
    assert.equal(joined.handoffs[0].sourceAgent.id,send.id);
    assert.equal(joined.handoffs[1].destinationAgent.id,receive.id);
    assert.deepEqual(joined.handoffs.map(item=>item.context),['Output one','Output two']);
    assert.equal(done.usage[0].input,36);
    assert.equal(done.usage[0].estimatedCost,.03);
    assert.throws(()=>launch(studio,[task(send,'a',{dependsOn:['b']}),task(send,'b',{dependsOn:['a']})]),/cycle/);
    assert.throws(()=>launch(studio,[task(receive,'a'),task(receive,'b',{dependsOn:['a'],handoff:true})]),/permission to send/);
    assert.throws(()=>studio.start({title:'Without consent',tasks:[task(send,'one')]}),/Authorize/);
  }finally{studio.close();}
});

test('failure conditions run after bounded retries and success-only work is skipped',async()=>{
  const calls=[];
  const studio=createOrchestration(':memory:',{models,runners:{model:async({task})=>{
    calls.push(task.key);
    if(task.key==='fail')throw Error('Fixture model failed.');
    return {text:'Handled outcome'};
  }}});
  try{
    const definition=create(studio,'Retry agent',{maxIterations:2});
    const run=launch(studio,[task(definition,'fail'),task(definition,'success',{dependsOn:['fail']}),
      task(definition,'recovery',{condition:'failure',dependsOn:['fail']})]);
    const done=await waitFor(studio,run.id,complete);
    assert.equal(done.status,'FAILED');
    assert.deepEqual(calls,['fail','fail','recovery']);
    assert.equal(done.tasks.find(item=>item.key==='success').skipped,true);
    assert.equal(done.tasks.find(item=>item.key==='fail').attempts.length,2);
  }finally{studio.close();}
});

test('approval gates hold execution, record approval and rejection, and block unauthorized tools',async()=>{
  const calls=[];
  const studio=createOrchestration(':memory:',{models,runners:{
    model:async({task})=>{calls.push(task.key);return {text:'Approved'};},
    generate:async({task})=>{calls.push(task.key);return {text:'Created fixture'};}
  }});
  try{
    const definition=create(studio,'Approval agent',{tools:['model','generate']});
    const run=launch(studio,[task(definition,'approved',{approval:true}),task(definition,'rejected',{approval:true}),
      task(definition,'generation',{tool:'generate',input:{brief:'Build a calculator',buildType:'prototype'}})]);
    const waiting=await waitFor(studio,run.id,current=>current.tasks.every(item=>item.status==='WAITING_APPROVAL'));
    assert.deepEqual(calls,[]);
    const idOf=name=>waiting.tasks.find(item=>item.key===name).id;
    studio.decide(run.id,idOf('approved'),{decision:'approve'});
    studio.decide(run.id,idOf('rejected'),{decision:'reject'});
    studio.decide(run.id,idOf('generation'),{decision:'approve'});
    const done=await waitFor(studio,run.id,complete);
    assert.equal(done.status,'CANCELLED');
    assert.deepEqual(calls.sort(),['approved','generation']);
    assert.equal(done.tasks.find(item=>item.key==='rejected').approval.decision,'reject');
    assert.throws(()=>launch(studio,[task(definition,'denied',{tool:'publish'})]),/permission/);
  }finally{studio.close();}
});

test('cancellation aborts active tasks and prevents queued work from starting',async()=>{
  let aborted=false;
  const studio=createOrchestration(':memory:',{models,concurrency:1,runners:{model:async({signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
  })}});
  try{
    const definition=create(studio,'Cancellable');
    const run=launch(studio,[task(definition,'active'),task(definition,'queued')]);
    await waitFor(studio,run.id,current=>current.tasks[0].status==='RUNNING');
    const cancelled=studio.cancel(run.id);
    assert.equal(cancelled.status,'CANCELLED');
    assert.equal(cancelled.tasks[0].attempts[0].status,'CANCELLED');
    assert.equal(cancelled.tasks[1].attempt,0);
    assert.equal(aborted,true);
    await delay(20);
    assert.ok(studio.detail(run.id).tasks.every(item=>item.status==='CANCELLED'));
  }finally{studio.close();}
});

test('restart preserves history and approvals without replaying an interrupted task',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-agent-restart-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'agents.sqlite');
  let studio=createOrchestration(path,{models,runners:{model:async()=>new Promise(()=>{})}});
  try{
    const definition=create(studio,'Resumable');
    const run=launch(studio,[task(definition,'interrupted'),task(definition,'gate',{approval:true})]);
    await waitFor(studio,run.id,current=>current.tasks[0].status==='RUNNING'&&current.tasks[1].status==='WAITING_APPROVAL');
    studio.close();
    let started=0;
    studio=createOrchestration(path,{models,runners:{model:async()=>{started++;return {text:'Result'};}}});
    const restored=studio.detail(run.id);
    assert.equal(restored.tasks[0].status,'FAILED');
    assert.equal(restored.tasks[1].status,'WAITING_APPROVAL');
    studio.decide(run.id,restored.tasks[1].id,{decision:'approve'});
    const done=await waitFor(studio,run.id,complete);
    assert.equal(done.tasks[0].attempt,1);
    assert.equal(done.tasks[1].status,'COMPLETED');
    assert.equal(started,1);
  }finally{studio.close();}
});

test('tool adapters use the fallback route and reject potential source credentials',async()=>{
  const calls=[];
  const runners=taskTools({settings:{invoke:async(selection,role,input,validate,options)=>{
    calls.push({selection,role,maxRequests:options.maxRequests});
    return {value:'Fallback response',model:'Fallback'};
  }},sourceControl:{editor:{read:async()=>"const api_key = 'fixture_sensitive_value_123';"}}});
  const response=await runners.model({
    agent:{model:'model:primary',fallback:'model:fallback',routeRole:'planning',instructions:'Draft a plan',maxOutputTokens:512},
    task:{attempt:2,description:'Plan',expected:'List'},context:[]
  });
  assert.equal(response.text,'Fallback response');
  assert.deepEqual(calls,[{selection:'model:fallback',role:'planning',maxRequests:1}]);
  await assert.rejects(runners.file({task:{input:{project:'fixture',path:'app.js'}}}),/Potential credentials/);
});

test('a configured deadline records a timeout even when a tool is slow to stop',async()=>{
  let settled;
  const studio=createOrchestration(':memory:',{models,runners:{model:async()=>new Promise(resolve=>{settled=resolve;})}});
  try{
    const definition=create(studio,'Deadline',{timeout:1,maxIterations:2});
    const run=launch(studio,[task(definition,'deadline')]);
    const failed=await waitFor(studio,run.id,complete);
    assert.equal(failed.tasks[0].status,'FAILED');
    assert.equal(failed.tasks[0].error,'Execution timed out.');
    assert.equal(failed.tasks[0].attempt,1);
    settled({text:'Late result'});
    await delay(20);
    assert.equal(studio.detail(run.id).tasks[0].result,undefined);
  }finally{studio.close();}
});

test('MCP file reads require independent approval and cannot hand off tool data',async()=>{
 const calls=[];
 const studio=createOrchestration(':memory:',{models,runners:{mcp:async({task})=>{calls.push(task.key);return {text:'Reviewed'};}}});
 try{
  const actor=create(studio,'MCP reviewer',{tools:['model','mcp'],permissions:['sendContext','receiveContext']});
  const read=key=>task(actor,key,{tool:'mcp',input:{server:'filesystem',path:'src/index.js',project:'11111111-1111-1111-1111-111111111111'}});
  const run=launch(studio,[read('one'),read('two')]);
  const waiting=await waitFor(studio,run.id,r=>r.tasks.every(t=>t.status==='WAITING_APPROVAL'));
  assert.deepEqual(calls,[]);
  const activity=studio.mcpActivity();
  assert.equal(activity.length,2);
  assert.ok(activity.every(t=>t.status==='WAITING_APPROVAL'&&t.run===run.id&&t.server==='filesystem'));
  assert.doesNotMatch(JSON.stringify(activity),/index\.js|instructions|description|context/);
  for(const entry of waiting.tasks)studio.decide(run.id,entry.id,{decision:entry.key==='one'?'approve':'reject'});
  await waitFor(studio,run.id,complete);
  assert.deepEqual(calls,['one']);
  assert.ok(studio.detail(run.id).tasks.some(t=>t.result?.text==='Reviewed'));
  studio.purgeMcp('11111111-1111-1111-1111-111111111111');
  assert.ok(studio.detail(run.id).tasks.every(t=>!t.result));
  assert.throws(()=>launch(studio,[read('source'),task(actor,'model',{dependsOn:['source'],handoff:true})]),/Review MCP/);
 }finally{studio.close();}
});
