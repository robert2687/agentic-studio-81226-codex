import { randomUUID } from 'node:crypto';
import { HttpProblem } from '../../../platform/http.mjs';
import { normalizeLayout, workspaceDefaults } from '../../features/workspace/profiles.js';

const timestamp=()=>new Date().toISOString();
const missing=()=>new HttpProblem(404,'profile_missing','Workspace profile not found.');
const cleanName=value=>{
  if(typeof value!=='string'||value.trim().length<1||value.trim().length>40||/[\x00-\x1f\x7f]/.test(value))throw Error('Enter a profile name between 1 and 40 characters.');
  return value.trim();
};
export function workspaceSettings({get,put}){
  const read=()=>get('profiles')??{custom:[],active:null,default:'standard'};
  const list=()=>{const {custom,active,default:defaultId}=read();return {profiles:[...workspaceDefaults,...custom],active,default:defaultId};};
  const find=(state,id)=>[...workspaceDefaults,...state.custom].find(item=>item.id===id);
  function mutate(action,id,body={}){
    const state=read(),profile=id?find(state,id):null;
    if(id&&!profile)throw missing();
    const editable=index=>{
      if(index<0)throw Error('Duplicate this built-in profile to customize it.');
      return state.custom[index];
    };
    const index=state.custom.findIndex(item=>item.id===id);
    const unique=(name)=>{if([...workspaceDefaults,...state.custom].some(item=>item.id!==id&&item.name.toLowerCase()===name.toLowerCase()))
      throw Error('A workspace profile already uses this name.');return name;};
    if(action==='create'||action==='duplicate'){
      if(state.custom.length>=30)throw Error('Save up to 30 custom profiles.');
      const name=unique(cleanName(body.name));
      if(profile?.name.toLowerCase()===name.toLowerCase())throw Error('Use a different name for the duplicate.');
      state.custom.push({id:randomUUID(),type:'custom',name,description:'Custom workspace profile',
        layout:normalizeLayout(action==='duplicate'?profile.layout:body.layout),createdAt:timestamp(),updatedAt:timestamp()});
    }else if(action==='update'){
      const item=editable(index);
      if(body.name===undefined&&body.layout===undefined)throw Error('Enter a new name or save a layout.');
      state.custom[index]={...item,...(body.name===undefined?{}:{name:unique(cleanName(body.name))}),
        ...(body.layout===undefined?{}:{layout:normalizeLayout(body.layout)}),updatedAt:timestamp()};
    }else if(action==='delete'){
      editable(index);
      state.custom.splice(index,1);
      if(state.active===id)state.active=null;
      if(state.default===id)state.default='standard';
    }else if(action==='activate')state.active=id;
    else if(action==='default')state.default=id;
    else throw Error('Choose a workspace profile action.');
    put('profiles',state);
    return list();
  }
  const empty=()=>({step:0,completed:[],done:false,paused:false,skipped:false});
  const onboarding=()=>get('onboarding')??empty();
  function saveOnboarding(body){
    if(body.action==='restart')return put('onboarding',{...empty(),updatedAt:timestamp()});
    const old=onboarding();
    if(body.action==='pause')return put('onboarding',{...old,paused:true,updatedAt:timestamp()});
    if(body.action==='skip')return put('onboarding',{...old,paused:false,done:true,skipped:true,updatedAt:timestamp()});
    if(body.action==='finish'){
      if(old.step!==6)throw Error('Review the setup summary before finishing.');
      return put('onboarding',{...old,completed:[...new Set([...old.completed,6])],paused:false,done:true,skipped:false,updatedAt:timestamp()});
    }
    if(!['next','back','optional','resume'].includes(body.action)||old.done)throw Error('Reopen setup to change its progress.');
    const step=body.action==='next'||body.action==='optional'?Math.min(6,old.step+1):body.action==='back'?Math.max(0,old.step-1):old.step;
    const completed=body.action==='next'?[...new Set([...old.completed,old.step])]:old.completed;
    return put('onboarding',{...old,step,completed,paused:false,updatedAt:timestamp()});
  }
  return {list,mutate,onboarding,saveOnboarding};
}
