import { withLocalSession } from '../../app/AppProviders.js';
import { button, element, formatDate, glyph, link } from '../ui/elements.js';
import { openProjectRoute, projectDetails, updateProject } from '../../features/projects/projects.js';
import { githubUrl } from '../../features/github/repositories.js';
import { agentDirectory, agentStatus } from '../../features/agents/agents.js';
import { count, cost } from '../../features/models/usage.js';
import { healthStatus, testReportRoute } from '../../features/diagnostics/health.js';

function widget(title,destination){
  const card=element('section',undefined,'studio-widget');
  const heading=element('header',undefined,'studio-widget-heading');
  heading.append(element('h2',title));
  if(destination)heading.append(link(destination[0],destination[1],'studio-link'));
  const body=element('div',undefined,'studio-widget-body');
  card.append(heading,body);
  return {card,body,heading};
}
const note=text=>element('p',text,'studio-muted');
const pill=(text,tone='')=>{
  const item=element('span',text,'studio-pill');
  item.dataset.tone=tone;return item;
};
function iconLink(title,description,icon,route,run){
  const inner=element('div');inner.append(element('strong',title),element('small',description));
  const item=route==='clone'?button('',()=>run(route),'studio-quick-action'):link('',route,'studio-quick-action');
  item.append(glyph(icon),inner,glyph('arrow'));return item;
}
const tone=status=>['PASSED','COMPLETED','READY'].includes(status)?'good':
  ['FAILED','CANCELLED'].includes(status)?'bad':['WARNING','RUNNING','QUEUED','WAITING_APPROVAL'].includes(status)?'warn':'';
function detailsDialog(title,content,onSubmit,submit){
  const modal=element('dialog',undefined,'studio-palette studio-project-dialog');
  modal.setAttribute('aria-label',title);
  const form=element('form'),feedback=note('');
  feedback.role='status';
  const actions=element('div',undefined,'studio-actions');
  const apply=element('button',submit,'primary');apply.type='submit';
  actions.append(button('Cancel',()=>modal.close()),apply);
  form.append(content,feedback,actions);modal.append(element('h2',title),form);
  document.body.append(modal);
  modal.onclose=()=>modal.remove();
  form.onsubmit=async event=>{
    event.preventDefault();apply.disabled=true;
    try{await onSubmit();modal.close();}
    catch(error){feedback.textContent=error.message;apply.disabled=false;}
  };
  modal.showModal();
}

