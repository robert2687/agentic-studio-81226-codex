import { element as node,projectDialog,downloadText } from '/src/components/ui/elements.js';
import { filterProjects,updateProject } from '/src/features/projects/projects.js';
import { createProfileController, mountWorkspaceMenu, workspaceProfilesPanel } from '/src/features/workspace/WorkspaceProfiles.js';
import { mountNotificationCenter, notificationPreferencesPanel } from '/src/features/notifications/NotificationCenter.js';
import { mountSetupWizard } from '/src/features/onboarding/SetupWizard.js';
import { mountAppShell } from '/src/app/AppShell.js';
import { storage,withLocalSession } from '/src/app/AppProviders.js';
import { primarySection, projectId as runIdPattern, resolveRoute, routeNames as names } from '/src/app/AppRouter.js';

import { enhanceEditor, initAppearance } from './appearance.js';

import { mountWorkspace } from './workspace.js';
import { mountSourceControl, openCloneDialog } from './github.js';

const paths={
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-2 7.5-2 9h16c0-1.5-2-2-2-9m-8 12a2 2 0 0 0 4 0"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 10a3 3 0 1 1 4 2.8c-.7.4-1 1-1 1.7m0 2.5h.01"/>',
  arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  home:'<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm6 11v-7h6v7"/>',
  projects:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M8 12v4m4-4v6m4-6v3"/>',
  'panel-close':'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  'panel-open':'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m4-11 3 3-3 3"/>',
  terminal:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="var(--sidebar)"/><circle cx="15" cy="17" r="3" fill="var(--sidebar)"/>',
  code:'<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  spark:'<path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/>',
  clip:'<path d="m9 15 7-7a2 2 0 0 1 3 3l-9 9a4 4 0 0 1-6-6l9-9a5 5 0 0 1 7 7l-8 8"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-4 4 3 4-6 5 6"/>',
  git:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10m0-4h5a7 7 0 0 0 7-4"/>',
  cpu:'<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  play:'<path d="m8 5 11 7-11 7Z"/>',
  flow:'<rect x="8" y="2" width="8" height="6" rx="1"/><rect x="2" y="16" width="7" height="6" rx="1"/><rect x="15" y="16" width="7" height="6" rx="1"/><path d="M12 8v4m-6 4v-4h12v4"/>',
  workflow:'<rect x="3" y="3" width="7" height="6" rx="1.25"/><rect x="14" y="15" width="7" height="6" rx="1.25"/><path d="M10 6h5a2.5 2.5 0 0 1 0 5H8a2.5 2.5 0 0 0 0 5h4m-2-2 2 2-2 2"/>',
  templates:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18m-12 0v12"/>',
  'prompt-library':'<path d="M5 19V5a2 2 0 0 1 2-2h12v18H7a2 2 0 0 1 0-4h12M9 7h6m-6 4h6"/>',
  'technical-studio':'<path d="M3 20V4l16 16H3Zm4-4v-5l5 5H7Zm0-7 2-2m2 6 2-2m2 6 2-2"/>',
  'project-memory':'<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  'active-session':'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/>',
  extensions:'<path d="M3 8h5V5.5a2.5 2.5 0 0 1 5 0V8h5v5h2.5a2.5 2.5 0 0 1 0 5H18v3H3v-5h2.5a2.5 2.5 0 0 0 0-5H3V8Z"/>',
  'command-center':'<path d="M4 17a9 9 0 1 1 16 0M3 20h18m-9-5 4-5M6 13h1m5-7v1m6 6h1"/><circle cx="12" cy="15" r="1"/>',
  testing:'<path d="M9 3h6m-5 0v6l-6 9a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-6-9V3M8 14h8m-6 3 1 1 3-2"/>',
  deployment:'<path d="M6 19a4 4 0 0 1-.4-8 6 6 0 0 1 11.6-1.7A4.9 4.9 0 0 1 18 19h-1m-5 2v-8m-3 3 3-3 3 3"/>',
  environments:'<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01m5-9h5m-5 9h5"/>',
  draft:'<path d="M3 20h18M5 15l11-11 3 3L8 18H5Zm8-8 3 3"/>',
  shield:'<path d="m12 2 8 4v6c0 5-3 8-8 10-5-2-8-5-8-10V6Zm-4 10 3 3 5-6"/>',
  activity:'<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  box:'<path d="m12 2 9 5v10l-9 5-9-5V7Zm-9 5 9 5 9-5m-9 5v10M7 5l10 5"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2"/>',
  eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  link:'<path d="M10 13a4 4 0 0 0 6 1l4-4a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6-1l-4 4a4 4 0 0 0 6 6l2-2"/>',
  check:'<path d="m5 12 4 4 10-10"/>'
};
const $=id=>document.getElementById(id);
function icon(name){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[name]+'</svg>';}
function paintIcons(root=document){
  root.querySelectorAll('[data-icon]').forEach(element=>{
    if(paths[element.dataset.icon]&&!element.firstElementChild)element.innerHTML=icon(element.dataset.icon);
  });
}
paintIcons();
document.querySelector('.studio-skip').onclick=event=>{event.preventDefault();$('studio-main').focus();};
let activeProject;
const interfaceMode=$('interface-mode');
interfaceMode.value=storage.read('studio-interface')==='advanced'?'advanced':'simple';
function applyInterface(){
  document.body.dataset.interface=interfaceMode.value;
}
applyInterface();
interfaceMode.onchange=()=>{
  storage.write('studio-interface',interfaceMode.value);
  applyInterface();
};
$('panel-toggle').onclick=event=>{
  const open=document.body.classList.toggle('show-panels');
  event.currentTarget.setAttribute('aria-expanded',String(open));
  event.currentTarget.textContent=open?'Hide panels':'Panels';
};
// Respect each modal's existing cancellation guards, including in-progress clones.
document.addEventListener('beforetoggle',event=>{
  const dialog=event.target;
  if(!(dialog instanceof HTMLDialogElement)||event.newState!=='open'||dialog.querySelector('#close,.window-close'))return;
  const close=node('button','×','workspace-control window-close');
  close.type='button';
  close.setAttribute('aria-label','Close window');
  close.title='Close window';
  close.onclick=()=>{
    if(dialog.requestClose)dialog.requestClose();
    else if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
  };
  dialog.prepend(close);
},true);
const navButtons=[...document.querySelectorAll('.nav')];
for(const button of navButtons) button.setAttribute('aria-label',button.textContent.trim());
initAppearance(storage);
const workspace=mountWorkspace({storage,onOpenSettings:()=>navigate('settings'),onOpenProjects:()=>navigate('history')});
workspace.onNavigateHome(()=>navigate('studio'));
let applicationEditor;
const profiles=createProfileController(workspace,{captureEditor:()=>applicationEditor?.captureProfile(),restoreEditor:async layout=>(await loadEditor()).restoreProfile(layout)});
function workspaceCommand(route){
  if(route==='clone')openRepositoryClone();
  else if(route==='source'||route.startsWith('source/'))openSourceControl(route.split('/')[1]||activeProject);
  else if(route==='notifications')notificationCenter.open();
  else if(route==='setup')setupWizard.open();
  else if(route.startsWith('profile/'))profiles.activate(route.slice(8)).then(()=>{
    $('workspace-profile-status').textContent=$('workspace-profile-label').textContent+' profile applied.';
  }).catch(error=>modalError(error));
  else navigate(route);
}
const shell=mountAppShell({run:workspaceCommand,profiles,icons:paintIcons});
const setupWizard=mountSetupWizard({run:workspaceCommand,profiles,refreshModels:async()=>{
  config=await get('config');route=null;storage.write('agentic-route','');syncModelChoices();
}});
const notificationCenter=mountNotificationCenter({run:workspaceCommand,icons:paintIcons});
mountWorkspaceMenu(profiles);
$('workspace-setup').onclick=()=>{
  $('workspace-setup').closest('details').open=false;
  setupWizard.open();
};
$('status-git').onclick=()=>openSourceControl(activeProject);
document.addEventListener('studio:session',()=>profiles.initialize().catch(()=>{}));



