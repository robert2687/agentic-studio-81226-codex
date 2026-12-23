import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditMutations, mutationEvent, sqliteAuditSink } from './platform/audit.mjs';
import { beginRequest, localRequestProblem, problem, readJsonObject, requireSession } from './platform/http.mjs';
import { migrate } from './platform/sqlite.mjs';
import { releaseWorkflows } from './platform/workflows.mjs';
import { createSettings } from './settings/store.mjs';
import { createSourceControl } from './source-control/github.mjs';

const requestBody=value=>Readable.from([Buffer.from(value)]);
const version=db=>db.prepare('PRAGMA user_version').get().user_version;

test('shared HTTP limits and authorization retain compatible errors with stable codes',async()=>{
  assert.deepEqual(await readJsonObject(requestBody('{"name":"example"}')),{name:'example'});
  await assert.rejects(readJsonObject(requestBody('null')),{code:'invalid_body',status:400});
  await assert.rejects(readJsonObject(requestBody('{"secret-malformed"')),error=>{
    assert.equal(error.code,'invalid_json');
    assert.doesNotMatch(error.message,/secret-malformed/);
    return true;
  });
  await assert.rejects(readJsonObject(requestBody('{"name":"large"}'),{limit:6}),{code:'body_too_large',status:413});
  assert.equal(localRequestProblem({headers:{host:'127.0.0.1:4173',origin:'http://127.0.0.1:4173'},method:'POST'}),undefined);
  assert.equal(localRequestProblem({headers:{host:'example.test'},method:'GET'}).code,'invalid_host');
  assert.equal(localRequestProblem({headers:{host:'localhost:4173',origin:'https://example.test'},method:'PUT'}).code,'cross_origin_mutation');
  assert.throws(()=>requireSession({headers:{}},()=>false,'Unlock Studio.'),{code:'session_required',status:401});
  assert.deepEqual(problem(Error('Choose a model.')),{status:400,value:{error:'Choose a model.'}});
  assert.doesNotMatch(JSON.stringify(problem(Object.assign(Error('/private/path'),{code:'EACCES'}))),/private/);
});

test('the audit adapter writes one redacted mutation outcome to the existing SQLite audit table',()=>{
  const store=createSettings(':memory:');
  try{
    const response=new EventEmitter();
    response.setHeader=(name,value)=>{response[name]=value;};
    const requestId=beginRequest(response);
    assert.equal(response['X-Request-Id'],requestId);
    auditMutations({method:'PUT'},response,{requestId,pathname:'/api/editor/projects/test-fixture-secret/file',append:sqliteAuditSink(store)});
    response.statusCode=409;
    response.emit('finish');
    response.emit('finish');
    const audit=store.diagnostics().audit;
    assert.equal(audit.length,1);
    assert.equal(audit[0].action,'PUT /api/editor/projects/:id/file');
    assert.equal(audit[0].status,409);
    assert.equal(mutationEvent({method:'GET',pathname:'/api/editor/projects',status:200}),null);
    assert.equal(mutationEvent({method:'POST',pathname:'/api/runs',status:202}),null);
  }finally{store.close();}
});

test('ordered SQLite migrations roll back failed DDL and refuse a future schema',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const first='CREATE TABLE existing (value TEXT); INSERT INTO existing VALUES (\'keep\');';
    assert.throws(()=>migrate(db,'Fixture',[first,'CREATE TABLE incomplete (id INTEGER); invalid statement']),/syntax/);
    assert.equal(version(db),1);
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='incomplete'").get(),undefined);
    assert.equal(db.prepare('SELECT value FROM existing').get().value,'keep');
    const steps=[first,'CREATE TABLE complete (id INTEGER);'];
    assert.equal(migrate(db,'Fixture',steps),2);
    assert.equal(migrate(db,'Fixture',steps),2);
    assert.throws(()=>migrate(db,'Fixture',[first]),/newer Studio version/);
    assert.equal(version(db),2);
  }finally{db.close();}
});

test('the GitHub version marker upgrades populated legacy editor tables in place',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-schema-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  // A prior Studio build could already have editor tables while user_version was still 1.
  const source=await createSourceControl({dir,buildFiles:()=>({'index.html':'<h1>Released</h1>'}),settings:{}});
  const project=await source.createProject({name:'Existing project',run:'c8b3cf2a-0b66-4a05-838a-8921cbfbe410'});
  await source.editor.save(project.id,{path:'index.html',expected:'<h1>Released</h1>',contents:'<h1>Edited</h1>'});
  await source.editor.createSnapshot(project.id,{title:'Preserve'});
  source.close();
  const filename=join(dir,'github.sqlite');
  const legacy=new DatabaseSync(filename);
  legacy.exec(`PRAGMA user_version=1;
    DROP TABLE assistant_messages;
    CREATE TABLE assistant_messages(project TEXT NOT NULL,role TEXT NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL);`);
  legacy.prepare('INSERT INTO assistant_messages VALUES (?,?,?,?)').run(project.id,'user','Preserve my question',new Date().toISOString());
  legacy.close();
  const migrated=await createSourceControl({dir,buildFiles:()=>null,settings:{}});
  const db=new DatabaseSync(filename,{readOnly:true});
  try{
    assert.equal(version(db),3);
    const messages=await migrated.editor.assistant.history(project.id,'main');
    assert.equal(messages[0].content,'Preserve my question');
    assert.equal(messages[0].execution,null);
    assert.equal((await migrated.editor.describe(project.id)).snapshots[0].title,'Preserve');
    assert.equal(await migrated.editor.read(project.id,'index.html'),'<h1>Edited</h1>');
    assert.equal((await migrated.editor.describe(project.id)).undo,true);
    assert.equal(db.prepare('PRAGMA quick_check(1)').get().quick_check,'ok');
  }finally{db.close();migrated.close();}
});

test('release workflow delegation keeps policy checks, errors, and validation separate',async()=>{
  const work=[];
  const run={events:[{text:'Started'},{text:'Runtime error'}]};
  const execute=releaseWorkflows({
    findRun:id=>id==='active'?run:undefined,
    enforceWorkflow:name=>{work.push(name);if(name==='deploy')throw Error('disabled');},
    checkRelease:(target,name)=>{assert.equal(target,run);return {output:name+' checked'};}
  });
  assert.deepEqual(await execute({workflow:'tests',run:'active'}),{output:'tests checked'});
  assert.deepEqual(await execute({workflow:'errors',run:'active'}),{output:'Runtime error'});
  await assert.rejects(execute({workflow:'deploy',run:'active'}),/disabled/);
  assert.deepEqual(work,['tests','errors','deploy']);
});
