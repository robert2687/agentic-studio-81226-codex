import assert from 'node:assert/strict';
import {generate,discover} from '../settings/providers.mjs';
const provider={base:'http://127.0.0.1:11434',type:'ollama',timeout:15000};
const model={identifier:'qwen2.5-coder:0.5b',type:'code',capabilities:['streaming','json','sampling']};
const names=await discover(provider);
assert.ok(names.includes(model.identifier));
let chunks=0;
const invoke=(timeout,signal)=>generate(provider,model,{},{
  timeout,streaming:true,json:true,max_tokens:80,temperature:0
},{system:'Reply only with the requested JSON object.',prompt:'Copy exactly {"answer":"Cedar87"}',signal,onDelta:()=>chunks++});
const start=Date.now();
const result=await invoke(110000);
assert.equal(JSON.parse(result.text).answer,'Cedar87');
assert.ok(chunks>0);
console.log('Streamed JSON',chunks,'updates',Date.now()-start,'ms',result.input,result.output);
await assert.rejects(invoke(1),err=>err.status==='timeout');
const controller=new AbortController();
const work=invoke(10000,controller.signal);
setTimeout(()=>controller.abort(),10);
await assert.rejects(work,{name:'AbortError'});
console.log('Timeout and cancellation verified');
