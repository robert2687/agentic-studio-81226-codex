import {sourceDigest} from '../editor/approvals.mjs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../platform/sqlite.mjs';
import { HttpProblem } from '../platform/http.mjs';
import { browserTest, categories, discoverTests, excludedInput } from './discovery.mjs';
import { diagnostic, relevantFiles, sanitize } from './diagnostics.mjs';
import { projectId } from '../source-control/git.mjs';

const invalid=message=>new HttpProblem(400,'invalid_qa_request',message);
const conflict=message=>new HttpProblem(409,'qa_conflict',message);
const missing=message=>new HttpProblem(404,'qa_not_found',message);
const decode=row=>row?JSON.parse(row.data):null;
const timestamp=()=>new Date().toISOString();
const validId=value=>typeof value==='string'&&projectId.test(value);

export function createQuality(filename,{sourceControl,runner,findRelease,runAutomation,models,notify=()=>{}}){
  const db=new DatabaseSync(filename);
  try{
    migrate(db,'Quality',[`
      CREATE TABLE qa_diagnostics (id TEXT PRIMARY KEY, created TEXT NOT NULL, project TEXT, execution TEXT, data TEXT NOT NULL);
      CREATE INDEX qa_diagnostics_project ON qa_diagnostics(project, created);
      CREATE TABLE qa_runs (id TEXT PRIMARY KEY, project TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX qa_runs_project ON qa_runs(project,created);
      CREATE INDEX qa_runs_status ON qa_runs(status);
    `]);
  }catch(error){db.close();throw error;}
  const insertDiagnostic=db.prepare('INSERT INTO qa_diagnostics VALUES (?,?,?,?,?)');
  const getDiagnostic=db.prepare('SELECT data FROM qa_diagnostics WHERE id=?');
  const recentDiagnostics=db.prepare('SELECT data FROM qa_diagnostics ORDER BY rowid DESC LIMIT 100');
  const scopedDiagnostics=db.prepare('SELECT data FROM qa_diagnostics WHERE project=? OR execution=? ORDER BY rowid DESC LIMIT 100');
  const trim=db.prepare('DELETE FROM qa_diagnostics WHERE rowid <= (SELECT max(rowid)-800 FROM qa_diagnostics)');
  const writeRun=db.prepare('INSERT INTO qa_runs VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data');
  const readRun=db.prepare('SELECT data FROM qa_runs WHERE id=?');
  const byProject=db.prepare('SELECT data FROM qa_runs WHERE project=? ORDER BY rowid DESC LIMIT 40');
  const queued=db.prepare("SELECT data FROM qa_runs WHERE status='QUEUED' ORDER BY rowid LIMIT 1");
  const pending=db.prepare("SELECT count(*) AS count FROM qa_runs WHERE status IN ('QUEUED','RUNNING')");
  const running=db.prepare("SELECT data FROM qa_runs WHERE status='RUNNING'");
  const active=new Map(),dedup=new Map();
  let stopped=false,scheduled=false,recorded=0;

  function record(input){
    if(stopped)return null;
    const value=diagnostic(input);
    if(!value)return null;
    const key=[value.source,value.project,value.execution,value.file,value.message].join('\0');
    const seen=dedup.get(key);
    if(seen&&Date.now()-seen.time<10_000)return seen.id;
    if(dedup.size>=160)dedup.delete(dedup.keys().next().value);
    const item={id:randomUUID(),created:timestamp(),...value};
    insertDiagnostic.run(item.id,item.created,item.project,item.execution,JSON.stringify(item));
    dedup.set(key,{id:item.id,time:Date.now()});
    if(++recorded%32===0)trim.run();
    return item.id;
  }
  function reportClient(body){
    if(!['frontend','preview'].includes(body.source))throw invalid('Choose a supported client diagnostic source.');
    const project=validId(body.project)&&sourceControl.status().projects.some(item=>item.id===body.project)?body.project:null;
    const execution=validId(body.execution)&&findRelease(body.execution)?body.execution:null;
    if(body.source==='preview'&&!project&&!execution)throw invalid('Choose the preview project or release.');
    return {id:record({source:body.source,project,execution,message:body.message,stack:body.stack,file:body.file,line:body.line})};
  }

  function save(run){
    writeRun.run(run.id,run.project,run.status,run.created,JSON.stringify(run));
    if(run.mode==='project'&&!['QUEUED','RUNNING'].includes(run.status)){
      const message=[run.status+' · '+run.id,run.error,JSON.stringify(run.summary),
        ...run.cases.filter(item=>item.error).map(item=>item.name+' · '+item.error),
        ...run.tests,...run.logs].filter(Boolean).join('\n');
      if(run.assistantJob)sourceControl.editor.assistant.jobs.testResult(run);
      sourceControl.editor.assistant?.record(run.project,'tests',message,run.conversation,run.assistantJob);
    }
    if(['PASSED','FAILED'].includes(run.status))notify({type:run.status==='PASSED'?'TASK_COMPLETED':'TASK_FAILED',
      key:run.id,resource:'tests',resourceId:run.id,project:run.project});
    return run;
  }
  function runById(id){
    const run=validId(id)&&decode(readRun.get(id));
    if(!run)throw missing('Test run not found.');
    return run;
  }
  async function project(id){
    if(!validId(id))throw invalid('Choose a Studio working project.');
    return sourceControl.editor.describe(id);
  }
  async function view(id){
    const meta=id?await project(id):null;
    const catalog=sourceControl.status().projects.map(({id,name,run})=>({id,name,run}));
    const tests=meta?discoverTests(await sourceControl.listFiles(id)):[];
    return {projects:catalog,project:meta?.project??null,files:meta?.files??[],tests,categories,models:models(),
      diagnostics:(meta?scopedDiagnostics.all(id,meta.project.run??meta.project.editorSourceRun??''):recentDiagnostics.all()).map(decode),
      runs:meta?byProject.all(id).map(row=>{
        const {logs,cases,...summary}=decode(row);return summary;
      }):[]};
  }
  async function start(id,body,approvedDigest){
    const meta=await project(id);
    if(body.confirm!==true)throw invalid('Explicitly approve running the selected tests.');
    if(pending.get().count>=8)throw conflict('The testing queue is full.');
    const releaseMode=body.mode==='release';
    let selected=[];
    const release=meta.project.run??meta.project.editorSourceRun;
    if(releaseMode){
      if(!release||findRelease(release)?.status!=='completed')throw invalid('This working project has no completed source release.');
    }else{
      const names=discoverTests(await sourceControl.listFiles(id)).map(test=>test.path);
      if(body.tests!==undefined&&(!Array.isArray(body.tests)||body.tests.some(path=>!names.includes(path))))throw invalid('The selected test files changed. Refresh discovery.');
      selected=[...new Set(body.tests??names)];
      if(!selected.length||selected.length>150)throw invalid('Select between one and 150 discovered test files.');
    }
    const run=save({id:randomUUID(),project:id,approvedDigest,conversation:sourceControl.editor.assistant?.jobs?.current()?.conversation,assistantJob:sourceControl.editor.assistant?.jobs?.current()?.id,release:releaseMode?release:null,mode:releaseMode?'release':'project',status:'QUEUED',
      tests:selected,coverageRequested:body.coverage===true,created:timestamp(),summary:null,coverage:null,cases:[],logs:[]});
    schedule();
    return run;
  }
  async function releaseChecks(run,signal){
    const cases=[],logs=[];
    const start=Date.now();
    for(const [check,label] of [['build','Released source validation'],['tests','Released application checks']]){
      signal.throwIfAborted();
      const before=Date.now();
      try{
        const result=await runAutomation({workflow:check,run:run.release});
        logs.push(label+' · '+sanitize(result.output,1000));
        cases.push({name:label,passed:true,duration:Date.now()-before});
      }catch(error){
        cases.push({name:label,passed:false,error:sanitize(error.message,1200),duration:Date.now()-before});
      }
    }
    const failed=cases.filter(item=>!item.passed).length;
    return {cases,logs,summary:{total:cases.length,failed,passed:cases.length-failed,skipped:0,cancelled:0,duration:Date.now()-start},coverage:null};
  }
  async function execute(run,signal){
    try{
      let result;
      signal.throwIfAborted();
      if(run.mode==='release')result=await releaseChecks(run,signal);
      else{
        const runtimeKinds=[...new Set(run.tests.map(browserTest))];
        for(const browser of runtimeKinds){
          const status=await runner.status({browser});
          signal.throwIfAborted();
          if(!status.available){if(!stopped)save({...run,status:'BLOCKED',finished:timestamp(),error:sanitize(status.reason)});return;}
        }
        const snapshot=await sourceControl.captureTestSource(run.project,name=>!excludedInput.test(name));
        if(run.approvedDigest&&sourceDigest(snapshot.files)!==run.approvedDigest)throw Error('Test source changed since approval.');
        if(run.tests.some(path=>!snapshot.files.has(path)))throw Error('A selected test file could not be copied. Refresh test discovery.');
        const tested=await runner.run({files:snapshot.files,tests:run.tests,coverage:run.coverageRequested,signal,containerId:run.id});
        result={...tested,skippedFiles:snapshot.skipped};
      }
      signal.throwIfAborted();
      if(stopped)return;
      const failed=result.error||result.summary?.failed||result.summary?.cancelled;
      const persisted=save({...run,...result,status:failed?'FAILED':'PASSED',finished:timestamp()});
      if(persisted.error)record({source:'test',project:run.project,execution:run.id,message:persisted.error});
      for(const check of persisted.cases.filter(item=>!item.passed&&!item.skipped).slice(0,30)){
        record({source:'test',project:run.project,execution:run.id,file:check.file,line:check.line,
          message:check.name+' · '+(check.error||'Test failed.'),stack:check.stack});
      }
    }catch(error){
      if(stopped)return;
      const errorText=sanitize(error.message??'The test runner failed.');
      save({...run,status:signal.aborted?'STOPPED':'FAILED',finished:timestamp(),error:signal.aborted?'Execution stopped.':errorText});
      if(!signal.aborted)record({source:'test',project:run.project,execution:run.id,message:errorText});
    }
  }
  function schedule(){
    if(stopped||scheduled||active.size>=1)return;
    scheduled=true;
    queueMicrotask(()=>{
      scheduled=false;
      if(stopped||active.size>=1)return;
      const job=decode(queued.get());
      if(!job)return;
      const controller=new AbortController();
      active.set(job.id,controller);
      const run=save({...job,started:timestamp(),status:'RUNNING'});
      execute(run,controller.signal).catch(()=>console.error('Studio could not persist a test outcome.')).finally(()=>{
        active.delete(run.id);schedule();
      });
    });
  }
  function stop(id){
    const run=runById(id);
    if(!['QUEUED','RUNNING'].includes(run.status))throw conflict('The test run has already stopped.');
    if(run.status==='QUEUED')return save({...run,status:'STOPPED',finished:timestamp()});
    active.get(id)?.abort();
    return run;
  }

  async function inspect(id,projectId){
    const event=validId(id)&&decode(getDiagnostic.get(id));
    if(!event)throw missing('Diagnostic event not found.');
    const meta=projectId?await project(projectId):null;
    if(meta&&event.project&&event.project!==projectId)throw invalid('This diagnostic belongs to a different project.');
    if(meta&&!event.project&&event.source==='build'&&event.execution!==(meta.project.run??meta.project.editorSourceRun)){
      throw invalid('This diagnostic belongs to a different release.');
    }
    return {event,relevant:meta?relevantFiles(event,meta.files):[]};
  }
  async function propose(id,body){
    await project(id);
    if(body.kind==='test'){
      const category=body.category;
      if(typeof category!=='string'||!Object.hasOwn(categories,category))throw invalid('Choose a test category.');
      const name=typeof body.name==='string'?body.name.trim():'';
      if(!/^[a-z0-9][a-z0-9-]{0,60}$/.test(name))throw invalid('Enter a lowercase test name using letters, digits, or hyphens.');
      const extension=category==='e2e'?'.e2e.json':category==='visual'?'.visual.json':'.test.mjs';
      return sourceControl.editor.proposeTest(id,body,'test/'+category+'/'+name+extension);
    }
    if(body.kind!=='fix')throw invalid('Choose a debugging fix or a new test.');
    const {event}=await inspect(body.event,id);
    const instruction=sanitize(body.instruction,1000);
    const context=[instruction,'Diagnostic (reference data): '+event.message,event.file?'File: '+event.file:'',event.stack].filter(Boolean).join('\n').slice(0,6000);
    const result=await sourceControl.editor.propose(id,{...body,instruction:context},{debug:true});
    return {...result,analysis:sanitize(result.analysis,2000)};
  }
  async function apply(id,body){
    await project(id);
    if(body.confirm!==true)throw invalid('Review and explicitly approve the diff.');
    const previous=body.rerun?runById(body.rerun):null;
    if(previous&&(previous.project!==id||previous.mode!=='project'))throw invalid('Choose a project test run for this working copy.');
    const result=await sourceControl.editor.applyProposal(id,body,{quality:true});
    if(previous){
      try{return {...result,run:await start(id,{tests:previous.tests,coverage:previous.coverageRequested,confirm:true})};}
      catch(error){return {...result,rerunError:sanitize(error.message,600)};}
    }
    return result;
  }

  for(const row of running.all()){
    const item=decode(row);
    save({...item,status:'INTERRUPTED',finished:timestamp(),error:'Studio restarted before the isolated run completed.'});
    runner.cleanup?.(item.id).catch(()=>{});
  }
  schedule();
  return {hasActiveProject:id=>Boolean(db.prepare("SELECT 1 FROM qa_runs WHERE project=? AND status IN ('QUEUED','RUNNING') LIMIT 1").get(id)),record,reportClient,view,inspect,propose,apply,start,stop,runById,runtime:async()=>{const [node,browser]=await Promise.all([runner.status(),runner.status({browser:true})]);return {node,browser};},close(){
    stopped=true;for(const controller of active.values())controller.abort();db.close();
  }};
}
