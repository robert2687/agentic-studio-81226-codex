import { spawn } from 'node:child_process';
import { link, mkdir, lstat, mkdtemp, open, realpath, readFile, readdir, rename, rm, unlink } from 'node:fs/promises';
import fs, { constants } from 'node:fs';
import { dirname, join } from 'node:path';

export const repoName=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
export const projectId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const objectId=/^[a-f0-9]{40,64}$/;

export function git(cwd,args,{remote,token,author,allowed=[0],signal,onProgress,timeoutMs=90000,maxOutput=4_000_000}={}) {
  const env = {
    PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,LANG:'C',LC_ALL:'C',
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',
    GIT_LITERAL_PATHSPECS:'1',GIT_EDITOR:'true',GIT_LFS_SKIP_SMUDGE:'1',
    GIT_AUTHOR_NAME:'Agentic Studio',GIT_AUTHOR_EMAIL:'agentic-studio@users.noreply.github.com',
    GIT_COMMITTER_NAME:'Agentic Studio',GIT_COMMITTER_EMAIL:'agentic-studio@users.noreply.github.com',
    ...(author?{GIT_AUTHOR_NAME:author.name,GIT_AUTHOR_EMAIL:author.email,GIT_COMMITTER_NAME:author.name,GIT_COMMITTER_EMAIL:author.email}:{})
  };
  if(token&&remote){
    env.GIT_CONFIG_COUNT='1';
    env.GIT_CONFIG_KEY_0='http.'+remote+'.extraHeader';
    env.GIT_CONFIG_VALUE_0='Authorization: Basic '+Buffer.from('x-access-token:'+token).toString('base64');
  }
  const flags=['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','protocol.allow=never',
    '-c','protocol.https.allow=always','-c','http.followRedirects=false','-c','credential.helper=',
    '-c','commit.gpgSign=false','-c','submodule.recurse=false','-c','core.quotePath=false'];
  return new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(signal.reason);
    const group=Boolean(signal)&&process.platform!=='win32';
    const child=spawn('git',[...flags,...args],{cwd,env,detached:group,stdio:['ignore','pipe','pipe']});
    const encoded=token&&Buffer.from('x-access-token:'+token).toString('base64');
    const redact=message=>token?message.split(token).join('[redacted]').split(encoded).join('[redacted]'):message;
    function stop(){
      try{if(group&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}
      catch(error){if(error.code!=='ESRCH')child.kill('SIGKILL');}
    }
    const abort=()=>stop();
    signal?.addEventListener('abort',abort,{once:true});
    const chunks=[],errors=[];
    let size=0,limit=false,timedOut=false;
    const timeout=setTimeout(()=>{timedOut=true;stop();},timeoutMs);
    const cleanup=()=>{clearTimeout(timeout);signal?.removeEventListener('abort',abort);};
    let pending='';
    function collect(target,chunk){
      size+=chunk.length;
      if(size>maxOutput){limit=true;stop();}
      else target.push(chunk);
    }
    child.stdout.on('data',chunk=>collect(chunks,chunk));
    child.stderr.on('data',chunk=>{
      collect(errors,chunk);
      if(!onProgress||limit)return;
      const lines=(pending+chunk.toString('utf8')).split(/[\r\n]+/);
      pending=lines.pop();
      for(const line of lines)if(line.trim())onProgress(redact(line).trim().slice(0,350));
    });
    child.on('error',error=>{cleanup();reject(Object.assign(Error('Git is unavailable. Install Git and restart Studio.'),{gitMissing:error.code==='ENOENT'}));});
    child.on('close',code=>{
      cleanup();
      if(signal?.aborted)return reject(signal.reason);
      if(onProgress&&pending.trim())onProgress(redact(pending).trim().slice(0,350));
      const output=Buffer.concat(chunks).toString('utf8');
      if(!limit&&!timedOut&&allowed.includes(code)) return resolve({code,output});
      if(limit) return reject(Error('Git output exceeded the workspace limit.'));
      if(timedOut) return reject(Error('Git timed out. Check network connectivity and repository size.'));
      const message=redact(Buffer.concat(errors).toString('utf8').trim());
      reject(Error(message.slice(0,1200)||'Git could not complete this operation.'));
    });
  });
}
const output=async(cwd,args,options)=> (await git(cwd,args,options)).output;
const text=async(cwd,args,options)=> (await output(cwd,args,options)).trim();

