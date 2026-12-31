import { requireSession } from '../platform/http.mjs';
import { randomBytes } from 'node:crypto';

export function settingsRoutes(store,send,readBody,{runAutomation,mcp,mcpActivity}={}) {
  const sessions=new Map();
  let failures=0,blockedUntil=0;
  const sessionAge=8*60*60*1000;
  function authorized(request) {
    const token=/(?:^|; )studio-settings=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie??'')?.[1];
    const expiration=sessions.get(token);
    if(!expiration || expiration<Date.now()){
      if(token) sessions.delete(token);
      return false;
    }
    return true;
  }
  async function handle(request,response,url) {
    const {pathname,searchParams}=url;
    const method=request.method;
    const reply=(status,value,headers)=>send(response,status,value,'application/json',headers);
    if(!pathname.startsWith('/api/settings')) return false;
    if(pathname==='/api/settings/session' && method==='POST'){
      if(!/^application\/json(?:;|$)/i.test(request.headers['content-type']??'')) return reply(415,{error:'Use the Studio settings interface.'});
      if(blockedUntil>Date.now()) return reply(429,{error:'Too many sign-in attempts. Try again shortly.'});
      if(!store.authorize((await readBody(request))?.password)){
        if(++failures>=5){blockedUntil=Date.now()+60000;failures=0;}
        return reply(401,{error:'Enter the Studio settings password.'});
      }
      failures=0;
      for(const [key,expiration] of sessions) if(expiration<Date.now()) sessions.delete(key);
      if(sessions.size>=64) sessions.delete(sessions.keys().next().value);
      const token=randomBytes(32).toString('hex');
      sessions.set(token,Date.now()+sessionAge);
      return reply(200,{authorized:true},{'Set-Cookie':'studio-settings='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'+(request.studioHttps?'; Secure':'')});
    }
    requireSession(request,authorized,'Open Settings to start an authorized local session.');
    if(pathname==='/api/settings/mcp/activity'&&method==='GET'){
      const {local,hosted,last,active,discovered,history,config}=await mcp.manage('GET');
      return reply(200,{local,last,active,discovered,history,revision:config.revision??0,tasks:(local||hosted)?mcpActivity():[]});
    }
    if(pathname==='/api/settings/mcp'&&['GET','POST','PUT'].includes(method))
      return reply(200,await mcp.manage(method,method==='GET'?null:await readBody(request,{limit:32000})));
    if(pathname==='/api/settings' && method==='GET') return reply(200,store.view());
    if(pathname==='/api/settings/general' && method==='PUT') return reply(200,store.generalSave(await readBody(request)));
    if(pathname==='/api/settings/automation' && method==='PUT') return reply(200,store.automationSave(await readBody(request)));
    if(pathname==='/api/settings/automation/run' && method==='POST') return reply(200,await runAutomation(await readBody(request)));
    if(pathname==='/api/settings/backup' && method==='GET') return reply(200,store.backup());
    if(pathname==='/api/settings/backup' && method==='POST'){
      const data=await readBody(request);
      if(data.confirm!==true) return reply(400,{error:'Confirm restoring the saved configuration.'});
      return reply(200,store.restoreBackup(data.backup));
    }
    if(pathname==='/api/settings/diagnostics' && method==='GET') return reply(200,store.diagnostics());
    const agent=/^\/api\/settings\/agents\/([a-z]+)$/.exec(pathname)?.[1];
    if(agent && method==='PUT') return reply(200,store.agentSave(agent,await readBody(request)));
    if(pathname==='/api/settings/usage' && method==='GET') return reply(200,store.usage(searchParams));
    if(pathname==='/api/settings/runtime' && method==='GET'){
      const state=store.view();
      return reply(200,state.providers.filter(provider=>state.types[provider.type].local));
    }
    if(pathname==='/api/settings/routing' && method==='GET') return reply(200,store.view().routing);
    const role=/^\/api\/settings\/routing\/([a-z]+)$/.exec(pathname)?.[1];
    if(role && method==='PUT') return reply(200,store.routeSave(role,await readBody(request)));
    if(pathname==='/api/settings/profile' && method==='PUT') return reply(200,store.profileSave(await readBody(request)));
    if(pathname==='/api/settings/models/test' && method==='POST') return reply(200,await store.testDraft(await readBody(request)));
    const match=/^\/api\/settings\/(providers|models)(?:\/([0-9a-f-]{36})(?:\/(test|duplicate|credential))?)?$/.exec(pathname);
    if(match){
      const [,type,id,action]=match;
      const kind=type==='providers'?'provider':'model';
      if(method==='GET' && !id) return reply(200,store.view()[type]);
      if(!id&&method==='POST'||id&&!action&&method==='PATCH'){
        const data=await readBody(request);
        if(data.apiKey||data.headers||data.clearCredential)store.enforceApproval('credentials',data.confirm);
        return reply(id?200:201,{id:store[kind+'Save'](id??null,data)});
      }
      if(method==='DELETE' && id && !action){store.deleteConfig(kind,id);return reply(200,{deleted:true});}
      if(method==='POST' && action==='test') return reply(200,await store.testConnection(kind,id));
      if(method==='POST' && action==='duplicate' && kind==='model') return reply(201,{id:store.duplicateModel(id)});
      if(method==='PUT' && action==='credential'){const data=await readBody(request);store.enforceApproval?.('credentials',data.confirm);store.credentials(kind,id,data);return reply(200,{saved:true});}
    }
    return reply(404,{error:'Settings endpoint not found.'});
  }
  return {handle,authorized};
}
