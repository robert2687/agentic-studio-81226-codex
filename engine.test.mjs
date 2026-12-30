import test from 'node:test';
import assert from 'node:assert/strict';
import { Script, runInNewContext } from 'node:vm';
import { buildPrototype, calculate, renderPreview, updateTrackerStorage } from './prototype.mjs';
import { previewFullStack } from './fullstack/generator.mjs';
import { execute, hasUnsafeMarkup, normalize, promptNames, readPrompt, stages, zipFiles } from './engine.mjs';

const makeRun = (brief, mode='fast') => ({...normalize({brief,mode}),status:'running',events:[],completed:[],tokens:0});

test('release generates ready-to-export calculator files', async () => {
  const run=makeRun('Build a calculator for comparing prices');
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'completed');
  assert.deepEqual(run.completed,stages.map(stage=>stage[0]));
  assert.match(run.files['index.html'],/First value/);
  assert.deepEqual(Object.keys(run.files),['index.html','style.css','app.js','README.md']);
  assert.doesNotThrow(()=>new Script(run.files['app.js']));
  assert.match(renderPreview(run.files),/<script>/);
  assert.equal(zipFiles(run.files).readUInt32LE(0),0x04034b50);
  assert.equal(calculate(0.1,'+',0.2),'0.3');
  assert.equal(calculate(9,'÷',0),'Undefined result');
  assert.equal(calculate(1000000000000,'+',1),'1000000000001');
});

test('planning mode produces a spec without release assets', async () => {
  const run=makeRun('Make a landing page for a garden club','plan');
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'planned');
  assert.equal(run.spec.kind,'landing');
  assert.equal(run.spec.theme,'teal');
  assert.deepEqual(run.completed,['orchestrate','plan']);
  assert.equal(run.files,undefined);
});

test('early cancellation skips planning and release', async () => {
  const run=makeRun('Create a test project tracker');
  const controller=new AbortController();
  const result=execute(run,controller.signal);
  controller.abort();
  await result;
  assert.equal(run.status,'cancelled');
  assert.equal(run.files,undefined);
});

test('screenshots require a vision route', async () => {
  const run=makeRun('Build a landing page for a lab');
  run.attachments=[{name:'reference.png',type:'image/png',data:'AA=='}];
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'failed');
  assert.match(run.events.at(-1).text,/vision-capable/);
});

test('generated markup escapes user content and rejects off-domain repositories', () => {
  assert.throws(()=>normalize({brief:'Build a calculator',repository:'https://example.com/my/repo'}),/GitHub URL/);
  const files=buildPrototype({title:'<b>T</b>',summary:'<script>test</script>',label:'Task',items:['<img src=x>'],sections:[],kind:'tracker'},'#6244dd');
  assert.match(files['index.html'],/&lt;script&gt;/);
  assert.match(files['index.html'],/&lt;img src=x&gt;/);
  assert.doesNotMatch(files['index.html'],/<img/);
});

test('all 16 requested prompt files are available', async () => {
  assert.equal(promptNames.length,16);
  for(const name of promptNames) assert.match(await readPrompt(name),/^# /);
});

test('validation accepts harmless visible text and rejects disallowed markup', async () => {
  const run=makeRun('Build a tracker. Display online = yes in the introduction.');
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'completed');
  assert.match(run.files['index.html'],/online = yes/);
  assert.equal(hasUnsafeMarkup('<button title="online = yes">onclick = here</button>'),false);
  assert.equal(hasUnsafeMarkup('<button onclick="doSomething()">Click</button>'),true);
  assert.equal(hasUnsafeMarkup('<iframe src="about:blank">test</iframe>'),true);
});

test('generated converter converts the selected length units', async () => {
  const run=makeRun('Build an app to convert units from meters to feet');
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'completed');
  assert.equal(run.spec.kind,'converter');
  assert.match(run.files['index.html'],/name="from"/);

  const fields={amount:{valueAsNumber:0.3048},from:{value:'m'},to:{value:'ft'}};
  const form={
    elements:{namedItem:name=>fields[name]},
    addEventListener(type,listener){this[type]=listener;}
  };
  const output={};
  runInNewContext(run.files['app.js'],{document:{querySelector:selector=>selector==='form'?form:output}});
  form.submit({preventDefault(){}});
  assert.equal(output.value,'1');
  fields.amount.valueAsNumber=1;
  fields.from.value='km';
  fields.to.value='m';
  form.submit({preventDefault(){}});
  assert.equal(output.value,'1000');
});

test('unsupported conversion fails before rendering a mislabeled app', async () => {
  const run=makeRun('Build a currency converter from USD to euros');
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'failed');
  assert.match(run.events.at(-1).text,/supports length units/);
  assert.equal(run.files,undefined);
});

test('trackers on the same origin retain independent task lists', () => {
  const storage=new Map();
  const localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
  const spec={title:'Shared title',summary:'Tracker',kind:'tracker',label:'Task',items:[],sections:[]};
  const first=buildPrototype(spec,'#6244dd','project-a');
  const second=buildPrototype(spec,'#6244dd','project-b');

  function open(files) {
    const input={value:'',focus(){}};
    const form={
      elements:{namedItem:()=>input},
      addEventListener(type,listener){this[type]=listener;}
    };
    const list={
      children:[],
      replaceChildren(){this.children=[];},
      append(item){this.children.push(item);}
    };
    const nodes={form,ul:list,output:{}};
    const document={
      querySelector:selector=>nodes[selector],
      querySelectorAll:()=>[],
      createElement:()=>({
        setAttribute(){},
        addEventListener(){},
        append(...children){this.children=children;}
      })
    };
    runInNewContext(files['app.js'],{document,localStorage});
    return {
      add(text){input.value=text;form.submit({preventDefault(){}});},
      tasks(){return list.children.map(item=>item.children[1].textContent);}
    };
  }
  open(first).add('First project only');
  open(second).add('Second project only');
  assert.deepEqual(open(first).tasks(),['First project only']);
  assert.deepEqual(open(second).tasks(),['Second project only']);
});

