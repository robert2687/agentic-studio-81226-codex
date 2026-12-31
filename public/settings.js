import { element as node } from '/src/components/ui/elements.js';
import { githubSettings } from './github.js';

import { appearance, appearanceDefaults, saveAppearance, validateAppearance } from './appearance.js';

const sections={
  mcp:['MCP Manager','Docker Gateway, tool permissions and activity'],
  overview:['General','Configure defaults for new builds'],
  providers:['AI Providers','Manage endpoints and credentials'],
  models:['Model Registry','Configure and test available models'],
  agents:['Agent Configuration','Manage role instructions and limits'],
  routing:['Model Routing','Choose primary and fallback models'],
  integrations:['GitHub Integration','Manage repositories and delivery workflows'],
  workspace:['Editor & Workspace','Customize panels and layouts'],
  appearance:['Appearance','Personalize the interface, editor, and preview'],
  runtime:['Execution Runtime','Manage local and remote model endpoints'],
  usage:['Usage & Billing','Review requests and estimated spend'],
  notifications:['Notifications','Choose which workspace events to receive'],
  security:['Security','Manage encrypted credentials and audit activity'],
  automation:['Automation','Configure workflows and approvals'],
  backup:['Data & Backup','Export and restore Studio configuration'],
  diagnostics:['Diagnostics','Inspect the runtime and settings database']
};
const settingsIndex={
  mcp:['Gateway','Servers','Tool permissions','Pending approvals','Execution history'],
  overview:['Build type','Build mode','Default model','Temperature','Top P','Maximum output tokens','Request timeout','Retry attempts','Streaming'],
  providers:['Add Provider','Provider name','Provider type','API base URL','API key','Organization ID','Project ID','Connection timeout','Custom headers','Test Connection'],
  models:['Add Custom Model','Model identifier','Model capabilities','Context window','Input cost per million tokens','Output cost per million tokens','API endpoint override'],
  agents:['Agent name','Enabled','System instructions','Maximum requests','Failure policy','Context permissions'],
  routing:['Primary model','Fallback model','Temperature','Maximum output tokens','Timeout (ms)','Retry attempts','Other agent overrides (JSON)'],
  integrations:['Accounts','Repositories','Source Control','Branches','Pull Requests','GitHub Actions','Synchronization','Security'],
  workspace:['Enable resizable panels','Enable floating windows','Enable snap-to-edge','Remember workspace layout','Workspace scale','Panel density','Default layout','Reset Workspace Layout','Save Custom Layout','Restore Custom Layout'],
  appearance:['Theme','Accent color','Custom color','Editor font','Font size','Line spacing','Word wrap','Line numbers','Minimap','Syntax highlighting','Preview viewport','Viewport width','Viewport height'],
  runtime:['Add local runtime','Default runtime model','Available models','Test Connection'],
  usage:['Time range','Daily budget (USD)','Monthly budget (USD)','Warning threshold (%)','Enforce spending limits'],
  notifications:['In-app notifications','Browser notifications','Do Not Disturb','Notification Retention'],
  security:['Credential vault','Saved credentials','Audit activity'],
  automation:['Workflow permissions','Approval requirements','Run workflow','Repository publishing','Credential changes'],
  backup:['Download backup','Restore backup'],
  diagnostics:['Runtime health','Audit activity','Test provider connections']
};
const labels={
  chat:'Chat / Text Generation',code:'Code Generation',reasoning:'Reasoning',vision:'Vision',embeddings:'Embeddings',multimodal:'Multimodal',
  tools:'Tool Calling',json:'Structured JSON',streaming:'Streaming',images:'Image Input',functions:'Function Calling',
  sampling:'Temperature / Top P',penalties:'Frequency / Presence Penalties',seed:'Seed',legacyTokens:'Legacy max_tokens'
};
const fields={
  temperature:['Temperature',0,2,.05],top_p:['Top P',0,1,.05],max_tokens:['Maximum output tokens',1,32768,1],
  timeout:['Request timeout (ms)',500,180000,100],retries:['Retry attempts',0,3,1],
  streaming:['Streaming'],json:['Structured JSON output'],tools:['Tool calling preference'],fallback:['Fallback enabled']
};
const statusLabels={connected:'Connected',untested:'Not tested',disabled:'Disabled',auth:'Authentication failed',timeout:'Timeout',limited:'Rate limited',invalid:'Invalid endpoint or request',missing:'Model or endpoint not found',unavailable:'Provider unavailable',budget:'Budget limit'};
const date=value=>value?new Date(value).toLocaleString():'—';
const money=value=>value==null?'—':new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:6}).format(value);
const count=value=>Number(value??0).toLocaleString();
const button=(text,handler,kind='subtle')=>{
  const element=node('button',text,kind);
  element.type='button';
  element.addEventListener('click',handler);
  return element;
};
function row(...children){const wrapper=node('div',undefined,'settings-actions');wrapper.append(...children);return wrapper;}
function card(title,description,...children){
  const element=node('section',undefined,'config-card');
  element.append(node('h3',title));
  if(description) element.append(node('p',description,'config-description'));
  element.append(...children);
  return element;
}
function badge(status){
  const element=node('span',statusLabels[status]??statusLabels.untested,'config-badge');
  element.dataset.status=status??'untested';
  return element;
}
function options(pairs,selected){
  const select=node('select');
  for(const [value,title] of pairs){const option=node('option',title);option.value=value;select.append(option);}
  select.value=selected??pairs[0]?.[0]??'';
  return select;
}
function input(value='',type='text'){
  const control=node('input');control.type=type;control.value=value??'';
  return control;
}
function label(title,control,help){
  const wrapper=node('label',undefined,'config-field');
  wrapper.append(node('span',title),control);
  if(help) wrapper.append(node('small',help));
  return wrapper;
}
function textArea(value){const control=node('textarea');control.value=value;control.rows=3;return control;}
function json(value){return Object.keys(value??{}).length?JSON.stringify(value,null,2):'';}
function fieldGrid(...children){const grid=node('div',undefined,'config-fields');grid.append(...children);return grid;}
function num(control){return control.value===''?null:Number(control.value);}
function empty(message){return node('p',message,'config-empty');}
function table(headers,rows){
  const wrapper=node('div',undefined,'config-table-wrap');
  const element=node('table',undefined,'config-table');
  const thead=node('thead'),heading=node('tr');
  heading.append(...headers.map(value=>{const cell=node('th',value);cell.scope='col';return cell;}));thead.append(heading);
  const tbody=node('tbody');
  for(const values of rows){
    const tr=node('tr');
    for(const value of values){const td=node('td');td.append(value instanceof Node?value:document.createTextNode(String(value??'—')));tr.append(td);}
    tbody.append(tr);
  }
  element.append(thead,tbody);wrapper.append(element);return wrapper;
}
async function request(path='',method='GET',body,signal){
  const response=await fetch('/api/settings'+path,{
    method,signal,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  });
  const result=await response.json();
  if(!response.ok) throw Object.assign(Error(result.error??'Request failed.'),{status:response.status});
  return result;
}

