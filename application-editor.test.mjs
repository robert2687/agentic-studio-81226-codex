import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSourceControl } from './source-control/github.mjs';
import { editVisual, inspectVisual } from './editor/visual.mjs';
import { renderWorkingPreview, validateFile } from './editor/validation.mjs';

const id='14981a39-d20e-42b9-b299-484873cfc097';
const html='<!doctype html><html><body><main><h1>Original</h1><p>Second</p></main></body></html>';

test('application editor reuses the working tree and restores durable snapshots and saved edits',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-editor-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const run={title:'Generated application',status:'completed',files:{'index.html':html,'app.js':'let score = 1;'}};
  const options={dir,settings:{},buildFiles:value=>value===id?run.files:null,runInfo:value=>value===id?run:null};
  let repo=await createSourceControl(options);
  try{
    const opener=()=>repo.editor.openRun(id,repo.openRunProject);
    const project=await opener();
    assert.equal((await opener()).id,project.id);
    const revised=html.replace('Original','Saved text');
    await repo.editor.save(project.id,{path:'index.html',expected:html,contents:revised});
    assert.equal(await repo.readFile(project.id,'index.html'),revised);
    assert.equal(run.files['index.html'],html);
    await repo.action(project.id,'stage',{paths:['index.html']});
    const git=await repo.action(project.id,'commit',{message:'Save edited page'});
    assert.equal(git.commits[0].subject,'Save edited page');
    await assert.rejects(repo.editor.save(project.id,{path:'index.html',expected:html,contents:'stale'}),/changed/);
    await assert.rejects(repo.editor.save(project.id,{path:'../private.js',expected:null,contents:'x'}),/inside the project/);
    await assert.rejects(repo.editor.save(project.id,{path:'.env',expected:null,contents:'x'}),/Credential files/);
    const snapshot=await repo.editor.createSnapshot(project.id,{title:'First'});
    await repo.editor.save(project.id,{path:'new.js',expected:null,contents:'const extra = 1;'});
    repo.close();
    repo=await createSourceControl(options);
    const editor=repo.editor;
    assert.equal((await editor.describe(project.id)).snapshots[0].title,'First');
    const changes=await editor.snapshotChanges(project.id,snapshot.id);
    assert.deepEqual(changes,[{path:'new.js',before:'const extra = 1;',after:null}]);
    await assert.rejects(editor.restore(project.id,{id:snapshot.id,changes}),/confirm/);
    await editor.restore(project.id,{id:snapshot.id,changes,confirm:true});
    await assert.rejects(editor.read(project.id,'new.js'),/missing/);
    await editor.undo(project.id);
    assert.equal(await editor.read(project.id,'new.js'),'const extra = 1;');
    await editor.redo(project.id);
    const copy=await editor.saveAs(project.id,{title:'Independent copy'});
    assert.equal(await editor.read(copy.id,'index.html'),revised);
    assert.equal(copy.remote,null);
    assert.equal((await editor.describe(copy.id)).history.length,0);
    assert.match(await editor.preview(project.id,'index.html'),/Saved text/);
  }finally{repo.close();}
});

test('visual editing replaces only selected HTML source and respects component bounds',()=>{
  let source=html;
  const get=tag=>inspectVisual(source).find(item=>item.tag===tag);
  source=editVisual(source,{key:get('h1').key,action:'text',value:'New & <safe>'});
  assert.equal(source,html.replace('Original','New &amp; &lt;safe&gt;'));
  source=editVisual(source,{key:get('h1').key,action:'style',name:'color',value:'red'});
  assert.match(source,/<h1 style="color: red;">/);
  source=editVisual(source,{key:get('h1').key,action:'down'});
  assert.match(source,/<p>Second<\/p><h1/);
  source=editVisual(source,{key:get('main').key,action:'add',value:'section'});
  assert.match(source,/<section><h2>New section<\/h2><\/section>/);
  assert.throws(()=>editVisual(source,{key:get('p').key,action:'remove'}),/Confirm/);
  source=editVisual(source,{key:get('p').key,action:'remove',confirm:true});
  assert.doesNotMatch(source,/Second/);
});

