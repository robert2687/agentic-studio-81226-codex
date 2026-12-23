import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {execute,normalize,zipFiles} from '../engine.mjs';
import {createSourceControl} from '../source-control/github.mjs';
import {createSettings} from '../settings/store.mjs';

const dir=await mkdtemp(join(tmpdir(),'studio-live-projects-'));
const settings=createSettings(join(dir,'settings.sqlite'));
const releases=new Map();
const connect=()=>createSourceControl({dir,settings,runInfo:id=>releases.get(id),buildFiles:id=>releases.get(id).files});
let repo=await connect();
const expected=new Map();
try{
  const provider=settings.providerSave(null,{name:'Local Ollama',type:'ollama',base:'http://127.0.0.1:11434',timeout:85000});
  const model=settings.modelSave(null,{name:'Qwen',identifier:'qwen2.5-coder:0.5b',provider,type:'code',context:8192,max:256,capabilities:['json','sampling'],parameters:{temperature:0,retries:0}});
  for(const [index,name] of ['calculator','task manager','weather dashboard','CRM','records app'].entries()){
    const run={...normalize({brief:'Build a '+name+' for Cedar87',mode:'fast',buildType:index>=3?'full-stack':'prototype'}),id:randomUUID(),events:[],completed:[],tokens:0,status:'running'};
    await execute(run,new AbortController().signal);
    assert.equal(run.status,'completed');
    releases.set(run.id,run);
    const {id}=await repo.editor.openRun(run.id,repo.openRunProject);
    const path='index.html';
    const before=await repo.readFile(id,path);
    const from='<title>'+run.title+'</title>',to='<title>'+run.title+' Pro</title>';
    assert.ok(before.includes(from));
    const start=Date.now();
    expected.set(id,before);
    try{
      const proposal=await repo.editor.propose(id,{paths:[path],model:'model:'+model,instruction:'In index.html replace the exact text '+from+' with '+to+'. Use one replacement in edits.',confirm:true});
      const after=before.replace(from,to);
      assert.equal(proposal.changes.length,1);
      assert.ok(proposal.changes[0].after===after);
      await repo.editor.applyProposal(id,{proposal:proposal.proposal,confirm:true});
      assert.ok((await repo.editor.preview(id,path,false,true)).includes(to));
      expected.set(id,after);
      console.log(name,'approved title change',Date.now()-start,'ms');
    }catch(error){
      console.log(name,'not applied',error.name,Date.now()-start,'ms');
      process.exitCode=1;
    }
  }
  repo.close();repo=await connect();
  for(const [id,html] of expected){
    assert.ok(await repo.readFile(id,'index.html')===html);
    const zip=zipFiles(Object.fromEntries((await repo.editor.capture(id)).contents));
    assert.ok(zip.includes(Buffer.from(html)));
  }
  console.log('Reopened and checked exports for',expected.size,'projects');
}finally{repo.close();settings.close();await rm(dir,{recursive:true,force:true});}
