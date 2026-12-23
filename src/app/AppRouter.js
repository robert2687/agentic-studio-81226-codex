export const routeNames={
  home:'Home',studio:'Create Application',history:'Projects',application:'Edit Application',session:'Active Session',
  orchestration:'Agent Orchestration',workflows:'Workflows',technical:'Technical Studio',quality:'Testing & Debugging',
  command:'Command Center',library:'Prompt Library',settings:'Settings'
};
export const settingsRoutes=['general','appearance','workspace','providers','models','agents','routing','runtime','usage','security','notifications','automation','backup','diagnostics'];
export const projectId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function resolveRoute(fragment){
  const [route,query]=fragment.split('?');
  const parts=route.split('/');
  const [screen,section,id]=parts;
  if(screen==='settings'&&section==='github')return ['settings',route.slice(9)];
  if(screen==='settings'&&settingsRoutes.includes(section)&&parts.length===2)return ['settings',section];
  if(screen==='library'&&['lab','knowledge'].includes(section)&&(!id||projectId.test(id))&&parts.length<=3){
    return ['library',{tab:section==='lab'?'Test lab':'Knowledge',scope:id??''}];
  }
  if(screen==='quality'&&projectId.test(section)&&parts.length===2){
    const run=new URLSearchParams(query).get('run');
    return [screen,projectId.test(run)?{project:section,run}:section];
  }
  if(['command','technical'].includes(screen)&&projectId.test(section)&&parts.length===2)return [screen,section];
  if(screen==='edit'&&['run','project'].includes(section)&&projectId.test(id)&&parts.length===3){
    return ['application',[section,id,new URLSearchParams(query).get('file')]];
  }
  if(screen==='orchestration'&&['agents','runs'].includes(section)&&projectId.test(id)&&parts.length===3)return ['orchestration',{section,id}];
  if(screen==='orchestration'&&new URLSearchParams(query).get('tab')==='new')return ['orchestration',{section:'new'}];
  if(screen==='workflows'&&['templates','extensions','deployment','monitor'].includes(section)&&parts.length===2){
    const run=new URLSearchParams(query).get('run');
    return ['workflows',section==='monitor'&&projectId.test(run)?{section,run}:section];
  }
  if(screen==='run'&&projectId.test(section)&&parts.length===2)return ['session',section];
  if(screen==='run')return ['studio',undefined,{invalidRun:true}];
  return [Object.hasOwn(routeNames,route)&&route!=='application'?route:'home'];
}
export function navRoute(name,id){
  if(name==='settings'&&typeof id==='string'&&id.startsWith('github'))return 'settings/github/repositories';
  if(name==='library'&&id?.tab==='Knowledge')return 'library/knowledge';
  if(name==='workflows'&&typeof id==='string'&&id!=='monitor')return 'workflows/'+id;
  if(name==='settings'&&id==='runtime')return 'settings/runtime';
  if(name==='application')return 'history';
  return name;
}

// Deep links remain addressable even when the sidebar shows only their parent.
export function primarySection(name,id){
  const sections={
    session:'studio',application:'studio',quality:'studio',technical:'studio',library:'studio',
    command:'workflows',orchestration:'workflows'
  };
  return sections[name]??navRoute(name,id).split('/')[0];
}
