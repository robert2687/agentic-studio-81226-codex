import test from 'node:test';
import assert from 'node:assert/strict';
import {decision,validate,createMcp} from './mcp/router.mjs';
import {toolInput} from './orchestration/tools.mjs';
import {Session} from './mcp/client.mjs';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
const id='11111111-1111-1111-1111-111111111111';
const agent={enabled:true,id,tools:['mcp'],routeRole:'coding'};
const config=validate({enabled:true,timeout:10,limit:1,servers:['filesystem','time'],agents:{[id]:['filesystem','time']}});
test('policy denies unassigned agents and unsupported servers',()=>{
 assert.equal(decision(config,agent,'time'),'ALLOW');
 assert.equal(decision(config,agent,'filesystem'),'REQUIRE_APPROVAL');
 assert.equal(decision(config,{...agent,id:'other'},'filesystem'),'DENY');
 assert.equal(decision(config,agent,'git_push'),'DENY');
 assert.throws(()=>validate({...config,servers:['fetch']}));
 assert.throws(()=>validate({...config,limit:999}));
});
test('rejects private paths and argument injection',()=>{
 for(const path of ['../foo.js','.env','.ssh/config','credentials.js','a/.terraform/a.js','/etc/passwd','x\\file.ts'])
   assert.throws(()=>toolInput('mcp',{project:id,server:'filesystem',path}));
 assert.throws(()=>toolInput('mcp',{project:id,server:'time',args:{command:'x'}}));
});
test('approval and missing project checks precede any file read',async()=>{
 const events=[];
 const router=createMcp({workspaceGet:k=>k==='mcp'?config:null,workspacePut:(_,v)=>events.push(v),audit(){}},()=>({projectCatalog:()=>[{id}]}),()=>[agent]);
 for(const approved of [false,true]){
   await assert.rejects(router.run({task:{input:{project:approved?'other':id,server:'filesystem'},agent,approval:approved?{decision:'approve'}:null},signal:new AbortController().signal}),/DENIED/);
 }
 assert.equal(events.length,2);
 await router.close();
});
test('SDK discovery, validation, reuse and shutdown with in-memory transport',async()=>{
 const [a,b]=InMemoryTransport.createLinkedPair();
 const server=new Server({name:'fixture',version:'1'},{capabilities:{tools:{}}});
 server.setRequestHandler(ListToolsRequestSchema,()=>({tools:[{name:'read',inputSchema:{type:'object',required:['n'],properties:{n:{type:'number'}}}}]}));
 server.setRequestHandler(CallToolRequestSchema,()=>({content:[{type:'text',text:'x'.repeat(10000)}]}));
 await server.connect(b);
 let starts=0;
 const session=new Session(()=>{starts++;return a;});
 const signal=AbortSignal.timeout(2000);
 try{
  await assert.rejects(session.invoke('read',{},signal,500),/Invalid/);
  assert.equal((await session.invoke('read',{n:1},signal,500)).length,8000);
  assert.equal(starts,1);
 }finally{await session.close();await server.close();}
});
test('cancelled denials do not release an execution slot',async()=>{
 const router=createMcp({workspaceGet:()=>config,workspacePut(){},audit(){}},()=>({}),()=>[agent]);
 await assert.rejects(router.run({task:{input:{project:id,server:'filesystem'},agent},signal:AbortSignal.abort()}),/CANCELLED/);
 assert.equal((await router.manage('GET')).active,0);
 assert.throws(()=>validate({...config,servers:[['time']]}));
 await router.close();
});
test('concurrent calls wait for capacity, support cancellation and recheck grants',async()=>{
 let release,started,reads=0,enabled=true;
 const ready=new Promise(resolve=>{started=resolve;});
 const pending=new Promise(resolve=>{release=resolve;});
 const router=createMcp({workspaceGet:k=>k==='mcp'?config:null,workspacePut(){},audit(){}},
   ()=>({projectCatalog:()=>[{id}],editor:{read(){reads++;started();return pending;}}}),()=>[{...agent,enabled}]);
 const call=(signal=AbortSignal.timeout(3000))=>router.run({task:{input:{project:id,server:'filesystem',path:'x.js'},agent,approval:{decision:'approve'}},signal});
 const first=assert.rejects(call(),/FAILED/);
 await ready;
 const second=assert.rejects(call(),/DENIED/);
 const controller=new AbortController();
 const cancelled=assert.rejects(call(controller.signal),{name:'AbortError'});
 controller.abort();
 enabled=false;
 release('password');
 await Promise.all([first,second,cancelled]);
 assert.equal(reads,1);
 assert.equal((await router.manage('GET')).active,0);
 await router.close();
});
test('hosted deployments cannot use saved local grants or enable probes',async()=>{
 const router=createMcp({workspaceGet:()=>config},()=>({}),()=>[agent],{local:false});
 assert.equal((await router.manage('GET')).config.enabled,false);
 for(const method of ['PUT','POST'])await assert.rejects(router.manage(method,config),/local Studio/);
 await router.close();
});
test('inactive projects cannot expose files and stale configuration is rejected',async()=>{
 let reads=0,saved=config;
 const router=createMcp({workspaceGet:k=>k==='mcp'?saved:null,workspacePut(k,v){if(k==='mcp')saved=v;},audit(...args){assert.equal(typeof args[2],'number');}},
   ()=>({projectCatalog:()=>[{id,archivedAt:'today'}],editor:{read(){reads++;}}}),()=>[agent]);
 const input=toolInput('mcp',{project:id,server:'filesystem',path:'src/main.test.ts'});
 await assert.rejects(router.run({task:{input,agent,approval:{decision:'approve'}},signal:AbortSignal.timeout(1000)}),/DENIED/);
 assert.equal(reads,0);
 await router.manage('PUT',config);
 await assert.rejects(router.manage('PUT',config),/Refresh/);
 await router.close();
});

