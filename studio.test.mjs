import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSourceControl } from './source-control/github.mjs';
import { navRoute,resolveRoute } from './src/app/AppRouter.js';
import { studioDashboard } from './src/services/api/dashboard.mjs';

const id='953c85b6-2a7c-498d-ac8a-f29e8db545bd';

test('Studio routes preserve existing links and parse editor filenames and workflow tabs',()=>{
  assert.deepEqual(resolveRoute(''),['home']);
  assert.deepEqual(resolveRoute('studio'),['studio']);
  assert.deepEqual(resolveRoute('run/'+id),['session',id]);
  assert.deepEqual(resolveRoute('edit/project/'+id+'?file=src%2Fa+b.js'),['application',['project',id,'src/a b.js']]);
  assert.deepEqual(resolveRoute('library/knowledge/'+id),['library',{tab:'Knowledge',scope:id}]);
  assert.deepEqual(resolveRoute('workflows/deployment'),['workflows','deployment']);
  assert.deepEqual(resolveRoute('settings/github/pulls/'+id),['settings','github/pulls/'+id]);
  assert.equal(navRoute('settings','github/pulls/'+id),'settings/github/repositories');
});

test('project lifecycle persists and recovery preserves the Git working copy',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-lifecycle-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const options={dir,settings:{},buildFiles:()=>null};
  let service=await createSourceControl(options);
  const created=await service.createStarter('Draft',{ 'index.html':'<h1>Original</h1>' });
  await service.manageProject(created.id,{action:'rename',name:'Renamed'});
  const copy=await service.manageProject(created.id,{action:'duplicate',name:'Copy'});
  assert.equal(await service.readFile(copy.id,'index.html'),'<h1>Original</h1>');
  await service.manageProject(created.id,{action:'archive'});
  assert.equal(service.status().projects.some(item=>item.id===created.id),false);
  await assert.rejects(service.manageProject(created.id,{action:'trash'}),/Confirm/);
  await service.manageProject(created.id,{action:'trash',confirm:true});
  service.close();
  service=await createSourceControl(options);
  try{
    assert.ok(service.projectCatalog().find(project=>project.id===created.id).deletedAt);
    await service.manageProject(created.id,{action:'restore'});
    assert.equal(service.status().projects.find(project=>project.id===created.id).name,'Renamed');
    assert.equal(await service.readFile(created.id,'index.html'),'<h1>Original</h1>');
  }finally{service.close();}
});

test('dashboard preserves unknown accounting and excludes credential filenames from search',async()=>{
  const project={id,name:'Sample',account:'account',remote:{fullName:'owner/project',visibility:'private'}};
  const sourceControl={projectCatalog:()=>[project],listFiles:async()=>['src/index.js','archive/.env','keys/private.pem']};
  const dashboard=studioDashboard({sourceControl,settings:{ledger:()=>[{model:'Model',input:null,output:null,cost:null,project:id}],choices:()=>({})},
    orchestration:{overview:()=>({agents:[]}),activity:()=>[]},workflows:{activity:()=>[]},runs:()=>[]});
  const overview=await dashboard.overview(7);
  assert.equal(overview.usage.requests,1);
  assert.equal(overview.usage.cost,null);
  assert.equal(overview.usage.projects[0].name,'Sample');
  assert.equal(Object.hasOwn(overview.projects[0],'account'),false);
  assert.deepEqual((await dashboard.search('index')).results,[{label:'Sample / src/index.js',route:'edit/project/'+id+'?file=src%2Findex.js',kind:'File'}]);
  assert.deepEqual((await dashboard.search('.env')).results,[]);
});
