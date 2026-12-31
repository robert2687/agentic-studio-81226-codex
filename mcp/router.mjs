import {EventEmitter,once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {hostedSession} from './hosted.mjs';
import {Session} from './client.mjs';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {containsCredential} from './credentials.mjs';
import {sharedText} from '../orchestration/tools.mjs';

export const catalog={
  time:['get_current_time'],filesystem:['read_file'],memory:['read_graph'],
  git:[],github:[],dockerhub:[],duckduckgo:[],fetch:[],grafana:[],kubernetes:[],markitdown:[],'mcp-api-gateway':[],playwright:[],sentry:[]
};
export const defaults={enabled:false,servers:[],timeout:90,limit:1,agents:{}};
const roles={planning:['memory','time'],coding:['filesystem','time'],design:['filesystem','time'],review:['filesystem','time'],testing:['filesystem','time'],research:['memory','time'],deployment:['time']};
export function validate(data){
  if(typeof data?.enabled!=='boolean'||!Number.isInteger(data.limit)||data.limit<1||data.limit>3||
    !Number.isInteger(data.timeout)||data.timeout<5||data.timeout>120||!Array.isArray(data.servers)||
    data.servers.some(s=>typeof s!=='string'||!Object.hasOwn(catalog,s)||!catalog[s].length))throw Error('Invalid MCP limits or servers.');
  const agents={};
  for(const [id,list] of Object.entries(data.agents??{})){
    if(!/^[a-f0-9-]{36}$/.test(id)||!Array.isArray(list)||list.some(s=>!data.servers.includes(s)))throw Error('Invalid MCP assignment.');
    agents[id]=list;
  }
  return {enabled:data.enabled,servers:data.servers,agents,timeout:data.timeout,limit:data.limit};
}
export function decision(config,agent,server){
  if(!config.enabled||!agent?.enabled||!agent.tools.includes('mcp')||!config.servers.includes(server)||
    !config.agents[agent.id]?.includes(server)||!roles[agent.routeRole]?.includes(server))return 'DENY';
  return server==='time'?'ALLOW':'REQUIRE_APPROVAL';
}

export function isolated(server,dir){
  if(!['filesystem','memory'].includes(server))throw Error('Denied MCP server.');
  const file=server==='filesystem';
  return new Session(()=>new StdioClientTransport({command:'docker',stderr:'ignore',args:[
    'run','--rm','--pull=never','-i','--init','--network=none','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--memory=256m','--cpus=1','--pids-limit=64','--read-only','--tmpfs','/tmp:rw,noexec,size=16m',
    ...(file?['--mount','type=bind,source='+dir+',target=/workspace,readonly','mcp/filesystem@sha256:35fcf0217ca0d5bf7b0a5bd68fb3b89e08174676c0e0b4f431604512cf7b3f67','/workspace']:
      ['-e','MEMORY_FILE_PATH=/tmp/memory.jsonl','mcp/memory@sha256:db0c2db07a44b6797eba7a832b1bda142ffc899588aae82c92780cbb2252407f'])
  ]}));
}

export function createMcp(settings,source,agents,{local=true,hosted=false,counts}={}){
  if(local&&hosted)throw Error('Choose a single MCP runtime.');
  const available=local||hosted;
  const key=hosted?'mcpHosted':'mcp';
  const gateway=new Session();
  const config=()=>!available?defaults:settings.workspaceGet(key)??defaults;
  const sessions=new Set();
  const slots=new EventEmitter();
  let active=0,timer,last='Idle',discovered=[];
  const history=()=>settings.workspaceGet('mcpEvents')?.items??[];
  function record(event){
    settings.workspacePut('mcpEvents',{items:[event,...history()].slice(0,50)});
    settings.audit('mcp',event.execution+' '+event.tool+' '+event.status,({COMPLETED:200,DENIED:403,BUSY:429,CANCELLED:499})[event.status]??500);
  }
  async function close(){clearTimeout(timer);await Promise.all([gateway,...sessions].map(s=>s.close()));}
  async function execute({task,signal},probe=false){
    // Wait before authorization so queued calls use current grants and project state.
    while(!probe&&active>=config().limit){
      await once(slots,'released',{signal});
      signal.throwIfAborted();
    }
    const c=config(),{server,project,path}=task.input;
    const permission=probe?'ALLOW':decision(c,agents().find(a=>a.id===task.agent.id),server);
    const start=Date.now(),event={agent:task.agent.id,project,workflow:task.run,execution:task.id,tool:server+'.'+catalog[server]?.[0],permission,status:'DENIED'};
    let client,dir,acquired=false;
    try{
      if(!c.enabled||!c.servers.includes(server)||permission==='DENY'||(permission==='REQUIRE_APPROVAL'&&task.approval?.decision!=='approve')||
        (!probe&&!source().projectCatalog().some(p=>p.id===project&&!p.deletedAt&&!p.archivedAt&&!p.deletionStatus)))throw Error();
      if(active>=c.limit){event.status='BUSY';throw Error();}
      clearTimeout(timer);acquired=true;active++;event.status='FAILED';
      const timeout=c.timeout*1000;
      const stop=AbortSignal.any([signal,AbortSignal.timeout(timeout)]);
      let args={};
      async function approvedSource(){
        const sourceText=await source().editor.read(project,path);
        if(containsCredential(sourceText))throw Error();
        // Keep the conservative source-code policy. Markdown may discuss credentials.
        if(!/\.md$/i.test(path)&&/password|credential|secret|api[_-]?key|token|private key|bearer\s|gh[pousr]_|github_pat_|AIza|nvapi-|sk-/i.test(sourceText))throw Error();
        return sharedText(sourceText);
      }
      if(hosted){
        const readers={
          time:()=>JSON.stringify({timezone:'UTC',datetime:new Date().toISOString()}),
          filesystem:approvedSource,
          memory:()=>{
            const {documents,assignments}=counts(project);
            return JSON.stringify({entities:[{name:'Project knowledge',entityType:'summary',
              observations:[documents+' documents',assignments+' assignments']}],relations:[]});
          }
        };
        if(!Object.hasOwn(readers,server))throw Error();
        client=hostedSession(catalog[server][0],readers[server]);
        sessions.add(client);
      }else if(server==='time'){
        client=active===1?gateway:new Session();
        if(client!==gateway)sessions.add(client);
        args={timezone:'UTC'};
      }else{
        dir=await mkdtemp(join(tmpdir(),'studio-mcp-'));
        if(server==='filesystem'){
          const value=await approvedSource();
          await writeFile(join(dir,'source.txt'),value,{mode:0o444});
          args={path:'/workspace/source.txt'};
        }
        client=isolated(server,dir);sessions.add(client);
      }
      stop.throwIfAborted();
      const info=await client.connect(stop,timeout);
      const name=catalog[server][0];
      if(!info.tools.includes(name))throw Error();
      discovered=[...new Set([...discovered,server+'.'+name])];
      const result=await client.invoke(name,args,stop,timeout);
      const text=sharedText(result);
      if(containsCredential(text))throw Error();
      event.status='COMPLETED';last='Connected';
      return {text:'Untrusted MCP data · '+text,project};
    }catch{
      if(event.status==='FAILED'){last='Unavailable';if(client===gateway)await gateway.close();}
      if(signal.aborted)event.status='CANCELLED';
      throw Error('MCP '+event.status+(hosted?'. Check the saved grant, approval and project.':'. Check assignments, tool availability and Docker.'));
    }finally{
      if(client&&client!==gateway){sessions.delete(client);await client.close();}
      if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{event.cleanupFailed=true;});
      if(acquired){active--;slots.emit('released');}
      if(!active){clearTimeout(timer);timer=setTimeout(()=>{last='Idle';void close();},60000).unref();}
      try{record({...event,duration:Date.now()-start,at:new Date().toISOString()});}
      catch{console.error('MCP audit storage unavailable.');}
    }
  }
  return {close,run:ctx=>execute(ctx),async manage(method,body){
    if(!available&&method!=='GET')throw Error('MCP requires local Studio.');
    if(method==='PUT'){
      if(hosted){
        const definitions=agents();
        for(const [id,list] of Object.entries(validate(body).agents)){
          const agent=definitions.find(a=>a.id===id);
          if(!agent?.enabled||!agent.tools.includes('mcp')||list.some(server=>!roles[agent.routeRole]?.includes(server)))
            throw Error('Enable MCP on an eligible agent before assigning tools.');
        }
      }
      if((body?.revision??0)!==(config().revision??0))throw Error('MCP settings changed. Refresh before saving.');
      if(active)throw Error('Wait for active tools to finish.');
      settings.workspacePut(key,{...validate(body),revision:(config().revision??0)+1});await close();last='Idle';discovered=[];
    }
    if(method==='POST')await execute({task:{input:{server:'time'},agent:{id:'settings'},id:randomUUID()},signal:new AbortController().signal},true);
    const projects=hosted?source().projectCatalog().filter(p=>!p.archivedAt&&!p.deletedAt&&!p.deletionStatus).map(({id,name})=>({id,name})):[];
    return {local,hosted,projects,config:config(),catalog,roles,last,active,discovered,history:history(),agents:agents().map(({id,name,routeRole,enabled,tools})=>({
      id,name,routeRole,access:!enabled?'disabled':tools.includes('mcp')?'eligible':'missing-tool'
    }))};
  }};
}
