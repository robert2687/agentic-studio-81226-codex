import { HttpProblem, readJsonObject, requireSession, send } from '../../../platform/http.mjs';
import { projectId } from '../../app/AppRouter.js';

export function workspaceRoutes({authorized,notifications,profiles,settings,sourceControl}){
  let streams=0;
  const ok=(res,value,code=200)=>send(res,code,value);
  const body=req=>readJsonObject(req,{limit:32_000});
  function setup(){
    const config=settings.view();
    const github=sourceControl.status();
    return {progress:profiles.onboarding(),profile:profiles.list().active??profiles.list().default,
      github:github.accounts.map(({id,login,status,authenticatedAt})=>({id,login,status,authenticatedAt})),
      providers:config.providers.map(({id,name,enabled,test})=>({id,name,enabled,test:test?.status})),
      models:config.models.filter(model=>model.type!=='embeddings'&&config.providers.some(provider=>provider.id===model.provider&&provider.enabled))
        .map(({id,name,provider,test})=>({id,name,provider,test:test?.status})),
      model:config.profile.defaultModel||'local',
      project:github.projects.length?{id:github.projects[0].id,name:github.projects[0].name}:null};
  }
  return async function handle(req,res,url){
    requireSession(req,authorized,'Unlock Settings to open the intelligent workspace.');
    const {pathname,searchParams}=url,method=req.method;
    if(pathname==='/api/notifications'&&method==='GET'){
      const offset=Number(searchParams.get('offset'))||0;
      const result=notifications.list(Math.max(0,Math.min(4000,Math.trunc(offset))));
      const projects=new Map(sourceControl.status().projects.map(project=>[project.id,project.name]));
      const items=result.items.map(item=>({...item,projectName:projects.get(item.project)??null}));
      return ok(res,{...result,items});
    }
    if(pathname==='/api/notifications/unread-count'&&method==='GET')return ok(res,{count:notifications.unread()});
    if(pathname==='/api/notifications/preferences'){
      if(method==='GET')return ok(res,notifications.preferences());
      if(method==='PATCH')return ok(res,notifications.updatePreferences(await body(req)));
    }
    if(pathname==='/api/notifications/mark-all-read'&&method==='POST')return ok(res,notifications.markAll());
    if(pathname==='/api/notifications/stream'&&method==='GET'){
      if(streams>=12)throw new HttpProblem(429,'notification_stream_limit','Too many notification connections.');
      streams++;
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no',
        'X-Content-Type-Options':'nosniff'});
      const emit=value=>{
        if(res.destroyed||res.writableEnded)return;
        if(!authorized(req)){res.end('event: locked\ndata: {}\n\n');return;}
        if(!res.write('data: '+JSON.stringify(value)+'\n\n')&&res.writableLength>64_000)res.end();
      };
      const unsubscribe=notifications.subscribe(emit);
      const timer=setInterval(()=>emit({count:notifications.unread()}),25_000);
      res.once('close',()=>{clearInterval(timer);unsubscribe();streams--;});
      emit({count:notifications.unread()});
      return;
    }
    const notice=/^\/api\/notifications\/([a-f0-9-]{36})(\/read)?$/.exec(pathname);
    if(notice&&projectId.test(notice[1])){
      if(method==='PATCH'&&notice[2])return ok(res,notifications.mark(notice[1]));
      if(method==='DELETE'&&!notice[2])return ok(res,notifications.mark(notice[1],true));
    }
    if(pathname==='/api/workspace/profiles'){
      if(method==='GET')return ok(res,profiles.list());
      if(method==='POST')return ok(res,profiles.mutate('create',null,await body(req)),201);
    }
    const profile=/^\/api\/workspace\/profiles\/([a-z0-9-]{1,36})(?:\/(activate|default|duplicate))?$/.exec(pathname);
    if(profile){
      const [,id,action]=profile;
      if(method==='PATCH'&&!action)return ok(res,profiles.mutate('update',id,await body(req)));
      if(method==='DELETE'&&!action)return ok(res,profiles.mutate('delete',id));
      if(method==='POST'&&action)return ok(res,profiles.mutate(action,id,action==='duplicate'?await body(req):undefined));
    }
    if(pathname==='/api/workspace/onboarding'){
      if(method==='GET')return ok(res,setup());
      if(method==='PATCH'){profiles.saveOnboarding(await body(req));return ok(res,setup());}
    }
    return ok(res,{error:'Workspace endpoint not found.'},404);
  };
}
