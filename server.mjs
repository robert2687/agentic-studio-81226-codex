import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { execute, normalize, promptNames, readPrompt, routing, stages, zipFiles } from './engine.mjs';
import { renderPreview, updateTrackerStorage } from './prototype.mjs';
import { previewFullStack } from './fullstack/generator.mjs';

const port=Number(process.env.PORT ?? 4173);
const dir=new URL('.studio-data/',import.meta.url);
const saved=new Map();
const active=new Map();
const assets={'/':['index.html','text/html'], '/styles.css':['styles.css','text/css'], '/app.js':['app.js','text/javascript']};
await mkdir(dir,{recursive:true});
for(const name of (await readdir(dir)).filter(name=>/^[\da-f-]{36}\.json$/.test(name))) {
  try {
    const run=JSON.parse(await readFile(new URL(name,dir),'utf8'));
    if(run.status==='running'){run.status='interrupted';run.events.push({time:new Date().toISOString(),text:'The studio restarted during this run.'});}
    if(run.spec?.kind==='tracker' && run.files) run.files=updateTrackerStorage(run.files,run.id);
    saved.set(run.id,run);
  } catch(error) { console.error('Could not read run',name,error.message); }
}

function persist(run) {
  const {request,attachments,files,...metadata}=run;
  const snapshot={...metadata,...(run.status==='completed'?{files}:{})};
  const temp=new URL(run.id+'.tmp',dir);
  return writeFile(temp,JSON.stringify(snapshot),{mode:0o600}).then(()=>rename(temp,new URL(run.id+'.json',dir)));
}
function send(res,status,value,type='application/json',headers={}) {
  res.writeHead(status,{'Content-Type':type+(type.startsWith('application/zip')?'':'; charset=utf-8'),'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers});
  res.end(type==='application/json'?JSON.stringify(value):value);
}
async function body(req) {
  const chunks=[];
  let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>17_000_000) throw Error('Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function publicRun(run,detail=false) {
  const {request,repository,attachments,files,...data}=run;
  if(!detail) {
    const {events,spec,completed,...summary}=data;
    return summary;
  }
  return {...data,hasFiles:run.status==='completed' && Boolean(files)};
}

http.createServer(async(req,res)=>{
  const host=req.headers.host ?? '';
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return send(res,403,{error:'Use the local studio URL.'});
  if(req.method!=='GET' && (req.headers.origin && req.headers.origin!=='http://'+host || req.headers['sec-fetch-site']==='cross-site')) return send(res,403,{error:'Open the local studio to modify runs.'});
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    const asset=assets[path];
    if(req.method==='GET' && asset) return send(res,200,await readFile(new URL('public/'+asset[0],import.meta.url)),asset[1],{'Content-Security-Policy':"default-src 'self'; style-src 'self'; img-src 'self' data:; frame-src 'self' about:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
    if(req.method==='GET' && path==='/api/config') return send(res,200,{routing:routing(),stages,prompts:promptNames});
    if(req.method==='GET' && path==='/api/runs') return send(res,200,[...saved.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(run=>publicRun(run)));
    if(req.method==='GET' && path.startsWith('/api/prompts/')) {
      const name=path.split('/').at(-1);
      if(promptNames.includes(name)) return send(res,200,{name,content:await readPrompt(name)});
    }
    if(req.method==='POST' && path==='/api/runs') {
      const details=normalize(await body(req));
      if(active.size>=3) return send(res,429,{error:'Three runs are already in progress.'});
      const run={...details,id:randomUUID(),title:'New build',createdAt:new Date().toISOString(),status:'running',completed:[],events:[],tokens:0};
      const controller=new AbortController();
      active.set(run.id,controller);
      try { await persist(run); } catch(error) { active.delete(run.id); throw error; }
      saved.set(run.id,run);
      execute(run,controller.signal).then(()=>persist(run)).catch(error=>console.error('Run persistence failed',error.message)).finally(()=>active.delete(run.id));
      return send(res,202,publicRun(run,true));
    }
    const match=/^\/api\/runs\/([\da-f-]{36})(?:\/(cancel|files|preview|zip))?$/.exec(path);
    if(match) {
      const run=saved.get(match[1]);
      if(!run) return send(res,404,{error:'Run not found.'});
      const action=match[2];
      if(req.method==='POST' && action==='cancel') {
        if(run.status!=='running') return send(res,409,{error:'The run has already stopped.'});
        active.get(run.id)?.abort();
        return send(res,202,{cancelled:true});
      }
      if(req.method==='GET') {
        if(!action) return send(res,200,publicRun(run,true));
        if(run.status!=='completed' || !run.files) return send(res,409,{error:'Release files are unavailable.'});
        if(action==='files') return send(res,200,run.files);
        if(action==='preview') return send(res,200,run.buildType==='full-stack'?previewFullStack(run.files):renderPreview(run.files),'text/html',{'Content-Security-Policy':"sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"});
        if(action==='zip') return send(res,200,zipFiles(run.files),'application/zip',{'Content-Disposition':'attachment; filename="agentic-build.zip"'});
      }
    }
    return send(res,404,{error:'Page not found.'});
  } catch(error) {
    if(!res.headersSent && !res.destroyed) send(res,400,{error:error.message});
  }
}).listen(port,'127.0.0.1',()=>console.log('Agentic Studio running at http://127.0.0.1:'+port));
