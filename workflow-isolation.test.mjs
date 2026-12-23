import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {execute,normalize} from './engine.mjs';
import {createSourceControl} from './source-control/github.mjs';

async function generate(brief,signal=new AbortController().signal){
  const run={...normalize({brief,mode:'fast'}),id:randomUUID(),status:'running',events:[],completed:[],tokens:0};
  await execute(run,signal);
  return run;
}

test('cancelled creation leaves no published files',async()=>{
  const controller=new AbortController();
  const result=generate('Build a calculator',controller.signal);
  controller.abort();
  const run=await result;
  assert.equal(run.status,'cancelled');
  assert.equal(run.files,undefined);
});

test('release to editor, provider recovery, history, restyling, undo and isolated restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-workflows-'));
  const runs=new Map();
  let patch;
  const settings={choices:()=>({'model:test':{name:'Test'}}),invoke:async(model,role,payload,parse)=>{
    if(!patch)throw Error('Provider offline');
    assert.deepEqual(Object.keys(JSON.parse(payload.prompt).files),[patch.path]);
    return {value:parse(JSON.stringify([patch])),model:'Test'};
  }};
  const connect=()=>createSourceControl({dir,settings,buildFiles:key=>runs.get(key).files,runInfo:key=>runs.get(key)});
  let repo=await connect();
  t.after(async()=>{repo.close();await rm(dir,{recursive:true,force:true});});
  async function create(brief){
    const run=await generate(brief);
    assert.equal(run.status,'completed');
    runs.set(run.id,run);
    return repo.editor.openRun(run.id,repo.openRunProject);
  }
  const first=await create('Build a calculator');
  const id=first.id;
  const read=name=>repo.readFile(id,name);
  const original=await read('app.js');
  const style=await read('style.css');
  const propose=(path,instruction)=>repo.editor.propose(id,{paths:[path],instruction,model:'model:test',confirm:true});
  await assert.rejects(propose('app.js','Add calculation history'),/offline/);
  assert.equal(await read('app.js'),original);
  async function edit(path,instruction,from,to){
    patch={path,replacements:[{from,to}]};
    const before=await read(path);
    const review=await propose(path,instruction);
    assert.equal(await read(path),before);
    await repo.editor.applyProposal(id,{proposal:review.proposal,confirm:true});
    assert.equal(await read(path),before.replace(from,to));
  }
  await edit('app.js','Add calculation history','calculator(document,calculate);',
    "calculator(document,calculate);\nconst historyList=document.createElement('ol');document.body.append(historyList);document.querySelector('form').addEventListener('submit',()=>{const line=document.createElement('li');line.textContent=document.querySelector('output').value;historyList.append(line);});");
  const historyCode=await read('app.js');
  await edit('style.css','Change the background color','#f4f3fa','#f0ffff');
  const revised=await read('style.css');
  await repo.editor.undo(id);
  assert.equal(await read('style.css'),style);
  await repo.editor.redo(id);
  assert.equal(await read('style.css'),revised);
  const second=await create('Make a landing page for a garden club');
  assert.notEqual(id,second.id);
  assert.deepEqual(await repo.editor.assistant.history(second.id),[]);
  assert.ok((await repo.editor.assistant.history(id)).length);
  repo.close();repo=await connect();
  assert.equal(await read('app.js'),historyCode);
  assert.equal(await read('style.css'),revised);
  assert.notEqual(await repo.readFile(second.id,'index.html'),await read('index.html'));
  assert.deepEqual(await repo.editor.assistant.history(second.id),[]);
  const handlers=[],output={},entries=[];
  const form={elements:{first:{valueAsNumber:6},second:{valueAsNumber:7},operator:{value:'×'}},addEventListener:(name,fn)=>handlers.push(fn)};
  runInNewContext(historyCode,{document:{querySelector:name=>name==='form'?form:name==='output'?output:null,body:{append(){}},createElement:()=>({append:item=>entries.push(item.textContent)})}});
  for(const handler of handlers)handler({preventDefault(){}});
  assert.equal(output.value,'42');
  assert.deepEqual(entries,['42']);
});
