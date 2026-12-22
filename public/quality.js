import {renderDiff} from './github.js';

const states={QUEUED:'Queued',RUNNING:'Running',PASSED:'Passed',FAILED:'Failed',STOPPED:'Stopped',BLOCKED:'Blocked',INTERRUPTED:'Interrupted'};
const sources={frontend:'Frontend',backend:'Backend',build:'Build',preview:'Preview',agent:'Agent',api:'API',test:'Test runner'};
function node(tag,text,className){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  if(className)element.className=className;
  return element;
}
function button(label,action,style='subtle'){
  const item=node('button',label,style);
  item.type='button';item.onclick=()=>action(item);
  return item;
}
function link(text,href){
  const item=node('a',text,'text-link');item.href=href;return item;
}
function row(...children){const item=node('div',undefined,'settings-actions');item.append(...children);return item;}
function card(title,...children){const item=node('section',undefined,'config-card');item.append(node('h3',title),...children);return item;}
function field(name,control){
  const label=node('label',undefined,'config-field');label.append(node('span',name),control);return label;
}
function select(items,value){
  const control=node('select');
  for(const [key,name] of items){const option=node('option',name);option.value=key;control.append(option);}
  if(value!==undefined)control.value=value;
  return control;
}
function check(value=false){const item=node('input');item.type='checkbox';item.checked=value;return item;}
function textInput(){return node('input');}
const note=text=>node('p',text,'config-description');
const date=value=>value?new Date(value).toLocaleString():'—';
const ms=value=>value==null?'—':Math.round(value).toLocaleString()+' ms';
const statusLabel=value=>states[value]??value;
const active=k=>k==='QUEUED'||k==='RUNNING';
const query=values=>'?'+new URLSearchParams(values);

async function request(path='',method='GET',body){
  const res=await fetch('/api/quality'+path,{method,signal:AbortSignal.timeout(105000),...(body===undefined?{}:{
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  })});
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(data.error??'Quality request failed.'),{status:res.status});
  return data;
}

