import test from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { buildPrototype, calculate, renderPreview } from './prototype.mjs';
import { execute, normalize, promptNames, readPrompt, stages, zipFiles } from './engine.mjs';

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
