import { readJsonObject, requireSession, send } from '../platform/http.mjs';
import { missing } from './contracts.mjs';

export function orchestrationRoutes(service,{authorized,projects,releases}){
  return async function handle(request,response,url){
    requireSession(request,authorized,'Open Settings to authorize agent orchestration.');
    const {pathname}=url,method=request.method;
    const body=()=>readJsonObject(request,{limit:180_000});
    const reply=(value,status=200)=>send(response,status,value);
    if(pathname==='/api/orchestration'&&method==='GET')return reply({...service.overview(),projects:projects(),releases:releases()});
    const route=/^\/api\/orchestration\/(agents|runs)(?:\/([0-9a-f-]{36})(?:\/(clone|cancel|tasks)(?:\/([0-9a-f-]{36})\/approval)?)?)?$/.exec(pathname);
    if(!route)throw missing('Orchestration endpoint not found.');
    const [,type,id,action,task]=route;
    if(type==='agents'){
      if(!id&&method==='POST')return reply(service.saveDefinition(await body()),201);
      if(id&&!action&&method==='PUT')return reply(service.saveDefinition(await body(),id));
      if(id&&!action&&method==='DELETE')return reply(service.remove(id,(await body()).confirm));
      if(id&&action==='clone'&&!task&&method==='POST')return reply(service.clone(id),201);
    }
    if(type==='runs'){
      if(!id&&method==='POST')return reply(service.start(await body()),202);
      if(id&&!action&&method==='GET')return reply(service.detail(id));
      if(id&&action==='cancel'&&!task&&method==='POST')return reply(service.cancel(id));
      if(id&&action==='tasks'&&task&&method==='POST')return reply(service.decide(id,task,await body()));
    }
    throw missing('Orchestration endpoint not found.');
  };
}
