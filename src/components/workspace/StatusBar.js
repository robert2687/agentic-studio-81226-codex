import { withLocalSession } from '../../app/AppProviders.js';
import { runtimeStatus } from '../../features/runtime/runtime.js';

export function mountStatusBar(){
  const get=id=>document.getElementById('status-'+id);
  let sequence=0;
  let project='';
  function model(value){get('model').textContent=value||'Model settings';}
  function runtime(ok){get('runtime').textContent=ok?'Runtime online':'Runtime unreachable';get('runtime').dataset.tone=ok?'good':'bad';}
  async function jobs(){
    try{
      const data=await runtimeStatus();
      runtime(true);
      get('jobs').textContent=data.builds===1?'1 build running':data.builds+' builds running';
    }catch{runtime(false);get('jobs').textContent='Build activity unavailable';}
  }
  return {model,runtime,jobs,async context(id){
    if(id===project)return;
    project=id||'';
    const current=++sequence;
    const target=project;
    get('project').textContent=target?'Loading project…':'Local workspace';
    get('project').href=target?'#edit/project/'+target:'#history';
    get('git').textContent='Source Control';
    get('sync').textContent='GitHub';
    if(!target)return;
    try{
      const data=await withLocalSession('studio/project/'+target);
      if(sequence!==current)return;
      get('project').textContent=data.name;
      get('git').textContent=data.branch??'Branch unavailable';
      get('sync').textContent=data.repository?(data.synchronizedAt?'Repository synced':'Sync pending'):'GitHub disconnected';
    }catch{if(sequence===current)get('project').textContent='Project details unavailable';}
  }};
}
