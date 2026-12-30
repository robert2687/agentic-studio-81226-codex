import { zipFiles } from '../engine.mjs';
import {randomUUID} from 'node:crypto';
import {copilotTools} from './copilot.mjs';
import { sanitize } from '../quality/diagnostics.mjs';
import { createVitePreview } from './vite-preview.mjs';
import { problem, requireSession } from '../platform/http.mjs';
import { requireEditable } from './validation.mjs';
import { editVisual, inspectVisual } from './visual.mjs';
import { createTwoFilesPatch } from 'diff';

export function withDiff(changes){
  return changes.map(item=>{
    const patch=createTwoFilesPatch(item.path,item.path,item.before??'',item.after??'','','',{context:3,maxEditLength:5000});
    return {...item,patch:patch?'diff --git '+item.path+'\n'+patch:'This comparison is too large to display.'};
  });
}

const previewPolicy="sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function editorRoutes(service,{authorized,send,readBody,memory,quality,orchestration}){
  const editor=service.editor;
  const vite=createVitePreview(service,process.env.STUDIO_WORKER_SOCKET);
  const tools=copilotTools(service,{vite,memory,quality,orchestration,withDiff});
  const jobs=editor.assistant.jobs;
  async function handle(request,response,url){
    const {pathname,searchParams}=url;
    const method=request.method;
    const reply=(status,data)=>send(response,status,data);
    const asset=/^\/api\/editor\/vite-preview\/([a-f0-9-]{36})\/(.+)$/.exec(pathname);
    if(asset&&method==='GET'){
      const output=vite.asset(asset[1],asset[2]);
      if(!output)return reply(404,{error:'This preview expired. Build it again.'});
      return send(response,200,output.body,output.type,{
        'Access-Control-Allow-Origin':'*',
        'Content-Security-Policy':"sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
      });
    }
    requireSession(request,authorized,'Open Settings to authorize application editing.');
    if(pathname==='/api/editor/projects'&&method==='GET')return reply(200,service.status().projects);
    const route=/^\/api\/editor\/(run|projects)\/([a-f0-9-]{36})(?:\/([a-z-]+))?$/.exec(pathname);
    if(!route)return reply(404,{error:'Application editor endpoint not found.'});
    const [,type,id,action]=route;
    try{
      if(type==='run'&&method==='POST'&&!action)return reply(200,await editor.openRun(id,service.openRunProject));
      if(type!=='projects')return reply(404,{error:'Application editor endpoint not found.'});
      if(method==='GET'){
        const conversation=searchParams.get('conversation')??'main';
        if(action==='export'){
          const {contents,skipped}=await editor.capture(id);
          if(skipped.length||!contents.size)throw Error('Could not export all editable files.');
          return send(response,200,zipFiles(Object.fromEntries(contents)),'application/zip',{
            'Content-Disposition':'attachment; filename="project-source.zip"','Cache-Control':'no-store'
          });
        }
        if(action==='approvals'){
          await editor.describe(id);
          return reply(200,editor.approvals.list(id,jobs.thread(id,conversation)));
        }
        if(action==='conversation')return reply(200,await editor.assistant.history(id,conversation));
        if(['tools','executions','events','threads'].includes(action)){
          await editor.describe(id);
          if(action==='tools')return reply(200,tools.list());
          if(action==='threads')return reply(200,jobs.threads(id,{id:conversation,query:searchParams.get('query')??''}));
          if(action==='executions')return reply(200,jobs.list(id,conversation));
          return jobs.stream(id,searchParams.get('id'),request,response);
        }
        if(action==='vite-cache'){await editor.describe(id);return reply(200,{url:await vite.cached(id,searchParams.get('target')??undefined)});}
        if(!action)return reply(200,await editor.describe(id));
        if(action==='file')return reply(200,{contents:await editor.read(id,searchParams.get('path'))});
        if(action==='compare-snapshot')return reply(200,withDiff(await editor.snapshotChanges(id,searchParams.get('id'))));
        if(action==='compare-version')return reply(200,withDiff(editor.version(id,Number(searchParams.get('seq')))));
        if(action==='managed-preview')return send(response,200,await tools.preview(id,searchParams.get('token')),'text/html',{'Content-Security-Policy':previewPolicy});
        if(action==='preview'){
          return send(response,200,await editor.preview(id,searchParams.get('entry'),searchParams.get('visual')==='1'),'text/html',{'Content-Security-Policy':previewPolicy});
        }
      }
      if(method==='PUT'&&action==='file')return reply(200,await editor.save(id,await readBody(request)));
      if(method==='POST'){
        if(action==='approvals')return reply(200,await tools.prepare(id,await readBody(request,{limit:40000})));
        if(action==='tool')return reply(200,await tools.execute(id,await readBody(request,{limit:40000})));
        if(action==='threads'||action==='cancel'){
          await editor.describe(id);
          const data=await readBody(request,{limit:2048});
          return reply(200,action==='threads'?jobs.threads(id,data):jobs.cancel(id,data.id));
        }
        if(action==='reject-proposal')return reply(200,editor.rejectProposal(id,(await readBody(request)).proposal));
        if(action==='clear-chat'){
          await editor.describe(id);
          editor.assistant.clear(id,(await readBody(request)).conversation);
          return reply(200,{cleared:true});
        }
        const controller=new AbortController();
        response.once('close',()=>{if(!response.writableEnded)controller.abort();});
        if(action==='chat'){
          const body=await readBody(request,{limit:32000});
          const {mode,confirm,...args}=body;
          return reply(200,await tools.execute(id,{execution:randomUUID(),tool:mode==='ask'?'assistant.ask':'editor.propose_patch',mode,confirm,args}));
        }
        if(action==='vite-build'){
          const buildRequest=await readBody(request,{limit:1024});
          if(buildRequest.confirm!==true)throw Error('Explicitly approve building the imported project.');
          await editor.describe(id);
          try{
            const result=await vite.build(id,controller.signal,undefined,buildRequest.target);
            editor.assistant.record(id,'build','Isolated web preview build completed. Tests not run.');
            return reply(201,result);
          }catch(error){
            editor.assistant.record(id,'build',controller.signal.aborted?'Build cancelled.':'Build failed: '+sanitize(error.message));
            throw error;
          }
        }
        if(action==='compare-file'){
          const {path,contents}=await readBody(request);
          requireEditable(path);
          if(typeof contents!=='string'||Buffer.byteLength(contents)>1_500_000)throw Error('Choose a text file under 1.5 MB.');
          const before=await editor.readOptional(id,path);
          return reply(200,before===contents?[]:withDiff([{path,before,after:contents}]));
        }
        if(action==='visual'){
          const {source,operation}=await readBody(request);
          await editor.describe(id);
          return reply(200,operation?{contents:editVisual(source,operation)}:inspectVisual(source));
        }
        if(action==='propose'){
          const result=await editor.propose(id,await readBody(request));
          return reply(200,{...result,changes:withDiff(result.changes)});
        }
        const commands={format:'format',validate:'validate',undo:'undo',redo:'redo',snapshot:'createSnapshot',
          'restore-snapshot':'restore','apply-proposal':'applyProposal','save-as':'saveAs'};
        if(Object.hasOwn(commands,action))return reply(200,await editor[commands[action]](id,await readBody(request)));
      }
      return reply(404,{error:'Application editor endpoint not found.'});
    }catch(error){
      const failure=problem(error);
      if(action==='preview'&&method==='GET'){
        const message=failure.value.error.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
        return send(response,failure.status,'<!doctype html><meta charset="utf-8"><h1>Preview unavailable</h1><p>'+message+'</p>','text/html',{'Content-Security-Policy':previewPolicy});
      }
      return reply(failure.status,failure.value);
    }
  }
  return Object.assign(handle,{isBuilding:vite.isBuilding,shutdown:tools.shutdown});
}
