import {remoteRunner} from './quality/worker-client.mjs';
import { searchRoutes } from './src/services/workspace/search-routes.mjs';
import { createNotifications } from './src/services/workspace/notifications.mjs';
import { workspaceSettings } from './src/services/workspace/settings.mjs';
import { workspaceRoutes } from './src/services/workspace/routes.mjs';
import { studioDashboard } from './src/services/api/dashboard.mjs';
import { createCommand } from './platform/command.mjs';
import { createWorkflows } from './workflows/store.mjs';
import { targets } from './workflows/deploy.mjs';
import { createLibrary } from './library.mjs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { execute, normalize, promptNames, readPrompt, routing, stages, zipFiles, inspectRelease } from './engine.mjs';
import { renderPreview, updateTrackerStorage } from './prototype.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { auditMutations, sqliteAuditSink } from './platform/audit.mjs';
import { beginRequest, HttpProblem, localRequestProblem, isLoopback, requireRemoteSession, readJsonObject, requireSession, send, sendProblem, problem } from './platform/http.mjs';
import { releaseWorkflows } from './platform/workflows.mjs';
import { createSettings } from './settings/store.mjs';
import { settingsRoutes } from './settings/routes.mjs';
import { createSourceControl } from './source-control/github.mjs';
import { sourceControlRoutes } from './source-control/routes.mjs';
import { editorRoutes } from './editor/routes.mjs';
import { createOrchestration } from './orchestration/store.mjs';
import { orchestrationRoutes } from './orchestration/routes.mjs';
import {createMcp} from './mcp/router.mjs';
import { taskTools } from './orchestration/tools.mjs';
import { instrumentReleasePreview } from './quality/diagnostics.mjs';
import { createQuality } from './quality/store.mjs';
import { qualityRoutes } from './quality/routes.mjs';
import { dockerRunner } from './quality/docker.mjs';
import { createTechnicalStore } from './technical/store.mjs';
import { databaseService } from './technical/database.mjs';
import { technicalRoutes } from './technical/routes.mjs';
import { previewFullStack } from './fullstack/generator.mjs';

import { publicHost } from './platform/cloudflare.mjs';
const hostedDomain=publicHost(process.env);
const port=Number(process.env.PORT ?? 4173);
if(!Number.isInteger(port)||port<0||port>65535||process.env.PORT?.trim()==='')throw Error('Invalid PORT.');
if(!['0','1',undefined].includes(process.env.STUDIO_LOW_RESOURCE))throw Error('STUDIO_LOW_RESOURCE must be 0 or 1.');
const lowResource=process.env.STUDIO_LOW_RESOURCE==='1';
const dir=process.env.STUDIO_DATA_DIR?pathToFileURL(resolve(process.env.STUDIO_DATA_DIR)+sep):new URL('.studio-data/',import.meta.url);
const saved=new Map();
const active=new Map();
const assets={'/command.js':['command.js','text/javascript'],'/workflows.js':['workflows.js','text/javascript'],'/library.js':['library.js','text/javascript'],'/':['index.html','text/html'], '/styles.css':['styles.css','text/css'], '/app.js':['app.js','text/javascript'], '/settings.js':['settings.js','text/javascript'], '/workspace.js':['workspace.js','text/javascript'], '/github.js':['github.js','text/javascript'], '/git-diff.js':['git-diff.js','text/javascript'],'/appearance.js':['appearance.js','text/javascript'],'/application-editor.js':['application-editor.js','text/javascript'],'/orchestration.js':['orchestration.js','text/javascript'],'/quality.js':['quality.js','text/javascript'],'/technical.js':['technical.js','text/javascript']};
await mkdir(dir,{recursive:true,mode:0o700});
const settingsFile=fileURLToPath(new URL('settings.sqlite',dir));
const settings=createSettings(settingsFile,{notify});
const notificationsFile=fileURLToPath(new URL('notifications.sqlite',dir));
const notifications=createNotifications(notificationsFile,{
  getPreferences:()=>settings.workspaceGet('notifications'),
  writePreferences:value=>settings.workspacePut('notifications',value)
});
await chmod(notificationsFile,0o600);
function notify(event){
  try{notifications.record(event);}
  catch{console.error('Studio could not record a notification.');}
}
const profiles=workspaceSettings({get:settings.workspaceGet,put:settings.workspacePut});
await chmod(settingsFile,0o600);
const audit=sqliteAuditSink(settings);
const runAutomation=releaseWorkflows({findRun:id=>saved.get(id),checkRelease:inspectRelease,enforceWorkflow:settings.enforceWorkflow});
const mcp=createMcp(settings,()=>sourceControl,()=>orchestration.mcpAgents(),{
  hosted:Boolean(hostedDomain?.endsWith('.prisma.build')),counts:id=>library.counts(id),
  local:!hostedDomain&&process.env.STUDIO_CONTAINER!=='1'&&isLoopback(process.env.STUDIO_BIND??'127.0.0.1')
});
const settingsApi=settingsRoutes(settings,send,readJsonObject,{runAutomation,mcp,mcpActivity:()=>orchestration.mcpActivity()});
const sourceControl=await createSourceControl({dir:fileURLToPath(dir),buildFiles:id=>{const run=saved.get(id);return run?.status==='completed'?run.files:null;},settings,runInfo:id=>saved.get(id),notify});
const workspaceApi=workspaceRoutes({authorized:settingsApi.authorized,notifications,profiles,settings,sourceControl});
const editorApi=editorRoutes(sourceControl,{orchestration:()=>orchestration,quality:()=>quality,memory:(scope,documents)=>library.action({action:'preview',scope,documents,budget:8000}),authorized:settingsApi.authorized,send,readBody:readJsonObject});
const githubApi=sourceControlRoutes(sourceControl,{authorized:settingsApi.authorized,send,readBody:readJsonObject});
for(const name of (await readdir(dir)).filter(name=>/^[\da-f-]{36}\.json$/.test(name))) {
  try {
    const run=JSON.parse(await readFile(new URL(name,dir),'utf8'));
    if(name!==run.id+'.json'||typeof run.createdAt!=='string'||!Number.isFinite(Date.parse(run.createdAt))){
      throw new Error('Invalid run identifier or creation time.');
    }
    if(run.status==='running'){
      run.status='interrupted';run.events.push({time:new Date().toISOString(),text:'The studio restarted during this run.'});
      // Keep the recovered run visible even if the disk is temporarily unwritable.
      try{await writeSnapshot(run.id,run);}
      catch(error){console.error('Could not save interrupted run',name,error.message);}
      notify({type:'SYSTEM_INFORMATION',key:run.id,resource:'build',resourceId:run.id});
    }
    if(run.spec?.kind==='tracker' && run.files) run.files=updateTrackerStorage(run.files,run.id);
    saved.set(run.id,run);
  } catch(error) { console.error('Could not read run',name,error.message); }
}

