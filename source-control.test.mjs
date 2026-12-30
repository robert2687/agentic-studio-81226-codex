import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { difference, git, gitAction, inspect, mergePreview, normalizeRepo, workspaceFile, writeWorkspaceFile } from './source-control/git.mjs';
import { pairedRows, parsePatch } from './public/git-diff.js';
import { createSourceControl } from './source-control/github.mjs';
import { publishPreview, scanOutgoing } from './source-control/publish.mjs';
async function temp(t){
  const root=await mkdtemp(join(tmpdir(),'studio-git-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}

test('Git working tree stages, unstages, commits, edits, and compares real files',async t=>{
  const dir=await temp(t);
  await git(dir,['init','-b','main']);
  await writeWorkspaceFile(dir,'src/index.js','const value = 1;\n',{create:true});
  assert.equal((await inspect(dir)).files[0].untracked,true);
  assert.match(await difference(dir,{path:'src/index.js',scope:'untracked'}),/\+const value = 1/);
  await gitAction(dir,'stage',{paths:['src/index.js']});
  assert.equal((await inspect(dir)).files[0].staged,true);
  await gitAction(dir,'unstage',{paths:['src/index.js']});
  assert.equal((await inspect(dir)).files[0].untracked,true);
  await gitAction(dir,'stage',{paths:['src/index.js']});
  await gitAction(dir,'commit',{message:'Initialize application'});
  const first=(await inspect(dir)).head;
  await writeWorkspaceFile(dir,'src/index.js','const value = 2;\n',{expected:'const value = 1;\n'});
  await assert.rejects(writeWorkspaceFile(dir,'src/index.js','lost',{expected:'stale'}),/changed since/);
  await gitAction(dir,'stage',{paths:['src/index.js']});
  await gitAction(dir,'commit',{message:'Update value'});
  const current=await inspect(dir);
  assert.equal(current.commits[0].parent,first);
  const patch=await difference(dir,{scope:'compare',base:first,target:current.head});
  const rows=pairedRows(parsePatch(patch)[0].rows);
  assert.equal(rows.find(row=>row.modified).right.text,'const value = 2;');
  assert.equal(await workspaceFile(dir,'src/index.js'),'const value = 2;\n');
});

test('Git requires clean local changes and a current review before merging',async t=>{
  const dir=await temp(t);
  await git(dir,['init','-b','main']);
  await writeFile(join(dir,'app.js'),'original\n');
  await gitAction(dir,'stage',{paths:['app.js']});
  await gitAction(dir,'commit',{message:'Initial'});
  await gitAction(dir,'create-branch',{name:'feature'});
  await writeFile(join(dir,'notes.txt'),'local notes');
  await assert.rejects(gitAction(dir,'switch',{name:'feature'}),/notes.txt/);
  await rm(join(dir,'notes.txt'));
  await gitAction(dir,'switch',{name:'feature'});
  await writeFile(join(dir,'app.js'),'feature\n');
  await gitAction(dir,'stage',{paths:['app.js']});
  await gitAction(dir,'commit',{message:'Feature'});
  await gitAction(dir,'switch',{name:'main'});
  await writeFile(join(dir,'app.js'),'main\n');
  await gitAction(dir,'stage',{paths:['app.js']});
  await gitAction(dir,'commit',{message:'Main'});
  const plan=await mergePreview(dir,'feature');
  assert.deepEqual(plan.files,['app.js']);
  await assert.rejects(gitAction(dir,'merge',{...plan,target:'feature'}),/confirm/);
  await gitAction(dir,'merge',{...plan,target:'feature',confirm:true});
  const status=await inspect(dir);
  assert.equal(status.merging,true);
  assert.equal(status.files[0].conflict,true);
  await assert.rejects(gitAction(dir,'abort-merge'),/Confirm/);
  await gitAction(dir,'abort-merge',{confirm:true});
  assert.equal(await workspaceFile(dir,'app.js'),'main\n');
});

test('working files cannot escape into Git metadata or through symbolic links',async t=>{
  const dir=await temp(t);
  await git(dir,['init','-b','main']);
  await symlink('/etc/hosts',join(dir,'linked'));
  await assert.rejects(workspaceFile(dir,'linked'),/Symbolic links/);
  await assert.rejects(workspaceFile(dir,'.Git/config'),/inside the project/);
  assert.throws(()=>normalizeRepo('https://github.com.evil.example/a/b'),/GitHub owner/);
  assert.equal(normalizeRepo('https://github.com/example/project.git'),'example/project');
});

test('a released build becomes a durable independent Git project',async t=>{
  const dir=await temp(t);
  const id='81e09da6-4971-4680-b889-13b9d96e4be7';
  const opts={dir,buildFiles:run=>run===id?{'index.html':'<p>Build</p>'}:null,settings:{}};
  let service=await createSourceControl(opts);
  try {
    const project=await service.createProject({name:'Existing build',run:id});
    assert.equal((await service.project(project.id)).files[0].untracked,true);
    await assert.rejects(service.createProject({name:'Duplicate',run:id}),/already has/);
    await service.action(project.id,'stage',{paths:['index.html']});
    await service.action(project.id,'commit',{message:'Track released source'});
    service.close();
    service=await createSourceControl(opts);
    assert.equal((await service.project(project.id)).commits[0].subject,'Track released source');
    assert.equal(service.status().projects[0].run,id);
  } finally {service.close();}
});

test('GitHub App OAuth, pull requests, and Actions use server-held credentials',async t=>{
  const dir=await temp(t);
  const keys=['STUDIO_CREDENTIAL_KEY','STUDIO_GITHUB_CLIENT_ID','STUDIO_GITHUB_CLIENT_SECRET','STUDIO_GITHUB_CALLBACK_URL'];
  const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  const original=globalThis.fetch;
  Object.assign(process.env,{
    STUDIO_CREDENTIAL_KEY:Buffer.alloc(32,7).toString('base64'),
    STUDIO_GITHUB_CLIENT_ID:'test-client',
    STUDIO_GITHUB_CLIENT_SECRET:'fixture-secret',
    STUDIO_GITHUB_CALLBACK_URL:'http://127.0.0.1:4173/api/github/oauth/callback'
  });
  const token='test_github_oauth_token_credential';
  const run='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const repo={id:1,name:'project',full_name:'example-user/project',owner:{login:'example-user',type:'User'},private:true,permissions:{push:true}};
  const pull={number:8,title:'Update project',state:'open',head:{ref:'feature'},base:{ref:'main'},user:{login:'example-user'}};
  let verifier;
  globalThis.fetch=async (url,options)=>{
    if(String(url).endsWith('/login/oauth/access_token')){
      verifier=options.body.get('code_verifier');
      assert.equal(options.body.get('code'),'callback-code');
      return Response.json({access_token:token,refresh_token:'fixture-refresh',expires_in:3600});
    }
    assert.equal(options.headers.Authorization,'Bearer '+token);
    const route=new URL(url).pathname.replace('/repos/example-user/project','/project');
    switch(route){
      case '/user':return Response.json({id:42,login:'example-user',name:'Example User'});
      case '/project':return Response.json(repo);
      case '/project/pulls':
        if(options.method==='POST')assert.deepEqual(JSON.parse(options.body),{title:'Update project',head:'feature',base:'main',body:'',draft:true});
        return Response.json(options.method==='POST'?pull:[pull]);
      case '/project/pulls/8':return Response.json(pull);
      case '/project/pulls/8/files':return Response.json([{filename:'index.html',status:'modified',patch:'@@ -1 +1 @@\n-old\n+new'}]);
      case '/project/pulls/8/reviews':
        if(options.method==='POST')assert.equal(JSON.parse(options.body).event,'APPROVE');
        return Response.json(options.method==='POST'?{state:'APPROVED'}:[]);
      case '/project/dependabot/alerts':
        assert.equal(new URL(url).searchParams.get('state'),'open');
        return Response.json([{number:42,security_advisory:{severity:'high',description:'private details'},dependency:{package:{name:'example'}}}]);
      case '/project/actions/runs':return Response.json({workflow_runs:[{name:'Tests',status:'completed',conclusion:'success',head_branch:'main'}]});
      default:throw Error('Unexpected mocked GitHub route: '+route);
    }
  };
  const service=await createSourceControl({dir,buildFiles:id=>id===run?{'index.html':'<p>Test fixture</p>'}:null,settings:{}});
  try{
    const flow=service.startOAuth('127.0.0.1:4173');
    const url=new URL(flow.url);
    const state=url.searchParams.get('state');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    const query=new URLSearchParams({state,code:'callback-code'});
    await assert.rejects(service.finishOAuth(query,'studio-gh-state=wrong','127.0.0.1:4173'),/session did not match/);
    await service.finishOAuth(query,flow.cookie.split(';')[0],'127.0.0.1:4173');
    assert.match(verifier,/^[a-zA-Z0-9_-]{43}$/);
    assert.equal(url.searchParams.get('code_challenge'),createHash('sha256').update(verifier).digest('base64url'));
    assert.equal(service.status().accounts[0].login,'example-user');
    assert.doesNotMatch(JSON.stringify(service.status()),/fixture-refresh|test_github_oauth/);
    await assert.rejects(service.finishOAuth(query,flow.cookie.split(';')[0],'127.0.0.1:4173'),/expired/);
    const project=await service.createProject({run,name:'GitHub workflow test'});
    const account=service.status().accounts[0].id;
    await service.projectRemote(project.id,{repository:repo.full_name,account});
    assert.equal((await service.listPulls(project.id))[0].number,8);
    assert.equal((await service.createPull(project.id,{head:'feature',base:'main',title:'Update project',draft:true,confirm:true})).number,8);
    assert.equal((await service.pullDetails(project.id,8)).files[0].path,'index.html');
    await assert.rejects(service.reviewPull(project.id,8,{event:'APPROVE'}),/confirm/);
    assert.equal((await service.reviewPull(project.id,8,{event:'APPROVE',confirm:true})).state,'APPROVED');
    assert.equal((await service.listActions(project.id))[0].conclusion,'success');
    assert.deepEqual(await service.dependabot(project.id),[{number:42,severity:'high',package:'example'}]);
    await assert.rejects(service.publish(project.id,{confirm:false}),/explicitly confirm/);
  }finally{
    globalThis.fetch=original;
    for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
    service.close();
  }
});

test('publish checks the staged snapshot and outgoing commits for likely credentials', async t=>{
  const dir=await temp(t);
  await git(dir,['init','-b','main']);
  await writeFile(join(dir,'app.js'),'export const answer = 42;\n');
  await gitAction(dir,'stage',{paths:['app.js']});
  const safe=await publishPreview(dir);
  assert.match(safe.patch,/answer = 42/);
  assert.deepEqual(safe.findings,[]);
  await writeFile(join(dir,'app.js'),"const apiKey = 'synthetic-example-for-testing';\n");
  await gitAction(dir,'stage',{paths:['app.js']});
  const unsafe=await publishPreview(dir);
  assert.notEqual(unsafe.stamp,safe.stamp);
  assert.deepEqual(unsafe.findings,[{file:'app.js',reason:'hardcoded credential'}]);
  assert.equal(unsafe.patch,'');
  await gitAction(dir,'commit',{message:'Test fixture'});
  assert.deepEqual(await scanOutgoing(dir,'main'),unsafe.findings);
});

test('project Trash survives restart and permanent deletion stays inside managed storage',async t=>{
  const dir=await temp(t);
  const open=()=>createSourceControl({dir,buildFiles:()=>null,settings:{}});
  let service=await open();
  t.after(()=>service.close());
  const project=await service.createStarter('Lifecycle test',{'index.html':'<p>kept</p>'});
  const folder=join(dir,'git-projects',project.id);
  const marker=join(dir,'keep.txt');
  await writeFile(marker,'outside project');
  await symlink(marker,join(folder,'external'));
  await assert.rejects(service.manageProject(project.id,{action:'trash'}),/Confirm/);
  await assert.rejects(service.manageProject(project.id,{action:'trash',confirm:true},{busy:()=>true}),/active project jobs/);
  await service.manageProject(project.id,{action:'archive'});
  assert.equal(service.status().projects.length,0);
  await service.manageProject(project.id,{action:'trash',confirm:true});
  assert.equal(await workspaceFile(folder,'index.html'),'<p>kept</p>');
  assert.throws(()=>service.listFiles(project.id),/Restore/);
  service.close();
  service=await open();
  assert.equal(service.projectCatalog()[0].deletionStatus,'trashed');
  await service.manageProject(project.id,{action:'restore'});
  assert.equal(await service.readFile(project.id,'index.html'),'<p>kept</p>');
  await service.manageProject(project.id,{action:'trash',confirm:true});
  await assert.rejects(service.manageProject(project.id,{action:'permanent',confirm:true,name:'incorrect'}),/exact name/);
  await service.manageProject(project.id,{action:'permanent',confirm:true,name:project.name});
  assert.equal(service.projectCatalog().length,0);
  assert.equal(await workspaceFile(dir,'keep.txt'),'outside project');
});

test('source restore validates before creating an independent editable project',async t=>{
  const {restoreSource}=await import('./source-control/restore.mjs');
  const dir=await temp(t);
  const service=await createSourceControl({dir,buildFiles:()=>null,settings:{}});
  t.after(()=>service.close());
  const body={version:1,confirm:true,name:'Example',files:{'src/index.js':'export default 1;'}};
  await assert.rejects(restoreSource(service,{...body,confirm:false}));
  for(const path of ['../outside','.git/config','backend/.env.local','key.pem'])
    await assert.rejects(restoreSource(service,{...body,files:{[path]:'x'}}));
  const result=await restoreSource(service,body);
  assert.equal(result.count,1);
  assert.equal(await workspaceFile(join(dir,'git-projects',result.id),'src/index.js'),'export default 1;');
});

test('source imports are editable on runtimes without Git CLI',async t=>{
  const {initializeProject,fileList}=await import('./source-control/git.mjs');
  const dir=await temp(t);
  const original=process.env.PATH;
  try{
    process.env.PATH=dir;
    await initializeProject(dir,{'src/main.js':'hello','.gitignore':'ignored.txt','ignored.txt':'hidden'});
    assert.deepEqual(await fileList(dir),['.gitignore','src/main.js']);
    await writeWorkspaceFile(dir,'added.txt','new',{create:true});
    assert.ok((await fileList(dir)).includes('added.txt'));
  }finally{process.env.PATH=original;}
  assert.equal((await inspect(dir)).branch,'main');
});