let config,run,poll,attachments=[];
let route=storage.read('agentic-route')||null;
let settingsPanel,sourceControlPanel;
function automaticTarget(){
  const auto=config?.routing.auto;
  return attachments.some(file=>file.type.startsWith('image/'))?auto?.imageTarget:auto?.target;
}
function modelLabel(model){
  return model.provider&&!model.name.toLowerCase().includes(model.provider.split(' ')[0].toLowerCase())?model.name+' · '+model.provider:model.name;
}
function syncModelChoices(){
  const requestedDefault=config.defaultRoute&&!['local','agent'].includes(config.defaultRoute)?'model:'+config.defaultRoute:config.defaultRoute;
  const selected=route??(config.routing.auto&&requestedDefault?.startsWith('model:')?'auto':requestedDefault);
  const field=$('model-route');
  field.replaceChildren(...Object.entries(config.routing).map(([id,model])=>{
    const option=node('option',id==='auto'?'Auto · '+(automaticTarget()?modelLabel(config.routing[automaticTarget()]):'Image model required'):modelLabel(model));option.value=id;return option;
  }));
  field.value=Object.hasOwn(config.routing,selected)?selected:'local';
  shell.status.model(field.selectedOptions[0]?.textContent);
}
$('model-route').onchange=()=>{
  route=$('model-route').value;
  storage.write('agentic-route',route);
  shell.status.model($('model-route').selectedOptions[0]?.textContent);
};
const modes={professional:'Professional',fast:'Fast',premium:'Premium',plan:'Planning only'};
const statusText={running:'In progress',completed:'Released',planned:'Plan ready',failed:'Failed',cancelled:'Cancelled',interrupted:'Interrupted'};
const get=(path,options)=>fetch('/api/'+path,options).then(async response=>{
  const text=await response.text();
  let data={};
  try{data=text?JSON.parse(text):{};}
  catch{
    if(response.ok) throw Error('The server returned an invalid response.');
    throw Error(text.trim() || `Request failed (${response.status}).`);
  }
  if(!response.ok) throw Object.assign(Error(data.error ?? 'Request failed.'),{status:response.status});
  return data;
}).catch(error=>{
  if(error instanceof TypeError) throw Error('Could not reach the local runtime. Check that Agentic Studio is running.');
  throw error;
});
const api=(path,data)=>get(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function showError(message=''){
  $('form-error').textContent=message;
  $('form-error').hidden=!message;
}
function showRunFeedback(message=''){
  $('run-feedback').textContent=message;
  $('run-feedback').hidden=!message;
}
function showDialog(title){
  $('dialog-title').textContent=title;
  $('dialog-body').replaceChildren();
  if(!$('dialog').open) $('dialog').showModal();
  return $('dialog-body');
}
function modalError(error){showDialog('Request failed').append(node('p',error.message));}
$('close').onclick=()=>$('dialog').close();
$('dialog').addEventListener('close',()=>$('dialog-body').replaceChildren());

function stageRows(){
  $('stages').replaceChildren(...config.stages.map(([id,title,roles,glyph])=>{
    const row=node('li',undefined,'stage');
    const state=run?.completed.includes(id)?'done':run?.stage===id && ['running','failed','cancelled','interrupted'].includes(run.status)?run.status:'waiting';
    row.dataset.state=state;
    const badge=node('span',undefined,'stage-icon');
    badge.innerHTML=icon(state==='done'?'check':glyph);
    badge.style.display='grid';
    badge.style.placeItems='center';
    const details=node('div');
    const friendly={orchestrate:'Understanding your request',plan:'Planning & design',implement:'Building',build:'Compiling',qa:'Testing',optimize:'Optimizing',release:state==='done'?'Ready':'Preparing release'};
    details.append(node('strong',title,'stage-detail'),node('strong',friendly[id]??title,'stage-simple'),node('p',roles));
    row.append(badge,details,node('span',({
      done:'Passed',running:'Running',failed:'Failed',cancelled:'Cancelled',interrupted:'Interrupted',waiting:run?.status==='planned'?'Skipped':'Waiting'
    })[state],'stage-state'));
    return row;
  }));
}
let reportedBuildStatus;
function screen(){
  if(run?.status!==reportedBuildStatus){reportedBuildStatus=run?.status;shell.status.jobs();}
  if(!config) return;
  stageRows();
  const running=run?.status==='running';
  const progress=$('brief-progress');
  const failed=['failed','interrupted'].includes(run?.status);
  const message=running||failed?(run.events?.at(-1)?.text||statusText[run.status]):'';
  if(progress.textContent!==message)progress.textContent=message;
  progress.hidden=!message;
  progress.classList.toggle('error',failed);
  $('start').hidden=running;
  $('cancel').hidden=!running;
  $('run-status').textContent=statusText[run?.status] ?? 'Ready';
  $('run-status').dataset.status=run?.status??'ready';
  const fixing=running&&run.events?.some(event=>event.text.startsWith('Validation failed. Repair '))&&['qa','build'].includes(run.stage);
  $('pipeline-caption').textContent=fixing?'Fixing issues and retesting':run?.title??'Follow the engineering stages of your run.';
  $('run-id').textContent=run?'Run '+run.id.slice(0,8):'No active run';
  $('copy-run').hidden=!run;
  const total=run?.mode==='plan'?2:config.stages.length;
  $('metric-stages').replaceChildren(document.createTextNode(String(run?.completed.length??0)+' '),node('small','/ '+total));
  $('metric-mode').textContent=modes[run?.mode??$('mode').value];
  const fullStack=(run?(run.buildType??'prototype'):$('build-type').value)==='full-stack';
  $('metric-runtime').textContent=fullStack?'Node.js + SQLite':'Static sandbox';
  $('metric-tokens').textContent=(run?.tokens??0).toLocaleString();
  const hasFiles=Boolean(run?.hasFiles);
  for(const name of ['preview','source','archive','release','edit-application']) $(name).disabled=!hasFiles;
  $('delivery-state').textContent=hasFiles?(fullStack?'Runnable project ready':'Static prototype ready'):run?.status==='planned'?'View the generated plan':'Available after validation';
  if(run?.status==='planned') $('source').disabled=false;
  syncDocuments();
  const log=$('events');
  const logKey=run?.id+':'+(run?.events.length??0);
  if(log.dataset.key!==logKey){
    log.dataset.key=logKey;
    if(run?.events.length){
      log.replaceChildren(...run.events.map(event=>{
        const entry=node('div',undefined,'event');
        const time=node('time',new Date(event.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}));
        time.dateTime=event.time;
        entry.append(time,node('span',event.text));
        return entry;
      }));
      log.scrollTop=log.scrollHeight;
    }else{
      const empty=node('div',undefined,'empty-log');
      const mark=node('span');
      mark.innerHTML=icon('terminal');
      empty.append(mark,node('p','Run events will appear here.'));
      log.replaceChildren(empty);
    }
  }
}

