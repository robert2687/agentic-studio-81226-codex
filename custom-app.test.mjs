import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,normalize} from './engine.mjs';
import {assembleCustom} from './custom-app.mjs';
import {previewFullStack} from './fullstack/generator.mjs';
import {renderPreview} from './prototype.mjs';

const plan={title:'Prism',summary:'Mix shades',workflows:['Add color'],resources:[
  {id:'shades',label:'Shades',fields:[{id:'color',label:'Color',type:'text'}]}
]};
const source=`===HTML===
<button id="mix">Mix</button>
===CSS===
button {background: coral}
===JS===
document.querySelector('#mix').onclick=async()=>await db.create('shades',{color:'coral'});`;
async function generate(buildType,replies,mode='fast'){
  const calls=[];
  const settings={
    choices:()=>({'model:test':{customSource:true}}),
    invoke:async(route,role,payload,validate)=>{
      calls.push({role,payload});
      return {value:validate(replies.shift()),model:'Demo',tokens:10};
    }
  };
  const run={...normalize({brief:'Create a custom pigment mixer',route:'model:test',mode,buildType},settings),events:[],tokens:0,completed:[]};
  await execute(run,new AbortController().signal,settings);
  return {run,calls};
}
test('NVIDIA custom build emits model source with only the trusted records backend',async()=>{
  const {run,calls}=await generate('full-stack',[JSON.stringify(plan),source]);
  assert.equal(run.status,'completed');
  assert.equal(run.tokens,20);
  assert.deepEqual(calls.map(c=>c.role),['planning','coding']);
  assert.ok(calls[1].payload.plainText);
  assert.match(run.files['app.js'],/db.create\('shades'/);
  assert.match(previewFullStack(run.files),/<body data-preview><button id="mix">/);
  assert.deepEqual(JSON.parse(run.files['schema.json']).resources[0].id,'shades');
  assert.doesNotMatch(run.files['server.mjs'],/coral/);
});
test('custom static builds repair malformed code and preserve isolated preview',async()=>{
  const {run,calls}=await generate('prototype',[JSON.stringify(plan),source+'(',source.replace(/await db.create.*/,"alert('mixed')")]);
  assert.equal(run.status,'completed');
  assert.equal(calls.length,3);
  assert.ok(JSON.parse(calls[2].payload.prompt).correction);
  assert.match(renderPreview(run.files),/<script>/);
  assert.ok(!run.files['server.mjs']);
});
test('invalid NVIDIA output never becomes a template release',async()=>{
  const {run}=await generate('full-stack',[JSON.stringify(plan),'bad','bad']);
  assert.equal(run.status,'failed');
  assert.equal(run.files,undefined);
  const planned=await generate('prototype',[JSON.stringify(plan)],'plan');
  assert.equal(planned.calls.length,1);
  assert.equal(planned.run.status,'planned');
});
test('rejects inline script injection, navigation, external styles and inline handlers',async()=>{
  for(const payload of ['<script>x()</script>','<meta http-equiv="refresh">','<link href="https://example.org">','<div onclick="x()">']){
    await assert.rejects(assembleCustom(plan,source.replace('<button',payload+'<button')));
  }
});
test('planner and generator correct malformed plans and unknown collection references',async()=>{
  const {run,calls}=await generate('full-stack',['{}',JSON.stringify(plan),source.replace('shades','paints'),source]);
  assert.equal(run.status,'completed');
  assert.match(JSON.parse(calls[3].payload.prompt).correction,/Unknown collection paints/);
  assert.equal(run.tokens,40);
});
test('generated storage adapter normalizes camelCase inputs to schema fields',async()=>{
  const {runInNewContext}=await import('node:vm');
  const spec={...plan,resources:[{id:'shades',label:'Shades',fields:[{id:'paint-color',label:'Color',type:'text',required:true}]}]};
  const files=await assembleCustom(spec,source.replace(/document.querySelector.*/,"return db.create('shades',{paintColor:'red'})"));
  const row=await runInNewContext(files['app.js'],{document:{body:{hasAttribute:()=>true}},structuredClone,crypto});
  assert.equal(row.values['paint-color'],'red');
  assert.equal(row.paintColor,'red');
});

test('model plans normalize common names before strict validation',async()=>{
  const {customPlan}=await import('./custom-app.mjs');
  const build=fields=>customPlan({...plan,resources:[{name:'Work Items',fields}]},true);
  const [resource]=build([{id:'projectURL'},{name:'created_at'}]).resources;
  assert.equal(resource.id,'work-items');
  assert.deepEqual(resource.fields.map(f=>f.id),['project-url','created-at']);
  assert.throws(()=>build([{id:'myField'},{id:'my_field'}]),/unique/);
  assert.throws(()=>build([{id:'../bad'}]),/valid ID/);
});

test('moves simple inline styles to CSS without accepting external styles',async()=>{
  const styled=value=>assembleCustom(plan,source.replace('<button','<button style="'+value+'"'));
  const files=await styled('color: red; width: 50%');
  assert.doesNotMatch(files['index.html'],/ style=/);
  assert.match(files['style.css'],/color: red; width: 50%/);
  await assert.rejects(styled('background:url(remote)'));
});