export function filePath(value){
  if(typeof value!=='string' || value.length>700 || !value || value.includes('\\') || /[\x00-\x1f\x7f]/.test(value) ||
    value.split('/').some(part=>!part || ['.','..','.git'].includes(part.toLowerCase()))) throw Error('Choose a file inside the project.');
  return value;
}
export function normalizeRepo(value){
  if(typeof value!=='string') throw Error('Use owner/repository.');
  const name=value.trim().replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/i,'');
  if(!repoName.test(name)||['.','..'].includes(name.split('/')[1])) throw Error('Use a GitHub owner/repository address.');
  return name;
}
export const githubRemote=name=>'https://github.com/'+normalizeRepo(name)+'.git';

export function parseStatus(raw){
  const entries=raw.split('\0');
  const files=[];
  for(let i=0;i<entries.length;i++){
    const line=entries[i];
    if(!line) continue;
    const code=line.slice(0,2),path=line.slice(3);
    const previous=/[RC]/.test(code)?entries[++i]:undefined;
    files.push({path,code,...(previous?{previous}:{}),untracked:code==='??',staged:code[0]!==' '&&code[0]!=='?',unstaged:code[1]!==' '&&code[1]!=='?',conflict:['DD','AU','UD','UA','DU','AA','UU'].includes(code)});
  }
  return files;
}
function parseLog(raw){
  const lines=raw.trimEnd().split('\n').filter(Boolean);
  return lines.map(line=>{
    const [sha,parents,date,author,...subject]=line.split('\t');
    return {sha,parent:parents.split(' ')[0]||null,date,author,subject:subject.join('\t')};
  });
}
async function branches(cwd){
  const raw=await output(cwd,['for-each-ref','--format=%(refname)%09%(objectname)%09%(symref)','refs/heads','refs/remotes/origin']);
  return raw.trim().split('\n').filter(Boolean).map(line=>line.split('\t')).filter(([, ,symbolic])=>!symbolic)
    .map(([ref,sha])=>({name:ref.replace(/^refs\/(?:heads\/|remotes\/)/,''),sha,remote:ref.startsWith('refs/remotes/')}));
}
export async function inspect(cwd){
  const [branch,head,raw,commits,refs,merging]=await Promise.all([
    text(cwd,['symbolic-ref','--quiet','--short','HEAD'],{allowed:[0,1]}),
    text(cwd,['rev-parse','--verify','HEAD'],{allowed:[0,128]}),
    output(cwd,['status','--porcelain=v1','-z','--untracked-files=all']),
    output(cwd,['log','-35','--format=%H%x09%P%x09%aI%x09%an%x09%s'],{allowed:[0,128]}),
    branches(cwd),
    text(cwd,['rev-parse','--verify','MERGE_HEAD'],{allowed:[0,128]})
  ]);
  return {branch:branch||'Detached HEAD',head,files:parseStatus(raw),commits:parseLog(commits),branches:refs,merging:Boolean(merging)};
}
async function requireClean(cwd){
  const files=parseStatus(await output(cwd,['status','--porcelain=v1','-z','--untracked-files=all']));
  if(files.length) throw Error('Commit or move these local changes first: '+files.slice(0,12).map(file=>file.path).join(', ')+'.');
}
export async function branchName(cwd,value){
  if(typeof value!=='string'||value.length>160||value.startsWith('-')||value.includes('@{')) throw Error('Enter a valid branch name.');
  try{await git(cwd,['check-ref-format','--branch',value]);}
  catch{throw Error('Enter a valid branch name.');}
  return value;
}
async function ref(cwd,name){
  if(typeof name!=='string'||name.length>200) throw Error('Choose a branch or commit.');
  const list=await branches(cwd);
  const known=list.find(branch=>branch.name===name);
  if(!known&&!objectId.test(name)) throw Error('Choose a branch or commit from the project.');
  return text(cwd,['rev-parse','--verify','--end-of-options',(known?.sha??name)+'^{commit}']);
}
export async function mergePreview(cwd,target){
  const status=await inspect(cwd);
  if(!status.head) throw Error('Create an initial commit before merging.');
  const targetSha=await ref(cwd,target);
  const base=await text(cwd,['merge-base',status.head,targetSha],{allowed:[0,1]});
  if(!base) throw Error('These branches have unrelated histories.');
  const files=(await output(cwd,['diff','--name-only','-z',base,targetSha])).split('\0').filter(Boolean);
  return {head:status.head,targetSha,files,dirty:status.files.map(file=>file.path),alreadyMerged:base===targetSha};
}
export async function difference(cwd,{path,scope='unstaged',base,target}){
  const flags=['diff','--no-ext-diff','--no-textconv','--no-color','--no-renames'];
  if(scope==='compare'){
    const left=await ref(cwd,base),right=await ref(cwd,target);
    return output(cwd,[...flags,left,right,'--',...(path?[filePath(path)]:[])]);
  }
  if(scope==='untracked'){
    const name=filePath(path);
    await safeFile(cwd,name);
    return output(cwd,[...flags,'--no-index','--','/dev/null',name],{allowed:[0,1]});
  }
  if(!['staged','unstaged'].includes(scope)) throw Error('Choose a supported diff scope.');
  return output(cwd,[...flags,...(scope==='staged'?['--cached']:[]),'--',...(path?[filePath(path)]:[])]);
}
async function safeFile(cwd,name,allowNew=false,missing=false){
  const parts=filePath(name).split('/');
  let dir=await realpath(cwd);
  for(const [index,part] of parts.entries()){
    dir=join(dir,part);
    const stat=await lstat(dir).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(stat?.isSymbolicLink() || index<parts.length-1 && stat&&!stat.isDirectory()) throw Error('Symbolic links and special files cannot be edited.');
    if(index===parts.length-1){
      if(stat && (!stat.isFile()||stat.size>1_500_000)) throw Error('Choose a text file under 1.5 MB.');
      if(!stat&&missing)return null;
      if(!stat&&!allowNew) throw Error('File not found.');
    }else if(!stat){
      if(missing)return null;
      if(!allowNew) throw Error('File not found.');
      await mkdir(dir,{mode:0o700});
    }
  }
  return dir;
}
export async function writeWorkspaceFile(cwd,path,contents,{create=false,expected}={}){
  if(typeof contents!=='string'||Buffer.byteLength(contents)>1_500_000||contents.includes('\0')) throw Error('The editor accepts text files under 1.5 MB.');
  const file=await safeFile(cwd,path,create);
  if(!create && expected!==undefined && (await readFile(file,'utf8'))!==expected) throw Error('This file changed since it was opened. Reload it before saving.');
  const attributes=create?null:await lstat(file);
  const temporary=await mkdtemp(join(dirname(file),'.studio-write-'));
  const next=join(temporary,'file');
  try {
    const handle=await open(next,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,attributes?attributes.mode&0o777:0o600);
    try{await handle.writeFile(contents,'utf8');}
    finally{await handle.close();}
    if(create) await link(next,file);
    else await rename(next,file);
  }finally{await rm(temporary,{recursive:true,force:true});}
}
export async function workspaceFile(cwd,path,{missing=false}={}){
  const file=await safeFile(cwd,path,false,missing);
  if(!file)return null;
  const value=await readFile(file);
  if(value.includes(0)) throw Error('Binary files cannot be opened in the text editor.');
  try{return new TextDecoder('utf-8',{fatal:true}).decode(value);}
  catch{throw Error('The text editor requires UTF-8 files.');}
}
export async function workspaceAsset(cwd,path){
  const file=await safeFile(cwd,path,false,true);
  return file?readFile(file):null;
}
export async function removeWorkspaceFile(cwd,path,expected){
  const file=await safeFile(cwd,path);
  if(await workspaceFile(cwd,path)!==expected)throw Error('The file changed before deletion.');
  await unlink(file);
}
// Used only for a newly allocated, empty Studio project directory.
export async function initializeProject(cwd,files){
  try{await git(cwd,['init','-b','main']);}
  catch(error){
    if(!error.gitMissing)throw error;
    if((await readdir(cwd)).length)throw Error('Choose an empty project directory.');
    const {init}=await import('isomorphic-git');
    await init({fs,dir:cwd,defaultBranch:'main'});
    for(const [name,value] of Object.entries(files??{}))await writeWorkspaceFile(cwd,name,value,{create:true});
    return;
  }
  if(files)await importFiles(cwd,files);
}

