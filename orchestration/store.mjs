import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../platform/sqlite.mjs';
import { conditions, conflict, integer, missing, preferences, rejected, templates, terminal, text, toolCatalog } from './contracts.mjs';
import { sharedText, toolInput } from './tools.mjs';

const now=()=>new Date().toISOString();
const decode=row=>row?JSON.parse(row.data):null;
const roleNames=new Set(templates.map(template=>template.routeRole));
const maxActiveRuns=12;
const maxTasks=16;

export function createOrchestration(filename,{models,runners,pin=()=>({}),concurrency=4,onFailure=()=>{},notify=()=>{}}){
  const db=new DatabaseSync(filename);
  try{
    migrate(db,'Orchestration',[`
      CREATE TABLE agent_definitions (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE agent_runs (id TEXT PRIMARY KEY, status TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX agent_runs_status ON agent_runs(status);
      CREATE TABLE agent_tasks (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES agent_runs(id), status TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX agent_tasks_run ON agent_tasks(run_id);
      CREATE TABLE agent_usage (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES agent_runs(id), task_id TEXT NOT NULL REFERENCES agent_tasks(id), model TEXT NOT NULL, input INTEGER, output INTEGER, cost REAL);
    `,`
      CREATE INDEX agent_tasks_live ON agent_tasks(status)
      WHERE status IN ('QUEUED','RUNNING','WAITING_APPROVAL');
    `]);
  }catch(error){db.close();throw error;}

  const getAgent=db.prepare('SELECT data FROM agent_definitions WHERE id=?');
  const getRun=db.prepare('SELECT data FROM agent_runs WHERE id=?');
  const getTask=db.prepare('SELECT data FROM agent_tasks WHERE id=? AND run_id=?');
  const writeAgent=db.prepare('INSERT INTO agent_definitions VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
  const writeRun=db.prepare('INSERT INTO agent_runs VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data');
  const writeTask=db.prepare('INSERT INTO agent_tasks VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data');
  const writeUsage=db.prepare('INSERT INTO agent_usage(run_id,task_id,model,input,output,cost) VALUES (?,?,?,?,?,?)');
  const activeRuns=db.prepare("SELECT data FROM agent_runs WHERE status IN ('QUEUED','RUNNING','WAITING_APPROVAL') ORDER BY created,rowid");
  const listRuns=db.prepare('SELECT data FROM agent_runs ORDER BY created DESC,rowid DESC LIMIT 50');
  const listTasks=db.prepare('SELECT data FROM agent_tasks WHERE run_id=? ORDER BY rowid');
  const liveTasks=db.prepare("SELECT data FROM agent_tasks WHERE status IN ('QUEUED','RUNNING','WAITING_APPROVAL')");
  const counts=db.prepare('SELECT status, count(*) AS count FROM agent_tasks GROUP BY status');
  const usageQuery=where=>db.prepare(`SELECT model,count(*) AS requests,sum(input) AS input,sum(output) AS output,sum(cost) AS estimatedCost,
    count(cost) AS pricedRequests FROM agent_usage ${where} GROUP BY model ORDER BY requests DESC,model`);
  const allUsage=usageQuery(''),runUsage=usageQuery('WHERE run_id=?');
  const controllers=new Map();
  let tick=false,closed=false,retryTimer;

  const agent=id=>decode(getAgent.get(id));
  const requireAgent=id=>{const value=agent(id);if(!value)throw missing('Agent not found.');return value;};
  const requireRun=id=>{const value=decode(getRun.get(id));if(!value)throw missing('Orchestration run not found.');return value;};
  const tasks=id=>listTasks.all(id).map(decode);
  const taskFor=(id,run)=>{const value=decode(getTask.get(id,run));if(!value)throw missing('Task not found.');return value;};
  const saveAgent=value=>{writeAgent.run(value.id,JSON.stringify(value));return value;};
  const saveRun=value=>{
    writeRun.run(value.id,value.status,value.created,JSON.stringify(value));
    if(value.status==='COMPLETED')notify({type:'AGENT_EXECUTION_COMPLETED',key:value.id,resource:'agent',resourceId:value.id});
    return value;
  };
  const taskNotices={WAITING_APPROVAL:'AGENT_APPROVAL_REQUIRED',COMPLETED:'TASK_COMPLETED',FAILED:'TASK_FAILED'};
  const saveTask=value=>{
    writeTask.run(value.id,value.run,value.status,JSON.stringify(value));
    if(Object.hasOwn(taskNotices,value.status))notify({type:taskNotices[value.status],key:value.id,resource:'agent',
      resourceId:value.run,project:value.input?.project});
    return value;
  };

  function transaction(operation){
    db.exec('BEGIN IMMEDIATE');
    try{const value=operation();db.exec('COMMIT');return value;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }

  function selectedModel(value,optional=false){
    if(optional&&value==='')return '';
    if(typeof value!=='string'||!Object.hasOwn(models(),value))throw rejected('Select a model from the enabled Model Registry or use agent routing.');
    return value;
  }

  function saveDefinition(body,id){
    const previous=id?requireAgent(id):null;
    const tools=body.tools??previous?.tools??['model'];
    const permissions=body.permissions??previous?.permissions??[];
    if(!Array.isArray(tools)||tools.some(tool=>!Object.hasOwn(toolCatalog,tool))||!Array.isArray(permissions)||permissions.some(item=>!preferences.includes(item))){
      throw rejected('Choose supported tools and context permissions.');
    }
    const routeRole=body.routeRole??previous?.routeRole??'planning';
    if(!roleNames.has(routeRole))throw rejected('Choose an existing role for Settings model routing.');
    const enabled=body.enabled??previous?.enabled??true;
    if(typeof enabled!=='boolean')throw rejected('Agent enabled status must be true or false.');
    const modelValue=body.model??previous?.model??'agent',fallbackValue=body.fallback??previous?.fallback??'';
    const model=previous?.model===modelValue?modelValue:selectedModel(modelValue);
    const fallback=previous?.fallback===fallbackValue?fallbackValue:selectedModel(fallbackValue,true);
    if(fallback===model)throw rejected('Choose different primary and fallback routes.');
    const maxIterations=integer(body.maxIterations??previous?.maxIterations??2,1,6,'Maximum iterations');
    if(fallback&&maxIterations<2)throw rejected('Allow at least two iterations to use a fallback model.');
    return saveAgent({
      id:id??randomUUID(),name:text(body.name??previous?.name,80,'agent name'),
      description:text(body.description??previous?.description,400,'agent description',{optional:true}),
      instructions:text(body.instructions??previous?.instructions,6000,'system instructions',{optional:true}),
      model,fallback,routeRole,tools:[...new Set(tools)],permissions:[...new Set(permissions)],enabled,
      timeout:integer(body.timeout??previous?.timeout??45,1,180,'Execution timeout in seconds'),
      maxIterations,maxOutputTokens:integer(body.maxOutputTokens??previous?.maxOutputTokens??1500,64,16000,'Output token limit'),
      created:previous?.created??now(),updated:now()
    });
  }

  function clone(id){
    const original=requireAgent(id);
    return saveAgent({...original,id:randomUUID(),name:original.name.slice(0,75)+' copy',created:now(),updated:now()});
  }

  function remove(id,confirmed){
    requireAgent(id);
    if(confirmed!==true)throw rejected('Confirm deleting the agent definition.');
    if(liveTasks.all().some(row=>decode(row).agent.id===id))throw conflict('Cancel active tasks for this agent before deleting it.');
    db.prepare('DELETE FROM agent_definitions WHERE id=?').run(id);
    return {deleted:true};
  }

  function resolveGraph(body,runId){
    if(!Array.isArray(body.tasks)||!body.tasks.length||body.tasks.length>maxTasks)throw rejected('Create between one and '+maxTasks+' tasks.');
    const indexed=new Map();
    for(const entry of body.tasks){
      if(!entry||typeof entry!=='object'||typeof entry.key!=='string'||!/^[a-zA-Z0-9_-]{1,40}$/.test(entry.key)||indexed.has(entry.key))throw rejected('Each task needs a unique key.');
      const definition=requireAgent(text(entry.agent,36,'agent identifier'));
      if(!definition.enabled)throw rejected('Enable '+definition.name+' before delegating a task.');
      if(!definition.tools.includes(entry.tool))throw rejected('This agent does not have permission for the chosen tool.');
      if(entry.tool==='model'&&body.confirmModel!==true)throw rejected('Authorize sending the selected task content to the configured model.');
      const condition=entry.condition??'success';
      if(!conditions.includes(condition)||entry.dependsOn!==undefined&&!Array.isArray(entry.dependsOn))throw rejected('Choose a supported dependency condition.');
      const depends=[...new Set(entry.dependsOn??[])];
      const handoff=entry.handoff===true;
      if(handoff&&(!depends.length||entry.tool!=='model'||!definition.permissions.includes('receiveContext')))throw rejected('Handoffs need a receiving model agent with context permission and a dependency.');
      const retries=entry.tool==='model'?integer(entry.retries??definition.maxIterations-1,0,definition.maxIterations-1,'Task retries'):0;
      const task={id:randomUUID(),run:runId,key:entry.key,agent:definition,tool:entry.tool,maxAttempts:1+retries,
        description:sharedText(text(entry.description,4000,'task description')),expected:sharedText(text(entry.expected,700,'expected output')),
        input:toolInput(entry.tool,entry.input??{}),depends,condition,handoff,
        approvalRequired:(entry.tool==='mcp'&&entry.input?.server!=='time')||entry.approval===true||entry.tool==='generate',approval:null,status:'QUEUED',attempt:0,attempts:[],created:now()};
      if(entry.tool==='model')task.input=pin(definition,entry.input??{});
      indexed.set(entry.key,task);
    }
    for(const task of indexed.values()){
      for(const key of task.depends){
        const dependency=indexed.get(key);
        if(!dependency||dependency===task)throw rejected('Task dependencies must refer to other tasks in this run.');
        if(task.handoff&&dependency.tool==='mcp')throw rejected('Review MCP results before sharing them with models.');
        if(task.handoff&&dependency.tool==='model'&&dependency.input.project&&dependency.input.project!==task.input.project)
          throw rejected('Project knowledge handoffs must stay in the same project.');
        if(task.handoff&&!dependency.agent.permissions.includes('sendContext'))throw rejected('Every handoff source needs permission to send results.');
      }
      if(!task.depends.length&&task.condition!=='success')throw rejected('A conditional task needs a dependency.');
    }
    const visited=new Set(),pending=new Set();
    function visit(task){
      if(pending.has(task.key))throw rejected('Task dependencies contain a cycle.');
      if(visited.has(task.key))return;
      pending.add(task.key);
      for(const key of task.depends)visit(indexed.get(key));
      pending.delete(task.key);
      visited.add(task.key);
    }
    for(const task of indexed.values())visit(task);
    return [...visited].map(key=>{
      const task=indexed.get(key);
      return {...task,dependencies:task.depends.map(dependency=>indexed.get(dependency).id),depends:undefined};
    });
  }

  function start(body){
    if(activeRuns.all().length>=maxActiveRuns)throw conflict('The orchestration queue is full. Cancel or wait for an active run.');
    const run={id:randomUUID(),title:text(body.title,100,'run name'),status:'QUEUED',created:now()};
    const entries=resolveGraph(body,run.id);
    transaction(()=>{saveRun(run);entries.forEach(saveTask);});
    schedule();
    return detail(run.id);
  }

  function recompute(run,entries){
    if(terminal.has(run.status))return;
    if(entries.every(task=>terminal.has(task.status))){
      run.status=entries.some(task=>task.status==='FAILED')?'FAILED':entries.some(task=>task.status==='CANCELLED'&&!task.skipped)?'CANCELLED':'COMPLETED';
      run.finished=now();
    }else if(entries.some(task=>task.status==='RUNNING'))run.status='RUNNING';
    else if(entries.some(task=>task.status==='WAITING_APPROVAL'))run.status='WAITING_APPROVAL';
    else run.status='QUEUED';
    saveRun(run);
  }

  function handoffs(task,byId){
    if(!task.handoff)return [];
    return task.dependencies.map(id=>{
      const source=byId.get(id);
      const value=source.status==='COMPLETED'?source.result?.text??'':'';
      return {taskId:source.id,sourceAgent:{id:source.agent.id,name:source.agent.name},
        destinationTaskId:task.id,destinationAgent:{id:task.agent.id,name:task.agent.name},
        description:source.description,expectedOutput:source.expected,status:source.status,
        context:sharedText(value).slice(0,Math.floor(16000/task.dependencies.length))};
    });
  }

  function detail(id){
    const run=requireRun(id),entries=tasks(id),index=new Map(entries.map(task=>[task.id,task]));
    return {...run,tasks:entries.map(task=>({
      ...task,agent:{id:task.agent.id,name:task.agent.name,model:task.agent.model,fallback:task.agent.fallback,maxIterations:task.agent.maxIterations},
      handoffs:task.context??handoffs(task,index)
    })),usage:runUsage.all(id)};
  }

  const definitions=db.prepare('SELECT data FROM agent_definitions ORDER BY rowid');
  function mcpAgents(){
    return definitions.all().map(decode).map(({id,name,enabled,routeRole,tools})=>({id,name,enabled,routeRole,tools}));
  }
  function overview(){
    const table=definitions.all().map(decode);
    const active=liveTasks.all().map(decode);
    return {agents:table.map(item=>({...item,status:['RUNNING','WAITING_APPROVAL','QUEUED'].find(status=>active.some(task=>task.agent.id===item.id&&task.status===status))??'IDLE'})),
      models:models(),templates,tools:toolCatalog,permissions:preferences,counts:Object.fromEntries(counts.all().map(row=>[row.status,row.count])),
      activeAgents:new Set(active.filter(task=>task.status==='RUNNING').map(task=>task.agent.id)).size,runs:listRuns.all().map(decode),usage:allUsage.all()};
  }

  function decide(runId,taskId,{decision}){
    const run=requireRun(runId),task=taskFor(taskId,runId);
    if(terminal.has(run.status)||task.status!=='WAITING_APPROVAL')throw conflict('This task is no longer waiting for approval.');
    if(!['approve','reject'].includes(decision))throw rejected('Choose Approve or Reject.');
    task.approval={decision,at:now()};
    task.status=decision==='approve'?'QUEUED':'CANCELLED';
    if(decision==='reject')task.finished=now();
    transaction(()=>{saveTask(task);recompute(run,tasks(runId));});
    schedule();
    return detail(runId);
  }

  function cancel(id){
    const run=requireRun(id);
    if(terminal.has(run.status))throw conflict('This run has already stopped.');
    const entries=tasks(id).filter(task=>!terminal.has(task.status));
    transaction(()=>{
      const finished=now();
      saveRun({...run,status:'CANCELLED',finished});
      for(const task of entries){
        const attempts=task.attempts.map(item=>item.status==='RUNNING'?{...item,status:'CANCELLED',finished}:item);
        saveTask({...task,status:'CANCELLED',attempts,finished});
      }
    });
    for(const task of entries)controllers.get(task.id)?.abort();
    schedule();
    return detail(id);
  }

  function executeTask(task,context){
    const controller=new AbortController();
    task.status='RUNNING';
    task.started??=now();
    task.attempt++;
    task.context??=context;
    task.attempts.push({number:task.attempt,status:'RUNNING',started:now()});
    saveTask(task);
    controllers.set(task.id,controller);
    const remaining=Date.parse(task.started)+task.agent.timeout*1000-Date.now();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(1,remaining))]);
    const onUsage=record=>{
      if(!closed)writeUsage.run(task.run,task.id,record.model,record.input,record.output,record.cost);
    };
    const operation=Promise.resolve().then(()=>{
      signal.throwIfAborted();
      return runners[task.tool]({agent:task.agent,task,context:task.context,signal,onUsage});
    });
    let abort;
    const stopped=new Promise((_,reject)=>{
      abort=()=>reject(signal.reason);
      if(signal.aborted)abort();
      else signal.addEventListener('abort',abort,{once:true});
    });
    (async()=>{
      let result,failure;
      try{
        result=await Promise.race([operation,stopped]);
        signal.throwIfAborted();
      }catch(error){failure=error;}
      finally{signal.removeEventListener('abort',abort);}
      if(closed)return;
      const current=taskFor(task.id,task.run);
      if(current.status!=='RUNNING')return;
      const finished=now();
      const last=current.attempts.at(-1);
      Object.assign(last,{finished,status:failure?'FAILED':'COMPLETED'});
      if(failure){
        const timedOut=signal.aborted;
        const message=timedOut?'Execution timed out.':safeError(failure);
        last.error=message;
        const retry=task.tool==='model'&&!timedOut&&current.attempt<(current.maxAttempts??current.agent.maxIterations);
        current.status=retry?'QUEUED':'FAILED';
        current.error=message;
        if(retry)current.notBefore=Date.now()+250*2**(current.attempt-1);
        else current.finished=finished;
      }else{
        current.status='COMPLETED';current.finished=finished;current.result=result;delete current.error;
      }
      saveTask(current);
      if(current.status==='FAILED')onFailure({source:'agent',execution:task.run,project:task.input.project,
        file:task.input.path,message:current.agent.name+' · '+current.error});
    })().catch(()=>console.error('Studio could not persist an orchestration task outcome.')).finally(async()=>{
      // Publish a timeout immediately. Retain the slot until the underlying tool stops.
      schedule();
      await operation.catch(()=>{});
      controllers.delete(task.id);schedule();
    });
  }

  function safeError(error){
    if(typeof error?.code==='string'&&!['invalid_orchestration','orchestration_conflict','orchestration_not_found'].includes(error.code))return 'The task tool could not complete its operation.';
    try{return sharedText(error?.message??'The task failed.').slice(0,350);}
    catch{return 'The task failed and its message was withheld.';}
  }

  function processQueue(){
    let next=Infinity;
    for(const row of activeRuns.all()){
      const run=decode(row),entries=tasks(run.id),byId=new Map(entries.map(task=>[task.id,task]));
      for(const task of entries){
        if(task.status!=='QUEUED')continue;
        const dependencies=task.dependencies.map(id=>byId.get(id));
        if(dependencies.some(item=>!terminal.has(item.status)))continue;
        if((task.condition==='success'&&dependencies.some(item=>item.status!=='COMPLETED'))||
           (task.condition==='failure'&&!dependencies.some(item=>item.status==='FAILED'))){
          Object.assign(task,{status:'CANCELLED',skipped:true,finished:now()});saveTask(task);continue;
        }
        const permission=agent(task.agent.id);
        const contextAllowed=!task.handoff||permission?.permissions.includes('receiveContext')&&
          dependencies.every(item=>agent(item.agent.id)?.permissions.includes('sendContext'));
        if(!permission?.enabled||!permission.tools.includes(task.tool)||!contextAllowed){
          Object.assign(task,{status:'FAILED',error:'The assigned agent is disabled or its permissions changed.',finished:now()});saveTask(task);continue;
        }
        if(task.approvalRequired&&task.approval?.decision!=='approve'){
          task.status='WAITING_APPROVAL';task.context=handoffs(task,byId);saveTask(task);continue;
        }
        if(task.notBefore>Date.now()){next=Math.min(next,task.notBefore);continue;}
        if(task.started&&Date.now()>=Date.parse(task.started)+task.agent.timeout*1000){
          Object.assign(task,{status:'FAILED',error:'Execution timed out.',finished:now()});saveTask(task);continue;
        }
        if(controllers.size>=concurrency)continue;
        executeTask(task,handoffs(task,byId));
      }
      recompute(run,entries);

    }
    if(next<Infinity){
      retryTimer=setTimeout(schedule,Math.max(1,next-Date.now()));
      retryTimer.unref();
    }
  }

  function schedule(){
    if(closed||tick)return;
    tick=true;
    clearTimeout(retryTimer);
    queueMicrotask(()=>{
      tick=false;
      if(!closed){
        try{processQueue();}
        catch{console.error('Studio could not advance its orchestration queue.');}
      }
    });
  }

  // A process exit makes an in-flight call's outcome unknown. Do not replay it.
  transaction(()=>{
    for(const row of activeRuns.all()){
      const run=decode(row),entries=tasks(run.id);
      for(const task of entries.filter(item=>item.status==='RUNNING')){
        const finished=now(),error='Studio restarted during this task.';
        Object.assign(task,{status:'FAILED',error,finished});
        Object.assign(task.attempts.at(-1),{status:'FAILED',error,finished});
        saveTask(task);
      }
      recompute(run,entries);
    }
  });
  schedule();

  function activity(project,release){
    return db.prepare(`SELECT data FROM agent_tasks WHERE ? IS NULL OR json_extract(data,'$.input.project')=? OR json_extract(data,'$.input.release')=? ORDER BY status='RUNNING' DESC,rowid DESC LIMIT 100`)
      .all(project,project,release).map(decode).map(({agent,status,tool,run,started,finished,created})=>({id:agent.id,name:agent.name,status,tool,run,started,finished,created}));
  }
  function purgeMcp(project){
    db.prepare(`UPDATE agent_tasks SET data=json_remove(data,'$.result')
      WHERE json_extract(data,'$.tool')='mcp' AND json_extract(data,'$.input.project')=?`).run(project);
  }
  // Never send task inputs, source, model context or instructions to the manager.
  const liveMcp=db.prepare(`SELECT id,run_id AS run,status,
    json_extract(data,'$.agent.id') AS agent,json_extract(data,'$.input.server') AS server,
    json_extract(data,'$.started') AS started,json_extract(data,'$.created') AS created
    FROM agent_tasks WHERE status IN ('QUEUED','RUNNING','WAITING_APPROVAL')
    AND json_extract(data,'$.tool')='mcp' ORDER BY rowid`);
  function mcpActivity(){return liveMcp.all();}
  return {mcpAgents,mcpActivity,purgeMcp,activity,overview,saveDefinition,clone,remove,start,detail,decide,cancel,close(){
    closed=true;clearTimeout(retryTimer);
    for(const controller of controllers.values())controller.abort();
    db.close();
  }};
}