test('manager exposes agent eligibility without instructions or unrelated tools',async()=>{
 const router=createMcp({workspaceGet:()=>null},()=>({}),()=>[agent,{...agent,enabled:false},{...agent,tools:['model'],instructions:'private'}]);
 const {agents}=await router.manage('GET');
 assert.deepEqual(agents.map(a=>a.access),['eligible','disabled','missing-tool']);
 assert.deepEqual(Object.keys(agents[2]).sort(),['access','id','name','routeRole']);
 await router.close();
});

test('hosted SDK tools isolate grants, projects and approvals from Docker',async()=>{
 const state=new Map([['mcp',config]]);
 const settings={workspaceGet:k=>state.get(k),workspacePut:(k,v)=>state.set(k,v),audit(){}};
 const planner={...agent,id:'22222222-2222-2222-2222-222222222222',routeRole:'planning'};
 let reads=0;
 const source={projectCatalog:()=>[{id,name:'Sample'}],editor:{read:async()=>{reads++;return 'const value = 42;';}}};
 const router=createMcp(settings,()=>source,()=>[agent,planner],{local:false,hosted:true,counts:()=>({documents:2,assignments:1})});
 try{
   assert.equal((await router.manage('GET')).config.enabled,false);
   await assert.rejects(router.manage('PUT',{...config,agents:{[planner.id]:['filesystem']}}));
   const grants={...config,servers:[...config.servers,'memory'],agents:{...config.agents,[planner.id]:['memory']}};
   await router.manage('PUT',grants);
   assert.equal(state.get('mcp'),config);
   assert.equal((await router.manage('POST')).history[0].status,'COMPLETED');
   const run=(server,a=agent,approve=false,project=id)=>router.run({signal:AbortSignal.timeout(3000),
     task:{agent:a,id,run:id,input:toolInput('mcp',{server,project,path:'index.js'}),approval:approve?{decision:'approve'}:null}});
   await assert.rejects(run('filesystem'),/DENIED/);
   await assert.rejects(run('filesystem',agent,true,planner.id),/DENIED/);
   await assert.rejects(run('memory',agent,true),/DENIED/);
   assert.equal(reads,0);
   assert.match((await run('time')).text,/UTC/);
   assert.match((await run('filesystem',agent,true)).text,/value = 42/);
   assert.match((await run('memory',planner,true)).text,/2 documents/);
   source.editor.read=async()=> 'password = hidden';
   await assert.rejects(run('filesystem',agent,true),/FAILED/);
   assert.doesNotMatch(JSON.stringify(state.get('mcpEvents')),/hidden|value = 42/);
   await router.manage('PUT',{...grants,revision:1,enabled:false});
   await assert.rejects(run('time'),/DENIED/);
 }finally{await router.close();}
});

test('approved documentation allows setup prose but rejects credential values before truncation',async()=>{
 const state=new Map([['mcpHosted',config]]);
 let content='Set OPENAI_API_KEY in the environment. Store passwords, tokens and credentials in a secret manager.';
 const router=createMcp({workspaceGet:k=>state.get(k),workspacePut:(k,v)=>state.set(k,v),audit(){}},
   ()=>({projectCatalog:()=>[{id}],editor:{read:async()=>content}}),()=>[agent],{local:false,hosted:true});
 const run=()=>router.run({signal:AbortSignal.timeout(3000),task:{id,agent,run:id,
   input:toolInput('mcp',{server:'filesystem',project:id,path:'README.md'}),approval:{decision:'approve'}}});
 try{
   assert.ok((await run()).text.endsWith(content));
   const fake='syntheticExample'.repeat(3);
   for(const example of ['password = short','my password is '+fake,'--token '+fake,'Cookie: session='+fake,'{"client_secret":"'+fake+'"}','**API key:** '+fake,
     'STUDIO_CREDENTIAL_KEY='+fake,'Authorization: Basic '+fake,'Bearer '+fake,'github_pat_'+fake,
     'sk-'+fake,'nvapi-'+fake,'AIza'+fake,'postgres://demo:example@localhost/db',
     '-----BEGIN PRIVATE KEY-----','x'.repeat(21000)+'\nACCESS_TOKEN='+fake]){
     content='Documentation\n'+example;
     await assert.rejects(run(),/MCP FAILED/);
   }
   assert.ok(!JSON.stringify(state.get('mcpEvents')).includes(fake));
 }finally{await router.close();}
});