export function mountDashboard(root,{run,icons}){
  let pending,selection,details,days=7,showArchived=false,page=0,state,generation=0;
  const hero=element('section',undefined,'studio-hero');
  const brand=element('div',undefined,'studio-hero-label');brand.append(glyph('spark'),element('span','AGENTIC STUDIO'));
  hero.append(brand,element('h1','Build, edit and deploy with AI agents'),
    element('p','Generate applications, evolve existing projects, and ship faster with specialized AI agents.'));
  const actions=element('div',undefined,'studio-actions');
  actions.append(link('Create New App','studio','primary'),button('Clone GitHub Repo',()=>run('clone')),
    link('Open Project','history','studio-control'));
  hero.append(actions);
  const quick=widget('Quick Actions'),projects=widget('Recent Projects',['Project Explorer','history']),
    agents=widget('Active Agents',['Manage agents',agentDirectory]),health=widget('Project Health',['Open reports','command']),
    usage=widget('AI Usage & Cost',['Usage details','settings/usage']),activity=widget('Recent Activity',['Command Center','command']),
    architecture=widget('Project Architecture',['Technical Studio','technical']);
  const layout=element('div',undefined,'studio-dashboard-grid');
  for(const item of [projects,agents,health,usage,activity,architecture])layout.append(item.card);
  const quickList=element('div',undefined,'studio-quick-grid');
  quickList.append(...[
    ['Generate App','Start from a product brief','spark','studio'],
    ['Edit Existing App','Open an editable project','code','history'],
    ['Clone from GitHub','Import a Git working copy','git','clone'],
    ['Run Tests','Open Testing & Debugging','check','quality'],
    ['Deploy','Review deployment targets','flow','workflows/deployment']
  ].map(item=>iconLink(...item,run)));
  quick.body.append(quickList);
  const message=note('');message.setAttribute('role','status');
  root.replaceChildren(hero,quick.card,message,layout);
  icons(root);
  async function changeProject(project,action,name){
    const changed=await updateProject(project.id,{action,name,confirm:action==='trash'});
    if(action==='duplicate'){run(openProjectRoute(changed.id));return;}
    await load();
  }
  function projectAction(project,action){
    const titles={rename:'Rename project',duplicate:'Duplicate project',archive:'Archive project',restore:'Restore project',trash:'Delete project'};
    const title=titles[action];
    const label=element('label',undefined,'config-field');
    if(['rename','duplicate'].includes(action)){
      const name=element('input');name.required=true;name.maxLength=100;
      name.value=action==='duplicate'?project.name+' copy':project.name;
      label.append(element('span','Project name'),name);
      detailsDialog(title,label,()=>changeProject(project,action,name.value),title);
    }else{
      const text=action==='trash'?'Move '+project.name+' to Recently Deleted? Its files remain in Studio for recovery.':
        action==='archive'?'Archive '+project.name+'? You can restore it later.':'Restore '+project.name+' to Recent Projects?';
      detailsDialog(title,note(text),()=>changeProject(project,action),title);
    }
  }
  function renderProjects(){
    const items=showArchived?[...(state.archived??[]),...(state.deleted??[])]:state.projects;
    const toolbar=element('div',undefined,'studio-actions');
    const toggle=button(showArchived?'Recent projects':'Archived & deleted',()=>{
      showArchived=!showArchived;page=0;renderProjects();
    });
    toolbar.append(toggle);
    projects.body.replaceChildren(toolbar);
    if(!items.length){
      const releases=showArchived?[]:state.builds.filter(build=>build.status==='completed').slice(0,5);
      if(!releases.length){projects.body.append(note(showArchived?'No archived or deleted projects.':'No editable projects yet. Create an app or clone a repository.'));return;}
      projects.body.append(note('Open a released build to create an editable working copy.'));
      for(const run of releases)projects.body.append(link(run.title,'edit/run/'+run.id,'studio-line studio-link'));
      return;
    }
    const last=Math.max(0,Math.ceil(items.length/5)-1);page=Math.min(last,page);
    const list=element('ul',undefined,'studio-list');
    for(const project of items.slice(page*5,page*5+5)){
      const item=element('li',undefined,'studio-line');
      const info=element('div',undefined,'studio-row-main');const infoTop=element('div',undefined,'studio-row-title');
      infoTop.append(glyph('projects'),project.deletedAt?element('strong',project.name):link(project.name,openProjectRoute(project.id),'studio-link'));
      if(project.id===selection)infoTop.append(pill('Selected'));
      const expanded=details?.id===project.id?details:null;
      const metadata=[project.deletedAt?'Recently deleted':project.archivedAt?'Archived':project.repository?'GitHub repository':project.run?'Generated application':'Local project',
        expanded?.branch??project.branch,expanded?.stack?.join(', '),expanded?.status,expanded?.updatedAt?formatDate(expanded.updatedAt):null].filter(Boolean).join(' · ');
      info.append(infoTop,element('small',metadata,'studio-muted'));
      item.append(info);
      if(!project.archivedAt&&!project.deletedAt)item.append(button('Inspect',()=>choose(project.id)));
      const menu=element('details',undefined,'studio-project-menu');menu.append(element('summary','Actions'));
      const choices=element('div');
      for(const [label,action] of project.deletedAt||project.archivedAt?[['Restore','restore']]:
        [['Rename','rename'],['Duplicate','duplicate'],['Archive','archive'],['Delete','trash']]){
        choices.append(button(label,()=>{menu.open=false;projectAction(project,action);}));
      }
      const github=githubUrl(project.repository);
      if(github){
        const external=element('a','Open Repository','studio-link');external.href=github;external.target='_blank';external.rel='noopener noreferrer';
        choices.append(external);
      }
      menu.append(choices);item.append(menu);list.append(item);
    }
    projects.body.append(list);
    if(last){
      const footer=element('div',undefined,'studio-actions'),previous=button('Previous',()=>{page--;renderProjects();});
      const next=button('Next',()=>{page++;renderProjects();});
      previous.disabled=page===0;next.disabled=page===last;
      footer.append(previous,note('Page '+(page+1)+' of '+(last+1)),next);projects.body.append(footer);
    }
    icons(projects.body);
  }
  function renderContext(){
    architecture.heading.querySelector('a').href='#technical'+(selection?'/'+selection:'');
    health.heading.querySelector('a').href='#command'+(selection?'/'+selection:'');
    if(!details){
      health.body.replaceChildren(note(selection?'Loading project reports…':'Select a working project to see its build, test and sync checks.'));
      architecture.body.replaceChildren(note('Inspect project routes, dependencies, and services in Technical Studio.'));
      return;
    }
    if(details.error){
      health.body.replaceChildren(note(details.error),button('Retry',()=>choose(selection)));return;
    }
    health.body.replaceChildren(...details.health.map(check=>{
      const item=element('div',undefined,'studio-line');
      const label=element('div');label.append(element('strong',check.label));
      if(check.at)label.append(element('small',formatDate(check.at),'studio-muted'));
      item.append(label,pill(healthStatus[check.status]??check.status,tone(check.status)));return item;
    }));
    architecture.body.replaceChildren(element('strong',details.name),note(details.stack.length?details.stack.join(' · '):'No supported source types detected.'),
      link('Explore source dependencies','technical/'+selection,'studio-control'));
  }
  let detailController;
  async function choose(id){
    detailController?.abort();selection=id;details=null;renderProjects();renderContext();
    if(!id)return;
    const controller=new AbortController();detailController=controller;
    try{const data=await projectDetails(id,controller.signal);if(!controller.signal.aborted)details=data;}
    catch(error){if(!controller.signal.aborted)details={error:error.message};}
    if(!controller.signal.aborted){renderProjects();renderContext();}
  }
  function render(){
    renderProjects();renderContext();
    const settings=element('select');settings.setAttribute('aria-label','Usage date range');
    for(const value of [1,7,30,90]){
      const option=element('option',value===1?'Last 24 hours':'Last '+value+' days');option.value=value;settings.append(option);
    }
    settings.value=days;settings.onchange=()=>{days=Number(settings.value);load(false);};
    const metrics=element('div',undefined,'studio-usage');
    for(const [label,value] of [['Requests',count(state.usage.requests)],['Input tokens',count(state.usage.input)],
      ['Output tokens',count(state.usage.output)],['Estimated cost',cost(state.usage.cost)]]){
      const item=element('div');item.append(element('span',label),element('strong',value));metrics.append(item);
    }
    usage.body.replaceChildren(settings,metrics);
    for(const [name,items] of [['By model',state.usage.models],['By agent',state.usage.agents],['By project',state.usage.projects]]){
      const list=element('details',undefined,'studio-usage-group');list.append(element('summary',name));
      list.append(...items.map(item=>note(item.name+' · '+count(item.requests)+' requests · '+cost(item.cost))));
      if(!items.length)list.append(note('No records for this period.'));usage.body.append(list);
    }
    agents.body.replaceChildren(...state.agents.slice(0,6).map(agent=>{
      const item=element('div',undefined,'studio-line');
      const label=element('div');label.append(link(agent.name,agentDirectory+'/agents/'+agent.id,'studio-link'),element('small',
        [agent.enabled?agent.task??agent.model:'Disabled',agent.at&&formatDate(agent.at)].filter(Boolean).join(' · '),'studio-muted'));
      item.append(label,pill(agent.enabled?agentStatus[agent.status]??agent.status:'Disabled',tone(agent.status)));
      if(agent.run)item.append(link('Inspect Run',agentDirectory+'/runs/'+agent.run,'studio-link'));
      return item;
    }));
    if(!state.agents.length)agents.body.append(note('No agents configured.'));
    activity.body.replaceChildren(...state.activity.slice(0,6).map(event=>{
      const item=link('',event.route,'studio-line');
      const caption=element('div');caption.append(element('strong',event.name),element('small',event.kind+' · '+formatDate(event.at),'studio-muted'));
      item.append(caption,pill(event.status.replaceAll('_',' '),tone(event.status.toUpperCase())));return item;
    }));
    if(!state.activity.length)activity.body.append(note('Builds, agent tasks, and workflows will appear here.'));
  }
  async function load(refreshSelection=true){
    pending?.abort();
    pending=new AbortController();
    const current=++generation;
    if(!state)message.textContent='Loading workspace…';
    try{
      const data=await withLocalSession('studio/dashboard?'+new URLSearchParams({days}),{signal:pending.signal});
      if(current!==generation)return;
      state=data;message.textContent='';render();
      if(refreshSelection)await choose(state.projects.find(project=>project.id===selection)?.id??state.projects[0]?.id);
    }catch(error){
      if(current!==generation)return;
      message.textContent=error.status===401?'Open Settings to unlock your workspace.':error.message;
      message.append(error.status===401?link('Open Settings','settings','studio-link'):button('Retry',()=>load()));
    }
  }
  return {open:load,close(){generation++;pending?.abort();detailController?.abort();}};
}
