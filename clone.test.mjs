import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { createCloneManager,parseClone } from './source-control/clone.mjs';
import { git } from './source-control/git.mjs';

async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'studio-clone-'));
  const root=join(dir,'git-projects'),origin=join(dir,'origin');
  await mkdir(root);await mkdir(origin);
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return {dir,root,origin};
}
function ready(manager,id){
  return new Promise(resolve=>{
    const stop=manager.subscribe(id,status=>{
      if(['READY','FAILED','CANCELLED'].includes(status.status))queueMicrotask(()=>{stop();resolve(status);});
    });
  });
}
function fixtureClone(origin){
  const invoke=promisify(execFile);
  return async(cwd,args,options)=>{
    if(args[0]!=='clone')return git(cwd,args,options);
    const clone=[...args];clone[clone.length-2]=new URL('file:'+origin).href;
    const {stderr}=await invoke('git',['-c','protocol.file.allow=always',...clone],{cwd,signal:options.signal});
    for(const line of stderr.split(/[\r\n]/).filter(Boolean))options.onProgress(line);
  };
}
const remote={fullName:'owner/repo',name:'repo'};
const url='https://github.com/owner/repo.git';

test('clone validates GitHub URLs and managed destination',()=>{
  for(const entry of [url,url.slice(0,-4),'git@github.com:owner/repo.git'])assert.equal(parseClone({url:entry}).repository,remote.fullName);
  for(const entry of ['https://evil.example/owner/repo.git','file:///tmp/repo','https://github.com/owner/../repo','https://github.com/owner/x?command=1','https://user@github.com/owner/repo','-c command'])
    assert.throws(()=>parseClone({url:entry}));
  assert.throws(()=>parseClone({url,destination:'../outside'}),/managed/);
  assert.throws(()=>parseClone({url,mode:'branch'}),/branch/);
});

test('Git clones preserve history, branch selection and checked-out project files',async t=>{
  const {root,origin}=await workspace(t);
  await git(origin,['init','-b','main']);
  for(const content of ['first','second']){
    await writeFile(join(origin,'README.md'),content);
    await git(origin,['add','README.md']);await git(origin,['commit','-m',content]);
  }
  await git(origin,['switch','-c','feature']);
  await writeFile(join(origin,'feature.md'),'feature branch');
  await git(origin,['add','feature.md']);await git(origin,['commit','-m','feature']);
  await git(origin,['switch','main']);
  const projects=new Map();
  const manager=createCloneManager({root,authenticate:async()=>({remote}),save:project=>(projects.set(project.id,project),project),runGit:fixtureClone(origin)});
  for(const [mode,branch,count] of [['full','','2'],['shallow','','1'],['branch','feature','3']]){
    const started=manager.start({url,mode,branch,name:'Imported '+mode});
    const result=await ready(manager,started.id);
    assert.equal(result.status,'READY',result.error);
    assert.equal(result.branch,branch||'main');
    const project=projects.get(result.projectId);
    const cwd=join(root,project.id);
    assert.equal((await git(cwd,['rev-list','--count','HEAD'])).output.trim(),count);
    assert.equal(await readFile(join(cwd,branch?'feature.md':'README.md'),'utf8'),branch?'feature branch':'second');
    assert.ok(result.messages.some(line=>line.includes('Cloning')));
  }
  assert.equal((await readdir(root)).length,3);
  const failed=await ready(manager,manager.start({url,mode:'branch',branch:'missing'}).id);
  assert.equal(failed.status,'FAILED');
  assert.equal((await readdir(root)).length,3);
});

test('cancel aborts running Git work and removes staging without importing',async t=>{
  const {root}=await workspace(t);
  const manager=createCloneManager({root,authenticate:async()=>({remote}),save:()=>assert.fail('cancelled clone imported'),
    runGit:(_cwd,_args,{signal})=>new Promise((resolve,reject)=>{
      if(signal.aborted)reject(signal.reason);
      else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    })});
  const started=manager.start({url});
  await new Promise(resolve=>{
    const unsubscribe=manager.subscribe(started.id,state=>{
      if(state.status==='CLONING')queueMicrotask(()=>{unsubscribe();resolve();});
    });
  });
  const result=ready(manager,started.id);
  manager.cancel(started.id);
  assert.equal((await result).status,'CANCELLED');
  assert.deepEqual(await readdir(root),[]);
});

test('symlink workspace root is rejected before fetching or writing',async t=>{
  const {dir,root,origin}=await workspace(t);
  await rm(root,{recursive:true});
  await symlink(origin,root);
  const manager=createCloneManager({root:join(dir,'git-projects'),authenticate:()=>assert.fail('repository fetched'),save:()=>assert.fail('imported')});
  const result=await ready(manager,manager.start({url}).id);
  assert.equal(result.status,'FAILED');
  assert.match(result.error,/managed workspace/);
  assert.deepEqual(await readdir(origin),[]);
});

test('checkout above the configured size is rejected before project registration',async t=>{
  const {root,origin}=await workspace(t);
  await git(origin,['init','-b','main']);
  await writeFile(join(origin,'README.md'),'larger than the checkout limit');
  await git(origin,['add','README.md']);await git(origin,['commit','-m','fixture']);
  const manager=createCloneManager({root,authenticate:async()=>({remote}),save:()=>assert.fail('oversize clone imported'),
    runGit:fixtureClone(origin),policy:{disk:10*1024**2,checkout:12,files:100,timeout:10_000}});
  const result=await ready(manager,manager.start({url}).id);
  assert.equal(result.status,'FAILED');
  assert.match(result.error,/checked-out branch exceeds/);
  assert.deepEqual(await readdir(root),[]);
});