async function track(id,initial){
  clearTimeout(poll);
  const marker={id};
  track.current=marker;
  if(run?.id!==id){
    run=undefined;
    screen();
    showRunFeedback('Opening run…');
  }
  async function refresh(next){
    try {
      const update=next??await get('runs/'+id);
      if(track.current!==marker) return;
      run=update;
      storage.write('agentic-session',id);
      showRunFeedback();
      screen();
      if(run.status==='running') poll=setTimeout(refresh,400);
      else if(foregroundBuild===id){
        foregroundBuild=undefined;
        if(run.status==='completed'&&run.hasFiles&&location.hash==='#run/'+id)navigate('edit/run/'+id);
      }
    } catch(error){
      if(track.current!==marker) return;
      if(error.status===404){
        run=undefined;
        track.current=undefined;
        screen();
        showRunFeedback('This run could not be found in the local workspace.');
      }else if(run?.id===id && run.status==='running'){
        showRunFeedback('Connection lost. Trying to reconnect…');
        poll=setTimeout(refresh,1500);
      }else{
        track.current=undefined;
        showRunFeedback(error.message);
      }
    }
  }
  await refresh(initial);
}

let runHistory=[];
function renderHistory(){
  const query=$('history-query').value.trim().toLowerCase();
  const status=$('history-status').value;
  const matches=runHistory.filter(entry=>
    (!status || entry.status===status) &&
    (!query || entry.title.toLowerCase().includes(query) || entry.id.includes(query))
  );
  $('history-count').textContent=matches.length+' of '+runHistory.length+' runs';
  const list=$('history-list');
  if(!matches.length){
    list.textContent=runHistory.length?'No runs match these filters.':'Start a build to populate run history.';
    return;
  }
  const rows=node('div',undefined,'rows');
  for(const entry of matches){
    const link=node('a',undefined,'row');
    link.href='#run/'+entry.id;
    link.append(node('strong',entry.title),node('small',statusText[entry.status]+' · '+new Date(entry.createdAt).toLocaleString()));
    const item=node('div',undefined,'project-history-row');
    item.append(link);
    if(entry.status==='completed'){
      const edit=node('a','Edit with AI','subtle');
      edit.href='#edit/run/'+entry.id;
      edit.setAttribute('aria-label','Edit with AI: '+entry.title);
      item.append(edit);
    }
    rows.append(item);
  }
  list.replaceChildren(rows);
}
for(const [value,label] of Object.entries(statusText)){
  const option=node('option',label);
  option.value=value;
  $('history-status').append(option);
}
$('history-query').oninput=renderHistory;
$('history-status').onchange=renderHistory;

