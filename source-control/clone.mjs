import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { branchName, git, githubRemote, normalizeRepo } from './git.mjs';

const MB=1024**2;
const limits={disk:512*MB,checkout:256*MB,files:40_000,timeout:180_000};
const complete=new Set(['READY','FAILED','CANCELLED']);
const cancelReason=()=>new DOMException('Clone cancelled.','AbortError');

export function parseClone(body){
  const match=typeof body.url==='string'&&/^(https:\/\/github\.com\/|git@github\.com:)([a-z0-9._/-]+)$/i.exec(body.url.trim());
  if(!match)throw Error('Use an HTTPS or SSH GitHub repository URL.');
  const repository=normalizeRepo(match[2]);
  const mode=body.mode??'full';
  if(!['full','shallow','branch'].includes(mode))throw Error('Choose a clone mode.');
  if(body.branch!==undefined&&typeof body.branch!=='string')throw Error('Enter a valid branch.');
  const branch=body.branch?.trim()||'';
  if(mode==='branch'&&!branch)throw Error('Enter the branch to clone.');
  if(body.account&&!(typeof body.account==='string'&&/^\d{1,20}$/.test(body.account)))throw Error('Select a connected GitHub account.');
  if(body.name!==undefined&&typeof body.name!=='string')throw Error('Enter a valid project name.');
  const name=body.name?.trim()||'';
  if(name.length>100||/[\x00-\x1f\x7f]/.test(name))throw Error('Use a project name under 101 characters.');
  if(body.destination!==undefined&&body.destination!=='workspace')throw Error('Choose the managed Studio workspace as the destination.');
  return {repository,mode,branch,name,account:body.account||null};
}

export async function ensureCloneRoot(root){
  const metadata=await lstat(root);
  if(!metadata.isDirectory()||metadata.isSymbolicLink()||await realpath(root)!==join(await realpath(join(root,'..')),'git-projects')){
    throw Error('The Studio project directory is not a managed workspace.');
  }
}
async function checkDisk(path,policy){
  const fs=await statfs(path);
  if(fs.bavail*fs.bsize<Math.min(policy.disk,128*MB))throw Error('The Studio workspace has insufficient free disk space.');
  let bytes=0,count=0;
  async function visit(directory){
    const entries=await readdir(directory,{withFileTypes:true}).catch(error=>error.code==='ENOENT'?[]:Promise.reject(error));
    for(const entry of entries){
      if(++count>policy.files*2)throw Error('The repository exceeds the workspace file limit.');
      const current=join(directory,entry.name);
      if(entry.isDirectory())await visit(current);
      else if(entry.isFile()){
        const metadata=await lstat(current).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
        bytes+=metadata?.size??0;
        if(bytes>policy.disk)throw Error('The repository exceeds the workspace disk limit.');
      }
    }
  }
  await visit(path);
}

export async function cloneInto(path,{repository,branch='',mode='full',token,signal,update=()=>{},runGit=git,policy=limits}){
  const limit=new AbortController();
  const elapsed=AbortSignal.timeout(policy.timeout);
  const overall=AbortSignal.any([limit.signal,elapsed,...(signal?[signal]:[])]);
  const run=(args,options={})=>runGit(path,args,{signal:overall,timeoutMs:policy.timeout,onProgress:message=>update({message}),...options});
  const remote=githubRemote(repository);
  let diskCheck;
  const verify=()=>diskCheck??=(checkDisk(path,policy)
    .catch(error=>{limit.abort(error);})
    .finally(()=>{diskCheck=null;}));
  await verify();
  overall.throwIfAborted();
  const watch=setInterval(()=>void verify(),500);
  try{
    if(branch)await branchName(path,branch);
    update({status:'CLONING'});
    await run(['clone','--progress','--no-checkout','--no-recurse-submodules','--template=',
      '--config','core.protectHFS=true','--config','core.protectNTFS=true','--origin','origin',
      ...(mode==='shallow'?['--depth','1']:mode==='branch'?['--single-branch']:[]),
      ...(branch?['--branch',branch]:[]),'--',remote,'.'],{remote,token});
    await verify();
    overall.throwIfAborted();
    const ref=await run(['symbolic-ref','--short','HEAD'],{allowed:[0,1]});
    const current=ref.output.trim();
    if(branch&&branch!==current)throw Error('Choose a repository branch. Tags cannot be cloned as a branch.');
    const head=await run(['rev-parse','--verify','HEAD'],{allowed:[0,128]});
    update({status:'CHECKING_OUT',branch:current});
    if(head.code===0){
      const tree=(await run(['ls-tree','-rlz','HEAD'],{maxOutput:12_000_000})).output;
      let size=0,count=0;
      for(const record of tree.split('\0')){
        if(!record)continue;
        const info=/^\d+ (?:blob|commit) [a-f0-9]+\s+(\d+|-)\t/.exec(record);
        if(!info)throw Error('Git returned an unsupported repository tree.');
        size+=Number(info[1])||0;
        if(++count>policy.files||size>policy.checkout)throw Error('The checked-out branch exceeds the workspace size or file limit.');
      }
      await run(['reset','--hard','HEAD']);
    }
    await verify();
    overall.throwIfAborted();
    update({status:'INDEXING',branch:current});
    await run(['status','--porcelain=v1','-z']);
    return current;
  }catch(error){
    if(elapsed.aborted&&!signal?.aborted)throw Error('Clone exceeded the workspace time limit.');
    throw error;
  }finally{clearInterval(watch);if(diskCheck)await diskCheck;}
}

