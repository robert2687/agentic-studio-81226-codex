import { withLocalSession } from '../../app/AppProviders.js';
import { button, element, formatDate, glyph, link, projectDialog } from '../ui/elements.js';
import { openProjectRoute, projectDetails, updateProject } from '../../features/projects/projects.js';
import { githubUrl } from '../../features/github/repositories.js';
import { agentDirectory, agentStatus } from '../../features/agents/agents.js';
import { count, cost } from '../../features/models/usage.js';
import { healthStatus } from '../../features/diagnostics/health.js';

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
const tone=status=>['PASSED','COMPLETED','READY'].includes(status)?'good':
  ['FAILED','CANCELLED'].includes(status)?'bad':['WARNING','RUNNING','QUEUED','WAITING_APPROVAL'].includes(status)?'warn':'';
export function mountDashboard(root,{run,build,icons,storage,modelName}){
  let pending,selection,details,days=7,showArchived=false,page=0,state,generation=0;
  const hero=element('div',undefined,'workflow-cards');
  const create=element('form',undefined,'studio-hero workflow-card');
  const brief=element('textarea');
  brief.placeholder='What would you like to build?';
  brief.setAttribute('aria-label',brief.placeholder);
  brief.required=true;brief.minLength=8;brief.maxLength=12000;brief.rows=3;
  brief.value=storage.read('studio-quick-brief')??'';
  brief.oninput=()=>storage.write('studio-quick-brief',brief.value);
  const submit=element('button','Build an app','primary');
  submit.type='submit';
  const actions=element('div',undefined,'studio-actions');
  const enhance=button('Enhance prompt',()=>{
    const guidance='Use a responsive layout, accessible controls, clear empty states and helpful validation messages.';
    const next=brief.value.trim()+'\n\n'+guidance;
    if(!brief.value.trim()||brief.value.includes(guidance)||next.length>brief.maxLength){
      feedback.textContent='Enter an idea with room for additional guidance.';
    }else{
      brief.value=next;brief.oninput();feedback.textContent='Review the added design guidance before building.';
    }
    brief.focus();
  });
  const type=element('select');
  type.setAttribute('aria-label','Build type');
  type.add(new Option('Auto from prompt','auto'));
  type.add(new Option('Full-stack app','full-stack'));
  type.add(new Option('Static prototype','prototype'));
  actions.append(type,submit,enhance,link('Advanced build','studio','studio-link'));
  const feedback=note('');feedback.setAttribute('role','status');
  create.append(glyph('spark'),element('h2','Build an app'),element('p','Describe your idea and let AI build a new application.'),brief,actions,feedback);
  create.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    submit.disabled=true;feedback.textContent='Starting build…';
    try{await build(brief.value,type.value);}
    catch(error){feedback.textContent=error.message;}
    finally{submit.disabled=false;}
  };
  const edit=element('section',undefined,'studio-widget workflow-card');
  const open=element('div',undefined,'studio-actions');
  open.append(link('Open Project','history','primary'),link('Import Project','settings/github/import','studio-control'));
  const empty=note('Open or import a project to start editing.');
  edit.append(glyph('code'),element('h2','Edit with AI'),element('p','Open an existing project and improve it with AI.'),empty,open);
  hero.append(create,edit);
  const search=element('input',undefined,'studio-search-input');
  search.type='search';search.placeholder='Search projects';search.setAttribute('aria-label',search.placeholder);
  search.oninput=()=>{page=0;if(state)renderProjects();};
  const projects=widget('Recent Projects'),
    agents=widget('Active Agents',['Manage agents',agentDirectory]),health=widget('Project Health',['Open reports','command']),
    usage=widget('AI Usage & Cost',['Usage details','settings/usage']),activity=widget('Recent Activity',['Command Center','command']),
    architecture=widget('Project Architecture',['Technical Studio','technical']);
  const layout=element('div',undefined,'studio-dashboard-grid');
  for(const item of [agents,health,usage,activity,architecture])layout.append(item.card);
  for(const item of [agents,usage,architecture])item.card.classList.add('advanced-widget');
  const message=note('');message.setAttribute('role','status');
  projects.heading.replaceChildren(element('h2','Recent Projects'),search);
  const insights=element('details',undefined,'workspace-insights');
  insights.append(element('summary','Workspace insights'),layout);
  root.replaceChildren(element('h1','Agentic Studio','sr-only'),hero,message,projects.card,insights);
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
      projectDialog(title,'',[label],title,()=>changeProject(project,action,name.value));
    }else{
      const text=action==='trash'?'Move '+project.name+' to Trash? Its files remain in Studio for recovery.':
        action==='archive'?'Archive '+project.name+'? You can restore it later.':'Restore '+project.name+' to Recent Projects?';
      projectDialog(title,text,[],title,()=>changeProject(project,action));
    }
  }
  function renderProjects(){
    const query=search.value.trim().toLowerCase();
    const matches=name=>name.toLowerCase().includes(query);
    const items=(showArchived?[...(state.archived??[]),...(state.deleted??[])]:state.projects).filter(item=>matches(item.name));
    const toolbar=element('div',undefined,'studio-actions');
    const toggle=button(showArchived?'Recent projects':'Archived & deleted',()=>{
      showArchived=!showArchived;page=0;renderProjects();
    });
    toolbar.append(toggle);
    projects.body.replaceChildren(toolbar);
    if(!items.length){
      const releases=showArchived?[]:state.builds.filter(build=>build.status==='completed'&&matches(build.title)).slice(0,5);
      if(!releases.length){projects.body.append(note(query?'No matching projects.':showArchived?'No archived or deleted projects.':'No editable projects yet. Create an app or clone a repository.'));return;}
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
      const metadata=[project.deletedAt?'Trash':project.archivedAt?'Archived':project.repository?'GitHub repository':project.run?'Generated application':'Local project',
        expanded?.branch??project.branch,expanded?.stack?.join(', '),expanded?.status,(expanded?.updatedAt||project.updatedAt)?formatDate(expanded?.updatedAt||project.updatedAt):null].filter(Boolean).join(' · ');
      info.append(infoTop,element('small',metadata,'studio-muted'));
      item.append(info);
      if(!project.archivedAt&&!project.deletedAt)item.append(button('Inspect',()=>{insights.open=true;choose(project.id);insights.scrollIntoView({block:'nearest'});}));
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
      if(refreshSelection&&!insights.open){selection=undefined;details=null;}
      if(refreshSelection&&insights.open)await choose(state.projects.find(project=>project.id===selection)?.id??state.projects[0]?.id);
    }catch(error){
      if(current!==generation)return;
      message.textContent=error.status===401?'Open Settings to unlock your workspace.':error.message;
      message.append(error.status===401?link('Open Settings','settings','studio-link'):button('Retry',()=>load()));
    }
  }
  insights.ontoggle=()=>{
    if(insights.open&&state&&!selection)choose(state.projects[0]?.id);
  };
  return {open(){feedback.textContent='Generator · '+modelName();return load();},close(){generation++;pending?.abort();detailController?.abort();}};
}
