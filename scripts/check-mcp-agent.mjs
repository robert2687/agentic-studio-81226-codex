import {createSettings} from '../settings/store.mjs';
import {createOrchestration} from '../orchestration/store.mjs';
import {createMcp} from '../mcp/router.mjs';
import {createSourceControl} from '../source-control/github.mjs';
import {taskTools} from '../orchestration/tools.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

const dir=await mkdtemp(join(tmpdir(),'studio-mcp-agent-'));
const settings=createSettings(':memory:');
const source=await createSourceControl({dir,settings,buildFiles:()=>null});
const mcp=createMcp(settings,()=>source,()=>studio.overview().agents);
const studio=createOrchestration(':memory:',{models:()=>({agent:{name:'Routing'}}),runners:taskTools({mcp})});
try{
  const project=await source.createStarter('MCP test',{'index.js':'export const value = 42;'});
  const agent=studio.saveDefinition({name:'Reviewer',routeRole:'review',tools:['mcp'],timeout:120});
  await mcp.manage('PUT',{enabled:true,limit:1,timeout:100,servers:['filesystem'],agents:{[agent.id]:['filesystem']}});
  const run=studio.start({title:'Review source',tasks:[{agent:agent.id,key:'review',description:'Read approved file',expected:'source',tool:'mcp',input:{server:'filesystem',project:project.id,path:'index.js'}}]});
  const stop=AbortSignal.timeout(140000);
  while(true){
    const t=studio.detail(run.id).tasks[0];
    if(t.status==='WAITING_APPROVAL')studio.decide(run.id,t.id,{decision:'approve'});
    if(t.status==='COMPLETED'){
      assert.match(t.result.text,/value = 42/);
      assert.equal((await mcp.manage('GET')).history[0].execution,t.id);
      console.log('Verified approved MCP reviewer task and execution history.');
      break;
    }
    assert.ok(!['FAILED','CANCELLED'].includes(t.status),t.error);
    await delay(200,null,{signal:stop});
  }
}finally{studio.close();await mcp.close();source.close();settings.close();await rm(dir,{recursive:true,force:true});}
