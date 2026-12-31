import { element as node,actionButton as button } from '/src/components/ui/elements.js';
const labels={
  IDLE:'Idle',QUEUED:'Queued',RUNNING:'Running',WAITING_APPROVAL:'Waiting for approval',
  COMPLETED:'Completed',FAILED:'Failed',CANCELLED:'Cancelled'
};
const states=['QUEUED','RUNNING','WAITING_APPROVAL','COMPLETED','FAILED','CANCELLED'];
const canStop=new Set(['QUEUED','RUNNING','WAITING_APPROVAL']);
const format=value=>value==null?'—':Number(value).toLocaleString();
const money=value=>value==null?'—':new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:6}).format(value);
const clock=value=>value?new Date(value).toLocaleString():'—';
const localId=()=>crypto.randomUUID();

function link(text,href){
  const item=node('a',text,'text-link');
  item.href=href;
  return item;
}
function row(...children){
  const element=node('div',undefined,'settings-actions');
  element.append(...children);
  return element;
}
function card(title,...children){
  const element=node('section',undefined,'config-card');
  element.append(node('h3',title),...children);
  return element;
}
function field(name,control,help){
  const element=node('label',undefined,'config-field');
  element.append(node('span',name),control);
  if(help){
    const wrapper=node('div',undefined,'orch-field-help');
    const hint=node('small',help,'config-description');
    hint.id='orch-help-'+localId();
    control.setAttribute('aria-describedby',hint.id);
    wrapper.append(element,hint);
    return wrapper;
  }
  return element;
}
function input(value='',type='text'){
  const control=node('input');control.type=type;control.value=value??'';
  return control;
}
function area(value='',rows=3,maxLength=4000){
  const control=node('textarea');control.value=value;control.rows=rows;control.maxLength=maxLength;
  return control;
}
function select(items,value){
  const control=node('select');
  for(const [key,name] of items){
    const option=node('option',name);
    option.value=key;control.append(option);
  }
  if(value!==undefined)control.value=value;
  return control;
}
function checkbox(value){
  const control=input('','checkbox');
  control.checked=Boolean(value);
  return control;
}
function fields(...children){
  const element=node('div',undefined,'config-fields');
  element.append(...children);
  return element;
}
function badge(status){
  const item=node('span',labels[status]??status,'orch-badge');
  item.dataset.status=status;
  return item;
}
function details(values){
  const element=node('dl',undefined,'config-details');
  for(const [name,value] of values){
    const cell=node('dd');
    cell.append(value instanceof Node?value:document.createTextNode(String(value??'—')));
    element.append(node('dt',name),cell);
  }
  return element;
}