export function mountQuality(root,{openSettings}){
  let project='',data,run,runId='',runtime,page='testing',timer,visible=false,generation=0,pending=false,filter='',coverage=false;
  const selected=new Set();
  const live=node('p',undefined,'config-live');live.role='status';
  const header=node('div',undefined,'quality-tools');
  const body=node('div',undefined,'quality-main');
  const modal=node('dialog',undefined,'config-dialog quality-dialog');
  root.replaceChildren(live,header,body,modal);
  const announce=(message='',error=false)=>{live.textContent=message;live.classList.toggle('error',error);};
  async function load({quiet=false,authorize=false}={}){
    const sequence=++generation;
    try{
      const path=project?query({project}):'';
      let state;
      try{state=await request(path);}
      catch(error){
        if(!authorize||error.status!==401)throw error;
        const session=await fetch('/api/settings/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        if(!session.ok)throw error;
        state=await request(path);
      }
      const nextId=state.runs.some(item=>item.id===runId)?runId:state.runs[0]?.id??'';
      const nextRun=nextId?await request('/runs/'+nextId):null;
      if(!visible||sequence!==generation)return;
      const changed=JSON.stringify(state)!==JSON.stringify(data)||JSON.stringify(nextRun)!==JSON.stringify(run);
      data=state;run=nextRun;runId=nextId;
      if(authorize)dispatchEvent(new Event('studio:quality-ready'));
      if(live.textContent==='Loading Testing & Debugging…')announce();
      if(changed||!quiet)draw();
    }catch(error){
      if(!visible||sequence!==generation||quiet)return;
      announce(error.message,true);
      if(!data)body.replaceChildren(row(button('Retry',()=>open(project)),...(error.status===401?[button('Open Settings',openSettings,'primary')]:[])));
    }
  }
  async function operation(control,action){
    if(pending)return;
    pending=true;
    if(control)control.disabled=true;
    announce();
    try{await action();}
    catch(error){announce(error.message,true);}
    finally{pending=false;if(control)control.disabled=false;}
  }
  function choose(id){
    if(id!==project){project=id;selected.clear();runId='';run=null;filter='';}
    return load();
  }
  async function checkRuntime(){
    try{runtime=await request('/runtime');if(visible&&data)draw();}
    catch(error){if(visible)announce(error.message,true);}
  }
  function dialog(title,content,submit,handler){
    const heading=node('h2',title);
    heading.id='quality-dialog-title';
    modal.setAttribute('aria-labelledby',heading.id);
    const form=node('form',undefined,'config-form');
    const error=node('p',undefined,'error');error.role='alert';
    form.append(content,error);
    if(handler){
      const action=node('button',submit,'primary');
      action.type='submit';
      form.append(row(button('Cancel',()=>modal.close()),action));
      form.onsubmit=async event=>{
        event.preventDefault();action.disabled=true;error.textContent='';
        try{await handler();}
        catch(problem){error.textContent=problem.message;}
        finally{action.disabled=false;}
      };
    }else form.append(row(button('Close',()=>modal.close())));
    modal.replaceChildren(heading,form);
    if(!modal.open)modal.showModal();
  }
  const route=()=>'/projects/'+project;
  function openReleaseDialog(){
    const choices=select([['','Select a release'],...data.releases.map(item=>[item.id,item.title])],'');
    choices.required=true;
    dialog('Open a released application',field('Release',choices),'Open for testing',async()=>{
      const created=await request('/release/'+choices.value,'POST',{});
      modal.close();await choose(created.id);
    });
  }
  function startTests(mode,tests){
    if(mode==='project'&&tests&&!tests.length){announce('Select one or more tests.',true);return;}
    const summary=mode==='release'?'Run the saved release’s source and application checks.':
      tests?'Execute '+tests.length+' selected test '+(tests.length===1?'file':'files')+' in a disposable sandbox.':
        'Execute all discovered test files in a disposable sandbox.';
    const content=node('p',summary);
    dialog(mode==='release'?'Run release checks':'Approve test execution',content,'Run tests',async()=>{
      const created=await request(route()+'/run','POST',{mode,tests,coverage,confirm:true});
      runId=created.id;modal.close();await load();announce('Test run queued.');
    });
  }
  function runtimeCard(){
    const checks=runtime?[
      ['Node tests',runtime.node],['Browser tests',runtime.browser]
    ]:[];
    return card('Execution runtime',
      ...checks.map(([name,item])=>row(node('strong',name),note(item.available?'Ready · '+item.image:item.reason??'Unavailable'))),
      ...(!runtime?[note('Check Docker to see which isolated runners are available.')]:[]),
      row(button('Check runtime',control=>operation(control,checkRuntime))));
  }
  function summaryCard(){
    if(!run)return card('Test results',note('Run tests to see results here.'));
    const total=run.summary;
    const stats=node('div',undefined,'config-stats');
    for(const [name,value] of [['Total tests',total?.total],['Passed',total?.passed],['Failed',total?.failed],
      ['Skipped',total?.skipped],['Test duration',ms(total?.duration)],['Last execution',date(run.started)]]){
      const box=node('div');
      box.append(node('strong',value??'—'),node('span',name));stats.append(box);
    }
    const state=node('span',statusLabel(run.status),'orch-badge quality-badge');
    state.dataset.status=run.status;
    const output=card('Test results',row(state,note(run.mode==='release'?'Saved release checks':run.tests.length+' test files'),
      ...(active(run.status)?[button('Stop Tests',control=>operation(control,async()=>{
        await request('/runs/'+run.id+'/stop','POST',{});await load();announce('Stop requested.');
      }),'subtle danger-text')]:[])),stats);
    if(run.error)output.append(node('p',run.error,'error'));
    if(run.skippedFiles?.length)output.append(note('Files excluded by snapshot checks: '+run.skippedFiles.slice(0,8).join(', ')));
    output.append(note(run.coverage?'Node coverage · Lines '+run.coverage.lines.toFixed(1)+'% · Branches '+run.coverage.branches.toFixed(1)+'% · Functions '+run.coverage.functions.toFixed(1)+'%':'Coverage unavailable for this run.'));
    const logs=run.logs??[];
    output.append(row(button('View Execution Logs',()=>dialog('Execution Logs',logs.length?node('pre',logs.join('\n'),'quality-log'):note('No additional output was recorded.')))));
    for(const result of run.cases??[]){
      const details=node('details',undefined,'quality-case');
      const heading=node('summary',(result.skipped?'Skipped':result.passed?'Passed':'Failed')+' · '+result.name);
      details.dataset.result=result.skipped?'skip':result.passed?'pass':'fail';
      details.append(heading,note([result.file,result.line?'line '+result.line:null,result.duration==null?null:ms(result.duration)].filter(Boolean).join(' · ')));
      if(result.error)details.append(node('p',result.error,'error'));
      if(result.stack)details.append(node('pre',result.stack,'quality-log'));
      output.append(details);
    }
    return output;
  }
  function dashboard(){
    if(!project)return [runtimeCard(),card('Select a working project',note('Open a generated release as a working copy or choose an imported project.'))];
    const category=select([['','All test types'],...Object.entries(data.categories)],filter);
    category.onchange=()=>{filter=category.value;draw();};
    const discovery=card('Discovered tests',field('Filter test type',category));
    const list=node('div',undefined,'quality-test-list');
    for(const item of data.tests.filter(item=>!filter||item.category===filter)){
      const control=check(selected.has(item.path));
      control.onchange=()=>{if(control.checked)selected.add(item.path);else selected.delete(item.path);};
      const label=field(item.path,control);
      label.append(note(data.categories[item.category]+' · '+(item.runner==='browser'?'Browser':'Node')));
      list.append(label);
    }
    discovery.append(list);
    if(!list.children.length)discovery.append(note('No matching tests discovered.'));
    const cover=check(coverage);
    cover.onchange=()=>{coverage=cover.checked;};
    const all=button('Run All Tests',()=>startTests('project'),'primary');
    all.disabled=!data.tests.length;
    discovery.append(field('Collect Node coverage',cover),row(all,button('Run Selected Tests',()=>startTests('project',[...selected])),
      ...(data.project.run||data.project.editorSourceRun?[button('Run Release Checks',()=>startTests('release'))]:[]),
      button('Generate Test',()=>proposalForm('test'))));
    const history=select([['','No executions'],...data.runs.map(item=>[item.id,statusLabel(item.status)+' · '+date(item.created)])],runId);
    history.onchange=()=>{if(history.value){runId=history.value;load();}};
    return [runtimeCard(),discovery,card('Execution history',field('Test run',history)),summaryCard()];
  }
  async function inspect(event){
    return request('/diagnostics/'+event.id+(project?query({project}):''));
  }
  function inspectEvent(event){
    const body=node('div');
    body.append(note(sources[event.source]+' · '+date(event.created)),node('p',event.message));
    if(event.file)body.append(note(event.file+(event.line?':'+event.line:'')));
    if(event.stack)body.append(node('pre',event.stack,'quality-log'));
    dialog('Diagnostic details',body);
  }
  function events(){
    const results=node('div',undefined,'quality-events');
    for(const event of data.diagnostics){
      results.append(card(sources[event.source],node('p',event.message),note(date(event.created)+(event.file?' · '+event.file:'')),
        row(button('Inspect',()=>inspectEvent(event)),...(project?[button('Analyze & Propose Fix',control=>operation(control,async()=>{
          const info=await inspect(event);proposalForm('fix',info);
        }),'primary')]:[]))));
    }
    if(!results.children.length)results.append(card('Diagnostic events',note('No diagnostic events recorded for this selection.')));
    return [results];
  }
  function proposalForm(kind,diagnostic){
    const available=Object.entries(data.models).filter(([id])=>id.startsWith('model:')).map(([id,value])=>[id,value.name]);
    if(!available.length){
      dialog('Configure an AI model',row(note('AI debugging and test generation use an enabled model from your registry.'),link('Open Model Registry','#settings/models')));
      return;
    }
    const model=select(available);
    const requirements=node('textarea');requirements.rows=4;requirements.maxLength=kind==='fix'?1000:6000;
    requirements.required=kind==='test';
    const name=textInput();name.pattern='[a-z0-9][a-z0-9\\-]{0,60}';name.required=true;
    name.placeholder='checkout-validation';
    const category=select(Object.entries(data.categories),'unit');
    const consent=check();
    consent.required=true;
    const paths=new Map();
    const files=node('div',undefined,'quality-test-list');
    for(const path of data.files){
      const control=check(diagnostic?.relevant.includes(path)??false);
      paths.set(path,control);files.append(field(path,control));
    }
    const controls=node('div');
    if(diagnostic)controls.append(note(diagnostic.event.message));
    controls.append(field('Model',model),field(kind==='test'?'Requirements':'Additional context',requirements));
    if(kind==='test'){
      const hint=note('');
      const updateHint=()=>{hint.textContent=category.value==='visual'?'Include the path to an existing PNG baseline in your requirements.':category.value==='e2e'?'Describe the HTML entry and the browser interactions to verify.':'';};
      category.onchange=updateHint;updateHint();
      controls.append(row(field('Test name',name),field('Test category',category)),hint);
    }
    controls.append(node('h3','Source files'),files,field('Authorize sharing the selected files and entered context with this model',consent));
    dialog(kind==='test'?'Generate Test':'Analyze Failure',controls,'Request proposal',async()=>{
      const value=await request(route()+'/propose','POST',{model:model.value,instruction:requirements.value.trim()||'Analyze the diagnostic and propose a targeted functional fix.',
        kind,event:diagnostic?.event.id,name:name.value,category:category.value,confirm:consent.checked,
        paths:[...paths].filter(([,control])=>control.checked).map(([path])=>path)});
      proposalReview(value);
    });
  }
  function proposalReview(value){
    const content=node('div');
    content.append(note('Proposed by '+value.model));
    if(value.analysis)content.append(node('p',value.analysis));
    if(!value.changes.length){content.append(note('No source changes proposed.'));dialog('AI analysis',content);return;}
    for(const item of value.changes)content.append(card(item.path,renderDiff(item.patch,'inline')));
    const rerun=check();
    const previous=run?.mode==='project'&&!active(run.status)?run.id:null;
    if(previous)content.append(field('Rerun the selected test execution in the sandbox after applying',rerun));
    const control=check();
    control.required=true;
    content.append(field('Approve this exact diff and save a pre-change snapshot',control));
    dialog('Review proposed changes',content,'Apply approved changes',async()=>{
      const result=await request(route()+'/apply','POST',{proposal:value.proposal,confirm:control.checked,...(rerun.checked?{rerun:previous}:{})});
      if(result.run)runId=result.run.id;
      modal.close();
      await load();
      announce('Changes applied and validated. Snapshot preserved.'+(result.rerunError?' Rerun unavailable: '+result.rerunError:result.run?' Tests queued.':''),Boolean(result.rerunError));
    });
  }
  function draw(){
    if(!data)return;
    const picker=select([['','All workspace diagnostics'],...data.projects.map(item=>[item.id,item.name])],project);
    picker.onchange=()=>operation(picker,()=>choose(picker.value));
    const nav=node('nav',undefined,'orch-tabs');
    nav.setAttribute('aria-label','Quality sections');
    for(const [key,label] of [['testing','Testing'],['debug','AI Debugging']]){
      const item=button(label,()=>{page=key;draw();});
      if(page===key)item.setAttribute('aria-current','page');
      nav.append(item);
    }
    header.replaceChildren(nav,row(field('Working project',picker),button('Open released app',openReleaseDialog),
      ...(project?[link('Edit Application','#edit/project/'+project)]:[]),button('Refresh',control=>operation(control,()=>load()))));
    body.replaceChildren(...(page==='testing'?dashboard():events()));
  }
  function open(id='',requestedRun){
    visible=true;
    if(!data)announce('Loading Testing & Debugging…');
    if(id&&project!==id){project=id;runId='';selected.clear();}
    if(requestedRun){runId=requestedRun;page='testing';}
    load({authorize:true});
    clearInterval(timer);
    timer=setInterval(()=>{if(visible&&!pending&&!modal.open)load({quiet:true});},2500);
  }
  return {open,close(){visible=false;generation++;clearInterval(timer);if(modal.open)modal.close();}};
}
