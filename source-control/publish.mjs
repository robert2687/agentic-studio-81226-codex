import { createHash } from 'node:crypto';
import { git, inspect } from './git.mjs';

const sensitiveFile=/(?:^|\/)(?:\.env(?:$|\.(?!example(?:$|\.)|sample(?:$|\.)|template(?:$|\.)))|id_(?:rsa|ed25519)|[^/]+\.(?:p12|pfx|key)$|credentials\.json$)/i;
const patterns=[
  ['private key',/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ['GitHub token',/\b(?:gh[pousr]_[A-Za-z0-9]{28,}|github_pat_[A-Za-z0-9_]{35,})\b/],
  ['AWS access key',/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['provider API key',/\bsk-(?:[A-Za-z0-9_-]{20,})\b/],
  ['embedded URL credentials',/https?:\/\/[^\s/@:]+:[^\s/@]{8,}@/],
  ['hardcoded credential',/\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*['"][A-Za-z0-9_-]{18,}['"]/i]
];

export function scanPatch(patch){
  const result=new Map();
  let file='',hunk=false;
  for(const line of patch.split('\n')){
    if(!hunk&&line.startsWith('+++ b/')) {
      file=line.slice(6).trimEnd();
      if(sensitiveFile.test(file)) result.set(file+' credential file',{file,reason:'credential file'});
    }else if(line.startsWith('diff --git ')){file='';hunk=false;}
    else if(line.startsWith('@@'))hunk=true;
    else if(hunk&&line.startsWith('+')){
      for(const [reason,pattern] of patterns) if(pattern.test(line)) result.set(file+' '+reason,{file:file||'Patch content',reason});
    }
  }
  return [...result.values()];
}

export async function publishPreview(cwd){
  const state=await inspect(cwd);
  if(state.merging||state.files.some(file=>file.conflict)) throw Error('Finish or abort the current merge before publishing.');
  const staged=state.files.filter(file=>file.staged);
  const {output:patch}=await git(cwd,['diff','--cached','--no-ext-diff','--no-textconv','--no-renames','--no-color']);
  const {output:index}=await git(cwd,['write-tree']);
  const stamp=createHash('sha256').update(state.head+'\n'+index.trim()+'\n'+state.branch).digest('hex');
  const findings=scanPatch(patch);
  for(const file of staged){
    if(sensitiveFile.test(file.path)&&!findings.some(item=>item.file===file.path)) findings.push({file:file.path,reason:'credential file'});
  }
  return {stamp,branch:state.branch,head:state.head,files:staged,findings,patch:findings.length?'':patch};
}

export async function scanOutgoing(cwd,destination){
  const target='refs/remotes/origin/'+destination;
  const remote=await git(cwd,['rev-parse','--verify','--end-of-options',target],{allowed:[0,128]});
  const args=remote.code===0?[remote.output.trim()+'..HEAD']:['HEAD','--not','--remotes=origin'];
  const {output}=await git(cwd,['log','--patch','-m','--format=','--no-ext-diff','--no-textconv','--no-renames','--no-color',...args]);
  const findings=scanPatch(output);
  const added=await git(cwd,['log','--format=','--name-only','-z','--diff-filter=AMT','--no-renames',...args]);
  for(const entry of new Set(added.output.split('\0').filter(Boolean))){
    if(sensitiveFile.test(entry)&&!findings.some(item=>item.file===entry)) findings.push({file:entry,reason:'credential file'});
  }
  return findings;
}