function persist(run) {
  const {request,attachments,files,...metadata}=run;
  const snapshot={...metadata,...(run.status==='completed'?{files}:{})};
  return writeSnapshot(run.id,snapshot);
}
function writeSnapshot(id,snapshot){
  const temp=new URL(id+'.tmp',dir);
  return writeFile(temp,JSON.stringify(snapshot),{mode:0o600}).then(()=>rename(temp,new URL(id+'.json',dir)));
}
function publicRun(run,detail=false) {
  const {request,repository,attachments,files,...data}=run;
  if(!detail) {
    const {events,spec,completed,...summary}=data;
    return summary;
  }
  return {...data,hasFiles:run.status==='completed' && Boolean(files)};
}

async function startBuild(details,parentSignal){
  parentSignal?.throwIfAborted();
  if(active.size>=(lowResource?1:3))throw new HttpProblem(429,'build_queue_full','The active build limit was reached.');
  const run={...details,id:randomUUID(),title:'New build',createdAt:new Date().toISOString(),status:'running',completed:[],events:[],tokens:0};
  const controller=new AbortController();
  const signal=parentSignal?AbortSignal.any([parentSignal,controller.signal]):controller.signal;
  active.set(run.id,controller);
  try{await persist(run);}
  catch(error){active.delete(run.id);throw error;}
  saved.set(run.id,run);
  const completion=execute(run,signal,settings,{lowResource}).then(()=>{
    if(run.status==='failed')recordQuality({source:'build',execution:run.id,message:run.events.at(-1)?.text??'Application build failed.',
      stack:run.events.slice(-8).map(event=>event.text).join('\n')});
    return persist(run).then(()=>{
      if(['completed','failed'].includes(run.status))notify({type:run.status==='completed'?'BUILD_COMPLETED':'BUILD_FAILED',
        key:run.id,resource:'build',resourceId:run.id});
    });
  }).finally(()=>active.delete(run.id));
  completion.catch(error=>console.error('Run persistence failed',error.message));
  return {run,completion};
}

