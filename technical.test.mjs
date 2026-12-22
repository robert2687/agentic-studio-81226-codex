import assert from 'node:assert/strict';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authProfile,sendApi,variables } from './technical/api-client.mjs';
import { analyzeArchitecture } from './technical/architecture.mjs';
import { databaseService } from './technical/database.mjs';
import { classifySql } from './technical/sql.mjs';
import { createTechnicalStore } from './technical/store.mjs';

const key=Buffer.alloc(32,56).toString('base64');

async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'studio-technical-'));
  const filename=join(dir,'technical.sqlite');
  const store=createTechnicalStore(filename,key);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  return {dir,filename,store};
}

test('architecture derives model, component, service and endpoints from source',async()=>{
  const files=new Map([
    ['package.json','{"dependencies":{"express":"^5"}}'],
    ['server.mjs',[
      "import express from 'express';",
      "import store from './store.mjs';",
      "const app=express();",
      "app.get('/actual',()=>store());",
      "app.post(process.env.DYNAMIC,()=>{});",
      "other.get('/unrelated',()=>{});"
    ].join('\n')],
    ['store.mjs','export default () => db.exec(`CREATE TABLE items (id INT)`);'],
    ['Page.tsx',"import {Route} from 'react-router-dom'; export function Page(){return <Route path='/page' />}"],
    ['api.yaml','openapi: 3.1.0\nservers:\n  - url: https://example.com\npaths:\n  /items/{id}:\n    patch:\n      summary: Edit item'],
    ['broken.json','{"openapi":"3.1.0","servers":{"find":"x"},"paths":{"/ping":{"get":{}}}}']
  ]);
  const result=await analyzeArchitecture(files);
  assert.deepEqual(result.endpoints.map(v=>[v.method,v.url]),[['GET','/actual'],['PATCH','/items/{id}'],['GET','/ping']]);
  assert.equal(result.endpoints[0].line,4);
  assert.equal(result.endpoints[1].server,'https://example.com');
  for(const [type,name] of [['model','items'],['component','Page'],['route','/page'],['service','app'],['dependency','express']])
    assert.ok(result.nodes.some(node=>node.type===type&&node.name===name),type+' '+name);
  assert.ok(result.edges.some(edge=>edge.from==='file:server.mjs'&&edge.to==='file:store.mjs'&&edge.kind==='imports'));
  assert.ok(result.edges.every(edge=>result.nodes.some(node=>node.id===edge.from)&&result.nodes.some(node=>node.id===edge.to)));
});

test('managed SQLite enforces review, reports real foreign keys, and persists migration history',async t=>{
  const {dir,store,filename}=await workspace(t);
  const database=await databaseService(store,join(dir,'databases'));
  const profile=await database.save({engine:'sqlite',name:'Fixture',file:'fixture.sqlite',readOnly:false,create:true});
  const run=(sql,confirm)=>database.action(profile.id,'query',{sql,confirm});
  assert.ok((await database.action(profile.id,'test')).result.version);
  await assert.rejects(run('CREATE TABLE projects(id INTEGER PRIMARY KEY)'),/approve/);
  await run('CREATE TABLE projects(id INTEGER PRIMARY KEY)',true);
  await run('CREATE TABLE tasks(id INTEGER, project INTEGER REFERENCES projects(id))',true);
  await run('INSERT INTO projects VALUES (42)',true);
  assert.deepEqual((await run('SELECT * FROM projects')).result.rows,[{id:'42'}]);
  assert.ok((await database.action(profile.id,'tables')).result.some(table=>table.name==='tasks'));
  assert.equal((await database.action(profile.id,'inspect',{table:'tasks'})).result.relationships[0].target_table,'projects');
  const readOnly=await database.save({...profile,readOnly:true},profile.id);
  await assert.rejects(database.action(readOnly.id,'query',{sql:'DELETE FROM projects',confirm:true}),/read-only/);
  const reopened=createTechnicalStore(filename,key);
  try{
    assert.equal(reopened.profile('database',profile.id).readOnly,true);
    assert.deepEqual(reopened.history('migration').map(row=>row.command),['CREATE','CREATE']);
  }finally{reopened.close();}
});

test('SQL guard permits one ordinary statement and checks writes before dispatch',()=>{
  assert.equal(classifySql("SELECT 'drop; table' AS value; -- end").read,true);
  assert.equal(classifySql('INSERT INTO tasks VALUES (1)').read,false);
  assert.throws(()=>classifySql('SELECT 1; SELECT 2'),/exactly one/);
  assert.throws(()=>classifySql('WITH x AS (DELETE FROM tasks RETURNING id) SELECT id FROM x'),/reviewed write/);
  assert.throws(()=>classifySql('SELECT id INTO temp from tasks'),/reviewed write/);
});

test('profiles keep credentials out of JSON and bind saved secrets to their origin',async t=>{
  const {store,filename}=await workspace(t);
  const secret='sample-api-token-nonproduction';
  const binding=profile=>profile.origin;
  const data=authProfile({name:'Local',origin:'http://127.0.0.1:8123',type:'bearer'});
  const profile=store.save('authentication',undefined,data,{secret,binding});
  assert.equal(profile.credential,true);
  assert.equal(store.connection('authentication',profile.id).secret,secret);
  assert.doesNotMatch(JSON.stringify(store.list()),new RegExp(secret));
  assert.equal((await readFile(filename)).includes(secret),false);
  assert.throws(()=>store.save('authentication',profile.id,{...data,origin:'https://example.com'},{binding}),/connection target/);
  assert.throws(()=>variables({name:'Sandbox',values:{API_TOKEN:'value'}}),/non-secret/);
  await assert.rejects(sendApi(store,{method:'GET',url:data.origin}),/confirm/);
  await assert.rejects(sendApi(store,{method:'GET',url:data.origin,confirm:true},{studioPort:8123}),/project API endpoint/);
});
