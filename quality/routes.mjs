import { readJsonObject, requireSession, send } from '../platform/http.mjs';
import { withDiff } from '../editor/routes.mjs';

export function qualityRoutes(service,{authorized,releases,openRelease}){
  return async function handle(request,response,url){
    requireSession(request,authorized,'Open Settings to authorize debugging and testing.');
    const method=request.method,path=url.pathname.slice('/api/quality'.length);
    const body=()=>readJsonObject(request,{limit:160_000});
    const reply=(value,status=200)=>send(response,status,value);
    if(path===''&&method==='GET')return reply({...await service.view(url.searchParams.get('project')),releases:releases()});
    if(path==='/runtime'&&method==='GET')return reply(await service.runtime());
    if(path==='/diagnostics'&&method==='POST')return reply(service.reportClient(await body()),202);
    const event=/^\/diagnostics\/([a-f0-9-]{36})$/.exec(path);
    if(event&&method==='GET')return reply(await service.inspect(event[1],url.searchParams.get('project')));
    const release=/^\/release\/([a-f0-9-]{36})$/.exec(path);
    if(release&&method==='POST')return reply(await openRelease(release[1]));
    const test=/^\/runs\/([a-f0-9-]{36})(?:\/(stop))?$/.exec(path);
    if(test&&method==='GET'&&!test[2])return reply(service.runById(test[1]));
    if(test&&method==='POST'&&test[2])return reply(service.stop(test[1]),202);
    const work=/^\/projects\/([a-f0-9-]{36})\/(run|propose|apply)$/.exec(path);
    if(work&&method==='POST'){
      const data=await body();
      if(work[2]==='run')return reply(await service.start(work[1],data),202);
      if(work[2]==='apply')return reply(await service.apply(work[1],data));
      const result=await service.propose(work[1],data);
      return reply({...result,changes:withDiff(result.changes)});
    }
    return reply({error:'Quality endpoint not found.'},404);
  };
}
