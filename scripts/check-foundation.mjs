import { randomUUID } from 'node:crypto';
import { simple } from 'acorn-walk';
import { parse } from 'acorn';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, writeFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const source=process.argv[2];
const working=await mkdtemp(join(tmpdir(),'studio-foundation-'));
const main=fileURLToPath(new URL('../server.mjs',import.meta.url));
const password='foundation-check-fixture';
const originals=new Map();
// The same stores must be copied for upgrade tests and checked after restart.
const schemas = new Map([
  ['settings.sqlite', 3],
  ['github.sqlite', 4],
  ['agents.sqlite', 2],
  ['quality.sqlite', 1],
  ['notifications.sqlite', 1],
  ['command.sqlite', 1],
  ['technical.sqlite', 1],
  ['workflows.sqlite', 1],
  ['library.sqlite', 2],
]);
let processHandle,provider;

async function copyExisting(){
  if(!source)return;
  for(const entry of await readdir(source)){
    if(/^[a-f0-9-]{36}\.json$/.test(entry)){
      const contents=await readFile(join(source,entry));
      originals.set(entry,contents);
      await cp(join(source,entry),join(working,entry));
    }else if(schemas.has(entry)){
      const db=new DatabaseSync(join(source,entry),{readOnly:true});
      try{await backup(db,join(working,entry));}
      finally{db.close();}
    }else if(entry==='git-projects'){
      await cp(join(source,entry),join(working,entry),{recursive:true,dereference:false,verbatimSymlinks:true});
    }
  }
}

async function launch(){
  const env={...process.env,PORT:'0',STUDIO_DATA_DIR:working,STUDIO_SETTINGS_PASSWORD:password};
  // This check uses the built-in generator and a disposable loopback provider.
  for(const name of ['OPENAI_API_KEY','OPENAI_MODEL','OLLAMA_MODEL','STUDIO_GITHUB_CLIENT_ID','STUDIO_GITHUB_CLIENT_SECRET'])delete env[name];
  processHandle=spawn(process.execPath,[main],{env,stdio:['ignore','pipe','inherit']});
  const base=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Studio did not start within 10 seconds.')),10_000);
    let output='';
    processHandle.stdout.on('data',chunk=>{
      output+=chunk;
      const match=/Agentic Studio running at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if(match){clearTimeout(timer);resolve(match[1]);}
    });
    processHandle.once('error',error=>{clearTimeout(timer);reject(error);});
    processHandle.once('exit',code=>{clearTimeout(timer);reject(Error('Studio exited with code '+code));});
  });
  let cookie='';
  const request=async function request(path,{method='GET',json,raw,headers={}}={},expected=200){
    const body=raw??(json===undefined?undefined:JSON.stringify(json));
    const res=await fetch(base+path,{method,body,redirect:'manual',signal:AbortSignal.timeout(10_000),headers:{
      ...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers
    }});
    assert.equal(res.status,expected,method+' '+path+' returned '+res.status);
    assert.match(res.headers.get('x-request-id')??'',/^[a-f0-9-]{36}$/);
    if(path==='/api/settings/session'&&expected===200)cookie=res.headers.get('set-cookie').split(';')[0];
    const type=res.headers.get('content-type');
    if(type.startsWith('application/json'))return res.json();
    if(type.startsWith('application/zip'))return Buffer.from(await res.arrayBuffer());
    if(expected===302)return res.headers.get('location');
    return res.text();
  };
  request.events=signal=>fetch(base+'/api/notifications/stream',{headers:{Cookie:cookie},signal});
  return request;
}

async function stop(){
  if(processHandle&&processHandle.exitCode===null&&processHandle.signalCode===null){
    const closed=once(processHandle,'exit');
    processHandle.kill();
    await closed;
  }
}

async function release(api,body){
  const run=await api('/api/runs',{method:'POST',json:body},202);
  for(let attempt=0;attempt<80;attempt++){
    const saved=await api('/api/runs/'+run.id);
    if(saved.status==='failed')throw Error('Generation failed in the local smoke run.');
    if(saved.status==='completed'){
      // The completed state is visible in memory before its atomic file write finishes.
      const persisted=JSON.parse(await readFile(join(working,run.id+'.json'),'utf8'));
      if(persisted.status==='completed')return saved;
    }
    await delay(100);
  }
  throw Error('Generation did not complete within eight seconds.');
}

