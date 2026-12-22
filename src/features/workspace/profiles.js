const panels=new Set(['navigation','main','assistant','editor','preview','source-control','terminal','explorer','settings',
  'application-files','application-surface','application-inspector','application-diagnostics','technical-navigation','technical-editor','technical-inspector']);
const modes=['docked','floating','maximized','minimized'];
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const finite=(value,min,max)=>Number.isFinite(value)?clamp(Math.round(value),min,max):undefined;

export function normalizeLayout(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Provide a workspace layout.');
  const geometry={};
  for(const [name,state] of Object.entries(value.geometry??{})){
    if(!panels.has(name)||!state||typeof state!=='object')continue;
    const clean={};
    for(const key of ['mode','previous','returnMode'])if(modes.includes(state[key]))clean[key]=state[key];
    if(typeof state.collapsed==='boolean')clean.collapsed=state.collapsed;
    for(const key of ['width','height','dockWidth','dockHeight','x','y']){
      const dimension=finite(state[key],['x','y'].includes(key)?0:48,3840);
      if(dimension!==undefined)clean[key]=dimension;
      else if(state[key]===null&&['dockWidth','dockHeight'].includes(key))clean[key]=null;
    }
    geometry[name]=clean;
  }
  const file=value=>typeof value==='string'&&value.length>0&&value.length<=700&&!/[\\\x00-\x1f\x7f]/.test(value)&&
    value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&part.toLowerCase()!=='.git');
  const editor=value.editor;
  const tabs=editor&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(editor.project)
    ?{project:editor.project,mode:['code','visual','preview','ai'].includes(editor.mode)?editor.mode:'code',
      active:file(editor.active)?editor.active:'',tabs:Array.isArray(editor.tabs)?[...new Set(editor.tabs.filter(file))].slice(0,20):[]}
    :undefined;
  return {geometry,editor:tabs,sidebarWidth:finite(value.sidebarWidth,160,400),assistantShare:finite(value.assistantShare,25,55),
    density:['compact','comfortable','spacious'].includes(value.density)?value.density:'comfortable',
    scale:[80,90,100,110,125].includes(value.scale)?value.scale:100};
}

function profile(id,name,description,route,layout){
  return {id,name,description,route,layout:normalizeLayout(layout),type:'built-in'};
}
const panel=mode=>({mode});
export const workspaceDefaults=[
  profile('standard','Standard','Balanced project workspace.','studio',{sidebarWidth:240,assistantShare:32}),
  profile('developer','Developer','Code editor, project explorer and terminal.','studio',{sidebarWidth:224,assistantShare:27,geometry:{editor:panel('docked'),terminal:{dockHeight:245}}}),
  profile('debugging','Debugging','Expanded terminal and application diagnostics.','quality',{sidebarWidth:225,assistantShare:29,geometry:{editor:panel('docked'),terminal:{dockHeight:375},'application-diagnostics':{mode:'docked',dockHeight:340}}}),
  profile('design','Design','Larger preview and a wider component inspector.','studio',{sidebarWidth:212,assistantShare:25,geometry:{preview:panel('docked'),main:panel('minimized'),'application-inspector':{dockWidth:390}}}),
  profile('ai-orchestration','AI Orchestration','Expanded assistant and execution logs.','orchestration',{sidebarWidth:232,assistantShare:50,geometry:{terminal:{dockHeight:300},assistant:panel('docked')}}),
  profile('github','GitHub','Source control with room for repository history and diffs.','settings/github/repositories',{sidebarWidth:230,assistantShare:25,geometry:{'source-control':panel('docked'),main:panel('minimized')}}),
  profile('focus','Focus Mode','Prioritize the primary editor area.','studio',{sidebarWidth:180,assistantShare:25,density:'compact',geometry:{navigation:{collapsed:true},main:panel('minimized'),editor:panel('docked'),assistant:panel('minimized'),terminal:panel('minimized'),explorer:panel('minimized'),'application-files':panel('minimized'),'application-inspector':panel('minimized'),'application-diagnostics':panel('minimized')}})
];