export async function installProject(temporary,destination,save){
  await mkdir(destination,{mode:0o700});
  try{await rename(temporary,destination);return save();}
  catch(error){await rm(destination,{recursive:true,force:true});throw error;}
}

export function createCloneManager({root,authenticate,save,runGit=git,policy=limits}){
  const jobs=new Map();
  function find(id){
    const job=jobs.get(id);
    if(!job)throw Object.assign(Error('Clone job not found.'),{status:404});
    return job;
  }
  function update(job,{message,...value}){
    if(message){
      const text=message.replace(/[\x00-\x1f\x7f]/g,'').slice(0,350);
      if(text&&job.view.messages.at(-1)!==text)job.view.messages=[...job.view.messages.slice(-79),text];
    }
    Object.assign(job.view,value,{updatedAt:new Date().toISOString()});
    for(const listener of job.listeners)listener(job.view);
  }
  async function perform(job,input){
    let temporary;
    const {signal}=job.controller;
    try{
      await ensureCloneRoot(root);
      if(input.branch)await branchName(root,input.branch);
      signal.throwIfAborted();
      update(job,{status:'AUTHENTICATING'});
      const {remote,token}=await authenticate(input,signal);
      signal.throwIfAborted();
      temporary=await mkdtemp(join(root,'clone-'));
      const branch=await cloneInto(temporary,{...input,repository:remote.fullName,token,signal,
        update:value=>update(job,value),runGit,policy});
      signal.throwIfAborted();
      job.finalizing=true;
      const id=job.view.id;
      const project=await installProject(temporary,join(root,id),()=>save({
        id,name:input.name||remote.name,run:null,origin:'cloned',account:input.account,remote,branch,synchronizedAt:new Date().toISOString()
      }));
      update(job,{status:'READY',projectId:project.id,branch});
    }catch(error){
      if(temporary){await rm(temporary,{recursive:true,force:true});temporary=null;}
      update(job,signal.aborted?{status:'CANCELLED'}:{
        status:'FAILED',error:error.code==='ENOSPC'?'The Studio workspace ran out of disk space.':String(error.message).slice(0,1200)
      });
    }finally{if(temporary)await rm(temporary,{recursive:true,force:true});}
  }
  return {
    start(body){
      const input=parseClone(body);
      if([...jobs.values()].filter(job=>!complete.has(job.view.status)).length>=2)throw Object.assign(Error('Wait for a clone to finish before starting another.'),{status:429});
      const id=randomUUID(),startedAt=new Date().toISOString();
      const job={view:{id,status:'VALIDATING',repository:input.repository,branch:input.branch,
        destination:'git-projects/'+id,startedAt,updatedAt:startedAt,messages:[]},controller:new AbortController(),listeners:new Set()};
      jobs.set(id,job);
      for(const [key,old] of jobs)if(jobs.size>30&&complete.has(old.view.status))jobs.delete(key);
      perform(job,input).catch(()=>{
        update(job,{status:'FAILED',error:'Studio could not complete clone cleanup. Check workspace storage.'});
      });
      return job.view;
    },
    get:id=>find(id).view,
    subscribe(id,listener){
      const job=find(id);
      job.listeners.add(listener);
      listener(job.view);
      return ()=>job.listeners.delete(listener);
    },
    cancel(id){
      const job=find(id);
      if(!job.finalizing&&!complete.has(job.view.status))job.controller.abort(cancelReason());
      return job.view;
    }
  };
}