export async function fileList(cwd){
  try{
    return [...new Set((await output(cwd,['ls-files','-z','--cached','--others','--exclude-standard'])).split('\0').filter(Boolean))].sort().slice(0,1000);
  }catch(error){
    if(!error.gitMissing)throw error;
    const {statusMatrix}=await import('isomorphic-git');
    const rows=await statusMatrix({fs,dir:cwd});
    return rows.filter(([,head,worktree])=>worktree).map(([name])=>filePath(name)).sort().slice(0,1000);
  }
}
export async function importFiles(cwd,files){
  if(await text(cwd,['rev-parse','--verify','HEAD'],{allowed:[0,128]}) || (await readdir(cwd)).some(name=>name!=='.git')){
    throw Error('This repository already contains files. Add generated files to an empty repository to avoid overwriting them.');
  }
  for(const [name,contents] of Object.entries(files)) await writeWorkspaceFile(cwd,name,contents,{create:true});
}

export async function gitAction(cwd,action,data={},credentials={}){
  const paths=()=> {
    if(!Array.isArray(data.paths)||!data.paths.length||data.paths.length>500) throw Error('Select between 1 and 500 files.');
    return data.paths.map(filePath);
  };
  const branch=async()=>branchName(cwd,data.name);
  const net={remote:credentials.remote,token:credentials.token};
  const origin=()=>{
    if(!net.remote || !net.remote.startsWith('https://github.com/')) throw Error('Connect a GitHub repository first.');
    return net.remote;
  };
  switch(action){
    case 'stage':return git(cwd,['add','--',...paths()]);
    case 'unstage':{
      const names=paths();
      const head=await text(cwd,['rev-parse','--verify','HEAD'],{allowed:[0,128]});
      return git(cwd,head?['restore','--staged','--',...names]:['rm','--cached','--ignore-unmatch','--',...names]);
    }
    case 'commit':{
      if(typeof data.message!=='string'||!data.message.trim()||data.message.length>4000) throw Error('Enter a commit message.');
      return git(cwd,['commit','-m',data.message.trim()],{author:credentials.author});
    }
    case 'create-branch':{
      const name=await branch();
      if(!(await text(cwd,['rev-parse','--verify','HEAD'],{allowed:[0,128]}))) throw Error('Create an initial commit before adding another branch.');
      return git(cwd,['branch',name]);
    }
    case 'switch':{
      await requireClean(cwd);
      const name=await branch();
      const refs=await branches(cwd);
      if(refs.some(item=>!item.remote&&item.name===name)) return git(cwd,['switch','--no-guess',name]);
      if(refs.some(item=>item.remote&&item.name===name)) return git(cwd,['switch','--track',name]);
      throw Error('Choose an existing branch.');
    }
    case 'fetch':
      origin();
      return git(cwd,['fetch','--no-recurse-submodules','origin'],net);
    case 'pull':
      origin();await requireClean(cwd);
      {
        const name=await text(cwd,['symbolic-ref','--short','HEAD'],{allowed:[0,1]});
        if(!name) throw Error('Switch to a branch before pulling.');
        const tracking=await text(cwd,['rev-parse','--symbolic-full-name','@{upstream}'],{allowed:[0,128]});
        const source=tracking.startsWith('refs/remotes/origin/')?tracking.slice('refs/remotes/origin/'.length):name;
        return git(cwd,['pull','--ff-only','--no-rebase','--no-recurse-submodules','origin','refs/heads/'+source],net);
      }
    case 'push':{
      origin();
      if(!net.token) throw Error('Connect a GitHub account with write access to push.');
      const current=await text(cwd,['symbolic-ref','--short','HEAD'],{allowed:[0,1]});
      if(!current) throw Error('Switch to a branch before pushing.');
      const destination=data.destination?await branchName(cwd,data.destination):current;
      return git(cwd,['push','--set-upstream','origin','HEAD:refs/heads/'+destination],net);
    }
    case 'merge':{
      const plan=await mergePreview(cwd,data.target);
      if(data.confirm!==true||plan.head!==data.head||plan.targetSha!==data.targetSha) throw Error('Review and confirm the current merge plan first.');
      await requireClean(cwd);
      const result=await git(cwd,['merge','--no-ff','--no-commit',plan.targetSha],{allowed:[0,1]});
      if(result.code===1 && !(await inspect(cwd)).files.some(file=>file.conflict)) throw Error('Git stopped the merge. Check the current branch and working tree.');
      return result;
    }
    case 'abort-merge':
      if(data.confirm!==true) throw Error('Confirm discarding changes made during this merge.');
      return git(cwd,['merge','--abort']);
    default: throw Error('Unknown Git operation.');
  }
}
