import { withLocalSession } from '../../app/AppProviders.js';
import { button, element } from '../../components/ui/elements.js';
import { appearance, saveAppearance } from '/appearance.js';

const endpoint='workspace/onboarding';
const steps=['Welcome','Connect GitHub','Configure an AI Model','Workspace Configuration','Create or Import a Project','First AI Task','Setup Complete'];
const load=()=>withLocalSession(endpoint);
function select(name,choices,value){
  const label=element('label',undefined,'config-field');
  const control=element('select');
  for(const [id,title] of choices){const option=element('option',title);option.value=id;control.append(option);}
  control.value=value??choices[0]?.[0]??'';label.append(element('span',name),control);return {label,control};
}
const note=text=>element('p',text,'studio-muted');

export function mountSetupWizard({run,profiles,refreshModels}){
  const dialog=element('dialog',undefined,'studio-palette studio-setup');
  dialog.setAttribute('aria-label','Setup Wizard');
  const progress=element('p',undefined,'studio-muted');progress.setAttribute('aria-live','polite');
  const heading=element('h2');
  const content=element('div',undefined,'studio-setup-content');
  const actions=element('div',undefined,'studio-actions');
  const live=element('p',undefined,'studio-muted');live.role='status';
  dialog.append(progress,heading,content,live,actions);document.body.append(dialog);
  let state,busy=false,boot=false,revision=0;
  async function change(action){
    state=await withLocalSession(endpoint,{method:'PATCH',body:{action}});
    return state;
  }
  async function perform(control,task){
    if(busy)return;
    busy=true;control.disabled=true;live.textContent='';
    try{await task();}
    catch(error){live.textContent=error.message;}
    finally{busy=false;control.disabled=false;}
  }
  function action(title,task,kind){return button(title,event=>perform(event.currentTarget,task),kind);}
  function move(name){
    return async()=>{await change(name);render();};
  }
  async function leave(route,finish=false){
    await change(finish?'finish':'pause');
    dialog.close();run(route);
  }
  function links(items){
    const row=element('div',undefined,'studio-actions');
    row.append(...items.map(([name,route])=>action(name,()=>leave(route))));
    return row;
  }
  function optional(){
    return action('Skip This Step',move('optional'));
  }
  function render(){
    const step=state.progress.step;
    progress.textContent='Step '+(step+1)+' of '+steps.length+' · '+state.progress.completed.length+' reviewed';
    heading.textContent=step===0?'Welcome to Agentic Studio':steps[step];
    content.replaceChildren();actions.replaceChildren();live.textContent='';
    if(step>0)actions.append(action('Back',move('back')));
    if(step===0){
      content.append(note('Configure your AI development environment and create your first project.'));
      actions.append(action('Skip Setup',async()=>{await change('skip');dialog.close();}),action('Get Started',move('next'),'primary'));
    }else if(step===1){
      content.append(note(state.github.length?state.github.map(account=>account.login+' · '+account.status).join(' · '):'No GitHub account is connected. Public repositories can be cloned without an account.'),
        links([['Connect GitHub Account','settings/github']]));
      if(state.github.length){
        const account=select('GitHub account',state.github.map(item=>[item.id,item.login]));
        content.append(account.label,action('Test Connection',async()=>{
          await withLocalSession('github/accounts/'+account.control.value+'/refresh',{method:'POST'});
          state=await load();render();live.textContent='GitHub verified the selected account.';
        }));
      }
      actions.append(optional(),action('Next',move('next'),'primary'));
    }else if(step===2){
      const available=state.models.filter(model=>state.providers.some(provider=>provider.id===model.provider&&provider.enabled));
      const provider=select('AI provider',[['local','Built-in generator'],...state.providers.filter(item=>item.enabled).map(item=>[item.id,item.name])],
        available.find(item=>item.id===state.model)?.provider??'local');
      const model=select('Model',[],state.model);
      const test=action('Test Connection',async()=>{
        if(model.control.value==='local'){
          await withLocalSession('studio/runtime');
          live.textContent='The local Studio runtime responded.';
          return;
        }
        const report=await withLocalSession('settings/models/'+model.control.value+'/test',{method:'POST'});
        if(report.status!=='connected')throw Error(report.message);
        live.textContent=report.message;
      });
      const choose=()=>{
        const options=provider.control.value==='local'?[['local','Built-in generator']]:available.filter(item=>item.provider===provider.control.value).map(item=>[item.id,item.name]);
        model.control.replaceChildren(...options.map(([id,name])=>{const option=element('option',name);option.value=id;return option;}));
        if(options.some(([id])=>id===state.model))model.control.value=state.model;
        test.disabled=!model.control.value;
      };
      provider.control.onchange=choose;choose();
      content.append(provider.label,model.label,test,links([['Configure Provider or API Credential','settings/providers'],['Register a Model','settings/models']]));
      actions.append(optional(),action('Save Model and Continue',async()=>{
        if(!model.control.value)throw Error('Choose a model or use the built-in generator.');
        await withLocalSession('settings/profile',{method:'PUT',body:{defaultModel:model.control.value}});
        await refreshModels();
        await change('next');render();
      },'primary'));
    }else if(step===3){
      const current=appearance(),data=profiles.state();
      const theme=select('Theme',[['dark','Dark'],['light','Light'],['system','System']],current.theme);
      const accent=select('Accent',[['purple','Purple'],['blue','Blue'],['green','Green'],['custom','Custom']],current.accent);
      const layout=select('Workspace profile',(data?.profiles??[]).map(item=>[item.id,item.name]),state.profile);
      const density=select('Panel density',[['compact','Compact'],['comfortable','Comfortable'],['spacious','Spacious']]);
      density.control.value=profiles.density();
      const font=select('Editor font',[['mono','Monospace'],['system','System'],['menlo','Menlo']],current.font);
      const preview=element('div','const workspace = ready;','studio-setup-preview');
      const previewAppearance=()=>{
        preview.dataset.previewTheme=theme.control.value;
        preview.dataset.previewAccent=accent.control.value;
        preview.dataset.previewFont=font.control.value;
        preview.dataset.previewDensity=density.control.value;
      };
      for(const field of [theme,accent,density,font])field.control.onchange=previewAppearance;
      previewAppearance();
      content.append(theme.label,accent.label,layout.label,density.label,font.label,preview);
      actions.append(action('Apply and Continue',async()=>{
        if(layout.control.value&&layout.control.value!==state.profile)await profiles.activate(layout.control.value);
        profiles.setDensity(density.control.value);
        saveAppearance({...current,theme:theme.control.value,accent:accent.control.value,font:font.control.value});
        await change('next');render();
      },'primary'));
    }else if(step===4){
      content.append(note(state.project?'Current project: '+state.project.name:'There is no editable project yet.'),
        links([['Create New Application','studio'],['Clone GitHub Repository','clone'],['Open Existing Project','history']]));
      actions.append(optional(),action('Next',move('next'),'primary'));
    }else if(step===5){
      content.append(note('Analyze a project with Studio’s built-in architecture extractor. The analysis reads source without running the project.'));
      if(state.project){
        const result=element('div',undefined,'studio-muted');
        content.append(action('Analyze Current Project',async()=>{
          const data=await withLocalSession('technical/projects/'+state.project.id+'/architecture');
          result.textContent='Analyzed '+data.scanned+' source files and found '+data.endpoints.length+' API endpoints.';
        }),result,links([['Open Project Health','command/'+state.project.id]]));
      }else content.append(links([['Open Projects','history']]));
      actions.append(optional(),action('Next',move('next'),'primary'));
    }else{
      const summary=element('dl',undefined,'studio-setup-summary');
      const model=state.models.find(item=>item.id===state.model);
      const profile=profiles.state()?.profiles.find(item=>item.id===state.profile);
      for(const [key,value] of [['GitHub',state.github.some(account=>account.status==='connected')?'Connected':'Disconnected'],
        ['AI model',model?.name??(state.model==='agent'?'Agent routing':state.model==='local'?'Built-in generator':'Configured model unavailable')],
        ['Workspace profile',profile?.name??'Standard'],['Current project',state.project?.name??'No project selected']]){
        summary.append(element('dt',key),element('dd',value));
      }
      content.append(summary);
      actions.append(action('Open Dashboard',()=>leave('home',true),'primary'));
      if(state.project)actions.append(action('Open Project',()=>leave('edit/project/'+state.project.id,true)));
      actions.append(action('Explore Features',()=>leave('library',true)));
    }
    if(step>0)actions.append(action('Finish Later',async()=>{await change('pause');dialog.close();}));
  }
  async function open(force=false){
    const token=++revision;
    try{
      state=await load();
      if(token!==revision)return;
      if(!force&&!['','#','#home'].includes(location.hash)){boot=false;return;}
      if(!force&&(state.progress.done||state.progress.paused))return;
      if(state.progress.done){
        if(!dialog.open)dialog.showModal();
        progress.textContent='Setup saved';heading.textContent='Setup Wizard';live.textContent='';
        content.replaceChildren(note('Setup is complete. You can restart the wizard with your current configuration.'));
        actions.replaceChildren(button('Close',()=>dialog.close()),action('Restart Setup',async()=>{await change('restart');render();},'primary'));
        return;
      }
      if(state.progress.paused)await change('resume');
      await profiles.refresh().catch(()=>{});
      if(token!==revision)return;
      if(!dialog.open)dialog.showModal();
      render();
    }catch(error){
      if(!force){boot=false;return;}
      if(token!==revision)return;
      if(!dialog.open)dialog.showModal();
      heading.textContent='Setup Wizard';progress.textContent='';
      content.replaceChildren(note(error.status===401?'Unlock Settings to open the setup wizard.':error.message));
      actions.replaceChildren(button('Close',()=>dialog.close()),button('Open Settings',()=>{dialog.close();run('settings');}));
    }
  }
  dialog.oncancel=event=>{
    if(!state||state.progress.done)return;
    event.preventDefault();
    if(!busy)change('pause').then(()=>dialog.close()).catch(error=>{live.textContent=error.message;});
  };
  return {open:()=>open(true),firstRun(){if(!boot){boot=true;open();}}};
}