try{
  await copyExisting();
  const interrupted=randomUUID(), damaged=randomUUID();
  const fixture={id:interrupted,createdAt:new Date().toISOString(),title:'Recovery check',status:'running',events:[]};
  const recoveryPath=join(working,interrupted+'.json');
  await writeFile(recoveryPath,JSON.stringify(fixture),{flag:'wx'});
  await writeFile(join(working,damaged+'.json'),JSON.stringify({...fixture,id:damaged,createdAt:null}),{flag:'wx'});
  // Preserve the copied settings. Enable generation only in the temporary copy.
  let api=await launch();
  const html=await api('/');
  assert.match(html,/Agentic Studio/);
  const assets=new Set(Array.from(html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g),match=>match[1]));
  assert.ok(assets.has('/app.js'));
  for(const path of assets){
    const body=await api(path);
    assert.ok(body.trim(),path);
    if(!path.endsWith('.js'))continue;
    const module=parse(body,{ecmaVersion:'latest',sourceType:'module'});
    function follow({source}){
      if(typeof source?.value==='string'&&/^[./]/.test(source.value)){
        assets.add(new URL(source.value,'http://localhost'+path).pathname);
      }
    }
    simple(module,{ImportDeclaration:follow,ImportExpression:follow,ExportNamedDeclaration:follow,ExportAllDeclaration:follow});
  }
  console.log('Verified frontend assets:',assets.size);
  await api('/api/runs',{},401);
  await api('/api/runs/'+interrupted+'/files',{},401);
  await api('/api/runs',{method:'POST',json:{}},401);
  assert.equal(await api('/settings',{},302),'/#settings');
  assert.match(await api('/application-editor.js'),/mountApplicationEditor/);
  const config=await api('/api/config');
  assert.ok(config.routing.local);
  assert.equal(config.startLocalSession,false,'Password-protected Studio should never request automatic sign-in');
  assert.ok((await api('/api/prompts/master-system')).content.length);
  for(const endpoint of ['/api/settings','/api/github','/api/editor/projects','/api/quality','/api/notifications','/api/notifications/stream','/api/workspace/profiles','/api/workspace/onboarding','/api/studio/search?q=test']){
    assert.equal((await api(endpoint,{},401)).code,'session_required');
  }
  assert.equal((await api('/api/settings/session',{method:'POST',raw:'{ malformed'},400)).code,'invalid_json');
  assert.equal((await api('/api/settings/session',{method:'POST',json:{password},headers:{Origin:'https://example.test'}},403)).code,'cross_origin_mutation');
  await api('/api/settings/session',{method:'POST',json:{password}});
  assert.equal((await api('/api/runs/'+interrupted)).status,'interrupted');
  assert.equal(JSON.parse(await readFile(recoveryPath,'utf8')).status,'interrupted');
  await api('/api/runs/'+damaged,{},404);
  const existing=(await api('/api/runs')).filter(run=>run.status==='completed');
  for(const run of existing) assert.ok(Object.keys(await api('/api/runs/'+run.id+'/files')).length);
  const projects=await api('/api/editor/projects');
  for(const project of projects)assert.equal((await api('/api/editor/projects/'+project.id)).project.id,project.id);
  const settings=await api('/api/settings');
  const workflows={...settings.automation.workflows,generate:true,build:true,tests:true};
  await api('/api/settings/automation',{method:'PUT',json:{workflows,approvals:settings.automation.approvals}});
  await api('/api/settings/general',{method:'PUT',json:{buildType:'full-stack',mode:'fast'}});
  const initialSetup=await api('/api/workspace/onboarding');
  if(initialSetup.progress.done||initialSetup.progress.step)await api('/api/workspace/onboarding',{method:'PATCH',json:{action:'restart'}});
  await api('/api/workspace/onboarding',{method:'PATCH',json:{action:'next'}});
  await api('/api/workspace/onboarding',{method:'PATCH',json:{action:'pause'}});
  const profileName='Foundation '+Date.now();
  const catalog=await api('/api/workspace/profiles',{method:'POST',json:{name:profileName,layout:{sidebarWidth:248,assistantShare:34,geometry:{terminal:{dockHeight:280}}}}},201);
  const savedProfile=catalog.profiles.find(item=>item.name===profileName);
  assert.ok(savedProfile);
  await api('/api/workspace/profiles/'+savedProfile.id+'/activate',{method:'POST'});
  const feed=new AbortController();
  const stream=await api.events(AbortSignal.any([feed.signal,AbortSignal.timeout(15000)]));
  assert.equal(stream.status,200);
  assert.match(stream.headers.get('content-type'),/^text\/event-stream/);
  const reader=stream.body.getReader();
  const started=await reader.read();
  assert.match(Buffer.from(started.value).toString(),/data:/);
  const generated=await release(api,{brief:'Build an inventory manager for the foundation smoke test.',mode:'fast',route:'local',buildType:'full-stack'});
  const event=await reader.read();
  assert.match(Buffer.from(event.value).toString(),/"changed":true/);
  feed.abort();
  const alerts=await api('/api/notifications');
  const buildNotice=alerts.items.find(item=>item.type==='BUILD_COMPLETED'&&item.resourceId===generated.id);
  assert.ok(buildNotice);
  await api('/api/notifications/'+buildNotice.id+'/read',{method:'PATCH'});
  assert.ok((await api('/api/notifications')).items.find(item=>item.id===buildNotice.id).read);
  const generatedFiles=await api('/api/runs/'+generated.id+'/files');
  assert.match(await api('/api/runs/'+generated.id+'/preview'),/data-preview/);
  assert.equal((await api('/api/runs/'+generated.id+'/zip')).subarray(0,2).toString(),'PK');
  const releasedFiles=await api('/api/search/files?q=index.html');
  assert.ok(releasedFiles.results.some(item=>item.route==='edit/run/'+generated.id+'?file=index.html'));
  const releasedProjects=await api('/api/search/projects?q='+encodeURIComponent(generated.title));
  assert.ok(releasedProjects.results.some(item=>item.route==='edit/run/'+generated.id));
  const project=await api('/api/editor/run/'+generated.id,{method:'POST',json:{}});
  const projectPath='/api/editor/projects/'+project.id;
  const file=await api(projectPath+'/file?path=index.html');
  await api(projectPath+'/file',{method:'PUT',json:{path:'index.html',contents:file.contents+'\n<!-- smoke edit -->',expected:file.contents}});
  const sourceZip=await api(projectPath+'/export');
  assert.equal(sourceZip.readUInt32LE(0),0x04034b50);
  assert.ok(sourceZip.includes(Buffer.from('<!-- smoke edit -->')));
  await api(projectPath+'/snapshot',{method:'POST',json:{title:'Smoke snapshot'}});
  assert.match((await api('/api/settings/automation/run',{method:'POST',json:{workflow:'tests',run:generated.id}})).output,/passed/);
  const audit=(await api('/api/settings/diagnostics')).audit;
  assert.ok(audit.some(entry=>entry.scope==='editor'&&entry.action==='PUT /api/editor/projects/:id/file'));
  assert.ok(audit.some(entry=>entry.scope==='settings'&&entry.status===400));

  const qaPath='/api/quality/projects/'+project.id;
  const checked=await api(qaPath+'/run',{method:'POST',json:{mode:'release',confirm:true}},202);
  for(let attempt=0;attempt<80;attempt++){
    const check=await api('/api/quality/runs/'+checked.id);
    if(check.status==='PASSED'){
      assert.equal(check.summary.passed,2);
      break;
    }
    assert.ok(['RUNNING','QUEUED'].includes(check.status),'Release testing failed.');
    await delay(100);
  }
  assert.equal((await api('/api/quality/runs/'+checked.id)).status,'PASSED');

  let calls=0;
  const requests=[];
  provider=createServer(async(req,res)=>{
    const body=JSON.parse(await new Promise(resolve=>{
      const chunks=[];req.on('data',chunk=>chunks.push(chunk));
      req.on('end',()=>resolve(Buffer.concat(chunks).toString()));
    }));
    if(req.url!=='/api/chat'||body.model!=='foundation-fixture'){res.writeHead(400).end();return;}
    calls++;
    requests.push(body);
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({message:{content:JSON.stringify({title:'Fixture Model Calculator',summary:'Model supplied the app plan.',kind:'calculator',theme:'violet'})},
      prompt_eval_count:12,eval_count:8}));
  });
  provider.listen(0,'127.0.0.1');
  await once(provider,'listening');
  const runtime=await api('/api/settings/providers',{method:'POST',json:{type:'ollama',base:'http://127.0.0.1:'+provider.address().port,name:'Smoke fixture'}},201);
  const model=await api('/api/settings/models',{method:'POST',json:{provider:runtime.id,identifier:'foundation-fixture',name:'Smoke planner',type:'chat',capabilities:['json']}},201);
  await api('/api/settings/profile',{method:'PUT',json:{budget:{enforce:false}}});
  for(const role of Object.keys(settings.agentRoles)){
    await api('/api/settings/agents/'+role,{method:'PUT',json:{enabled:role==='planning',maxRequests:2,failure:'stop'}});
  }
  await api('/api/settings/routing/planning',{method:'PUT',json:{primary:model.id}});
  assert.equal((await api('/api/settings/models/'+model.id+'/test',{method:'POST'})).status,'connected');
  assert.ok((await api('/api/studio/search?q=smoke&category=Model')).results.some(item=>item.label==='Smoke planner'));
  assert.ok((await api('/api/search/models?q=smoke')).results.some(item=>item.label==='Smoke planner'));
  assert.ok((await api('/api/search?q=smoke')).results.some(item=>item.kind==='Model'));
  assert.ok((await api('/api/search/files?q=index')).results.every(item=>item.kind==='File'));
  await api('/api/search/invalid?q=smoke',{},404);
  calls=0;
  const ai=await release(api,{brief:'Create a calculator using the configured planner.',mode:'fast',route:'agent',buildType:'prototype'});
  assert.equal(calls,1);
  assert.equal(ai.title,'Fixture Model Calculator');
  assert.equal(ai.tokens,20);
  assert.ok((await api('/api/settings/usage?range=today')).totals.requests>=1);

  const planner=await api('/api/orchestration/agents',{method:'POST',json:{
    name:'Orchestration fixture planner',model:'model:'+model.id,permissions:['sendContext']
  }},201);
  const reviewer=await api('/api/orchestration/agents',{method:'POST',json:{
    name:'Orchestration fixture reviewer',model:'model:'+model.id,permissions:['receiveContext']
  }},201);
  const execution=await api('/api/orchestration/runs',{method:'POST',json:{title:'Orchestration fixture',confirmModel:true,tasks:[
    {key:'plan',agent:planner.id,tool:'model',description:'Plan the demo.',expected:'A plan'},
    {key:'review',agent:reviewer.id,tool:'model',description:'Review the plan.',expected:'A review',dependsOn:['plan'],handoff:true,approval:true}
  ]}},202);
  const executionPath='/api/orchestration/runs/'+execution.id;
  const waitForExecution=async status=>{
    for(let index=0;index<60;index++){
      const state=await api(executionPath);
      if(state.status===status)return state;
      if(state.status==='FAILED'||state.status==='CANCELLED')throw Error('Orchestration terminated unexpectedly.');
      await delay(100);
    }
    throw Error('Orchestration did not reach '+status+'.');
  };
  const pending=await waitForExecution('WAITING_APPROVAL');
  assert.equal(calls,2);
  const review=pending.tasks.find(item=>item.key==='review');
  assert.equal(review.handoffs[0].sourceAgent.id,planner.id);
  await api(executionPath+'/tasks/'+review.id+'/approval',{method:'POST',json:{decision:'approve'}});
  const done=await waitForExecution('COMPLETED');
  assert.equal(calls,3);
  assert.match(requests.at(-1).messages.at(-1).content,/Fixture Model Calculator/);
  assert.equal(done.usage[0].requests,2);
  assert.equal(done.usage[0].input,24);

  await stop();
  api=await launch();
  await api('/api/settings/session',{method:'POST',json:{password}});
  assert.equal((await api('/api/settings')).general.mode,'fast');
  assert.equal((await api(executionPath)).status,'COMPLETED');
  assert.equal((await api('/api/quality/runs/'+checked.id)).status,'PASSED');
  assert.equal((await api('/api/editor/projects/'+project.id)).snapshots[0].title,'Smoke snapshot');
  assert.match((await api(projectPath+'/file?path=index.html')).contents,/smoke edit/);
  const remaining=new Set((await api('/api/runs')).map(run=>run.id));
  assert.equal((await api('/api/runs/'+interrupted)).events.length,1);
  assert.ok(remaining.has(generated.id));
  assert.deepEqual(await api('/api/runs/'+generated.id+'/files'),generatedFiles);
  assert.ok(existing.every(run=>remaining.has(run.id)));
  for(const [name,baseline] of originals){
    const unchanged=(await readFile(join(source,name))).equals(baseline);
    assert.ok(unchanged,'The source release changed during verification.');
  }
  for(const [name,version] of schemas){
    const db=new DatabaseSync(join(working,name),{readOnly:true});
    try{
      db.exec('PRAGMA busy_timeout=5000');
      if(name==='agents.sqlite')assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='agent_tasks_live'").get());
      assert.equal(db.prepare('PRAGMA user_version').get().user_version,version,name+' schema version');
      assert.equal(db.prepare('PRAGMA quick_check(1)').get().quick_check,'ok',name+' integrity');
    }finally{db.close();}
  }
  const persistedProfiles=await api('/api/workspace/profiles');
  assert.equal(persistedProfiles.active,savedProfile.id);
  assert.equal(persistedProfiles.profiles.find(item=>item.id===savedProfile.id).layout.geometry.terminal.dockHeight,280);
  const persistedSetup=await api('/api/workspace/onboarding');
  assert.equal(persistedSetup.progress.step,1);
  assert.equal(persistedSetup.progress.paused,true);
  assert.ok((await api('/api/notifications')).items.find(item=>item.id===buildNotice.id)?.read);
  console.log('Verified live build notifications, read state, workspace layouts and paused setup after restart.');
  console.log('Verified startup and restart, existing routes and saved data, Settings, editor persistence, release testing, built-in generation, and an approved model handoff through a loopback Ollama fixture.');
  console.log('Existing releases reopened:',existing.length,'Existing editable projects reopened:',projects.length);
}finally{
  await stop();
  if(provider)await new Promise(resolve=>provider.close(resolve));
  await rm(working,{recursive:true,force:true});
}
