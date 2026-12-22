import { repositoryRoute } from '../../features/github/repositories.js';
import { settingsDestinations } from '../settings/destinations.js';

/**
 * @typedef {{id:string,title:string,description?:string,category:string,keywords:string[],
 * shortcut?:string,enabled:boolean,execute:()=>Promise<void>|void}} StudioCommand
 */
const define=(id,title,description,route,icon,keywords='',permission='public')=>({
  id,title,description,route,icon,keywords,permission,category:'Command'
});
export const categories={
  All:'search',Project:'projects',File:'code',Repository:'git',Agent:'cpu',
  Model:'spark',Settings:'settings',Profile:'layers',Command:'terminal'
};
const commandDefinitions=[
  define('home','Home','Open the Studio dashboard','home','home','overview start'),
  define('create','Create New Project','Open application generation','studio','spark','app build generate'),
  define('clone','Clone GitHub Repository','Start a real Git clone','clone','git','import repository','session'),
  define('projects','Open Project','Browse the project explorer','history','projects','recent files'),
  define('editor','Open Code Editor','Choose a working project in the editor','history','code','source edit','session'),
  define('assistant','Open AI Chat','Open the build assistant','studio','spark','brief conversation'),
  define('github','Open GitHub Manager','Browse repositories and account settings',repositoryRoute,'git','repositories sync','session'),
  define('source','Source Control','Open commits, diffs and repository status','source','git','git branch conflict','session'),
  define('agents','Start AI Agent','Configure an agent run with authorized tools','orchestration?tab=new','cpu','agent task run','session'),
  define('workflows','Workflows & Deployment','Open the workflow builder','workflows','workflow','automation release','session'),
  define('tests','Run Tests','Open Testing & Debugging','quality','testing','diagnostics quality','session'),
  define('technical','Technical Studio','Inspect architecture, databases and APIs','technical','technical-studio','schema architecture','session'),
  define('command-center','Project Command Center','Review project health and execution history','command','command-center','activity logs health','session'),
  define('extensions','Extensions','Manage workflow extensions','workflows/extensions','extensions','','session'),
  define('templates','Project Templates','Create a project from a starter','workflows/templates','templates','','session'),
  define('memory','Project Memory','Open project knowledge','library/knowledge','project-memory','knowledge','session'),
  define('prompts','Prompt Library','Open saved prompts and context','library','prompt-library','','session'),
  define('settings','Open Settings','Manage Studio configuration','settings','settings','preferences'),
  define('notifications','View Notifications','Read workspace events and approvals','notifications','bell','unread inbox','session'),
  define('profiles','Workspace Profiles','Create or restore a workspace layout','settings/workspace','layers','presets switch layout','session'),
  define('setup','Launch Setup Wizard','Configure GitHub, a model and your workspace','setup','spark','onboarding first run'),
  ...settingsDestinations.map(([title,id])=>({...define('settings:'+id,title,'Open this Settings section','settings/'+id,'settings','configuration','session'),category:'Settings'}))
];
export function createCommandRegistry(run){
  const rules=new Map();
  function register(command){
    /** @type {StudioCommand} */
    const entry={...command,enabled:command.enabled!==false,
      keywords:Array.isArray(command.keywords)?command.keywords:String(command.keywords??'').split(/\s+/).filter(Boolean),
      execute:command.execute??(()=>run?.(command.route))};
    rules.set(entry.id,entry);
    return ()=>{if(rules.get(entry.id)===entry)rules.delete(entry.id);};
  }
  commandDefinitions.forEach(register);
  return {register,list(authorized){return [...rules.values()].filter(item=>item.enabled&&(item.permission!=='session'||authorized));}};
}
export function rankCommands(items,query){
  const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return items.map((item,index)=>{
    const title=item.title.toLowerCase(),meta=[item.description,Array.isArray(item.keywords)?item.keywords.join(' '):item.keywords,item.category].join(' ').toLowerCase();
    let score=0;
    for(const word of words){
      if(title===word)score+=16;
      else if(title.startsWith(word))score+=10;
      else if(title.includes(word))score+=6;
      else if(meta.includes(word))score+=2;
      else return null;
    }
    return {item,score,index};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||a.index-b.index).map(({item})=>item);
}