const qualityFile=fileURLToPath(new URL('quality.sqlite',dir));
const runner=process.env.STUDIO_WORKER_SOCKET?remoteRunner(process.env.STUDIO_WORKER_SOCKET):dockerRunner();
const quality=createQuality(qualityFile,{sourceControl,runner,findRelease:id=>saved.get(id),runAutomation,models:settings.choices,notify});
await chmod(qualityFile,0o600);
function recordQuality(event){
  try{quality.record(event);}
  catch{console.error('Studio could not record a diagnostic event.');}
}
const completedReleases=()=>[...saved.values()].filter(run=>run.status==='completed').sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  .slice(0,100).map(({id,title})=>({id,title}));
function projectBusy(project){
  return active.has(project.run)||editorApi.isBuilding(project.id)||quality.hasActiveProject(project.id)||
    orchestration.activity(project.id,project.run).some(job=>['QUEUED','RUNNING','WAITING_APPROVAL'].includes(job.status))||
    workflows.activity(project.id,project.run).some(job=>['running','waiting'].includes(job.status));
}
const qualityApi=qualityRoutes(quality,{authorized:settingsApi.authorized,releases:completedReleases,
  openRelease:id=>sourceControl.editor.openRun(id,sourceControl.openRunProject)
});

const libraryFile=fileURLToPath(new URL('library.sqlite',dir));
const library=createLibrary(libraryFile,{settings,projects:()=>sourceControl.status().projects.map(({id,name})=>({id,name})),
  agents:()=>orchestration.overview().agents});
await chmod(libraryFile,0o600);
const orchestrationFile=fileURLToPath(new URL('agents.sqlite',dir));
const orchestration=createOrchestration(orchestrationFile,{concurrency:lowResource?2:4,pin:library.pin,models:settings.choices,onFailure:recordQuality,notify,runners:taskTools({
  mcp,library,settings,sourceControl,runAutomation,build:async({brief,buildType},signal)=>{
    settings.enforceWorkflow('generate');
    const {run,completion}=await startBuild(normalize({brief,buildType,mode:'fast',route:'local'},settings),signal);
    await completion;
    return run;
  }
})});
await chmod(orchestrationFile,0o600);
const orchestrationApi=orchestrationRoutes(orchestration,{authorized:settingsApi.authorized,
  projects:()=>sourceControl.status().projects.map(({id,name,remote})=>({id,name,repository:remote?.fullName??null})),
  releases:completedReleases
});

const technicalFile=fileURLToPath(new URL('technical.sqlite',dir));
const technicalStore=createTechnicalStore(technicalFile);
await chmod(technicalFile,0o600);
const technicalDatabase=await databaseService(technicalStore,fileURLToPath(new URL('databases/',dir)));
const technicalApi=technicalRoutes({authorized:settingsApi.authorized,store:technicalStore,database:technicalDatabase,sourceControl,settings,
  port:()=>server.address().port,getRelease:id=>saved.get(id),releases:completedReleases});

const workflowFile=fileURLToPath(new URL('workflows.sqlite',dir));
const workflows=createWorkflows(workflowFile,{settings,sourceControl,orchestration,library,releases:completedReleases,
  findRelease:id=>saved.get(id),checkRelease:runAutomation,notify,adapters:await targets()});
await chmod(workflowFile,0o600);

const commandFile=fileURLToPath(new URL('command.sqlite',dir));
const command=createCommand(commandFile,{settings,sourceControl,quality,orchestration,workflows,library,findRelease:id=>saved.get(id),runAutomation,notify});
await chmod(commandFile,0o600);

const studioModules=new Set([
  'app/AppShell.js','app/AppRouter.js','app/AppProviders.js',
  'services/api/request.js','services/api/search.js','services/auth/localSession.js','services/persistence/browserStorage.js',
  'components/ui/elements.js','components/dashboard/Dashboard.js','components/settings/destinations.js',
  'components/navigation/CommandPalette.js','components/navigation/commands.js','components/workspace/StatusBar.js',
  'features/projects/projects.js','features/github/repositories.js','features/agents/agents.js',
  'features/models/usage.js','features/runtime/runtime.js','features/diagnostics/health.js',
  'features/workspace/profiles.js','features/workspace/WorkspaceProfiles.js','features/notifications/catalog.js',
  'features/notifications/NotificationCenter.js','features/onboarding/SetupWizard.js',
  'styles/tokens/index.css','styles/themes/studio.css','styles/globals/studio.css'
]);
const dashboard=studioDashboard({sourceControl,settings,orchestration,workflows,command,
  searchReleases:()=>[...saved.values()].filter(run=>run.status==='completed'&&run.files)
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
    .map(({id,title,files})=>({id,title,paths:Object.keys(files)})),
  runs:()=>[...saved.values()]
  .sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  .map(({id,title,status,buildType,createdAt,finishedAt})=>({id,title,status,buildType,createdAt,finished:finishedAt}))});
