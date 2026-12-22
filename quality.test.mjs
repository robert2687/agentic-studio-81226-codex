import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createSourceControl } from './source-control/github.mjs';
import { createQuality } from './quality/store.mjs';
import { sanitize } from './quality/diagnostics.mjs';
import { discoverTests, excludedInput } from './quality/discovery.mjs';
import { parseReport } from './quality/docker.mjs';

const release='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const title='Quality fixture';
const testPath='test/unit/fixture.test.mjs';
const released={id:release,title,status:'completed',files:{
  'index.html':'<h1>Original</h1>',
  'app.js':'export const value = 1;',
  [testPath]:'import {test} from "node:test"; test("real fixture",()=>{});'
}};
async function fixture(t,settings={}){
  const dir=await mkdtemp(join(tmpdir(),'studio-quality-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sourceControl=await createSourceControl({dir,settings,buildFiles:id=>id===release?released.files:null,runInfo:()=>released});
  t.after(()=>sourceControl.close());
  const project=await sourceControl.openRunProject(release,title);
  return {dir,sourceControl,project:project.id};
}
const until=async(service,id,predicate)=>{
  for(let i=0;i<100;i++){
    const run=service.runById(id);
    if(predicate(run))return run;
    await delay(15);
  }
  assert.fail('Timed out waiting for quality state.');
};
const finished=run=>!['QUEUED','RUNNING'].includes(run.status);

test('quality discovery identifies functional test files and excludes secrets and fixture helpers',()=>{
  const results=discoverTests(['test/unit/main.test.mjs','api/api.integration.test.js','ui/page.e2e.json','ui/header.visual.json',
    'spec/saved.regression.spec.ts','test/helpers/setup.js','node_modules/pkg/other.test.js','.env.test']);
  assert.deepEqual(results.map(item=>[item.category,item.runner]),[['api','node'],['regression','node'],['unit','node'],['visual','browser'],['e2e','browser']]);
  assert.equal(excludedInput.test('secrets/.env.production'),true);
  assert.equal(excludedInput.test('data/app.sqlite-wal'),true);
});

test('captured errors and test logs redact credentials, home paths, and URL parameters',()=>{
  const output=sanitize('Bearer fixture-credential-value /Users/demo/source/index.js https://server.test/app?password=fixture');
  assert.doesNotMatch(output,/fixture|Users\/demo/);
  const event=JSON.stringify({kind:'case',data:{name:'Check',passed:false,error:'password=synthetic-secret',file:'/workspace/app.js'}});
  const summary=JSON.stringify({kind:'summary',data:{counts:{tests:1,passed:0,failed:1,skipped:0,todo:0,cancelled:0},duration:10}});
  const report=parseReport(event+'\n'+summary,'',1);
  assert.equal(report.cases[0].file,'app.js');
  assert.doesNotMatch(report.cases[0].error,/synthetic-secret/);
  assert.equal(report.coverage,null);
  assert.equal(parseReport('', 'Out of memory', 137).summary,null);
});

test('quality jobs discover worktree tests, store real runner results, and preserve history across restart',async t=>{
  const {dir,sourceControl,project}=await fixture(t);
  const params={sourceControl,findRelease:()=>released,models:()=>({}),runner:{
    status:async()=>({available:true}),
    run:async({files,tests,coverage})=>{
      assert.deepEqual(tests,[testPath]);
      assert.match(files.get('app.js').toString(),/value = 1/);
      assert.equal(coverage,true);
      return {cases:[{name:'Expected result',file:'app.js',line:1,passed:false,error:'Expected 2',stack:'at app.js:1:3'}],
        logs:['assertion failed'],summary:{total:1,passed:0,failed:1,skipped:0,cancelled:0},coverage:{lines:90,branches:80,functions:100}};
    }
  }};
  const filename=join(dir,'quality.sqlite');
  let service=createQuality(filename,params);
  try{
    assert.deepEqual((await service.view(project)).tests.map(item=>item.path),[testPath]);
    await assert.rejects(service.start(project,{tests:[testPath]}),/approve/);
    await assert.rejects(service.start(project,{tests:['../other.test.js'],confirm:true}),/discovery/);
    const queued=await service.start(project,{tests:[testPath],confirm:true,coverage:true});
    const result=await until(service,queued.id,finished);
    assert.equal(result.status,'FAILED');
    assert.equal(result.coverage.lines,90);
    const events=(await service.view(project)).diagnostics;
    assert.equal(events[0].execution,queued.id);
    assert.deepEqual((await service.inspect(events[0].id,project)).relevant,['app.js']);
    service.close();
    service=createQuality(filename,params);
    assert.equal(service.runById(queued.id).summary.failed,1);
    assert.equal(service.runById(queued.id).logs[0],'assertion failed');
  }finally{service.close();}
});

test('stopping an isolated test run signals the active runner and persists stopped state',async t=>{
  const {dir,sourceControl,project}=await fixture(t);
  let started=false,aborted=false;
  const service=createQuality(join(dir,'quality.sqlite'),{sourceControl,findRelease:()=>released,models:()=>({}),runner:{
    status:async()=>({available:true}),run:async({signal})=>new Promise((resolve,reject)=>{
      started=true;
      signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
    })
  }});
  try{
    const queued=await service.start(project,{confirm:true});
    await until(service,queued.id,()=>started);
    service.stop(queued.id);
    assert.equal((await until(service,queued.id,finished)).status,'STOPPED');
    assert.equal(aborted,true);
  }finally{service.close();}
});

test('AI fixes and generated test files require a QA approval and save a pre-change snapshot',async t=>{
  const {dir,sourceControl,project}=await fixture(t,{
    choices:()=>({'model:fixture':{name:'Test model'}}),
    invoke:async(model,role,payload,parse)=>{
      const input=JSON.parse(payload.prompt);
      if(input.path){
        return {model:'Test model',value:parse(JSON.stringify({analysis:'Tests the specification.',contents:'import {test} from "node:test"; test("generated",()=>{});'}))};
      }
      assert.match(input.instruction,/Expected 2/);
      assert.deepEqual(Object.keys(input.files),['app.js']);
      return {model:'Test model',value:parse(JSON.stringify({analysis:'The constant is too small.',edits:[{path:'app.js',replacements:[{from:'value = 1',to:'value = 2'}]}]}))};
    }
  });
  const service=createQuality(join(dir,'quality.sqlite'),{sourceControl,findRelease:()=>released,models:()=>({}),runner:{}});
  try{
    const event=service.record({source:'test',project,message:'Expected 2',file:'app.js'});
    const fix=await service.propose(project,{kind:'fix',event,paths:['app.js'],model:'model:fixture',confirm:true});
    assert.equal(fix.analysis,'The constant is too small.');
    assert.equal(await sourceControl.editor.read(project,'app.js'),'export const value = 1;');
    await assert.rejects(service.apply(project,{proposal:fix.proposal}),/approve/);
    await assert.rejects(sourceControl.editor.applyProposal(project,{proposal:fix.proposal,confirm:true}),/expired/);
    const approved=await service.apply(project,{proposal:fix.proposal,confirm:true});
    assert.ok(approved.snapshot);
    assert.equal(await sourceControl.editor.read(project,'app.js'),'export const value = 2;');
    const before=await sourceControl.editor.snapshotChanges(project,approved.snapshot);
    assert.equal(before[0].after,'export const value = 1;');
    const generated=await service.propose(project,{kind:'test',category:'regression',name:'value-check',instruction:'Check the value after a change.',
      model:'model:fixture',confirm:true,paths:['app.js']});
    const [change]=generated.changes;
    assert.equal(change.path,'test/regression/value-check.test.mjs');
    assert.equal(await sourceControl.editor.readOptional(project,change.path),null);
    await service.apply(project,{proposal:generated.proposal,confirm:true});
    assert.ok((await service.view(project)).tests.some(item=>item.path===change.path));
  }finally{service.close();}
});