test('re-exporting a legacy tracker upgrades only its storage namespace', () => {
  const files={
    'index.html':'<h1>Old task tracker</h1>',
    'app.js':"store?.getItem('studio-items'); store?.setItem('studio-items', 'value');"
  };
  assert.deepEqual(updateTrackerStorage(files,'project-a'),{
    'index.html':files['index.html'],
    'app.js':`store?.getItem("studio-items:project-a"); store?.setItem("studio-items:project-a", 'value');`
  });
});

test('full-stack builds ship a frontend, API, and an inventory schema', async () => {
  const request=normalize({brief:'Build an inventory manager for tracking products and stock',buildType:'full-stack',mode:'fast'});
  const run={...request,status:'running',events:[],completed:[],tokens:0};
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'completed',JSON.stringify(run.events));
  assert.equal(run.spec.resources[0].id,'products');
  assert.match(run.files['index.html'],/Search records/);
  assert.match(run.files['server.mjs'],/createStore/);
  assert.match(run.files['data.mjs'],/DatabaseSync/);
  assert.match(run.files['README.md'],/npm start/);
  const preview=previewFullStack(run.files);
  assert.ok(preview.indexOf('id="schema"')<preview.indexOf('const schema ='));
  assert.match(run.events.find(event=>event.text.startsWith('SQLite')).text,/create, read, update, and delete/);
});

test('full-stack planning accepts a custom schema attachment', async () => {
  const schema={title:'Film catalog',resources:[
    {id:'films',label:'Films',fields:[{id:'title',label:'Title',type:'text',required:true}]},
    {id:'directors',label:'Directors',fields:[{id:'name',label:'Name',type:'text',required:true}]}
  ]};
  const request=normalize({brief:'Create a film archive',buildType:'full-stack',mode:'plan',attachments:[
    {name:'app-schema.json',type:'text/plain',data:JSON.stringify(schema)}
  ]});
  const run={...request,status:'running',events:[],completed:[],tokens:0};
  await execute(run,new AbortController().signal);
  assert.equal(run.status,'planned',JSON.stringify(run.events));
  assert.deepEqual(run.spec.resources.map(resource=>resource.id),['films','directors']);
  assert.equal(run.files,undefined);
});

test('full-stack planner combines modules and supports explicit collections',async()=>{
  const {localFullStackPlan}=await import('./fullstack/generator.mjs');
  const plan=brief=>localFullStackPlan({title:'Workspace'},brief).resources;
  assert.deepEqual(plan('CRM with tasks, bookings and invoices').map(r=>r.id),['contacts','leads','companies','bookings','invoices','tasks']);
  const [vehicles,jobs]=plan('Fleet app\nCollection Vehicles: Model*, Mileage number, Status [Ready|Busy]\nCollection Jobs: Deadline date, Details multiline');
  assert.equal(vehicles.fields[0].required,true);
  assert.equal(vehicles.fields[1].type,'number');
  assert.deepEqual(vehicles.fields[2].options,['Ready','Busy']);
  assert.deepEqual(jobs.fields.map(f=>f.type),['date','multiline']);
  assert.throws(()=>plan('Collection Jobs: Name, Name'),/unique/);
});

test('quick builds infer application type and use prompt-specific fields',async()=>{
  const detect=brief=>normalize({brief,buildType:'auto'}).buildType;
  assert.equal(detect('Build a calculator'),'prototype');
  assert.equal(detect('Make an inventory database'),'full-stack');
  const run=makeRun('Track pets with name, age, birthday and notes','plan');
  run.buildType='full-stack';
  await execute(run,new AbortController().signal);
  assert.deepEqual(run.spec.resources[0].fields.map(f=>f.type),['text','number','date','multiline']);
});

test('Quizmaster produces a playable round in both build modes',async()=>{
  for(const buildType of ['prototype','full-stack']){
    const run={...makeRun('build quizmaster application game'),buildType};
    await execute(run,new AbortController().signal);
    assert.equal(run.status,'completed');
    assert.equal(run.spec.kind,'quiz');
    assert.match(run.files['app.js'],/Start quiz/);
    assert.equal(Boolean(run.files['server.mjs']),buildType==='full-stack');
  }
});

test('developer website keeps portfolio content when the selected model returns empty text',async()=>{
  for(const buildType of ['auto','full-stack']){
    const run={...makeRun('build web page for developer'),...normalize({brief:'build web page for developer',buildType}),route:'model:test'};
    const settings={choices:()=>({'model:test':{}}),invoke:async()=>{throw Error('No usable text');},allowsFallback:()=>true};
    await execute(run,new AbortController().signal,settings);
    assert.equal(run.status,'completed',run.error);
    assert.equal(run.spec.kind,'landing');
    assert.match(run.files['index.html'],/Selected work/);
    if(buildType==='full-stack')assert.match(run.files['app.js'],/api\/records\/projects/);
  }
});
