import {restoreSource} from './restore.mjs';
import { problem, requireSession } from '../platform/http.mjs';

export function sourceControlRoutes(service,{authorized,send,readBody}) {
  return async function handle(request,response,url){
    const {pathname,searchParams}=url;
    const method=request.method;
    const reply=(status,value,headers)=>send(response,status,value,'application/json',headers);
    if(pathname==='/api/github/oauth/callback' && method==='GET'){
      let result='connected';
      try{await service.finishOAuth(searchParams,request.headers.cookie,request.headers.host);}
      catch{result='authorization-failed';}
      return send(response,303,'','text/plain',{Location:'/#settings/github/'+result,
        'Set-Cookie':'studio-gh-state=; HttpOnly; SameSite=Lax; Path=/api/github/oauth/callback; Max-Age=0'+(request.studioHttps?'; Secure':'')});
    }
    try{
      requireSession(request,authorized,'Open Settings to authorize source control on this machine.');
      if(pathname==='/api/github/projects/restore'&&method==='POST')
        return reply(201,await restoreSource(service,await readBody(request,{limit:8_000_000})));
      if(pathname==='/api/github' && method==='GET') return reply(200,service.status());
      if(pathname==='/api/github/oauth/start' && method==='POST'){
        const data=await readBody(request);
        const flow=service.startOAuth(request.headers.host,data.reconnect,request.studioHttps);
        return reply(200,{url:flow.url},{'Set-Cookie':flow.cookie});
      }
      if(pathname==='/api/github/accounts' && method==='POST'){
        const data=await readBody(request);
        return reply(201,await service.connectToken(data.token,data.reconnect));
      }
      const account=/^\/api\/github\/accounts\/(\d{1,20})(?:\/(refresh|repositories))?$/.exec(pathname);
      if(account){
        const [,id,verb]=account;
        if(!verb&&method==='DELETE'){service.disconnect(id);return reply(200,{disconnected:true});}
        if(verb==='refresh'&&method==='POST') return reply(200,await service.refreshAccount(id));
        if(verb==='repositories'&&method==='GET') return reply(200,await service.repoList(id));
      }
      if(pathname==='/api/github/repositories'&&method==='POST') return reply(201,await service.createRepo(await readBody(request)));
      if(pathname==='/api/github/repository'&&method==='GET') return reply(200,await service.describe(searchParams.get('account'),searchParams.get('name'),true));
      if(pathname==='/api/github/clones'&&method==='POST')return reply(202,service.clones.start(await readBody(request,{limit:8000})));
      const clone=/^\/api\/github\/clones\/([a-f0-9-]{36})(?:\/(events))?$/.exec(pathname);
      if(clone){
        const [,id,events]=clone;
        if(!events&&method==='GET')return reply(200,service.clones.get(id));
        if(!events&&method==='DELETE')return reply(200,service.clones.cancel(id));
        if(events&&method==='GET'){
          service.clones.get(id);
          response.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
          const heartbeat=setInterval(()=>response.write(': heartbeat\n\n'),15_000);
          const unsubscribe=service.clones.subscribe(id,job=>{
            response.write('data: '+JSON.stringify(job)+'\n\n');
            if(['READY','FAILED','CANCELLED'].includes(job.status))response.end();
          });
          response.once('close',()=>{clearInterval(heartbeat);unsubscribe();});
          return;
        }
      }
      if(pathname==='/api/github/projects'&&method==='POST') return reply(201,await service.createProject(await readBody(request)));
      const githubFeature=/^\/api\/github\/projects\/([a-f0-9-]{36})\/(pulls|workflow-runs|publish)(?:\/(\d+)(?:\/(reviews))?)?$/.exec(pathname);
      if(githubFeature){
        const [,id,feature,number,sub]=githubFeature;
        if(feature==='pulls'){
          if(method==='GET') return reply(200,number?await service.pullDetails(id,number):await service.listPulls(id,searchParams.get('state')??'open'));
          if(method==='POST' && !number) return reply(201,await service.createPull(id,await readBody(request)));
          if(method==='POST' && sub==='reviews') return reply(201,await service.reviewPull(id,number,await readBody(request)));
        }
        if(feature==='workflow-runs' && method==='GET') return reply(200,await service.listActions(id));
        if(feature==='publish' && method==='GET') return reply(200,await service.publishPreview(id));
        if(feature==='publish' && method==='POST') return reply(200,await service.publish(id,await readBody(request)));
      }
      const project=/^\/api\/github\/projects\/([a-f0-9-]{36})(?:\/(remote|actions|diff|files|file|merge-plan|suggest|build))?$/.exec(pathname);
      if(project){
        const [,id,verb]=project;
        if(!verb&&method==='GET') return reply(200,await service.project(id));
        if(verb==='remote'&&method==='PUT') return reply(200,await service.projectRemote(id,await readBody(request)));
        if(verb==='actions'&&method==='POST'){
          const {action,...data}=await readBody(request);
          return reply(200,await service.action(id,action,data));
        }
        if(verb==='diff'&&method==='GET') return reply(200,{text:await service.diff(id,Object.fromEntries(searchParams))});
        if(verb==='merge-plan'&&method==='GET') return reply(200,await service.mergePreview(id,searchParams.get('target')));
        if(verb==='files'&&method==='GET') return reply(200,{files:await service.listFiles(id)});
        if(verb==='file'&&method==='GET') return reply(200,{contents:await service.readFile(id,searchParams.get('path'))});
        if(verb==='file'&&method==='PUT') return reply(200,await service.writeFile(id,await readBody(request)));
        if(verb==='build'&&method==='POST') return reply(200,await service.syncBuild(id));
        if(verb==='suggest'&&method==='POST') return reply(200,await service.suggest(id,(await readBody(request)).model));
      }
      return reply(404,{error:'Source control endpoint not found.'});
    }catch(error){
      const failure=problem(error);
      return reply(failure.status,failure.value);
    }
  };
}