let dashboardRequests=0;
async function boundedDashboard(operation){
  if(dashboardRequests>=4)throw new HttpProblem(429,'studio_busy','Wait for the current workspace request to finish.');
  dashboardRequests++;
  try{return await operation();}finally{dashboardRequests--;}
}
const searchApi=searchRoutes({authorized:settingsApi.authorized,search:dashboard.search,bounded:boundedDashboard});
const appPolicy={'Content-Security-Policy':"default-src 'self'; style-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com; frame-src 'self' about:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"};

const server=http.createServer(async(req,res)=>{
  command.observe(req,res);
  const requestId=beginRequest(res);
  const rejected=localRequestProblem(req,hostedDomain);
  if(rejected)return sendProblem(res,rejected);
  let context={};
  try {
    const url=new URL(req.url,'http://localhost');
    const path=url.pathname;
    if(req.method==='GET'&&path==='/favicon.ico'){res.writeHead(204);return res.end();}
    requireRemoteSession(req,path,settingsApi.authorized);
    let auditAction='';
    auditMutations(req,res,{requestId,pathname:path,append:audit},()=>auditAction);
    const project=/^\/api\/(?:editor|github|quality|technical)\/projects\/([a-f0-9-]{36})(?:\/|$)/.exec(path)?.[1];
    const execution=/^\/api\/(?:runs|orchestration\/runs|quality\/runs)\/([a-f0-9-]{36})(?:\/|$)/.exec(path)?.[1];
    context={project,execution,request:requestId};
    const namespace=/^\/api\/(settings|github|editor|orchestration|quality|technical|runs|config|prompts)(?:\/|$)/.exec(path)?.[1];
    if(namespace)res.once('finish',()=>{
      if(res.statusCode>=400&&res.statusCode!==401){
        recordQuality({source:'api',...context,message:req.method+' /api/'+namespace+' returned HTTP '+res.statusCode+'.'});
      }
    });
    if(/^\/api\/(?:notifications|workspace)(?:\/|$)/.test(path))return await workspaceApi(req,res,url);
    if(req.method==='GET'&&path==='/api/studio/runtime')return send(res,200,{status:'ok',builds:active.size});
    if(req.method==='GET'&&(path==='/api/studio/search'||/^\/api\/search(?:\/|$)/.test(path)))return await searchApi(req,res,url);
    if(path==='/api/projects'||path==='/api/projects/trash'||/^\/api\/projects\/[a-f0-9-]{36}(?:\/(?:restore|permanent))?$/.test(path)){
      requireSession(req,settingsApi.authorized,'Open Settings to unlock project management.');
      if(req.method==='GET'&&(path==='/api/projects'||path==='/api/projects/trash')){
        const trashed=path.endsWith('/trash');
        const projects=sourceControl.projectCatalog().filter(project=>Boolean(project.deletedAt)===trashed);
        return send(res,200,projects);
      }
      const [id,operation]=path.slice('/api/projects/'.length).split('/');
      const action=operation==='restore'&&req.method==='POST'?'restore':
        req.method==='DELETE'&&(operation==='permanent'||!operation)?operation??'trash':null;
      if(action&&id)return send(res,200,await sourceControl.manageProject(id,{...await readJsonObject(req,{limit:4000}),action},{busy:projectBusy,purgeMcp:orchestration.purgeMcp}));
    }
    if(path.startsWith('/api/studio/')){
      requireSession(req,settingsApi.authorized,'Open Settings to unlock the Studio workspace.');
      if(req.method==='GET'&&path==='/api/studio/dashboard'){
        const requested=Number(url.searchParams.get('days'));
        return send(res,200,await boundedDashboard(()=>dashboard.overview([1,7,30,90].includes(requested)?requested:7)));
      }
      const project=/^\/api\/studio\/project\/([a-f0-9-]{36})$/.exec(path);
      if(project&&req.method==='GET')return send(res,200,await boundedDashboard(()=>dashboard.detail(project[1])));
      if(project&&req.method==='POST')return send(res,200,await sourceControl.manageProject(project[1],await readJsonObject(req,{limit:4000}),{busy:projectBusy}));
    }
    if(path==='/api/command'&&req.method==='POST'){
      requireSession(req,settingsApi.authorized,'Sign in through Settings to open Command Center.');
      const body=await readJsonObject(req,{limit:4096});
      auditAction=body.action;
      return send(res,200,await command.action(body));
    }
    if(path==='/api/workflows'&&req.method==='POST'){
      requireSession(req,settingsApi.authorized,'Open Settings for a local session.');
      const body=await readJsonObject(req,{limit:180000});
      auditAction=body.action;
      return send(res,200,await workflows.action(body));
    }
    if(path==='/api/library'&&req.method==='POST'){
      requireSession(req,settingsApi.authorized,'Open Settings for a local session.');
      const body=await readJsonObject(req,{limit:180000});
      auditAction=body.action;
      return send(res,200,await library.action(body));
    }
    if(path==='/api/technical'||path.startsWith('/api/technical/'))return await technicalApi(req,res,url);
    if(path==='/api/quality'||path.startsWith('/api/quality/'))return await qualityApi(req,res,url);
    if(path==='/api/orchestration'||path.startsWith('/api/orchestration/'))return await orchestrationApi(req,res,url);
    if(path.startsWith('/api/editor/')) return await editorApi(req,res,url);
    if(path==='/api/github'||path.startsWith('/api/github/')) return await githubApi(req,res,url);
    if(path==='/api/settings'||path.startsWith('/api/settings/')) return await settingsApi.handle(req,res,url);
    if(req.method==='GET' && path==='/settings') return send(res,302,'','text/plain',{Location:'/#settings'});
    const asset=assets[path];
    if(req.method==='GET'&&path.startsWith('/src/')&&studioModules.has(path.slice(5))){
      return send(res,200,await readFile(new URL('.'+path,import.meta.url)),path.endsWith('.css')?'text/css':'text/javascript',appPolicy);
    }
    if(req.method==='GET' && asset) return send(res,200,await readFile(new URL('public/'+asset[0],import.meta.url)),asset[1],appPolicy);
    if(req.method==='GET'&&path==='/api/ready'){
      const ready=process.env.STUDIO_WORKER_SOCKET?(await runner.status().catch(()=>({available:false}))).available:true;
      return send(res,ready?200:503,{ready});
    }
    if(req.method==='GET' && path==='/api/health') return send(res,200,{status:'ok',runtime:'Agentic Studio',...(hostedDomain?{publicHost:hostedDomain}:{}),port:server.address()?.port??port});
    if(req.method==='GET' && path==='/api/config') return send(res,200,{startLocalSession:!process.env.STUDIO_SETTINGS_PASSWORD&&!settingsApi.authorized(req),routing:routing(settings),defaultRoute:settings.profile().defaultModel,general:settings.general(),stages,prompts:promptNames});
    if(process.env.STUDIO_SETTINGS_PASSWORD&&(path==='/api/runs'||path.startsWith('/api/runs/'))){
      requireSession(req,settingsApi.authorized,'Unlock Settings to access builds.');
    }
    if(req.method==='GET' && path==='/api/runs') return send(res,200,[...saved.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(run=>publicRun(run)));
    if(req.method==='GET' && path.startsWith('/api/prompts/')) {
      const name=path.split('/').at(-1);
      if(promptNames.includes(name)) return send(res,200,{name,content:await readPrompt(name)});
    }
    if(req.method==='POST' && path==='/api/runs') {
      settings.enforceWorkflow('generate');
      const details=normalize(await readJsonObject(req),settings);
      if(details.route==='agent'||details.route.startsWith('model:'))requireSession(req,settingsApi.authorized,'Open Settings to authorize configured model requests.');
      const {run}=await startBuild(details);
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
        if(action==='preview') return send(res,200,instrumentReleasePreview(run.buildType==='full-stack'?previewFullStack(run.files):renderPreview(run.files)),'text/html',{'Content-Security-Policy':"sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"});
        if(action==='zip') return send(res,200,zipFiles(run.files),'application/zip',{'Content-Disposition':'attachment; filename="agentic-build.zip"'});
      }
    }
    return send(res,404,{error:'Page not found.'});
  } catch(error) {
    const failure=problem(error);
    if(failure.status>=500)recordQuality({source:'backend',...context,message:failure.value.error});
    if(!res.headersSent && !res.destroyed) sendProblem(res,error);
  }
});
const containerMode=process.env.STUDIO_CONTAINER==='1';
const bind=process.env.STUDIO_BIND??(containerMode?'0.0.0.0':'127.0.0.1');
if((containerMode||!isLoopback(bind))&&!process.env.STUDIO_SETTINGS_PASSWORD?.trim())
  throw Error('Set STUDIO_SETTINGS_PASSWORD before listening outside loopback.');
for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>{
  server.close();
  void mcp.close();
  sourceControl.editor.assistant.jobs.shutdown();
  void editorApi.shutdown();
  for(const controller of active.values())controller.abort();
  quality.close();
});
server.listen(port,bind,()=>console.log('Agentic Studio running at http://127.0.0.1:'+server.address().port));