let currentView;
let orchestrationPanel;
let qualityPanel;
let technicalPanel,workflowPanel,dashboardPanel;
async function view(name,id,initial){
  const navigation={};
  currentView=navigation;
  workspace.setView(name);
  shell.route();
  activeProject=name==='application'&&id?.[0]==='project'?id[1]:['command','quality','technical'].includes(name)?id?.project??id:undefined;
  shell.status.context(activeProject);
  if(name!=='application')applicationEditor?.pausePreview();
  if(name!=='home')dashboardPanel?.close();
  if(name!=='orchestration')orchestrationPanel?.close();
  if(name!=='quality')qualityPanel?.close();
  if(name!=='workflows')workflowPanel?.close();
  if(name!=='technical')technicalPanel?.close();
  const panelId=name==='session'?'studio':name;
  for(const panel of document.querySelectorAll('.view')) panel.hidden=panel.id!==panelId;
  const activeNav=primarySection(name,id);
  navButtons.forEach(button=>{
    button.classList.toggle('selected',button.dataset.view===activeNav);
    if(button.dataset.view===activeNav) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  $('crumb').textContent=names[name];
  if(panelId==='studio') syncDocuments();
  if(name==='session'){
    if(workspace.isOpen('main')) {
      $('execution-pipeline').focus({preventScroll:true});
      $('execution-pipeline').scrollIntoView({block:'start'});
    }
    if(id){
      if(id!==run?.id || initial) await track(id,initial);
    }else if(!run && !track.current){
      try{
        const runs=await get('runs');
        if(currentView!==navigation) return;
        const saved=storage.read('agentic-session');
        const latest=runs.find(entry=>entry.status==='running') ?? runs.find(entry=>entry.id===saved) ?? runs[0];
        if(latest && !track.current) await track(latest.id);
      }catch(error){if(currentView===navigation) showRunFeedback(error.message);}
    }
  }else{
    window.scrollTo(0,0);
  }
  if(name==='home'){
    try{
      const {mountDashboard}=await import('/src/components/dashboard/Dashboard.js');
      if(currentView!==navigation)return;
      dashboardPanel??=mountDashboard($('dashboard-root'),{
        run:navigate,icons:paintIcons,storage,modelName:()=>$('model-route').selectedOptions[0]?.textContent,
        build:(brief,buildType)=>buildApp({brief,mode:'professional',buildType,repository:'',attachments:[]})
      });
      dashboardPanel.open();

    }catch(error){if(currentView===navigation)$('dashboard-root').textContent=error.message;}
  }
  if(name==='history'){
    if(!workspace.isOpen('explorer'))workspace.activate('explorer',{focus:false});
    const list=$('history-list');
    $('history-count').textContent='';
    list.textContent='Loading runs…';
    try{
      const runs=await get('runs');
      if(currentView!==navigation) return;
      runHistory=runs;
      renderHistory();
      loadEditableProjects(navigation);
    }catch(error){if(currentView===navigation) list.textContent=error.message;}
  }
  if(name==='application'){
    const [type,project,file]=id??[];
    if(!project)return navigate('history');
    await loadEditor();
    if(currentView!==navigation)return;
    await applicationEditor.open(type,project,file);
    if(currentView===navigation)activeProject=applicationEditor.captureProfile()?.project;
  }
  if(name==='orchestration'){
    try{
      const {mountOrchestration}=await import('./orchestration.js');
      if(currentView!==navigation)return;
      orchestrationPanel??=mountOrchestration($('orchestration-body'),{openSettings:()=>navigate('settings')});
      orchestrationPanel.open(id);
    }catch{
      if(currentView===navigation)$('orchestration-body').textContent='Orchestration could not load. Restart the local Studio server after installing the update.';
    }
  }
  if(name==='quality'){
    try{
      const {mountQuality}=await import('./quality.js');
      if(currentView!==navigation)return;
      qualityPanel??=mountQuality($('quality-body'),{openSettings:()=>navigate('settings')});
      qualityPanel.open(id?.project??id,id?.run);
    }catch{
      if(currentView===navigation)$('quality-body').textContent='Testing could not load. Restart local Studio after installing the update.';
    }
  }
  if(name==='technical'){
    try{
      const {mountTechnical}=await import('./technical.js');
      if(currentView!==navigation)return;
      technicalPanel??=mountTechnical({storage,openSettings:()=>navigate('settings')});
      technicalPanel.open(id);
    }catch{
      if(currentView===navigation)$('technical-status').textContent='Technical Studio could not load. Restart local Studio after installing the update.';
    }
  }
  if(name==='command'){
    try{
      const {mountCommand}=await import('./command.js');
      if(currentView===navigation)await mountCommand($('command-body'),id);
    }catch(error){$('command-body').textContent=error.message;}
  }
  if(name==='workflows'){
    try{
      const {mountWorkflows}=await import('./workflows.js');
      if(currentView!==navigation)return;
      workflowPanel??=mountWorkflows($('flow-body'));
      await workflowPanel.open(id?.section??id,id?.run);
    }catch(error){$('flow-body').textContent=error.message;workflowPanel=undefined;}
  }
  if(name==='library' && config){
    const rows=node('div',undefined,'rows');
    for(const prompt of config.prompts){
      const button=node('button',prompt+'.md','row');
      button.onclick=async()=>{try{const file=await get('prompts/'+prompt);showDialog(prompt+'.md').append(node('pre',file.content));}catch(error){modalError(error);}};
      rows.append(button);
    }
    $('prompt-list').replaceChildren(rows);
    try{
      const {mountLibrary}=await import('./library.js');
      await mountLibrary($('library-body'),config.prompts,id??{});
    }catch(error){$('library-body').textContent=error.message;}
  }
  if(name==='settings' && config){
    const github=typeof id==='string' && id.startsWith('github');
    const [,action,project]=github?id.split('/'):[];
    const notice=['pulls','import'].includes(action)?undefined:action;
    const modelRegistry=id==='models';
    const section=typeof id==='string'?id==='general'?'overview':id:undefined;
    const githubView=action==='pulls'?{tab:'pulls',project}:action==='import'?{tab:'repositories',editImport:true}:action==='repositories'?{tab:'repositories'}:undefined;
    const {mountSettings}=await import('./settings.js');
    if(currentView!==navigation)return;
    if (!settingsPanel) settingsPanel=mountSettings($('settings-body'),async()=>{
      config=await get('config');
      if(!savedDraft&&config.general){$('mode').value=config.general.mode;$('build-type').value=config.general.buildType;}
      syncModelChoices();
    },workspace,{requiresLogin:config.requiresLogin,openSetup:()=>setupWizard.open(),profilesPanel:()=>workspaceProfilesPanel(profiles),notificationPreferencesPanel,section:github?'integrations':modelRegistry?'models':section,notice,githubView,getRun:()=>run,openHome:()=>navigate('studio'),openProject:id=>openSourceControl(id),editProject:id=>navigate('edit/project/'+id)});
    else if(github) settingsPanel.open('integrations',notice,githubView);
    else if(modelRegistry) settingsPanel.open('models');
    else if(section) settingsPanel.open(section);
    else settingsPanel.reload();
  }

}
function locationView(){
  if(!config)return;
  const [name,id,options]=resolveRoute(location.hash.slice(1));
  if(options?.invalidRun)return view(name,id).then(()=>showRunFeedback('This run link is invalid.'));
  return view(name,id);
}
function navigate(name){
  const fragment=name==='home'?'':'#'+name;
  if(location.hash===fragment)return locationView();
  location.hash=fragment;
}
const bufferedDiagnostics=[];
let lastDiagnostic=0;
function sendClientDiagnostic(details){
  const at=Date.now();
  if(at-lastDiagnostic<500||typeof details?.message!=='string')return;
  lastDiagnostic=at;
  const fragment=location.hash.slice(1);
  const target=/^(?:edit\/project|quality)\/([a-f0-9-]{36})$/.exec(fragment)?.[1];
  const execution=details.execution??/^(?:run|edit\/run)\/([a-f0-9-]{36})$/.exec(fragment)?.[1];
  const payload={source:details.source??'frontend',project:details.project??target,execution,
    message:details.message.slice(0,1200),file:typeof details.file==='string'?details.file.slice(0,400):undefined,
    stack:typeof details.stack==='string'?details.stack.slice(0,3800):undefined,line:details.line};
  fetch('/api/quality/diagnostics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
    .then(response=>{if(response.status===401&&bufferedDiagnostics.length<12)bufferedDiagnostics.push(payload);}).catch(()=>{});
}
window.addEventListener('studio:diagnostic',event=>sendClientDiagnostic(event.detail));
window.addEventListener('message',event=>{
  const frame=$('preview-body').querySelector('iframe');
  if(!frame||event.source!==frame.contentWindow||event.origin!=='null'||event.data?.studioReleasePreview!==true)return;
  const {message,stack,file,line}=event.data;
  if(previewRun)sendClientDiagnostic({source:'preview',execution:previewRun,message,stack,file,line});
});
window.addEventListener('error',event=>sendClientDiagnostic({message:event.message,stack:event.error?.stack,file:event.filename,line:event.lineno}));
window.addEventListener('unhandledrejection',event=>sendClientDiagnostic({
  message:typeof event.reason==='string'?event.reason:event.reason?.message??'Unhandled frontend error.',stack:event.reason?.stack
}));
window.addEventListener('studio:quality-ready',()=>{
  for(const payload of bufferedDiagnostics.splice(0)){
    fetch('/api/quality/diagnostics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).catch(()=>{});
  }
});
window.addEventListener('hashchange',locationView);
navButtons.forEach(button=>button.onclick=()=>navigate(button.dataset.view));

const draftStatus=$('draft-status');
let draftTimer;
function queueDraft(){
  clearTimeout(draftTimer);
  draftTimer=setTimeout(saveDraft,250);
}
window.addEventListener('pagehide',()=>{if(draftTimer)saveDraft();});
function saveDraft(){
  clearTimeout(draftTimer);
  draftTimer=undefined;
  const draft={brief:$('brief').value,repository:$('repository').value,mode:$('mode').value,buildType:$('build-type').value};
  const saved=storage.write('agentic-draft',JSON.stringify(draft));
  draftStatus.textContent=saved?(draft.brief || draft.repository?'Draft saved on this browser.':''):'Draft storage is unavailable in this browser.';
}
function setRepositoryVisible(visible){
  $('repository-field').hidden=!visible;
  $('repo').setAttribute('aria-expanded',String(visible));
}
let savedDraft=false;
try {
  const draft=JSON.parse(storage.read('agentic-draft')??'null');
  savedDraft=Boolean(draft);
  if(typeof draft?.brief==='string') $('brief').value=draft.brief.slice(0,12000);
  if(typeof draft?.repository==='string' && draft.repository){
    $('repository').value=draft.repository;
    setRepositoryVisible(true);
  }
  if(Object.hasOwn(modes,draft?.mode)) $('mode').value=draft.mode;
  if(['full-stack','prototype'].includes(draft?.buildType)) $('build-type').value=draft.buildType;
  if($('brief').value || $('repository').value) draftStatus.textContent='Draft restored from this browser.';
} catch {}
$('brief').oninput=queueDraft;
$('repository').oninput=queueDraft;
$('example').onclick=()=>{
  $('brief').value='Build a project tracker for a small design team. Let teammates add items, mark work complete, and filter open and completed work.';
  saveDraft();
  $('brief').focus();
};
$('mode').onchange=()=>{saveDraft();screen();};
$('build-type').onchange=()=>{saveDraft();screen();};
$('repo').onclick=()=>{
  const visible=$('repository-field').hidden;
  setRepositoryVisible(visible);
  if(visible) $('repository').focus();
  else{
    $('repository').value='';
    saveDraft();
  }
};
$('upload').onclick=()=>$('files').click();
$('image').onclick=()=>$('screenshots').click();

function listAttachments(){
  if(config)syncModelChoices();
  $('attachments').replaceChildren(...attachments.map((file,index)=>{
    const chip=node('button',file.name+' ×','chip');
    chip.type='button';
    chip.setAttribute('aria-label','Remove '+file.name);
    chip.onclick=()=>{attachments.splice(index,1);listAttachments();};
    return chip;
  }));
}
function asImage(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Could not read '+file.name+'.'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
}
async function addAttachments(input){
  showError();
  const files=[...input.files];
  input.value='';
  try{
    if(files.length+attachments.length>6) throw Error('Attach up to six files.');
    for(const file of files){
      const isImage=/^image\/(png|jpeg|webp)$/.test(file.type);
      if(file.size>(isImage?2_000_000:50_000)) throw Error(file.name+' exceeds the file size limit.');
      if(!isImage && !/\.(txt|md|json|csv|tsv|html|css|js|ts|jsx|tsx|py|sql|ya?ml)$/i.test(file.name)) throw Error('Unsupported file type for '+file.name+'.');
      const data=isImage?await asImage(file):await file.text();
      if(attachments.length>=6) throw Error('Attach up to six files.');
      attachments.push({name:file.name,type:isImage?file.type:'text/plain',data});
    }
  }catch(error){showError(error.message);}
  listAttachments();
}
for(const id of ['files','screenshots']) $(id).onchange=()=>addAttachments($(id));
let submitting=false,foregroundBuild;
async function buildApp(input){
  if(submitting||run?.status==='running')throw Error('A build is in progress. Open Studio to follow or cancel it.');
  if(!config)throw Error('Studio is still connecting.');
  submitting=true;
  const origin=currentView;
  const fragment=location.hash;
  $('start').disabled=true;
  try{
    const selection=$('model-route').value;
    const initial=await api('runs',{...input,route:selection,...(selection==='auto'?{expectedModel:automaticTarget()}: {})});
    if(currentView!==origin||location.hash!==fragment)return;
    foregroundBuild=initial.id;
    history.pushState(null,'','#run/'+initial.id);
    await view('session',initial.id,initial);
  }finally{submitting=false;$('start').disabled=false;}
}
$('request').onsubmit=async event=>{
  event.preventDefault();
  showError();
  try{
    await buildApp({brief:$('brief').value,mode:$('mode').value,buildType:$('build-type').value,repository:$('repository').value,attachments});
  }catch(error){showError(error.message);}
};
$('cancel').onclick=async()=>{
  $('cancel').disabled=true;
  try{await api('runs/'+run.id+'/cancel',{});}catch(error){showError(error.message);}
  finally{$('cancel').disabled=false;}
};
$('copy-run').onclick=async()=>{
  if(!run) return;
  const link=new URL(location.href);
  link.hash='run/'+run.id;
  try {
    await navigator.clipboard.writeText(link.href);
    showRunFeedback('Local run link copied.');
  } catch {
    const field=node('input');
    field.value=link.href;
    field.readOnly=true;
    field.setAttribute('aria-label','Local run link');
    showDialog('Local run link').append(field);
    field.select();
  }
};
let previewRun,editorRun;
let editorFiles,editorLoad;

function populatePreview(){
  const target=$('preview-body');
  if(!run?.hasFiles){
    previewRun=undefined;
    $('preview-caption').textContent='A completed build is needed for preview.';
    target.replaceChildren(node('p','Run a build or open a released project.','workspace-empty'));
    return;
  }
  if(previewRun===run.id) return;
  previewRun=run.id;
  $('preview-caption').textContent=run.title;
  const frame=node('iframe');
  frame.title='Generated app preview';
  frame.setAttribute('sandbox','allow-scripts allow-forms');
  frame.src='/api/runs/'+run.id+'/preview';
  target.replaceChildren(frame);
}

function showFile(runId,filename,plan){
  const files=editorFiles;
  const box=node('textarea',undefined,'workspace-editor-text');
  box.setAttribute('aria-label','Source file '+filename);
  box.spellcheck=false;
  box.readOnly=true;
  box.value=files[filename];
  const toolbar=node('div',undefined,'workspace-editor-tools');
  const select=node('select');
  select.setAttribute('aria-label','Source file');
  for(const name of Object.keys(files)){
    const option=node('option',name);
    option.value=name;
    select.append(option);
  }
  select.value=filename;
  select.onchange=()=>showFile(runId,select.value,plan);
  const download=node('button','Download file','subtle');
  download.type='button';
  download.onclick=()=>downloadText(filename,box.value);
  const notes=node('p',plan?'Generated plan · read only':'Original release · edits are saved in the project working copy.','workspace-editor-note');
  toolbar.append(select,download);
  if(!plan){
    const edit=node('button','Edit in Studio','primary');
    edit.type='button';
    edit.onclick=()=>navigate('edit/run/'+runId+'?'+new URLSearchParams({file:filename}));
    toolbar.append(edit);
  }
  $('editor-body').replaceChildren(toolbar,enhanceEditor(box),notes);
}
async function populateEditor(){
  const target=$('editor-body');
  const selected=run;
  if(!selected || !selected.hasFiles && selected.status!=='planned'){
    editorRun=undefined;
    editorFiles=undefined;
    $('editor-caption').textContent='Open a run to inspect its source.';
    target.replaceChildren(node('p','Source appears here after a build or planning run.','workspace-empty'));
    return;
  }
  if(editorRun===selected.id||editorLoad===selected.id) return;
  editorLoad=selected.id;
  editorRun=undefined;
  $('editor-caption').textContent=selected.title;
  target.replaceChildren(node('p','Loading source…','workspace-empty'));
  try{
    const files=selected.status==='planned'?{'plan.json':JSON.stringify(selected.spec,null,2)}:await get('runs/'+selected.id+'/files');
    if(run?.id!==selected.id) return;
    editorRun=selected.id;
    editorFiles=files;
    showFile(selected.id,Object.hasOwn(files,'index.html')?'index.html':Object.keys(files)[0],selected.status==='planned');
  }catch(error){
    if(run?.id===selected.id) target.replaceChildren(node('p',error.message,'workspace-empty error'));
  }finally{if(editorLoad===selected.id) editorLoad=undefined;}
}
function syncDocuments(){
  if(workspace.isOpen('preview')) populatePreview();
  if(workspace.isOpen('editor')) populateEditor();
}
$('preview').onclick=()=>workspace.activate('preview');
$('source').onclick=()=>workspace.activate('editor');
let activatingSourceControl=false;
function openSourceControl(id,activate=true){
  if(activate){
    activatingSourceControl=true;
    try{workspace.activate('source-control');}
    finally{activatingSourceControl=false;}
  }
  if(!sourceControlPanel) sourceControlPanel=mountSourceControl($('source-control-body'),{
    storage,clone:openRepositoryClone,getRun:()=>run,getModel:()=>$('model-route').value==='auto'?automaticTarget():$('model-route').value,settings:()=>navigate('settings/github'),editProject:id=>navigate('edit/project/'+id)
  });
  sourceControlPanel.open(id);
}
const openRepositoryClone=()=>openCloneDialog({openProject:id=>navigate('edit/project/'+id)});
$('clone-explorer').onclick=openRepositoryClone;
$('new-project').onclick=()=>navigate('studio');

let projectListMode='active';
const lifecycleChannel=new BroadcastChannel('agentic-studio-project-lifecycle');
async function projectRequest(path,method='GET',body){
  if(method==='GET')return withLocalSession(path.slice('/api/'.length));
  const options={method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)};
  const response=await fetch(path,options);
  if(!response.ok)throw Error((await response.json()).error??'Project management could not complete the request.');
  return response.json();
}
function confirmProjectDeletion(project,refresh){
  const id=project.id;
  const message='Move “'+project.name+'” to Trash? You can restore the editable project from Projects → Trash. Original builds and GitHub repositories are preserved.';
  projectDialog('Delete Project?',message,[],'Move to Trash',async()=>{
    if(applicationEditor?.blocksDeletion(id))throw Error('Save your open edits and wait for active editor operations to finish first.');
    await projectRequest('/api/projects/'+id,'DELETE',{confirm:true});
    lifecycleChannel.postMessage(id);
    applicationEditor?.projectTrashed(id);
    await refresh();
  });
}
let collectionFilter='all';
async function loadEditableProjects(navigation,cached){
  const area=$('editable-projects');
  const mode=projectListMode;
  try{
    const projects=cached??await projectRequest(mode==='trash'?'/api/projects/trash':'/api/projects');
    if(currentView!==navigation||mode!==projectListMode)return;
    const favorite=id=>storage.read('studio-favorite-'+id)==='1';
    const shown=filterProjects(projects,mode,collectionFilter,favorite);
    const controls=node('div',undefined,'studio-actions');
    for(const [key,label] of [['active','Active'],['archived','Archived'],['trash','Trash']]){
      const tab=node('button',label,key===mode?'primary':'subtle');
      tab.type='button';tab.setAttribute('aria-pressed',String(key===mode));
      tab.onclick=()=>{
        projectListMode=key;
        void loadEditableProjects(navigation,(mode==='trash')===(key==='trash')?projects:undefined);
      };
      controls.append(tab);
    }
    if(mode==='active'){
      const filter=node('select');
      filter.setAttribute('aria-label','Project collection');
      for(const [key,title] of Object.entries({all:'All projects',local:'Local',github:'GitHub',favorites:'Favorites'}))filter.add(new Option(title,key));
      filter.value=collectionFilter;
      filter.onchange=()=>{collectionFilter=filter.value;void loadEditableProjects(navigation,projects);};
      controls.append(filter);
    }
    const refresh=()=>loadEditableProjects(navigation);
    const removePermanently=targets=>{
      const fields=targets.map(project=>{
        const label=node('label',undefined,'config-field'),input=node('input');
        input.required=true;label.append(node('span','Type the project name: '+project.name),input);
        return {project,label,input};
      });
      projectDialog(targets.length===1?'Permanently delete project?':'Empty Trash?',
        'This action permanently removes the selected projects from Agentic Studio and cannot be undone. GitHub repositories and account connections are preserved.',
        fields.map(field=>field.label),'Permanently Delete',async()=>{
          if(fields.some(({project,input})=>input.value!==project.name))throw Error('Enter each project name exactly as shown.');
          for(const {project} of fields){
            try{await projectRequest('/api/projects/'+project.id+'/permanent','DELETE',{confirm:true,name:project.name});}
            catch(error){await refresh();throw Error(project.name+': '+error.message+' Close this dialog and retry any remaining projects.');}
          }
          await refresh();
        });
    };
    if(mode==='trash'&&shown.length){
      const empty=node('button','Empty Trash','danger-text');empty.onclick=()=>removePermanently(shown);controls.append(empty);
    }
    const rows=node('div',undefined,'rows');
    for(const project of shown){
      const row=node('div',undefined,'row'),info=node('div'),menu=node('details',undefined,'studio-project-menu'),actions=node('div');
      menu.append(node('summary','…'));menu.firstChild.setAttribute('aria-label','Actions for '+project.name);
      const type=project.origin==='linked'?'Linked GitHub repository':project.remote?'Cloned GitHub repository':project.run?'Generated project':'Local project';
      info.append(node('strong',project.name),node('small',type+(project.remote?' · '+project.remote.fullName:'')));
      const add=(name,action,style)=>{
        const item=node('button',name,style??'subtle');item.type='button';item.onclick=()=>{menu.open=false;action();};actions.append(item);return item;
      };
      const lifecycle=(action,body)=>updateProject(project.id,{action,...body});
      if(mode==='active'){
        info.firstChild.replaceWith(Object.assign(node('a',project.name),{href:'#edit/project/'+project.id}));
        add(favorite(project.id)?'Remove from Favorites':'Add to Favorites',()=>{
          if(!storage.write('studio-favorite-'+project.id,favorite(project.id)?'0':'1'))return modalError(Error('Browser storage unavailable.'));
          void loadEditableProjects(navigation,projects);
        });
        for(const [action,title] of [['rename','Rename Project'],['duplicate','Duplicate Project']]){
          add(title,()=>{
            const label=node('label',undefined,'config-field'),input=node('input');
            input.required=true;input.maxLength=100;input.value=project.name+(action==='duplicate'?' copy':'');
            label.append(node('span','Project name'),input);
            projectDialog(title,'', [label],title,async()=>{
              const result=await lifecycle(action,{name:input.value});await refresh();
              if(action==='duplicate')navigate('edit/project/'+result.id);
            });
          });
        }
        add('Archive Project',()=>projectDialog('Archive Project?',project.name+' can be restored from Archived.',[],'Archive',async()=>{await lifecycle('archive');await refresh();}));
      }
      if(mode!=='active'&&project.deletionStatus!=='purging'){
        add('Restore Project',()=>projectDialog('Restore Project?',project.name+' will return to Active projects.',[],'Restore',async()=>{
          await projectRequest('/api/projects/'+project.id+'/restore','POST',{});await refresh();
        }));
      }
      row.append(info);
      if(mode!=='trash'){
        add(project.remote?'Remove from Agentic Studio':'Delete Project',()=>confirmProjectDeletion(project,refresh),'danger-text');
        const trash=node('button','Delete','subtle danger-text');
        trash.type='button';
        trash.title='Delete Project';
        trash.setAttribute('aria-label','Delete Project '+project.name);
        trash.onclick=()=>confirmProjectDeletion(project,refresh);
        row.append(trash);
      }else add(project.origin==='linked'?'Delete Local Copy':project.remote?'Delete Local Clone':'Permanently Delete Project',()=>removePermanently([project]),'danger-text');
      menu.append(actions);row.append(menu);rows.append(row);
    }
    if(!shown.length)rows.append(node('p',mode==='trash'?'Trash is empty.':mode==='active'&&collectionFilter!=='all'?'No matching projects. Select All projects to see the full list.':'No '+mode+' projects.'));
    area.replaceChildren(node('h3','Editable projects'),controls,rows);
  }catch(error){if(currentView===navigation)area.replaceChildren(node('p',error.message,'danger-text'));}
}
async function loadEditor(){
  const {mountApplicationEditor}=await import('./application-editor.js');
  return applicationEditor??=mountApplicationEditor({storage,activatePanel:name=>workspace.activate(name,{focus:false}),
  openProject:(type,id)=>navigate('edit/'+type+'/'+id),
  deleteProject:project=>confirmProjectDeletion(project,()=>{
    projectListMode='active';
    navigate('history');
  }),
  openSourceControl:id=>openSourceControl(id),openSettings:()=>navigate('settings/models'),
  openPullRequests:id=>navigate('settings/github/pulls/'+id),openImport:()=>navigate('settings/github/import'),
  modelChoices:()=>{
    const preferred=$('model-route').value;
    const auto=config?.routing.auto?.target;
    const available=Object.entries(config?.routing??{})
      .filter(([id])=>id.startsWith('model:'))
      .map(([id,item])=>[id,modelLabel(item)]);
    if(auto)available.unshift(['auto','Auto · '+modelLabel(config.routing[auto]),auto]);
    return available.sort(([a],[b])=>Number(b===preferred)-Number(a===preferred));
  }
});
}
$('edit-application').onclick=()=>{if(run?.hasFiles)navigate('edit/run/'+run.id);};
$('open-source-control').onclick=()=>openSourceControl();
lifecycleChannel.onmessage=({data:id})=>{
  if(activeProject===id&&applicationEditor?.projectTrashed(id))navigate('history');
};

document.addEventListener('workspace:activated',event=>{
  if(event.detail==='preview') populatePreview();
  if(event.detail==='editor') populateEditor();
  if(event.detail==='source-control'&&!activatingSourceControl) openSourceControl(undefined,false);
});
$('archive').onclick=()=>{window.location.assign('/api/runs/'+run.id+'/zip');};
$('release').onclick=()=>{
  const area=showDialog('GitHub & deployment');
  if(run.buildType==='full-stack'){
    area.append(node('p','Download and extract the ZIP, then run npm start in the extracted folder. Open http://127.0.0.1:3000 to use the application with its SQLite database. Setup and deployment scope are documented in the project README.'));
    return;
  }
  area.append(node('p','Download the release ZIP and extract it. Upload the files at the root of a repository to deploy with GitHub Pages, or use those files on any static host.'));
  const link=node('a','Open GitHub Pages documentation','text-link');
  link.href='https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site';
  link.target='_blank';
  link.rel='noopener noreferrer';
  area.append(link);
};
$('start').disabled=true;
async function initializeStudio(){
  try{
    config=await get('config');
  }catch(error){
    if(error.status!==401)throw error;
    config={requiresLogin:true,routing:{},stages:[],prompts:[]};
    // Resume the original URL after sign-in.
    document.addEventListener('studio:session',()=>location.reload(),{once:true});
    await view('settings');
    return;
  }
  if(config.startLocalSession)await api('settings/session',{}).catch(()=>{});
  if(!savedDraft){$('build-type').value=config.general?.buildType??'full-stack';$('mode').value=config.general?.mode??'professional';}
  syncModelChoices();
  $('connection').textContent='Local runtime online';
  shell.status.runtime(true);
  shell.status.jobs();
  $('start').disabled=false;
  screen();
  await locationView();
  profiles.initialize().catch(()=>{});
  notificationCenter.connect();
  if(workspace.isOpen('source-control')) openSourceControl(undefined,false);
}
try{await initializeStudio();}catch(error){
  $('connection').textContent='Runtime unreachable';
  shell.status.runtime(false);
  if(!$('home').hidden)$('dashboard-root').textContent=error.message;
  showError(error.message);
}