export function mountSettings(root,onChanged,workspace,integration={}){
  let state,section=integration.section??'overview',loading=false,filter='',search='',usageRange='7',from='',to='';
  const shell=node('div',undefined,'config-layout');
  const nav=node('nav',undefined,'config-nav');
  nav.setAttribute('aria-label','Settings sections');
  const sidebar=node('div',undefined,'config-sidebar');
  const settingsSearch=input('','search');
  settingsSearch.placeholder='Search settings';
  settingsSearch.setAttribute('aria-label','Search settings');
  const matches=node('div',undefined,'config-search-results');
  matches.hidden=true;
  const searchStatus=node('p',undefined,'sr-only');
  searchStatus.setAttribute('role','status');
  sidebar.append(settingsSearch,searchStatus,matches,nav);
  const content=node('div',undefined,'config-content');
  const live=node('p',undefined,'config-live');
  live.setAttribute('role','status');
  const screen=node('div');
  const dialog=node('dialog',undefined,'config-dialog');
  shell.append(sidebar,content);
  content.append(live,screen);
  root.replaceChildren(shell,dialog);
  const notify=(message='',error=false)=>{
    live.textContent=message;
    live.classList.toggle('error',error);
  };
  function openSection(next,target){
    section=next;notify();render();root.scrollTop=0;
    if(!target) return;
    focusOption(target);
  }
  function focusOption(target){
    requestAnimationFrame(()=>{
      const normalize=value=>value.trim().toLowerCase();
      const names=[...screen.querySelectorAll('label span, button, summary, h2, h3, h4')];
      const match=names.find(item=>normalize(item.textContent)===normalize(target))
        ??names.find(item=>normalize(item.textContent).startsWith(normalize(target)));
      if(!match) return;
      const details=match.closest('details');if(details)details.open=true;
      const field=match.closest('label');
      if(field?.hidden){
        const related=target==='Custom color'?'Accent color':'Preview viewport';
        focusOption(related);return;
      }
      const focus=field?.querySelector('input,select,textarea')??match;
      if(focus.tabIndex<0) focus.tabIndex=-1;
      focus.focus({preventScroll:true});
      match.scrollIntoView({block:'nearest'});
      match.classList.add('config-search-match');
      setTimeout(()=>match.classList.remove('config-search-match'),1400);
    });
  }
  settingsSearch.addEventListener('input',()=>{
    const terms=settingsSearch.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    matches.hidden=!terms.length;
    if(!terms.length){matches.replaceChildren();searchStatus.textContent='';return;}
    const entries=Object.entries(sections).flatMap(([key,[title]])=>[title,...settingsIndex[key]].map(name=>({key,title,name})));
    const found=entries.filter(item=>terms.every(term=>(item.name+' '+item.title).toLowerCase().includes(term)));
    searchStatus.textContent=found.length+' matching settings';
    matches.replaceChildren(...(found.length?found.slice(0,20).map(({key,title,name})=>{
      const item=button(name,()=>{
        settingsSearch.value='';matches.hidden=true;openSection(key,name);
        const modalEntries={providers:{'Provider name':'Add Provider','Provider type':'Add Provider','API base URL':'Add Provider','API key':'Add Provider','Organization ID':'Add Provider','Project ID':'Add Provider','Connection timeout':'Add Provider','Custom headers':'Add Provider'},
          models:{'Model identifier':'Add Custom Model','Model capabilities':'Add Custom Model','Context window':'Add Custom Model','Input cost per million tokens':'Add Custom Model','Output cost per million tokens':'Add Custom Model','API endpoint override':'Add Custom Model'}};
        const trigger=modalEntries[key]?.[name];
        if(trigger){
          [...screen.querySelectorAll('button')].find(control=>control.textContent.includes(trigger))?.click();
          requestAnimationFrame(()=>[...dialog.querySelectorAll('label span,legend')].find(label=>label.textContent.toLowerCase().startsWith(name.toLowerCase()))?.closest('label')?.querySelector('input, select, textarea')?.focus());
        }
      },'config-search-result');
      if(title!==name)item.append(node('small',title));
      return item;
    }):[empty('No matching settings.')]));
  });
  settingsSearch.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'&&!matches.hidden){event.preventDefault();matches.querySelector('button')?.focus();}
    if(event.key==='Escape'){settingsSearch.value='';settingsSearch.dispatchEvent(new Event('input'));}
  });
  function browserModelOptions(includeCurrent=''){
    const enabled=state.models.filter(model=>model.type!=='embeddings'&&state.providers.find(provider=>provider.id===model.provider)?.enabled);
    const result=enabled.map(model=>[model.id,model.name]);
    if(includeCurrent&&!result.some(([id])=>id===includeCurrent)){
      const current=state.models.find(model=>model.id===includeCurrent);
      if(current) result.push([current.id,current.name+' (unavailable)']);
    }
    return result;
  }
  function providerName(model){return state.providers.find(provider=>provider.id===model.provider)?.name??'—';}
  function modelStatus(model){return state.providers.find(provider=>provider.id===model.provider)?.enabled?model.test?.status:'disabled';}
  function summaryReport(report){return statusLabels[report.status]+'. '+report.message+' '+report.latency+' ms.';}
  async function refresh(message){
    state=await request();
    if(onChanged) await onChanged();
    render();
    if(message) notify(message);
  }
  async function perform(control,operation,success){
    control.disabled=true;
    notify();
    try{
      const result=await operation();
      await refresh(typeof success==='function'?success(result):success);
    }catch(error){notify(error.message,true);}
    finally{control.disabled=false;}
  }
  function dialogForm(title,build,save,extras=[]){
    const heading=node('h2',title);
    heading.id='settings-dialog-title';
    dialog.setAttribute('aria-labelledby',heading.id);
    const form=node('form',undefined,'config-form');
    const error=node('p',undefined,'config-live error');error.setAttribute('role','alert');
    const fields=build();
    const submit=node('button','Save','primary');submit.type='submit';
    form.append(fields,error,row(...extras,button('Cancel',()=>dialog.close()),submit));
    dialog.replaceChildren(heading,form);
    form.onsubmit=async event=>{
      event.preventDefault();
      submit.disabled=true;
      error.textContent='';
      try{await save();dialog.close();await refresh('Configuration saved.');}
      catch(failure){error.textContent=failure.message;}
      finally{submit.disabled=false;}
    };
    dialog.showModal();
  }
  function confirmDelete(title,message,operation){
    dialogForm(title,()=>node('p',message),operation);
    dialog.querySelector('button[type="submit"]').textContent='Delete';
  }
  function providerDialog(provider,localOnly=false) {
    const types=Object.entries(state.types).filter(([,type])=>!localOnly||type.local);
    const kind=options(types.map(([id,value])=>[id,value.label]),provider?.type);
    const name=input(provider?.name);
    const base=input(provider?.base??state.types[kind.value].base,'url');
    const apiKey=input('','password');apiKey.autocomplete='new-password';
    apiKey.disabled=!state.security.encryptionReady;
    const organization=input(provider?.organization);
    const project=input(provider?.project);
    const headers=textArea('');
    headers.disabled=!state.security.encryptionReady;
    const timeout=input(provider?.timeout??15000,'number');
    timeout.min='500';timeout.max='180000';timeout.required=true;
    const overrides=textArea(json(provider?.parameters));
    name.required=true;base.required=true;
    kind.onchange=()=>{base.value=state.types[kind.value].base;};
    dialogForm(provider?'Edit provider':'Add provider',()=>fieldGrid(
      label('Provider name',name),label('Provider type',kind),label('API base URL',base),
      label('API key',apiKey,provider?.credential?'A credential is saved. Leave blank to keep it.':state.security.encryptionReady?'Optional for local runtimes.':'Enable credential storage in API Keys & Security.'),
      label('Organization ID',organization),label('Project ID',project),label('Connection timeout (ms)',timeout),
      label('Custom headers (JSON)',headers,'Stored encrypted. Leave blank to keep saved headers.'),
      label('Generation overrides (JSON)',overrides)
    ),()=>request('/providers'+(provider?'/'+provider.id:''),provider?'PATCH':'POST',{
      name:name.value,type:kind.value,base:base.value,organization:organization.value,project:project.value,timeout:num(timeout),
      confirm:true,apiKey:apiKey.value,...(headers.value.trim()?{headers:JSON.parse(headers.value)}:{}),parameters:JSON.parse(overrides.value||'{}')
    }));
    dialog.querySelector('button[type="submit"]').textContent='Save Provider';
  }
  function modelDialog(model,providerId) {
    if(!state.providers.length){section='providers';render();notify('Add a provider before configuring a model.');return;}
    const existing=Boolean(model?.id);
    const name=input(model?.name),identifier=input(model?.identifier),end=input(model?.endpoint,'url');
    const provider=options(state.providers.map(value=>[value.id,value.name]),model?.provider??providerId);
    const kind=options(state.modelTypes.map(value=>[value,labels[value]]),model?.type);
    const key=input('','password');key.autocomplete='new-password';key.disabled=!state.security.encryptionReady;
    const context=input(model?.context??8192,'number'),max=input(model?.max??2048,'number');
    context.required=true;context.min='128';context.max='10000000';max.required=true;max.min='1';max.max='32768';
    name.required=true;identifier.required=true;
    const inputPrice=input(model?.inputPrice,'number'),outputPrice=input(model?.outputPrice,'number');
    for(const control of [inputPrice,outputPrice]){control.min='0';control.step='any';}
    const parameters=textArea(json(model?.parameters));
    const checks=state.capabilities.map(flag=>{
      const checkbox=input('','checkbox');checkbox.checked=model?.capabilities.includes(flag)??false;
      return [flag,checkbox];
    });
    const flags=node('fieldset',undefined,'config-flags');flags.append(node('legend','Model capabilities'),...checks.map(([flag,control])=>label(labels[flag],control)));
    const payload=()=>({
      name:name.value,identifier:identifier.value,provider:provider.value,type:kind.value,endpoint:end.value,confirm:true,apiKey:key.value,context:num(context),max:num(max),
      inputPrice:num(inputPrice),outputPrice:num(outputPrice),capabilities:checks.filter(([,control])=>control.checked).map(([flag])=>flag),
      parameters:JSON.parse(parameters.value||'{}')
    });
    const outlet=node('p',undefined,'config-live');outlet.setAttribute('role','status');
    const test=button('Test Model',async event=>{
      if(!dialog.querySelector('form').reportValidity()) return;
      const control=event.currentTarget;control.disabled=true;
      outlet.textContent='Testing model…';
      try {
        const saved=existing?{savedId:model.id}:{};
        outlet.textContent=summaryReport(await request('/models/test','POST',{...saved,...payload()}));
      }catch(error){outlet.textContent=error.message;}
      finally{control.disabled=false;}
    });
    dialogForm(existing?'Configure model':'Add Custom Model',()=>fieldGrid(
      label('Model display name',name),label('Model identifier',identifier),label('Provider',provider),label('Model type',kind),
      label('API endpoint override',end,'Leave blank to use the provider’s base URL.'),label('API key / saved credential',key,model?.credential?'Leave blank to keep the saved model credential.':'Leave blank to use the provider credential.'),
      label('Context window',context),label('Maximum output tokens',max),
      label('Input cost per million tokens (USD)',inputPrice),label('Output cost per million tokens (USD)',outputPrice),
      flags,label('Custom parameters (JSON)',parameters,'Supported keys include temperature, top_p, max_tokens, frequency_penalty, presence_penalty, and seed.'),outlet
    ),()=>request('/models'+(existing?'/'+model.id:''),existing?'PATCH':'POST',payload()),[test]);
    dialog.querySelector('button[type="submit"]').textContent='Save Model';
  }
  function credentialsDialog(kind,item){
    const key=input('','password');key.autocomplete='new-password';
    const headers=textArea('');
    dialogForm(item.credential?'Replace credential':'Add credential',()=>fieldGrid(
      label('API key',key,'Your existing credential is never shown.'),
      ...(kind==='providers'?[label('Custom headers (JSON)',headers)]:[])
    ),()=>request('/'+kind+'/'+item.id+'/credential','PUT',{confirm:true,apiKey:key.value,...(headers.value.trim()?{headers:JSON.parse(headers.value)}:{})}));
  }

  function overview(){
    const current=state.profile.defaultModel;
    const choice=options([['','Built-in generator'],['agent','Agent-specific model routing'],...browserModelOptions(current)],current==='local'?'':current);
    const counts=node('div',undefined,'config-stats');
    for(const [value,title] of [[state.providers.length,'Providers'],[state.models.length,'Registered models'],[state.providers.filter(provider=>provider.test?.status==='connected'&&provider.enabled).length,'Connected providers']]){
      const cell=node('div');cell.append(node('strong',value),node('span',title));counts.append(cell);
    }
    const save=button('Save default',event=>perform(event.currentTarget,()=>request('/profile','PUT',{defaultModel:choice.value}),'Default model saved.'),'primary');
    return [card('Configuration overview','Manage real provider connections and choose the models Studio will use.',counts,...(integration.openSetup?[row(button('Setup Wizard',integration.openSetup,'primary'))]:[])),
      card('Default generation model','Used for new builds when no model has been chosen in the build form.',label('Default model',choice),row(save))];
  }

  function providers(localOnly=false) {
    const list=state.providers.filter(provider=>!localOnly||state.types[provider.type].local);
    const add=button(localOnly?'Add local runtime':'Add Provider',()=>providerDialog(undefined,localOnly),'primary');
    const cards=list.map(provider=>{
      const status=provider.enabled?provider.test?.status:'disabled';
      const test=button('Test Connection',event=>perform(event.currentTarget,()=>request('/providers/'+provider.id+'/test','POST'),summaryReport));
      test.disabled=!provider.enabled;
      const name=node('div',undefined,'config-card-title');
      name.append(node('span',state.types[provider.type].label),badge(status));
      const info=node('dl',undefined,'config-details');
      for(const [title,value] of [['Endpoint',provider.base],['Timeout',provider.timeout+' ms'],['Last test',date(provider.test?.time)],['Response latency',provider.test?.latency==null?'—':provider.test.latency+' ms'],['Credential',provider.credential?'Saved ••••••••':'None']]){
        info.append(node('dt',title),node('dd',value));
      }
      const controls=row(test,button('Edit Provider',()=>providerDialog(provider,localOnly)),
        button(provider.enabled?'Disable':'Enable',event=>perform(event.currentTarget,()=>request('/providers/'+provider.id,'PATCH',{enabled:!provider.enabled}),'Provider updated.')),
        button('Delete Provider',()=>confirmDelete('Delete provider?','Remove its registered models before deleting this provider.',()=>request('/providers/'+provider.id,'DELETE')),'subtle danger-text'));
      const detail=card(provider.name,undefined,name,info,...(provider.test?[node('p',provider.test.message,'config-description')]:[]));
      if(localOnly){
        const known=provider.discovered??[];
        detail.append(node('h4','Available models'),known.length
          ? row(...known.slice(0,40).map(identifier=>button(identifier,()=>modelDialog({identifier,provider:provider.id,name:identifier,type:'chat',capabilities:[],context:8192,max:2048},provider.id))))
          : empty('Test the connection to discover local models.'),node('p','Last successful request: '+date(provider.test?.status==='connected'?provider.test.time:provider.lastSuccess),'config-description'));
      }
      detail.append(controls);return detail;
    });
    const health=node('dl',undefined,'config-details');
    for(const provider of list){
      const test=provider.test;
      const key=provider.credential||state.models.some(model=>model.provider===provider.id&&model.credential);
      const recent=provider.lastSuccess&&(!test?.time||provider.lastSuccess>test.time);
      let label='Untested';
      if(!provider.enabled)label='Unavailable';
      else if(recent||test?.status==='connected')label='Connected';
      else if(test?.status==='limited')label='Rate limited';
      else if(!key&&!state.types[provider.type].local&&provider.type!=='custom')label='Missing API key';
      else if(test?.status==='missing')label='Unavailable';
      else if(test?.status&&test.status!=='untested')label='Connection failed';
      else if(provider.discovered?.length)label='Available';
      health.append(node('dt',provider.name),node('dd',label));
    }
    return [row(add),...(list.length?[card('Provider health','Last recorded status. Test a connection to refresh it.',health)]:[]),...cards,...(!list.length?[card(localOnly?'No local runtimes':'No providers configured',localOnly?'Add an Ollama or OpenAI-compatible runtime running on this machine.':'Add a provider to save endpoints and begin testing connections.')]:[])];
  }

  function models(){
    const query=input(search,'search');query.placeholder='Search model, ID, or provider';
    const selector=options([['','All Models'],['cloud','Cloud Models'],['local','Local Models'],['custom','Custom Models'],['active','Active Models']],filter);
    const rows=node('div');
    const found=node('p',undefined,'config-description');found.setAttribute('role','status');
    const draw=()=>{
      const q=search.trim().toLowerCase();
      const matches=state.models.filter(model=>{
        const provider=state.providers.find(p=>p.id===model.provider);
        const local=state.types[provider.type].local;
        return (!q||[model.name,model.identifier,provider.name].some(value=>value.toLowerCase().includes(q))) &&
          (!filter||filter==='local'&&local||filter==='cloud'&&!local||filter==='custom'&&['custom','local-compatible'].includes(provider.type)||filter==='active'&&provider.enabled&&model.type!=='embeddings');
      });
      found.textContent=matches.length+' of '+state.models.length+' models';
      rows.replaceChildren(matches.length?table(['Model','Provider','Model ID','Type','Connection','Context','Input / output per 1M','Actions'],matches.map(model=>{
        const choose=button('Select default',event=>perform(event.currentTarget,()=>request('/profile','PUT',{defaultModel:model.id}),'Default model selected.'));
        choose.disabled=model.type==='embeddings'||modelStatus(model)==='disabled'||state.profile.defaultModel===model.id;
        const test=button('Test',event=>perform(event.currentTarget,()=>request('/models/'+model.id+'/test','POST'),summaryReport));
        test.disabled=modelStatus(model)==='disabled';
        return [model.name,providerName(model),model.identifier,labels[model.type],badge(modelStatus(model)),count(model.context),money(model.inputPrice)+' / '+money(model.outputPrice),
          row(choose,button('Configure',()=>modelDialog(model)),test,button('Duplicate',event=>perform(event.currentTarget,()=>request('/models/'+model.id+'/duplicate','POST'),'Model duplicated. Review the saved credential before use.')),
            button('Delete',()=>confirmDelete('Delete model?','The model and any model-specific credential will be removed. Assigned routes will be cleared.',()=>request('/models/'+model.id,'DELETE')),'subtle danger-text'))];
      })):empty(state.models.length?'No models match your filters.':'Add a model with its provider’s exact identifier.'));
    };
    query.oninput=()=>{search=query.value;draw();};
    selector.onchange=()=>{filter=selector.value;draw();};
    draw();
    const presets=[];
    for(const provider of state.providers.filter(item=>item.enabled&&item.type==='gemini')){
      const normalize=id=>id.replace(/^models\//,'');
      const available=new Set((provider.discovered??[]).map(normalize));
      const registered=new Set(state.models.filter(m=>m.provider===provider.id).map(m=>normalize(m.identifier)));
      for(const [identifier,name] of [
        ['gemini-2.5-flash','Gemini 2.5 Flash'],['gemini-2.5-pro','Gemini 2.5 Pro'],
        ['gemini-3.1-pro-preview','Gemini 3.1 Pro (Preview)'],['gemini-3.5-flash','Gemini 3.5 Flash'],
        ['gemini-3.1-flash-lite','Gemini 3.1 Flash Lite']
      ]){
        if(!available.has(identifier)||registered.has(identifier))continue;
        presets.push(button('+ '+name+' · '+provider.name,()=>modelDialog({
          name,identifier,provider:provider.id,type:'multimodal',capabilities:['json','images'],
          context:32768,max:16384,parameters:{timeout:180000,max_tokens:16384}
        },provider.id)));
      }
    }
    return [row(button('+ Add Custom Model',()=>modelDialog(),'primary'),...presets),card('Registered models','Use the exact model identifier supplied by your provider.',fieldGrid(label('Search models',query),label('Model filter',selector)),found,rows)];
  }

  function routing(){
    return [card('Agent-specific routing','Choose Agent-specific model routing in the build form. Research and design can inform the plan. Coding, review, and testing models provide advice alongside Studio’s renderer and checks.'),
      ...Object.entries(state.agentRoles).map(([role,title])=>{
        const current=state.routing[role];
        const available=browserModelOptions(current.primary).filter(([id])=>role!=='coding'||['code','reasoning','chat','multimodal'].includes(state.models.find(model=>model.id===id)?.type));
        const none=['','Use default'];
        const primary=options([none,...available],current.primary);
        const fallback=options([['','No fallback model'],...available],current.fallback);
        const temperature=input(current.parameters.temperature,'number');temperature.step='.05';temperature.min='0';temperature.max='2';
        const max=input(current.parameters.max_tokens,'number');max.min='1';max.max='32768';
        const timeout=input(current.parameters.timeout,'number');timeout.min='500';timeout.max='180000';
        const retries=input(current.parameters.retries,'number');retries.min='0';retries.max='3';
        const directKeys=['temperature','max_tokens','timeout','retries'];
        const overrides=textArea(json(Object.fromEntries(Object.entries(current.parameters).filter(([key])=>!directKeys.includes(key)))));
        const parameters=()=>({...JSON.parse(overrides.value||'{}'),...Object.fromEntries(
          Object.entries({temperature:num(temperature),max_tokens:num(max),timeout:num(timeout),retries:num(retries)}).filter(([,value])=>value!==null)
        )});
        const save=button('Save route',event=>perform(event.currentTarget,()=>request('/routing/'+role,'PUT',{primary:primary.value,fallback:fallback.value,parameters:parameters()}),'Route saved.'),'primary');
        return card(title,undefined,fieldGrid(label('Primary model',primary),label('Fallback model',fallback),label('Temperature',temperature),label('Maximum output tokens',max),label('Timeout (ms)',timeout),label('Retry attempts',retries),label('Other agent overrides (JSON)',overrides)),row(save));
      })];
  }

  function generation(){
    const current=state.profile.parameters;
    const parameters={};
    const controls=Object.entries(fields).map(([key,[title,min,max,step]])=>{
      let control;
      if(min===undefined) control=options([['','Default ('+String(state.defaults[key])+')'],['true','Enabled'],['false','Disabled']],current[key]===undefined?'':String(current[key]));
      else{
        control=input(current[key],'number');control.min=min;control.max=max;control.step=step;control.placeholder=String(state.defaults[key]??'Provider default');
      }
      parameters[key]=control;
      return label(title,control);
    });
    return [card('Global defaults','Precedence is Agent > Model > Provider > Global. Use each configuration’s override fields to specialize a request.',
      fieldGrid(...controls),node('p','Sampling and streaming are sent only when enabled for the model. Studio’s generation pipeline has no external tool execution.','config-description'),
      row(button('Save defaults',event=>perform(event.currentTarget,()=>request('/profile','PUT',{
        parameters:Object.fromEntries(Object.entries(parameters).filter(([,control])=>control.value!=='').map(([key,control])=>[key,control.type==='number'?Number(control.value):control.value==='true']))
      }),'Generation defaults saved.'),'primary')))];
  }

  function security(){
    const setup=state.security.encryptionReady?'Credential encryption is available.':'Set STUDIO_CREDENTIAL_KEY to a base64-encoded 32-byte key and restart Studio to save credentials.';
    return [card('Credential vault',setup,
      node('p',state.security.passwordRequired?'Settings sessions require the configured password.':'Settings sessions are restricted to this machine. Set STUDIO_SETTINGS_PASSWORD to require a password.','config-description')),
      card('Saved credentials','Provider keys can be inherited by their models. Model credentials take precedence.',
        state.providers.length?table(['Configuration','Credential','Actions'],[...state.providers.map(item=>['providers',item]),...state.models.map(item=>['models',item])].map(([kind,item])=>{
          const edit=button(item.credential?'Replace':'Add',()=>credentialsDialog(kind,item));edit.disabled=!state.security.encryptionReady;
          return [item.name,item.credential?'Saved ••••••••':'—',row(edit,
            button('Test',event=>perform(event.currentTarget,()=>request('/'+kind+'/'+item.id+'/test','POST'),summaryReport)),
            ...(item.credential?[button('Delete credential',()=>confirmDelete('Delete credential?','This removes the saved secret and any custom headers stored with it.',()=>request('/'+kind+'/'+item.id+'/credential','PUT',{confirm:true,clearCredential:true})),'subtle danger-text')]:[]))];
        })):empty('Add a provider to associate an API credential.')),auditCard()];
  }

  function usage(){
    const range=options([['today','Today'],['7','7 days'],['30','30 days'],['custom','Custom range']],usageRange);
    const first=input(from,'date'),last=input(to,'date');
    const custom=fieldGrid(label('From date (UTC)',first),label('To date (UTC)',last));
    custom.hidden=range.value!=='custom';
    const result=node('div');
    let version=0;
    async function load(){
      const pending=++version;
      usageRange=range.value;from=first.value;to=last.value;
      custom.hidden=range.value!=='custom';
      if(usageRange==='custom'&&(!from||!to)){result.replaceChildren(empty('Choose both dates.'));return;}
      result.replaceChildren(empty('Loading usage…'));
      try{
        const data=await request('/usage?'+new URLSearchParams({range:usageRange,from,to}));
        if(pending!==version) return;
        const totals=data.totals;
        const stats=node('div',undefined,'config-stats');
        for(const [title,value] of [['API requests',count(totals.requests)],['Succeeded',count(totals.success)],['Failed',count(totals.failed)],['Input tokens',count(totals.input)],['Output tokens',count(totals.output)],['Estimated cost',money(totals.cost)],['Avg latency',totals.latency+' ms']]){
          const cell=node('div');cell.append(node('strong',value),node('span',title));stats.append(cell);
        }
        result.replaceChildren(stats,node('p',totals.reported+' requests reported token counts. '+totals.priced+' have local cost estimates in USD. Provider invoices may differ.','config-description'));
        for(const item of data.alerts) result.append(node('p',item.label+' budget: '+money(item.spent)+' of '+money(item.limit),'config-warning'));
        for(const [group,rows] of Object.entries(data.groups)){
          result.append(node('h4','Usage by '+group),rows.length?table(['Name','Requests','Succeeded','Failed','Input','Output','Estimated cost'],rows.map(item=>[
            item.name,count(item.requests),count(item.success),count(item.failed),count(item.input),count(item.output),money(item.cost)
          ])):empty('No API requests in this range.'));
        }
      }catch(error){if(pending===version)result.replaceChildren(node('p',error.message,'error'));}
    }
    range.onchange=first.onchange=last.onchange=load;load();
    const budget=state.profile.budget;
    const amount=value=>{const control=input(value,'number');control.min='0';control.step='any';return control;};
    const threshold=amount(budget.threshold);threshold.min='1';threshold.max='100';threshold.step='1';
    const daily=amount(budget.daily),monthly=amount(budget.monthly),enforce=input('','checkbox');enforce.checked=budget.enforce;
    const agents=Object.entries(state.agentRoles).map(([role,title])=>[role,title,amount(budget.agents[role])]);
    return [card('Request activity','Reports real provider calls from saved configurations. Built-in runs make no provider requests.',fieldGrid(label('Time range',range),custom),result),
      card('Spending limits','Set local USD thresholds. Per-agent limits reset daily in UTC. Enforcement reserves an estimated request cost before sending.',
        fieldGrid(label('Daily budget (USD)',daily),label('Monthly budget (USD)',monthly),label('Warning threshold (%)',threshold,'Show a warning when spending reaches this percentage of a budget.'),...agents.map(([,title,control])=>label(title+' budget (USD)',control)),label('Enforce spending limits',enforce)),
        row(button('Save budgets',event=>perform(event.currentTarget,()=>request('/profile','PUT',{budget:{
          daily:num(daily),monthly:num(monthly),threshold:num(threshold),enforce:enforce.checked,agents:Object.fromEntries(agents.map(([role,,control])=>[role,num(control)]))
        }}),'Budgets saved.'),'primary')))];
  }
  function mcp(){
    const body=node('div','Loading MCP settings…','mcp-manager');
    let generation=0;
    async function loadManager(method='GET',value){
      try{
        const {local,hosted,projects,config,catalog,roles,last,active,agents,history,discovered}=await request('/mcp',method,value);
        const available=local||hosted;
        function info(title,detail){
          const item=node('div',undefined,'config-field');
          item.append(node('strong',title),node('small',detail));
          return item;
        }
        const enabled=check(config.enabled),timeout=input(config.timeout,'number'),limit=input(config.limit,'number');
        Object.assign(timeout,{min:5,max:120,step:1,required:true});
        Object.assign(limit,{min:1,max:3,step:1,required:true});
        const servers=[],grants=[],serverFields=[],agentFields=[];
        const blocked=node('details');
        blocked.append(node('summary','Restricted servers · '+Object.values(catalog).filter(items=>!items.length).length));
        for(const [id,names] of Object.entries(catalog)){
          if(!available){
            if(names.length)serverFields.push(info(id,names.join(', ')));
            else blocked.append(info(id,'Blocked by isolation policy'));
            continue;
          }
          const control=check(config.servers.includes(id));
          control.disabled=!names.length;
          if(names.length)serverFields.push(label(id,control,names.join(', ')));
          else blocked.append(label(id,control,'Blocked by isolation policy'));
          servers.push([id,control]);
        }
        for(const agent of agents){
          const eligibility=agent.access==='disabled'?'Agent disabled':agent.access==='eligible'?'Eligible':'MCP tool disabled';
          if(!available){
            const allowed=roles[agent.routeRole]??[];
            agentFields.push(info(agent.name,agent.routeRole+' · '+(allowed.length?eligibility+' · '+allowed.join(', '):'No eligible servers')));
            continue;
          }
          if(hosted&&agent.access!=='eligible'){
            const summary=info(agent.name,eligibility);
            const configure=node('a','Configure agent');
            configure.href='#orchestration/agents/'+agent.id;
            summary.append(configure);agentFields.push(summary);continue;
          }
          const fields=[];
          for(const server of roles[agent.routeRole]??[]){
            const control=check(config.agents[agent.id]?.includes(server));
            control.setAttribute('aria-label',agent.name+' · '+server);
            grants.push([agent.id,server,control]);
            fields.push(label(server,control,server==='time'?'Allow':server==='memory'?(hosted?'Approval required · knowledge counts':'Approval required · empty temporary graph'):'Require approval'));
          }
          if(fields.length){
            const entry=node('details');
            const edit=node('a','Configure agent');
            edit.href='#orchestration/agents/'+agent.id;
            entry.append(node('summary',agent.name+' · '+agent.routeRole+' · '+eligibility),edit,...fields);
            agentFields.push(entry);
          }
        }
        const refresh=button('Refresh',()=>{
          if(!dirty||confirm('Reload saved settings and discard unsaved MCP edits?'))return submit('GET');
        });
        async function submit(method,data){
          const disabled=test.disabled;
          for(const panel of [controls,catalogCard,access])panel.inert=true;
          save.disabled=test.disabled=refresh.disabled=true;
          body.setAttribute('aria-busy','true');
          try{await loadManager(method,data);}finally{
            body.removeAttribute('aria-busy');
            save.disabled=refresh.disabled=false;
            test.disabled=disabled;
            for(const panel of [controls,catalogCard,access])panel.inert=false;
          }
        }
        const save=button('Save MCP settings',()=>{
          if(!timeout.reportValidity()||!limit.reportValidity())return;
          const selected=servers.filter(([,c])=>c.checked&&!c.disabled).map(([id])=>id);
          const permissions={};
          for(const [id,server,c] of grants)if(c.checked&&selected.includes(server))(permissions[id]??=[]).push(server);
          return submit('PUT',{revision:config.revision??0,enabled:enabled.checked,timeout:Number(timeout.value),limit:Number(limit.value),servers:selected,agents:permissions});
        },'primary');
        const test=button('Test Gateway',()=>submit('POST',{}));test.disabled=!config.enabled||!config.servers.includes('time');
        const token=++generation;
        const metrics=node('div',undefined,'mcp-metrics'),notice=node('p','','config-description');
        notice.setAttribute('role','status');
        const live=node('div'),logs=node('div'),diagnostics=node('p','','config-description');
        const filter=options([['all','All executions'],['issues','Failures and denials'],['success','Completed']]);
        filter.setAttribute('aria-label','Filter MCP history');
        const names=new Map(agents.map(a=>[a.id,a.name]));
        const agentName=id=>id==='settings'?'Gateway test':names.get(id)??'Former agent';
        const runLink=(id,title,key)=>{
          const link=node('a',title);
          link.dataset.execution=key;
          link.href='#orchestration/runs/'+id;
          return link;
        };
        let dirty=false,stale=false,previous='';
        function updateControls(){
          for(const [,server,control] of grants)control.disabled=!servers.find(([id])=>id===server)[1].checked;
          save.disabled=stale;
          test.disabled=stale||dirty||!config.enabled||!config.servers.includes('time');
          notice.textContent=stale?'Saved settings changed. Refresh before editing.':dirty?'Unsaved changes. Save before testing.':test.disabled?'Enable MCP and the time server, then save to test the Gateway.':'';
        }
        function render(data){
          const {tasks,history,active,last,discovered}=data;
          const pending=tasks.filter(t=>t.status==='WAITING_APPROVAL').length;
          const metric=(title,value)=>{
            const cell=node('div');cell.append(node('small',title),node('strong',value));return cell;
          };
          if(!available){
            metrics.replaceChildren(metric('Docker Gateway','Local only'),metric('Catalog servers',Object.keys(catalog).length),
              metric('Agents',agents.length),metric('Recorded calls',history.length));
          }else metrics.replaceChildren(metric('MCP runtime',config.enabled?last:'Disabled'),metric('Active calls',active+' / '+config.limit),
            metric('Enabled servers',config.servers.length+' / '+Object.keys(catalog).length),metric('Pending approvals',String(pending)));
          if(available){
            const probe=history.find(e=>e.agent==='settings');
            const gateway=!config.servers.includes('time')||!config.enabled?'Disabled':probe?probe.status+' · '+date(probe.at):'Not tested';
            diagnostics.textContent='Gateway test · '+gateway+' · '+(last==='Unavailable'?(hosted?'Check grants, project status and approvals.':'Check Docker Desktop, Gateway availability and local images. Review the timeout and server grants.'):
              'Discovered this session · '+(discovered.join(', ')||'No tools yet'));
            if(!stale&&data.revision!==(config.revision??0)){stale=true;updateControls();}
          }else diagnostics.textContent='';
          const signature=JSON.stringify([tasks,history,filter.value]);
          if(previous===signature)return;
          previous=signature;
          const focused=body.contains(document.activeElement)?document.activeElement.dataset.execution:null;
          live.replaceChildren(...tasks.map(t=>row(node('strong',agentName(t.agent)),node('span',t.server+' · '+t.status+' · '+date(t.started??t.created)),
            runLink(t.run,t.status==='WAITING_APPROVAL'?'Review approval':'Inspect run','live-'+t.id))));
          if(!tasks.length)live.append(node('p','No active tasks or pending approvals.','config-description'));
          const entries=history.filter(e=>filter.value==='all'||(filter.value==='success'?e.status==='COMPLETED':e.status!=='COMPLETED'));
          logs.replaceChildren(...entries.map(e=>{
            const status=node('span',e.status,'config-badge');
            status.dataset.status=e.status==='COMPLETED'?'connected':'unavailable';
            const item=node('div',undefined,'mcp-event');
            item.append(row(status,node('strong',agentName(e.agent)),node('code',e.tool),node('span',e.duration+' ms')),
              node('small',date(e.at)+' · '+e.permission+(e.cleanupFailed?' · Cleanup failed':'')));
            if(e.workflow)item.append(runLink(e.workflow,'Inspect run','log-'+e.execution));
            return item;
          }));
          if(focused)body.querySelector('[data-execution="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
          if(!entries.length)logs.append(node('p',history.length?'No matching executions.':'No executions recorded in this workspace.','config-description'));
        }
        let snapshot={tasks:[],history,active,last,discovered,revision:config.revision??0};
        filter.onchange=()=>render(snapshot);
        const controls=card(hosted?'Hosted MCP':'Docker MCP Gateway',hosted?'Built-in servers only. Enable time and save to test UTC. No Docker or external connections.':'On demand · 60 s idle shutdown · 1 CPU and 256 MB per tool',
          fieldGrid(label('Enable MCP',enabled),label('Timeout (5–120 seconds)',timeout),label('Concurrent calls (1–3)',limit)),
          row(save,test,refresh),notice,diagnostics);
        const access=card('Agent access','Enable the MCP tool in Orchestration as well. Disabled server grants are removed on save.',
          agentFields.length?fieldGrid(...agentFields):node('p','No eligible agents. Create an agent in Orchestration.'));
        const manage=node('a','Open Orchestration');manage.href='#orchestration';access.append(manage);
        const catalogCard=card('Servers',hosted?'Time returns UTC. File reads share one selected source file. Memory reports project document and assignment counts. Both reads require approval.':'Time uses the Gateway. File reads share one reviewed file. Memory starts empty for each call.',fieldGrid(...serverFields),blocked);
        for(const control of [enabled,timeout,limit,...servers.map(s=>s[1]),...grants.map(g=>g[2])])control.oninput=()=>{dirty=true;updateControls();};
        const hostedPanels=[];
        if(hosted){
          async function sendAgentAction(endpoint,payload,control){
            if(dirty||stale){notify('Save or refresh settings first.',true);return;}
            control.disabled=true;
            try{
              const response=await fetch('/api/orchestration/'+endpoint,{method:'POST',
                headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
              const result=await response.json();
              if(!response.ok)throw Error(result.error||'Request failed.');
              if(endpoint==='runs')location.hash='orchestration/runs/'+result.id;
              else await loadManager();
            }catch(error){notify(error.message,true);}
            finally{control.disabled=false;}
          }
          const name=input();name.maxLength=80;name.required=true;
          const role=options(Object.keys(roles).map(id=>[id,id]),'review');
          const create=button('Create MCP agent',()=>{
            if(name.reportValidity())return sendAgentAction('agents',{name:name.value.trim(),routeRole:role.value,tools:['mcp'],permissions:[]},create);
          });
          access.append(fieldGrid(label('New agent name',name),label('Role',role)),create);
          const choices=agents.flatMap(agent=>agent.access==='eligible'?(config.agents[agent.id]??[])
            .filter(server=>config.servers.includes(server)&&roles[agent.routeRole]?.includes(server))
            .map(server=>({agent,server})):[]);
          const runner=card('Run MCP tool','Save an agent grant and choose a project. File and memory requests open in Orchestration for approval.');
          if(!config.enabled||!choices.length)runner.append(node('p','Enable MCP, assign a tool to an agent and save to start.'));
          else if(!projects.length){
            const link=node('a','Create or import a project');link.href='#history';runner.append(link);
          }else{
            const pair=options(choices.map(({agent,server},i)=>[String(i),agent.name+' · '+catalog[server][0]]));
            const project=options(projects.map(p=>[p.id,p.name]));
            const path=input();path.required=true;path.placeholder='src/index.js';
            const sourceField=label('Project source path',path);
            pair.onchange=()=>{sourceField.style.display=choices[Number(pair.value)].server==='filesystem'?'':'none';};
            pair.onchange();
            const run=button('Run tool',()=>{
              const {agent,server}=choices[Number(pair.value)];
              if(server==='filesystem'&&!path.reportValidity())return;
              const taskInput={server,project:project.value};
              if(server==='filesystem')taskInput.path=path.value.trim();
              return sendAgentAction('runs',{title:'MCP · '+server,tasks:[{agent:agent.id,key:'execute',tool:'mcp',
                description:'Run '+catalog[server][0],expected:'Reviewed MCP result',input:taskInput}]},run);
            },'primary');
            runner.append(fieldGrid(label('Agent and tool',pair),label('Project',project)),sourceField,run);
          }
          hostedPanels.push(runner);
        }
        const historyCard=card('Execution history',local?'Last 50 requests. Source content stays out of this log.':'Last 50 requests recorded in this workspace. Local activity is not synced.',filter,logs);
        if(available){
          body.replaceChildren(metrics,controls,card('Live activity','Review and decide on requests in Orchestration.',live),
            catalogCard,access,...hostedPanels,historyCard);
          updateControls();
        }else{
          diagnostics.setAttribute('role','status');
          body.replaceChildren(metrics,
            card('Read-only workspace','Docker tools run only on a local Studio instance. To configure access or test the Gateway, open Settings → MCP Manager in Studio on your computer.',refresh,diagnostics),
            card('Server catalog','These tools are supported locally. They are unavailable on this deployment.',fieldGrid(...serverFields),blocked),
            card('Agent eligibility','Role eligibility does not grant tool access.',agentFields.length?fieldGrid(...agentFields):node('p','No agents in this workspace.')),
            historyCard);
        }
        render(snapshot);
        async function poll(){
          if(token!==generation||!body.isConnected||section!=='mcp')return;
          if(!document.hidden&&body.getClientRects().length){
            try{
              const next=await request('/mcp/activity','GET',undefined,AbortSignal.timeout(10000));
              if(token!==generation||!body.isConnected)return;
              snapshot=next;render(next);
            }catch(error){
              if(token!==generation||!body.isConnected)return;
              if(error.status===401||error.status===403){
                body.replaceChildren(card('Session expired','Reconnect to view MCP activity.',button('Reconnect',()=>load())));
                return;
              }
              diagnostics.textContent='Activity unavailable. Refresh to reconnect.';
            }
          }
          setTimeout(poll,5000);
        }
        void poll();
        if(method!=='GET')notify(method==='PUT'?'MCP settings saved.':'Gateway test completed.');
      }catch(error){
        if(!body.isConnected)return;
        if(error.status===401||error.status===403)return load();
        if(method!=='GET')return notify(error.message||'MCP request failed. Check permissions and Docker.',true);
        body.replaceChildren(card('MCP unavailable','Check Docker, server permissions and limits.',button('Retry',()=>loadManager())));}
    }
    void loadManager();
    return [body];
  }
  function integrations(){
    const area=node('div');
    githubSettings(area,{...integration,notice:integration.notice,initialSection:integration.githubView?.tab??integration.githubSection,initialProject:integration.githubView?.project,editImport:integration.githubView?.editImport});
    integration.githubSection=undefined;
    integration.githubView=undefined;
    integration.notice=undefined;
    return [card('GitHub','Connect a GitHub App account, browse repositories, or link a project to GitHub.',area)];
  }
  function workspacePanel(){
    const current=workspace.preferences();
    const settings=[
      ['resizable','Enable resizable panels'],
      ['floating','Enable floating windows'],
      ['snap','Enable snap-to-edge'],
      ['remember','Remember workspace layout']
    ];
    const checks=settings.map(([key,title])=>{
      const checkbox=input('','checkbox');
      checkbox.checked=current[key];
      return [key,title,checkbox];
    });
    const scale=options([80,90,100,110,125].map(value=>[String(value),value+'%']),String(current.scale));
    const density=options([['compact','Compact'],['comfortable','Comfortable'],['spacious','Spacious']],current.density);
    const preset=options([['standard','Standard'],['developer','Developer'],['focus','AI Focus'],['preview','Preview Focus'],['compact','Compact'],['custom','Custom']],current.preset);
    const save=()=>{
      const next={...Object.fromEntries(checks.map(([key,,checkbox])=>[key,checkbox.checked])),scale:Number(scale.value),density:density.value,preset:preset.value};
      notify(workspace.change(next)?'Workspace preferences saved.':'Workspace changed. Browser storage is unavailable.');
    };
    const layoutName=input('');
    layoutName.maxLength=40;
    const savedLayouts=options([['','Select a saved layout'],...workspace.layouts().map(name=>[name,name])],'');
    const restoreLayout=button('Restore Custom Layout',()=>{
      try{const saved=workspace.loadLayout(savedLayouts.value);render();notify(saved?'Saved layout restored.':'Layout restored for this session.');}
      catch(error){notify(error.message,true);}
    });
    restoreLayout.disabled=true;
    savedLayouts.onchange=()=>{restoreLayout.disabled=!savedLayouts.value;};
    const saveLayout=button('Save Custom Layout',()=>{
      try{
        const name=layoutName.value.trim();
        if(workspace.layouts().includes(name)&&!window.confirm('Replace the saved layout “'+name+'”?'))return;
        const saved=workspace.saveLayout(name);
        render();notify(saved?'Custom layout saved.':'Custom layout saved for this session.');
      }catch(error){notify(error.message,true);}
    });
    for(const [,,control] of checks) control.onchange=save;
    scale.onchange=density.onchange=preset.onchange=save;
    return [
      card('Panel behavior','Resize panels with their edges. Move floating windows with the title bar. Arrow keys work on focused resize handles.',
        fieldGrid(...checks.map(([,title,control])=>label(title,control)))),
      card('Workspace appearance','These preferences apply to this browser.',
        fieldGrid(label('Workspace scale',scale),label('Panel density',density),label('Default layout',preset)),
        row(button('Reset Workspace Layout',()=>{
          const saved=workspace.reset();render();notify(saved?'Default workspace restored.':'Default workspace restored for this session.');
        }))),
      card('Custom layouts','Save and restore named panel layouts in this browser.',
        fieldGrid(label('Layout name',layoutName),label('Saved layouts',savedLayouts)),row(saveLayout,restoreLayout)),
      ...(integration.profilesPanel?[card('Workspace Profiles','Save and switch server-stored workspace profiles.',integration.profilesPanel())]:[])
    ];
  }
  function check(checked){const control=input('','checkbox');control.checked=checked;return control;}
  function rangeInput(value,min,max,step=1){
    const control=input(value,'number');
    Object.assign(control,{min:String(min),max:String(max),step:String(step),required:true});
    return control;
  }
  function editable(items,save,reset){
    const form=node('form',undefined,'config-inline-form');
    const status=node('span','','config-description');status.setAttribute('role','status');
    const submit=node('button','Save','primary');submit.type='submit';submit.disabled=true;
    const values=()=>[...form.elements].filter(control=>['INPUT','SELECT','TEXTAREA'].includes(control.tagName)).map(control=>control.type==='checkbox'?control.checked:control.value);
    const changed=()=>{
      const dirty=JSON.stringify(values())!==baseline;
      submit.disabled=!dirty;status.textContent=dirty?'Unsaved changes':'';
    };
    form.append(...items,row(submit,button('Reset',()=>{form.reset();reset?.();changed();}),status));
    for(const control of form.elements){
      if(control.type==='checkbox')control.defaultChecked=control.checked;
      else if(control.tagName==='SELECT') for(const option of control.options)option.defaultSelected=option.selected;
      else if(['INPUT','TEXTAREA'].includes(control.tagName))control.defaultValue=control.value;
    }
    const baseline=JSON.stringify(values());
    form.oninput=changed;
    form.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{await save(submit);}finally{changed();}
    };
    return form;
  }
  function general(){
    const build=options([['full-stack','Full stack'],['prototype','Frontend prototype']],state.general.buildType);
    const mode=options([['fast','Fast'],['professional','Professional'],['premium','Premium'],['plan','Plan only']],state.general.mode);
    return [...overview(),card('Build defaults','Used for new work when a draft has no saved choices.',
      editable([fieldGrid(label('Build type',build),label('Build mode',mode))],control=>perform(control,()=>request('/general','PUT',{buildType:build.value,mode:mode.value}),'Build defaults saved.'))),...generation()];
  }
  function agents(){
    return Object.entries(state.agentRoles).map(([role,title])=>{
      const current=state.agents[role];
      const name=input(current.name),description=input(current.description),enabled=check(current.enabled);
      name.required=true;name.maxLength=80;description.maxLength=350;
      const instructions=textArea(current.instructions);instructions.maxLength=6000;instructions.rows=5;
      const max=rangeInput(current.maxRequests,0,8);
      const failure=options([['inherit','Use global fallback'],['stop','Report the failure'],['models','Try fallback models'],['built-in','Try fallback models, then use built-in generation']],current.failure);
      const contexts=[['brief','User brief'],['repository','Repository context'],['plan','Build plan'],['logs','Validation logs']].map(([key,title])=>[key,title,check(current.tools.includes(key))]);
      const flags=node('fieldset',undefined,'config-flags');flags.append(node('legend','Context permissions'),...contexts.map(([,title,control])=>label(title,control)));
      const details=node('details',undefined,'config-card config-agent');
      details.append(node('summary',current.name===title?title:current.name+' · '+title),editable([
        fieldGrid(label('Agent name',name),label('Description',description),label('Enabled',enabled),label('Maximum requests',max,'Limit per invocation, including retries and fallback calls.'),label('Failure policy',failure)),
        label('System instructions',instructions),flags,row(button('Configure model routing',()=>openSection('routing',title)))
      ],control=>perform(control,()=>request('/agents/'+role,'PUT',{
        name:name.value,description:description.value,enabled:enabled.checked,instructions:instructions.value,maxRequests:num(max),
        failure:failure.value,tools:contexts.filter(([, ,control])=>control.checked).map(([key])=>key)
      }),'Agent configuration saved.')));
      return details;
    });
  }
  function appearancePanel(){
    const current=appearance();
    const pairs=values=>values.map(value=>[value,value[0].toUpperCase()+value.slice(1)]);
    const controls={
      theme:options(pairs(['dark','light','system']),current.theme),accent:options(pairs(['purple','blue','green','custom']),current.accent),
      custom:input(current.custom,'color'),font:options([['mono','System monospace'],['menlo','Menlo'],['courier','Courier New'],['system','System sans-serif']],current.font),
      size:rangeInput(current.size,10,26),lineHeight:rangeInput(current.lineHeight,1.1,2.4,.05),
      wrap:check(current.wrap),numbers:check(current.numbers),minimap:check(current.minimap),syntax:check(current.syntax),
      viewport:options(pairs(['desktop','tablet','mobile','custom']),current.viewport),width:rangeInput(current.width,240,1920),height:rangeInput(current.height,280,1400)
    };
    const customColor=label('Custom color',controls.custom);
    const width=label('Viewport width',controls.width),height=label('Viewport height',controls.height);
    function update(){
      customColor.hidden=controls.accent.value!=='custom';
      width.hidden=height.hidden=controls.viewport.value!=='custom';
    }
    controls.accent.onchange=controls.viewport.onchange=update;update();
    const editor=editable([
      node('h4','Interface'),fieldGrid(label('Theme',controls.theme),label('Accent color',controls.accent),customColor),
      node('h4','Code editor'),fieldGrid(label('Editor font',controls.font),label('Font size',controls.size),label('Line spacing',controls.lineHeight),
        label('Word wrap',controls.wrap),label('Line numbers',controls.numbers),label('Minimap',controls.minimap),label('Syntax highlighting',controls.syntax)),
      node('h4','Application preview'),fieldGrid(label('Preview viewport',controls.viewport),width,height)
    ],()=>{
      const value=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.type==='checkbox'?control.checked:control.type==='number'?num(control):control.value]));
      const saved=saveAppearance(value);render();notify(saved?'Appearance saved.':'Appearance changed for this session.');
    },update);
    return [card('Appearance preferences','These preferences apply to Studio and stay in this browser.',editor,
      row(button('Restore appearance defaults',()=>{saveAppearance(appearanceDefaults);render();notify('Appearance defaults restored.');})))];
  }
  function runtime(){
    const local=state.models.filter(model=>model.type!=='embeddings'&&state.types[state.providers.find(provider=>provider.id===model.provider)?.type]?.local);
    const selected=options([['','Built-in generator'],...local.map(model=>[model.id,model.name])],local.some(model=>model.id===state.profile.defaultModel)?state.profile.defaultModel:'');
    for(const option of selected.options){
      const model=local.find(item=>item.id===option.value);
      if(model)option.disabled=modelStatus(model)==='disabled'||model.type==='embeddings';
    }
    return [card('Default local runtime','Select a registered local model as the default for new generation requests.',
      editable([label('Default runtime model',selected)],control=>perform(control,()=>request('/profile','PUT',{defaultModel:selected.value}),'Default runtime saved.'))),
      ...providers(true),card('Remote runtime endpoints','Configure remote AI endpoints and run live connection tests.',
        row(button('Manage remote providers',()=>openSection('providers','Add Provider'))))];
  }
  const workflowNames={generate:'Generate application',build:'Run build',tests:'Run tests',review:'Review code',errors:'Analyze errors',documentation:'Generate documentation',commit:'Prepare commit',pullRequest:'Create pull request'};
  const approvalNames={fileDeletion:'File deletion',publish:'Repository publishing',pullRequest:'Pull request creation',deployment:'Deployment',credentials:'Credential changes'};
  function automation(){
    const switches=(items,current)=>Object.entries(items).map(([key,title])=>[key,title,check(current[key])]);
    const workflows=switches(workflowNames,state.automation.workflows),approvals=switches(approvalNames,state.automation.approvals);
    const display=items=>fieldGrid(...items.map(([,title,control])=>label(title,control)));
    const selected=items=>Object.fromEntries(items.map(([key,,control])=>[key,control.checked]));
    const work=options(Object.entries(workflowNames));
    for(const option of work.options)option.disabled=!state.automation.workflows[option.value];
    work.value=[...work.options].find(option=>!option.disabled)?.value??'';
    const output=node('pre',undefined,'config-workflow-output');output.hidden=true;output.setAttribute('aria-live','polite');
    const start=button('Run workflow',async()=>{
      try{
        const id=integration.getRun?.()?.id;
        if(!work.value)return;
        if(work.value==='generate'){integration.openHome?.();return;}
        if(!id)throw Error('Open an existing Studio run first.');
        if(work.value==='commit'){integration.openProject?.(id);return;}
        if(work.value==='pullRequest'){integration.githubSection='pulls';openSection('integrations');return;}
        start.disabled=true;output.hidden=false;output.textContent='Running…';
        const result=await request('/automation/run','POST',{workflow:work.value,run:id});
        output.textContent=result.output;
      }catch(error){output.hidden=false;output.textContent=error.message;}finally{start.disabled=!work.value;}
    },'primary');
    start.disabled=!work.value;
    return [card('Workflow permissions','Saved workflow permissions govern the actions that Studio exposes and executes.',
      editable([display(workflows),node('h4','Approval requirements'),display(approvals)],control=>perform(control,()=>request('/automation','PUT',{workflows:selected(workflows),approvals:selected(approvals)}),'Automation preferences saved.'))),
      card('Run workflow','Build, test, review, error analysis, and documentation checks use the active saved run.',label('Workflow',work),row(start),output)];
  }
  function backup(){
    const upload=input('','file');upload.accept='.json,application/json';
    const approval=check(false);
    const download=button('Download backup',async()=>{
      download.disabled=true;notify();
      try{
        const snapshot={configuration:await request('/backup'),appearance:appearance(),workspace:workspace.preferences()};
        const blob=new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'});
        const url=URL.createObjectURL(blob);
        const link=node('a');link.href=url;link.download='agentic-studio-settings.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        notify('Configuration backup downloaded.');
      }catch(error){notify(error.message,true);}finally{download.disabled=false;}
    },'primary');
    const restore=button('Restore backup',()=>perform(restore,async()=>{
      const file=upload.files[0];
      if(!file||file.size>2_000_000||!approval.checked) throw Error('Select a backup under 2 MB and confirm the restore.');
      const snapshot=JSON.parse(await file.text());
      const theme=snapshot.appearance&&typeof snapshot.appearance==='object'?validateAppearance(snapshot.appearance):null;
      const result=await request('/backup','POST',{backup:snapshot.configuration??snapshot,confirm:true});
      if(theme)saveAppearance(theme);
      if(snapshot.workspace&&typeof snapshot.workspace==='object')workspace.change(snapshot.workspace);
      return result;
    },result=>'Restored '+result.providers+' providers and '+result.models+' models.'),'primary');
    restore.disabled=true;
    upload.onchange=approval.onchange=()=>{restore.disabled=!upload.files.length||!approval.checked;};
    const source=input('','file');source.accept='.json,application/json';
    const consent=check(false);
    const importButton=button('Import projects',()=>perform(importButton,async()=>{
      const file=source.files[0];
      if(!file||file.size>32_000_000||!consent.checked)throw Error('Choose a source backup under 32 MB and confirm import.');
      const {version,projects}=JSON.parse(await file.text());
      if(version!==1||!Array.isArray(projects)||!projects.length||projects.length>100)throw Error('Choose a Studio source backup with 1 to 100 projects.');
      let count=0;
      for(const {name,files} of projects){
        notify('Importing project '+(count+1)+' of '+projects.length);
        const response=await fetch('/api/github/projects/restore',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({name,files,version,confirm:true})});
        if(!response.ok)throw Error(count+' imported. Stopped at '+name+'. '+((await response.json()).error??'Import failed.'));
        count++;
      }
      return count;
    },count=>'Imported '+count+' editable projects.'),'primary');
    importButton.disabled=true;
    source.onchange=consent.onchange=()=>{importButton.disabled=!source.files.length||!consent.checked;};
    return [card('Import project source','Creates new editable copies from a Studio source backup. Exclude secrets before upload. Git history and account links stay local.',
        label('Project backup file',source),label('Approve project import',consent),row(importButton)),
      card('Export configuration','Includes provider and model definitions, agent settings, routes, budgets, and browser preferences. Credentials and GitHub sessions are excluded.',row(download)),
      card('Restore configuration','Studio adds new provider and model records and replaces defaults and model routes with the saved configuration.',
        label('Configuration file',upload),label('Approve configuration restore',approval),row(restore))];
  }
  function auditCard(){
    const output=node('div');
    async function load(){
      output.replaceChildren(empty('Loading audit activity…'));
      try{
        const {audit}=await request('/diagnostics');
        output.replaceChildren(audit.length?table(['Time','Area','Action','Status'],audit.map(item=>[date(item.time),item.scope,item.action,item.status])):empty('No recent audit events.'));
      }catch(error){output.replaceChildren(node('p',error.message,'error'));}
    }
    load();
    return card('Audit activity','Recent configuration and source-control requests.',output,row(button('Refresh audit activity',load)));
  }
  function diagnostics(){
    const output=node('div');
    async function load(){
      output.replaceChildren(empty('Checking the runtime…'));
      try{
        const data=await request('/diagnostics');
        output.replaceChildren(table(['Check','Result'],[['Node.js',data.node],['Platform',data.platform],['Settings schema',data.schema],['Database integrity',data.database],['Configured providers',data.configuredProviders],['Registered models',data.configuredModels]]));
      }catch(error){output.replaceChildren(node('p',error.message,'error'));}
    }
    load();
    return [card('Runtime health','Inspect the running Studio server and check the SQLite settings database.',output,
      row(button('Refresh diagnostics',load),button('Test provider connections',()=>openSection('providers','Test Connection')))),auditCard()];
  }
  const panels={mcp,overview:general,notifications:()=>integration.notificationPreferencesPanel?[integration.notificationPreferencesPanel()]:[],providers,models,agents,routing,security,usage,runtime,integrations,workspace:workspacePanel,appearance:appearancePanel,automation,backup,diagnostics};
  function render(){
    if(!panels[section])section='overview';
    const destination=key=>{
      const item=button(sections[key][0],()=>openSection(key),'config-nav-item');
      if(section===key)item.setAttribute('aria-current','page');
      return item;
    };
    const advanced=node('details',undefined,'settings-advanced');
    const extra=['mcp','routing','usage','runtime','integrations','automation','notifications','security','backup','diagnostics'];
    advanced.open=extra.includes(section);
    advanced.append(node('summary','Advanced'),...extra.map(destination));
    nav.replaceChildren(...['overview','providers','models','agents','workspace','appearance'].map(destination),advanced);
    const heading=node('div',undefined,'config-heading');
    const [title,subtitle]=sections[section];
    heading.append(node('h2',title),node('p',subtitle));
    screen.replaceChildren(heading,...panels[section]());
  }
  async function authenticate(password=''){
    await request('/session','POST',{password});
    document.dispatchEvent(new Event('studio:session'));
    await refresh();
  }
  function signIn(message) {
    const password=input('','password');password.autocomplete='current-password';password.required=true;
    const form=node('form');
    const submit=node('button','Unlock Settings','primary');submit.type='submit';
    const feedback=node('p',message,'config-live');feedback.setAttribute('role','status');
    form.append(label('Settings password',password),row(submit),feedback);
    form.onsubmit=async event=>{
      event.preventDefault();
      submit.disabled=true;
      try{await authenticate(password.value);}
      catch(error){feedback.textContent=error.message;}
      finally{submit.disabled=false;}
    };
    screen.replaceChildren(card('Unlock configuration','Enter the password configured on this Studio server.',form));
  }
  async function load(){
    if(loading) return;
    loading=true;
    screen.replaceChildren(empty('Loading configuration…'));
    try{await refresh();}
    catch(error){
      if(error.status===401){
        if(integration.requiresLogin)return signIn('');
        try{await authenticate();}
        catch(denied){if(denied.status===401) signIn('');else screen.replaceChildren(card('Settings unavailable',denied.message,button('Retry',load)));}
      }else screen.replaceChildren(card('Settings unavailable',error.message,button('Retry',load)));
    }finally{loading=false;}
  }
  load();
  return {reload:load,open(next,notice,githubView){section=next;integration.notice=notice;integration.githubView=githubView;return load();}};
}
