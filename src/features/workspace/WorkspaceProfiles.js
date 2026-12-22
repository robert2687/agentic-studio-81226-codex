import { storage,withLocalSession } from '../../app/AppProviders.js';
import { button,element,link } from '../../components/ui/elements.js';

const endpoint='workspace/profiles';
const profilePath=(id,action='')=>endpoint+'/'+encodeURIComponent(id)+(action?'/'+action:'');
const layoutKey='studio-applied-workspace-profile';

export function createProfileController(workspace,{captureEditor,restoreEditor}={}){
  let state,pending;
  const events=new EventTarget();
  function set(data){
    state=data;
    events.dispatchEvent(new Event('change'));
    return state;
  }
  async function refresh(){
    pending??=withLocalSession(endpoint).then(set).finally(()=>{pending=null;});
    return pending;
  }
  async function apply(profile){
    workspace.restoreProfile(profile.layout);
    if(profile.layout.editor)await restoreEditor?.(profile.layout.editor);
    storage.write(layoutKey,profile.id+':'+(profile.updatedAt??'built-in'));
  }
  async function initialize(){
    const view=await refresh();
    const profile=view.profiles.find(item=>item.id===(view.active??view.default));
    if(profile&&(view.active||view.default!=='standard')&&storage.read(layoutKey)!==profile.id+':'+(profile.updatedAt??'built-in'))await apply(profile);
  }
  return {
    refresh,initialize,events,state:()=>state,density:()=>workspace.preferences().density,setDensity:density=>workspace.change({density}),
    async activate(id){
      const data=await withLocalSession(profilePath(id,'activate'),{method:'POST'});
      const profile=data.profiles.find(item=>item.id===id);
      await apply(profile);return set(data);
    },
    async mutate(action,id,name){
      let response;
      if(action==='create')response=await withLocalSession(endpoint,{method:'POST',body:{name,layout:{...workspace.captureProfile(),editor:captureEditor?.()}}});
      else if(action==='save'||action==='rename')response=await withLocalSession(profilePath(id),{method:'PATCH',
        body:action==='save'?{layout:{...workspace.captureProfile(),editor:captureEditor?.()}}:{name}});
      else if(action==='delete')response=await withLocalSession(profilePath(id),{method:'DELETE'});
      else response=await withLocalSession(profilePath(id,action),{method:'POST',...(action==='duplicate'?{body:{name}}:{})});
      if(action==='save'&&response.active===id){
        const current=response.profiles.find(item=>item.id===id);
        storage.write(layoutKey,current.id+':'+current.updatedAt);
      }
      return set(response);
    }
  };
}

function editDialog(title,defaultName,save){
  const modal=element('dialog',undefined,'studio-palette studio-project-dialog');
  modal.setAttribute('aria-label',title);
  const name=element('input',undefined,'studio-search-input');
  name.required=true;name.maxLength=40;name.value=defaultName;
  name.setAttribute('aria-label','Profile name');
  const alert=element('p',undefined,'studio-muted');alert.role='status';
  const form=element('form'),actions=element('div',undefined,'studio-actions');
  const confirm=element('button','Save','primary');confirm.type='submit';
  actions.append(button('Cancel',()=>modal.close()),confirm);
  form.append(name,alert,actions);
  modal.append(element('h2',title),form);
  modal.onclose=()=>modal.remove();
  form.onsubmit=async event=>{
    event.preventDefault();confirm.disabled=true;
    try{await save(name.value);modal.close();}
    catch(error){alert.textContent=error.message;confirm.disabled=false;}
  };
  document.body.append(modal);modal.showModal();name.focus();
}

export function workspaceProfilesPanel(controller){
  const area=element('div',undefined,'studio-workspace-panel');
  const feedback=element('p',undefined,'studio-muted');feedback.role='status';
  const list=element('div',undefined,'studio-workspace-profiles');
  area.append(button('Create Profile',()=>editDialog('Create workspace profile','',name=>operate('create',null,name)),'primary'),feedback,list);
  async function operate(action,id,name){
    const data=action==='activate'?await controller.activate(id):await controller.mutate(action,id,name);
    if(area.isConnected){render(data);feedback.textContent=action==='activate'?'Workspace profile applied.':'Workspace profiles saved.';}
  }
  const attempt=fn=>async control=>{
    const target=control.currentTarget;target.disabled=true;
    try{await fn();}catch(error){feedback.textContent=error.message;}finally{target.disabled=false;}
  };
  function render(data){
    list.replaceChildren(...data.profiles.map(profile=>{
      const card=element('div',undefined,'studio-line');
      const heading=element('div');
      heading.append(element('strong',profile.name),element('small',[profile.description,data.active===profile.id?'Active':'',data.default===profile.id?'Default':''].filter(Boolean).join(' · '),'studio-muted'));
      const actions=element('div',undefined,'studio-actions');
      actions.append(button('Restore',attempt(()=>operate('activate',profile.id))),button('Set Default',attempt(()=>operate('default',profile.id))),
        button('Duplicate',()=>editDialog('Duplicate workspace profile',profile.name.slice(0,35)+' copy',name=>operate('duplicate',profile.id,name))));
      if(profile.route)actions.append(link('Open Workspace',profile.route,'studio-link'));
      if(profile.type==='custom')actions.append(
        button('Rename',()=>editDialog('Rename workspace profile',profile.name,name=>operate('rename',profile.id,name))),
        button('Save Current Layout',attempt(()=>operate('save',profile.id))),
        button('Delete',attempt(()=>window.confirm('Delete the saved profile “'+profile.name+'”?')?operate('delete',profile.id):undefined)));
      card.append(heading,actions);return card;
    }));
  }
  controller.refresh().then(render).catch(error=>{feedback.textContent=error.message;});
  return area;
}

export function mountWorkspaceMenu(controller){
  const menu=document.getElementById('workspace-profile-options');
  const label=document.getElementById('workspace-profile-label');
  const status=document.getElementById('workspace-profile-status');
  const render=()=>{
    const data=controller.state();
    if(!data)return;
    const active=data.profiles.find(item=>item.id===(data.active??data.default));
    label.textContent=active?.name??'Local Workspace';
    menu.replaceChildren(...data.profiles.map(profile=>{
      const control=button(profile.name,async()=>{
        control.disabled=true;
        try{await controller.activate(profile.id);menu.closest('details').open=false;status.textContent=profile.name+' profile applied.';}
        catch(error){status.textContent=error.message;control.disabled=false;}
      });
      if(profile.id===active?.id)control.setAttribute('aria-current','true');
      return control;
    }));
  };
  controller.events.addEventListener('change',render);
  menu.closest('details').addEventListener('toggle',event=>{
    if(event.currentTarget.open)controller.refresh().catch(error=>{status.textContent=error.message;});
  });
  render();
}