async function request(path='',method='GET',body){
  const result=await fetch('/api/orchestration'+path,{method,signal:AbortSignal.timeout(12000),
    ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data=await result.json();
  if(!result.ok)throw Object.assign(Error(data.error??'Orchestration request failed.'),{status:result.status});
  return data;
}

export function mountOrchestration(root,{openSettings}){
  let state,run,selected='',tab='dashboard',active=false,timer,revision=0,draft,focusAgent;
  const expanded=new Set();
  const bar=node('nav',undefined,'orch-tabs');
  bar.setAttribute('aria-label','Orchestration sections');
  const status=node('p',undefined,'config-live');
  status.setAttribute('role','status');
  const main=node('div',undefined,'orch-main');
  const modal=node('dialog',undefined,'config-dialog orch-dialog');
  root.replaceChildren(bar,status,main,modal);

  function announce(message='',error=false){
    status.textContent=message;
    status.classList.toggle('error',error);
  }
  function changeTab(next){
    tab=next;
    announce();
    render();
  }
  async function refresh({silent=false,authorize=false}={}){
    const current=++revision;
    try{
      let fresh;
      try{fresh=await request();}
      catch(error){
        if(!authorize||error.status!==401)throw error;
        const session=await fetch('/api/settings/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        if(!session.ok)throw error;
        fresh=await request();
      }
      const next=selected||fresh.runs[0]?.id||'';
      const detail=next?await request('/runs/'+next):null;
      if(current!==revision||!active)return;
      const changed=JSON.stringify(fresh)!==JSON.stringify(state)||JSON.stringify(detail)!==JSON.stringify(run);
      state=fresh;selected=next;run=detail;
      if(status.textContent==='Loading orchestration…')announce();
      if(!silent||changed&&(tab==='dashboard'||tab==='runs'))render();
      if(focusAgent&&tab==='agents'){
        const card=Array.from(main.querySelectorAll('[data-agent]')).find(item=>item.dataset.agent===focusAgent);
        focusAgent=null;
        if(card){card.tabIndex=-1;card.focus();card.scrollIntoView({block:'nearest'});}
      }
    }catch(error){
      if(current!==revision||!active)return;
      if(!silent){
        announce(error.message,true);
        if(!state)main.replaceChildren(row(button('Retry',()=>open()),...(error.status===401?[button('Open Settings',openSettings,'primary')]:[])));
      }
    }
  }
  async function perform(control,operation,success){
    control.disabled=true;
    announce();
    try{
      await operation();
      await refresh();
      if(success)announce(success);
    }catch(error){announce(error.message,true);}
    finally{control.disabled=false;}
  }
  function dialog(title,content,onSubmit,submitLabel){
    const heading=node('h2',title);
    heading.id='orch-dialog-title';
    modal.setAttribute('aria-labelledby',heading.id);
    const form=node('form',undefined,'config-form');
    const error=node('p',undefined,'config-live error');
    error.role='alert';
    if(onSubmit){
      const submit=node('button',submitLabel,'primary');submit.type='submit';
      form.append(content,error,row(button('Cancel',()=>modal.close()),submit));
      form.onsubmit=async event=>{
        event.preventDefault();
        submit.disabled=true;
        error.textContent='';
        try{await onSubmit();modal.close();await refresh();}
        catch(failure){error.textContent=failure.message;}
        finally{submit.disabled=false;}
      };
    }else form.append(content,row(button('Close',()=>modal.close())));
    modal.replaceChildren(heading,form);
    modal.showModal();
  }
  function navigation(){
    const items=[['dashboard','Dashboard'],['agents','Agents'],['runs','Execution History'],['compose','New run']];
    bar.replaceChildren(...items.map(([id,label])=>{
      const control=button(label,()=>{
        if(id==='compose'&&!draft)draft={title:'',confirmModel:false,tasks:[newTask()]};
        changeTab(id);
      },id==='compose'?'primary':'subtle');
      if(tab===id)control.setAttribute('aria-current','page');
      return control;
    }));
  }
  function modelLabel(id){return state.models[id]?.name??(id?'Unavailable model':'No fallback');}
  function modelOptions(current,optional=false){
    const choices=[...(optional?[['','No fallback']]:[]),...Object.entries(state.models).map(([id,item])=>[id,item.name])];
    if(current&&!choices.some(([id])=>id===current))choices.push([current,'Unavailable model']);
    return select(choices,current);
  }
  function agentDialog(item){
    const name=input(item?.name),description=area(item?.description??'',2,400),instructions=area(item?.instructions??'',5,6000);
    name.required=true;name.maxLength=80;
    const template=select([['','Custom agent'],...state.templates.map((value,index)=>[String(index),value.name])],'');
    const roles=[...new Map(state.templates.filter(value=>value.name!=='Database Agent').map(value=>[value.routeRole,value.name])).entries()];
    const routeRole=select(roles,item?.routeRole??'planning');
    const model=modelOptions(item?.model??'agent'),fallback=modelOptions(item?.fallback??'',true);
    const enabled=checkbox(item?.enabled??true);
    const timeout=input(item?.timeout??45,'number'),iterations=input(item?.maxIterations??2,'number'),tokens=input(item?.maxOutputTokens??1500,'number');
    Object.assign(timeout,{min:1,max:180,required:true});
    Object.assign(iterations,{min:1,max:6,required:true});
    Object.assign(tokens,{min:64,max:16000,required:true});
    const toolChecks=Object.entries(state.tools).map(([key,tool])=>[key,tool,checkbox(item?item.tools.includes(key):key==='model')]);
    const permissions=[['sendContext','Allow sharing this agent’s output in handoffs'],['receiveContext','Allow receiving selected handoffs and project knowledge']]
      .map(([key,label])=>[key,label,checkbox(item?.permissions.includes(key))]);
    template.onchange=()=>{
      if(template.value==='')return;
      const value=state.templates[Number(template.value)];
      name.value=value.name;instructions.value=value.instructions;routeRole.value=value.routeRole;
      for(const [key,,control] of toolChecks)control.checked=value.tools.includes(key);
    };
    const form=node('div');
    form.append(...(!item?[field('Role template',template)]:[]),fields(field('Agent name',name),field('Settings routing role',routeRole)),
      field('Description',description),field('System instructions',instructions),
      fields(field('Assigned model',model),field('Fallback model',fallback),field('Execution timeout (seconds)',timeout),
        field('Maximum iterations',iterations,'Includes the first attempt and any fallback or retries.'),field('Output token limit',tokens),field('Enabled',enabled)),
      node('h3','Authorized tools'),fields(...toolChecks.map(([,tool,control])=>field(tool.name,control,tool.description))),
      node('h3','Context permissions'),fields(...permissions.map(([,label,control])=>field(label,control))));
    dialog(item?'Edit agent':'Create agent',form,()=>request('/agents'+(item?'/'+item.id:''),item?'PUT':'POST',{
      name:name.value,description:description.value,instructions:instructions.value,routeRole:routeRole.value,
      model:model.value,fallback:fallback.value,enabled:enabled.checked,timeout:Number(timeout.value),maxIterations:Number(iterations.value),
      maxOutputTokens:Number(tokens.value),tools:toolChecks.filter(([, ,c])=>c.checked).map(([key])=>key),
      permissions:permissions.filter(([, ,c])=>c.checked).map(([key])=>key)
    }),item?'Save agent':'Create agent');
  }
  function removeAgent(agent){
    dialog('Delete agent',node('p','Delete '+agent.name+'? Past runs and their task records will remain.'),
      ()=>request('/agents/'+agent.id,'DELETE',{confirm:true}),'Delete agent');
  }
  function agents(){
    const grid=node('div',undefined,'orch-agent-grid');
    for(const agent of state.agents){
      const tools=agent.tools.map(key=>state.tools[key].name).join(', ');
      const entry=card(agent.name,row(badge(agent.status),node('span',agent.enabled?'Enabled':'Disabled','config-description')),
        ...(agent.description?[node('p',agent.description,'config-description')]:[]),
        details([['Agent ID',agent.id],['Model',modelLabel(agent.model)],['Fallback',modelLabel(agent.fallback)],
          ['Limits',agent.timeout+' s · '+agent.maxIterations+' attempts'],['Tools',tools||'None']]),
        row(button('Edit',()=>agentDialog(agent)),
          button('Clone',control=>perform(control,()=>request('/agents/'+agent.id+'/clone','POST',{}),'Agent cloned.')),
          button(agent.enabled?'Disable':'Enable',control=>perform(control,()=>request('/agents/'+agent.id,'PUT',{enabled:!agent.enabled}),'Agent updated.')),
          button('Delete',()=>removeAgent(agent),'subtle danger-text')));
      entry.dataset.agent=agent.id;grid.append(entry);
    }
    return [row(button('Create Agent',()=>agentDialog(),'primary'),link('Open Model Registry','#settings/models')),
      ...(grid.childElementCount?[grid]:[card('Create your first agent',node('p','Start from a role template or define a custom agent.','config-description'))])];
  }
  function usageTable(data){
    if(!data.length)return node('p','No model requests recorded.','config-description');
    const wrapper=node('div',undefined,'config-table-wrap');
    const table=node('table',undefined,'config-table'),head=node('thead'),body=node('tbody');
    const heading=node('tr');
    for(const value of ['Model','Requests','Input tokens','Output tokens','Estimated cost']){
      const cell=node('th',value);cell.scope='col';heading.append(cell);
    }
    head.append(heading);
    for(const item of data){
      const line=node('tr');
      line.append(...[item.model,format(item.requests),format(item.input),format(item.output),money(item.estimatedCost)].map(value=>node('td',value)));
      body.append(line);
    }
    table.append(head,body);wrapper.append(table);
    return wrapper;
  }
  function dashboard(){
    const stats=node('div',undefined,'config-stats orch-stats');
    for(const [key,label,value] of [['ACTIVE','Active agents',state.activeAgents],...states.map(key=>[key,labels[key]+' tasks',state.counts[key]??0])]){
      const cell=node('div');cell.dataset.metric=key;cell.append(node('strong',format(value)),node('span',label));stats.append(cell);
    }
    const recent=state.runs.slice(0,6);
    const total=key=>{
      const values=state.usage.map(item=>item[key]).filter(value=>value!==null);
      return values.length?values.reduce((sum,value)=>sum+value,0):null;
    };
    return [card('Execution status',stats),
      card('Recent runs',...recent.map(item=>row(button(item.title,()=>viewRun(item.id)),badge(item.status),node('small',clock(item.created),'config-description'))),
        ...(!recent.length?[node('p','Create a run to delegate tasks to your agents.','config-description')]:[])),
      card('Model usage',details([['Reported input tokens',format(total('input'))],['Reported output tokens',format(total('output'))],['Estimated cost',money(total('estimatedCost'))]]),usageTable(state.usage),node('p','Token counts come from provider responses. Costs are estimates based on configured model prices.','config-description'))];
  }
  function viewRun(id){
    if(id!==selected){expanded.clear();run=null;}
    selected=id;changeTab('runs');refresh();
  }
  function inspect(task){
    const content=node('div');
    content.append(details([['Task ID',task.id],['Agent',task.agent.name],['Tool',state.tools[task.tool].name],
      ['Task',task.description],['Expected output',task.expected],['Model route',modelLabel(task.agent.model)]]));
    const input=Object.entries(task.input);
    if(input.length)content.append(node('h3','Tool input'),details(input));
    if(task.handoffs.length){
      content.append(node('h3','Agent handoffs'));
      for(const handoff of task.handoffs){
        content.append(details([['Source task',handoff.taskId],['From',handoff.sourceAgent.name],['To',handoff.destinationAgent.name],
          ['Status',labels[handoff.status]],['Task',handoff.description],['Expected output',handoff.expectedOutput]]),
          node('pre',handoff.context||'No completed result to share.'));
      }
    }
    dialog('Inspect Changes',content);
  }
  function taskCard(task,id){
    const section=node('details',undefined,'config-card orch-task');
    section.open=expanded.has(task.id)||task.status==='WAITING_APPROVAL';
    section.ontoggle=()=>{if(section.open)expanded.add(task.id);else expanded.delete(task.id);};
    const heading=node('summary');
    heading.append(node('strong',task.agent.name),node('span',task.tool==='mcp'?'MCP · '+task.input.server:state.tools[task.tool].name,'config-description'),badge(task.status));
    section.append(heading,details([['Task ID',task.id],['Task',task.description],['Expected output',task.expected],
      ['Attempts',task.attempt+' / '+(task.maxAttempts??task.agent.maxIterations)],['Started',clock(task.started)],
      ['Approval',task.approval?task.approval.decision+' · '+clock(task.approval.at):task.approvalRequired?'Required':'—']]));
    if(task.tool==='mcp'&&task.started&&task.finished)section.append(node('p','Duration '+(Date.parse(task.finished)-Date.parse(task.started))+' ms'));
    if(task.skipped)section.append(node('p','Skipped because its dependency condition did not match.','config-description'));
    if(task.error)section.append(node('p',task.error,'error'));
    if(task.attempts.length>1){
      const attempts=node('ul',undefined,'orch-attempts');
      for(const item of task.attempts)attempts.append(node('li','Attempt '+item.number+' · '+labels[item.status]+(item.error?' · '+item.error:'')));
      section.append(attempts);
    }
    if(task.result){
      section.append(node('pre',task.result.text,'orch-result'));
      if(task.result.references)section.append(node('pre',JSON.stringify(task.result.references,null,2),'orch-result'));
      if(task.result.release)section.append(link('Open release','#run/'+task.result.release));
      if(task.result.project)section.append(row(link('Open Application Editor','#edit/project/'+task.result.project),
        ...(task.result.repository?[link('Open GitHub Manager','#settings/github/pulls/'+task.result.project)]:[])));
    }
    section.append(row(button('Inspect Changes',()=>inspect(task)),...(task.status==='WAITING_APPROVAL'?[
      button('Approve',control=>perform(control,async()=>{run=await request('/runs/'+id+'/tasks/'+task.id+'/approval','POST',{decision:'approve'});},'Task approved.'),'primary'),
      button('Reject',control=>perform(control,async()=>{run=await request('/runs/'+id+'/tasks/'+task.id+'/approval','POST',{decision:'reject'});},'Task rejected.'))
    ]:[])));
    return section;
  }
  function executions(){
    if(!state.runs.length)return [card('Execution history',node('p','No runs have been recorded.','config-description'))];
    const list=node('div',undefined,'orch-run-list');
    for(const item of state.runs){
      const control=button(item.title,()=>viewRun(item.id));
      if(item.id===selected)control.setAttribute('aria-current','true');
      list.append(row(control,badge(item.status)));
    }
    const panel=node('div',undefined,'orch-run-detail');
    if(run){
      panel.append(card(run.title,row(badge(run.status),...(canStop.has(run.status)?[button('Cancel run',()=>{
        dialog('Cancel run',node('p','Queued tasks will stop, and Studio will signal active tasks to cancel.'),
          async()=>{run=await request('/runs/'+run.id+'/cancel','POST',{});},'Cancel execution');
      },'subtle danger-text')]:[])),details([['Run ID',run.id],['Created',clock(run.created)],['Finished',clock(run.finished)]])),
      ...run.tasks.map(task=>taskCard(task,run.id)),card('Run model usage',usageTable(run.usage)));
    }else panel.append(node('p','Loading execution…','config-description'));
    const layout=node('div',undefined,'orch-history');
    layout.append(card('Runs',list),panel);
    return [layout];
  }
  function newTask(dependsOn=[]){
    const selected=state.agents.find(agent=>agent.enabled&&agent.tools.length);
    return {key:localId(),agent:selected?.id??'',tool:selected?.tools[0]??'',description:'',expected:'',dependsOn,
      condition:'success',handoff:false,approval:false,input:{}};
  }
  function compose(){
    if(!state.agents.some(agent=>agent.enabled&&agent.tools.length)){
      return [card('An enabled agent is required',row(button('Create Agent',()=>agentDialog(),'primary')))];
    }
    const form=node('form',undefined,'config-form');
    const title=input(draft.title);title.required=true;title.maxLength=100;
    title.oninput=()=>{draft.title=title.value;};
    form.append(card('Run details',field('Run name',title)));
    for(const [index,task] of draft.tasks.entries()){
      const agent=state.agents.find(item=>item.id===task.agent);
      const available=state.agents.filter(item=>item.enabled&&item.tools.length);
      const agentChoice=select([['','Choose agent'],...available.map(item=>[item.id,item.name])],task.agent);
      agentChoice.required=true;
      agentChoice.onchange=()=>{
        task.agent=agentChoice.value;task.tool=available.find(item=>item.id===task.agent)?.tools[0]??'';
        task.input={};task.handoff=false;delete task.retries;render();
      };
      const tools=agent?.tools??[];
      const tool=select([['','Choose tool'],...tools.map(key=>[key,state.tools[key].name])],task.tool);
      tool.required=true;
      tool.onchange=()=>{task.tool=tool.value;task.input={};task.handoff=false;delete task.retries;render();};
      const description=area(task.description,2),expected=area(task.expected,2,700);
      description.required=expected.required=true;
      description.oninput=()=>{task.description=description.value;};
      expected.oninput=()=>{task.expected=expected.value;};
      const remove=button('Remove task',()=>{
        draft.tasks.splice(index,1);
        for(const other of draft.tasks){
          other.dependsOn=other.dependsOn.filter(key=>key!==task.key);
          if(!other.dependsOn.length){other.condition='success';other.handoff=false;}
        }
        render();
      });
      remove.disabled=draft.tasks.length===1;
      const dependencies=draft.tasks.slice(0,index).map((prior,priorIndex)=>{
        const check=checkbox(task.dependsOn.includes(prior.key));
        check.onchange=()=>{
          task.dependsOn=check.checked?[...task.dependsOn,prior.key]:task.dependsOn.filter(key=>key!==prior.key);
          if(!task.dependsOn.length){task.handoff=false;task.condition='success';}
          render();
        };
        return field('Task '+(priorIndex+1)+(prior.description?' · '+prior.description.slice(0,42):''),check);
      });
      const dependent=task.dependsOn.length>0;
      const condition=select([['success','When all dependencies complete'],['failure','When any dependency fails'],['always','After dependencies finish']],task.condition);
      condition.disabled=!dependent;
      condition.onchange=()=>{task.condition=condition.value;};
      const handoff=checkbox(task.handoff);
      handoff.disabled=!dependent||task.tool!=='model'||!agent?.permissions.includes('receiveContext');
      handoff.onchange=()=>{task.handoff=handoff.checked;};
      const retryLimit=Math.max(0,(agent?.maxIterations??1)-1);
      const retries=input(task.retries??retryLimit,'number');
      Object.assign(retries,{min:0,max:retryLimit,required:task.tool==='model'});
      retries.oninput=()=>{task.retries=retries.value===''?undefined:Number(retries.value);};
      const forced=task.tool==='generate'||(task.tool==='mcp'&&task.input.server!=='time');
      const approval=checkbox(task.approval||forced);
      approval.disabled=forced;
      approval.onchange=()=>{task.approval=approval.checked;};
      const requirements=dependencies.length?fields(...dependencies):node('p','Starts without dependencies.','config-description');
      form.append(card('Task '+(index+1),fields(field('Assign agent',agentChoice),field('Tool',tool,state.tools[task.tool]?.description)),
        field('Task description',description),field('Expected output',expected),
        ...toolFields(task),node('h4','Dependencies'),requirements,fields(field('Run condition',condition),
          field('Share completed results from dependencies',handoff,'Each source agent must allow sending its output.'),field('Require human approval',approval),...(task.tool==='model'?[field('Retries after failure',retries,'Uses the fallback route when configured.')]:[])),row(remove)));
    }
    const consent=checkbox(draft.confirmModel);
    consent.onchange=()=>{draft.confirmModel=consent.checked;};
    const add=button('Add task',()=>{draft.tasks.push(newTask());render();});
    add.disabled=draft.tasks.length>=16;
    const next=button('Add sequential task',()=>{draft.tasks.push(newTask([draft.tasks.at(-1).key]));render();});
    next.disabled=add.disabled;
    const submit=node('button','Start run','primary');submit.type='submit';
    form.append(row(add,next),...(draft.tasks.some(task=>task.tool==='model')?[field('Authorize sending task instructions, assigned prompts and selected project knowledge or handoffs to configured models',consent)]:[]),row(submit));
    form.onsubmit=event=>{
      event.preventDefault();
      perform(submit,async()=>{
        const result=await request('/runs','POST',draft);
        selected=result.id;run=result;expanded.clear();draft=undefined;tab='runs';
      },'Run queued.');
    };
    return [form];
  }
  function toolFields(task){
    const inputField=(name,key,control)=>{
      control.required=true;
      control.oninput=()=>{task.input[key]=control.value;};
      return field(name,control);
    };
    if(task.tool==='model'){
      const scope=select([['','Global assignment · no documents'],...state.projects.map(p=>[p.id,p.name])],task.input.project??'');
      scope.onchange=()=>{task.input.project=scope.value;};
      return [field('Prompt assignment · project knowledge goes to the configured model',scope)];
    }
    if(task.tool==='mcp'){
      const server=select([['','Choose service'],['time','Time · UTC'],['filesystem','Read approved source'],['memory','Read isolated graph']],task.input.server??'');
      server.onchange=()=>{task.input.server=server.value;delete task.input.path;render();};
      const project=select([['','Choose project'],...state.projects.map(p=>[p.id,p.name])],task.input.project??'');
      return [field('MCP tool',server),inputField('Working project','project',project),...(task.input.server==='filesystem'?[inputField('Source path','path',input(task.input.path))]:[])];
    }
    if(task.tool==='project'||task.tool==='file'){
      const project=select([['','Choose working project'],...state.projects.map(item=>[item.id,item.name])],task.input.project??'');
      return [inputField('Working project','project',project),...(task.tool==='file'?[inputField('Project-relative source path','path',input(task.input.path))]:[])];
    }
    if(task.tool==='check'){
      const release=select([['','Choose released application'],...state.releases.map(item=>[item.id,item.title])],task.input.release??'');
      const check=select([['','Choose release check'],['build','Source build check'],['tests','Run application tests']],task.input.check??'');
      return [fields(inputField('Released application','release',release),inputField('Check','check',check))];
    }
    if(task.tool==='generate'){
      const build=select([['','Choose build type'],['prototype','Static prototype'],['full-stack','Full stack']],task.input.buildType??'');
      return [inputField('Application brief','brief',area(task.input.brief??'',3,12000)),inputField('Build type','buildType',build)];
    }
    return [];
  }
  function render(){
    if(!state)return;
    navigation();
    main.replaceChildren(...({dashboard,agents,runs:executions,compose}[tab]()));
  }
  function open(target){
    active=true;
    if(target?.section==='agents'){tab='agents';focusAgent=target.id;}
    if(target?.section==='runs'){tab='runs';selected=target.id;}
    if(target?.section==='new'){
      tab='compose';
      draft??={title:'',confirmModel:false,tasks:[newTask()]};
    }
    if(!state)announce('Loading orchestration…');
    refresh({authorize:true});
    clearInterval(timer);
    timer=setInterval(()=>{
      if(active&&(tab==='dashboard'||tab==='runs'))refresh({silent:true});
    },2200);
  }
  function close(){
    active=false;revision++;
    clearInterval(timer);
    if(modal.open)modal.close();
  }
  return {open,close};
}