test('AI proposals validate selected files and do not write until separately approved',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-editor-ai-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const run={title:'Application',status:'completed',files:{'index.html':html,'app.js':'const score = 1;'}};
  let edits=[{path:'app.js',replacements:[{from:'score = 1',to:'score = 2'}]}];
  const settings={choices:()=>({'model:fixture':{name:'Fixture'}}),invoke:async(model,role,payload,parse)=>{
    assert.equal(model,'model:fixture');assert.equal(role,'coding');
    assert.deepEqual(Object.keys(JSON.parse(payload.prompt).files),['app.js']);
    return {value:parse(JSON.stringify(edits)),model:'Fixture'};
  }};
  const repo=await createSourceControl({dir,settings,buildFiles:()=>run.files,runInfo:()=>run});
  try{
    const project=await repo.editor.openRun(id,repo.openRunProject);
    const options={paths:['app.js'],model:'model:fixture',instruction:'Increase the score',confirm:true};
    const proposed=await repo.editor.propose(project.id,options);
    assert.equal(await repo.readFile(project.id,'app.js'),'const score = 1;');
    await assert.rejects(repo.editor.applyProposal(project.id,{proposal:proposed.proposal}),/confirm/);
    await repo.editor.applyProposal(project.id,{proposal:proposed.proposal,confirm:true});
    assert.equal(await repo.readFile(project.id,'app.js'),'const score = 2;');
    edits=[{path:'index.html',replacements:[{from:'Original',to:'Unauthorized'}]}];
    await assert.rejects(repo.editor.propose(project.id,options),/outside the selection/);
    edits=[{path:'app.js',replacements:[{from:'score = 2',to:'score = ('}]}];
    await assert.rejects(repo.editor.propose(project.id,options),/invalid source/);
    await repo.editor.undo(project.id);
    assert.equal(await repo.readFile(project.id,'app.js'),'const score = 1;');
    await repo.editor.redo(project.id);
    assert.equal(await repo.readFile(project.id,'app.js'),'const score = 2;');
  }finally{repo.close();}
});

test('working previews bundle local modules and report invalid source without invoking a project server',async()=>{
  const files={
    'public/index.html':'<!doctype html><body><main>Hello</main><iframe src="http://example.test"></iframe><script type="module" src="./app.ts"></script></body>',
    'public/app.ts':'import {value} from "./data"; import "./app.css"; document.body.append("Count "+value);',
    'public/data/index.ts':'export const value:number=7;',
    'public/app.css':'main { color: rebeccapurple; }'
  };
  const read=async name=>{assert.ok(Object.hasOwn(files,name),name);return files[name];};
  const output=await renderWorkingPreview('public/index.html',read,{visual:true,files:new Set(Object.keys(files))});
  assert.match(output,/data-studio-component="body\.0"/);
  assert.match(output,/Count /);
  assert.match(output,/<style>[^<]*(?:rebeccapurple|#639)/);
  assert.doesNotMatch(output,/<iframe|example\.test/);
  assert.equal((await validateFile('broken.js','const x = ;'))[0].severity,'error');
  files['public/app.ts']='import outside from "unknown-package"; outside();';
  assert.match(await renderWorkingPreview('public/index.html',read),/Package import "unknown-package" requires an isolated project build/);
});

test('strict preview bundles React DOM, TypeScript, JSX, Lucide and Tailwind and fails on missing imports',async()=>{
  const files={
    'index.html':'<div id="root"></div><script type="module" src="/src/main.tsx"></script>',
    'src/main.tsx':`import React from "react";import {createRoot} from "react-dom/client";
      import {Check} from "lucide-react";import "./style.css";import {label} from "./data";
      const title:string=label;createRoot(document.getElementById("root")!).render(<button className="p-4"><Check/>{title}</button>);`,
    'src/data.ts':'export const label:string="StudioTestLabel";',
    'src/style.css':'@import "tailwindcss";'
  };
  const render=()=>renderWorkingPreview('index.html',async name=>files[name],{files:new Set(Object.keys(files)),strict:true});
  const html=await render();
  assert.match(html,/StudioTestLabel/);
  assert.match(html,/\.p-4\s*\{/);
  files['src/main.tsx']='import "missing-package";';
  await assert.rejects(render(),/missing-package/);
});
