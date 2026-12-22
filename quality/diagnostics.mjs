import { projectId } from '../source-control/git.mjs';

const sources=new Set(['frontend','backend','build','preview','agent','api','test']);
const levels=new Set(['warning','error']);
const secrets=[
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,'[redacted key]'],
  [/\b(?:github_pat_[\w_]{25,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[\w-]{15,}|AKIA[A-Z0-9]{16})\b/g,'[redacted token]'],
  [/\b(?:bearer|basic)\s+[A-Za-z0-9/+=_.-]{8,}/gi,'[redacted authorization]'],
  [/\b((?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|cookie)\s*["']?\s*[:=]\s*)["']?[^\s,;"']+/gi,'$1[redacted]'],
  [/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi,'$1[redacted]@'],
  [/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi,'$1'],
  [/(?:file:\/\/)?\/(?:Users|home|var\/folders|private\/tmp|private\/var\/folders|tmp)\/[^\s():,'"]+/g,'[local path]']
];
export function sanitize(value,limit=1800){
  if(typeof value!=='string')return '';
  let result=value.slice(0,40_000).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'')
    .replace(/(?:file:\/\/)?\/workspace\//g,'');
  for(const [pattern,replacement] of secrets)result=result.replace(pattern,replacement);
  return result.trim().slice(0,limit);
}
const id=value=>typeof value==='string'&&projectId.test(value)?value:null;
export function diagnostic(input){
  if(!sources.has(input.source))return null;
  const message=sanitize(input.message);
  if(!message)return null;
  return {source:input.source,level:levels.has(input.level)?input.level:'error',message,
    stack:sanitize(input.stack,3800),file:sanitize(input.file,400),project:id(input.project),execution:id(input.execution),
    request:id(input.request),line:Number.isSafeInteger(input.line)&&input.line>0?input.line:null};
}
export function relevantFiles(event,paths){
  const words=[event.file,event.stack,event.message].filter(Boolean).join('\n');
  return paths.filter(path=>path===event.file||words.includes(path+':')||words.includes('/'+path)).slice(0,12);
}

// Only the served preview is instrumented. Release files and ZIPs remain byte-for-byte unchanged.
export function instrumentReleasePreview(html){
  return html.replace(/<head(?:\s[^>]*)?>/i,tag=>tag+`<script>(() => {
    const report = (message, stack, file, line) => parent.postMessage({studioReleasePreview:true,
      message:String(message).slice(0,500),stack:typeof stack==='string'?stack.slice(0,3800):'',file,line}, '*');
    addEventListener('error', event => report(event.message || 'An application resource failed to load.', event.error?.stack, event.filename, event.lineno));
    addEventListener('unhandledrejection', event => report(event.reason?.message || event.reason || 'Unhandled application error.', event.reason?.stack));
  })();</script>`);
}
