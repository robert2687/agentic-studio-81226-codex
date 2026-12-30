import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSettings } from './settings/store.mjs';
import { endpoint } from './settings/providers.mjs';

test('settings persist protected credentials, models, and agent routing', async () => {
  const dir=await mkdtemp(join(tmpdir(),'studio-settings-'));
  const filename=join(dir,'settings.sqlite');
  const previous=process.env.STUDIO_CREDENTIAL_KEY;
  process.env.STUDIO_CREDENTIAL_KEY=Buffer.alloc(32,13).toString('base64');
  let store;
  try {
    store=createSettings(filename);
    const dummyKey='non-production-credential-for-storage-test';
    const provider=store.providerSave(null,{name:'Local inference',type:'ollama',base:'http://127.0.0.1:11434',apiKey:dummyKey,headers:{'X-Example':'private-value'}});
    const model=store.modelSave(null,{name:'Planner',provider,identifier:'custom-model:dev',type:'reasoning',capabilities:['json']});
    store.routeSave('planning',{primary:model,parameters:{max_tokens:800}});
    store.profileSave({defaultModel:model});
    const exposed=JSON.stringify(store.view());
    assert.match(exposed,/"credential":true/);
    assert.doesNotMatch(exposed,/private-value|non-production-credential/);
    assert.doesNotMatch((await readFile(filename)).toString(),/private-value|non-production-credential/);
    store.close();
    store=createSettings(filename);
    assert.equal(store.view().models[0].identifier,'custom-model:dev');
    assert.equal(store.view().routing.planning.primary,model);
    assert.ok(store.choices()['model:'+model]);
    store.deleteConfig('model',model);
    assert.equal(store.view().routing.planning.primary,'');
    assert.equal(store.profile().defaultModel,'');
    store.credentials('provider',provider,{clearCredential:true});
    assert.equal(store.view().providers[0].credential,false);
  } finally {
    store?.close();
    if(previous===undefined)delete process.env.STUDIO_CREDENTIAL_KEY;
    else process.env.STUDIO_CREDENTIAL_KEY=previous;
    await rm(dir,{recursive:true,force:true});
  }
});

test('rejects unsafe endpoints, incompatible model routes, and invalid parameters', () => {
  const store=createSettings(':memory:');
  try {
    assert.throws(()=>endpoint('ollama','http://192.168.1.5:11434'),/localhost/);
    assert.throws(()=>endpoint('custom','http://example.com/v1'),/public HTTPS/);
    assert.throws(()=>endpoint('openai','https://foreign.example/v1'),/official host/);
    const provider=store.providerSave(null,{name:'Local',type:'local-compatible'});
    assert.throws(()=>store.modelSave(null,{provider,name:'Unsafe endpoint',identifier:'unknown',type:'code',endpoint:'http://localhost:9000/v1'}),/provider’s origin/);
    const embedding=store.modelSave(null,{provider,name:'Embed',identifier:'embed-local',type:'embeddings'});
    assert.throws(()=>store.routeSave('planning',{primary:embedding}),/compatible/);
    assert.throws(()=>store.profileSave({parameters:{temperature:3}}),/outside/);
    assert.throws(()=>store.profileSave({parameters:{unknown:false}}),/Unsupported/);
  } finally {store.close();}
});

test('configuration backup restores routes and policies atomically without credentials', () => {
  const original=createSettings(':memory:');
  const restored=createSettings(':memory:');
  try {
    const provider=original.providerSave(null,{name:'Local inference',type:'ollama'});
    const model=original.modelSave(null,{name:'Planner',provider,identifier:'planner',type:'reasoning'});
    original.routeSave('planning',{primary:model,parameters:{max_tokens:800}});
    original.profileSave({defaultModel:model,budget:{daily:1,threshold:65}});
    original.agentSave('planning',{instructions:'Plan briefly.',tools:['brief'],maxRequests:2,failure:'stop'});
    original.generalSave({buildType:'prototype',mode:'fast'});
    original.automationSave({workflows:{build:false}});
    const snapshot=original.backup();
    assert.doesNotMatch(JSON.stringify(snapshot),/"credential":|"apiKey":|"headers":/);
    const invalid=structuredClone(snapshot);
    invalid.routes.planning.primary='unavailable-model';
    assert.throws(()=>restored.restoreBackup(invalid),/reference/);
    assert.deepEqual(restored.view().providers,[]);
    assert.deepEqual(restored.restoreBackup(snapshot),{providers:1,models:1});
    const result=restored.view();
    assert.notEqual(result.models[0].id,model);
    assert.equal(result.routing.planning.primary,result.models[0].id);
    assert.equal(result.profile.defaultModel,result.models[0].id);
    assert.equal(result.profile.budget.threshold,65);
    assert.deepEqual(result.agents.planning.tools,['brief']);
    assert.equal(result.agents.planning.failure,'stop');
    assert.equal(result.general.mode,'fast');
    assert.throws(()=>restored.enforceWorkflow('build'),/disabled/);
    assert.throws(()=>restored.enforceApproval('publish',false),/approve/);
  } finally {original.close();restored.close();}
});

test('Auto pins one compatible model and handles images, overrides and disabled providers',async()=>{
  const {normalize}=await import('./engine.mjs');
  const previous=process.env.STUDIO_CREDENTIAL_KEY;
  process.env.STUDIO_CREDENTIAL_KEY=Buffer.alloc(32,12).toString('base64');
  const store=createSettings(':memory:');
  try{
    const local=store.providerSave(null,{type:'ollama',name:'Local'});
    const google=store.providerSave(null,{type:'gemini',name:'Google',apiKey:'dummy-provider-credential'});
    const code=store.modelSave(null,{provider:local,name:'Code',identifier:'coder',type:'code'});
    const flash=store.modelSave(null,{provider:google,name:'Flash',identifier:'gemini-flash-latest',type:'multimodal',capabilities:['images']});
    store.profileSave({defaultModel:code});
    const build=options=>normalize({brief:'Build a portfolio',route:'auto',...options},store);
    const images=[{type:'image/png',name:'page.png',data:'YWJj'}];
    assert.equal(build().route,'model:'+code);
    assert.equal(build({attachments:images}).route,'model:'+flash);
    assert.equal(build({route:'model:'+flash}).route,'model:'+flash);
    assert.equal(store.choices()['model:'+flash].customSource,true);
    assert.throws(()=>build({expectedModel:'model:'+flash}),/changed/);
    store.providerSave(google,{enabled:false});
    assert.throws(()=>build({attachments:images}),/image-capable/);
    store.providerSave(local,{enabled:false});
    assert.throws(()=>build(),/unavailable/);
  }finally{
    store.close();
    if(previous===undefined)delete process.env.STUDIO_CREDENTIAL_KEY;
    else process.env.STUDIO_CREDENTIAL_KEY=previous;
  }
});

test('Gemini detects output limits before partial code reaches validation',async()=>{
  const {decoded}=await import('./settings/providers.mjs');
  const response=finishReason=>JSON.stringify({candidates:[{finishReason,content:{parts:[{text:'partial'}]}}],usageMetadata:{candidatesTokenCount:11,thoughtsTokenCount:3}});
  const limited=decoded({text:response('MAX_TOKENS')},'gemini',false);
  assert.equal(limited.truncated,true);
  assert.equal(limited.output,14);
  assert.equal(decoded({text:response('STOP')},'gemini',false).truncated,false);
  assert.equal(decoded({text:'data: '+response('MAX_TOKENS'),type:'text/event-stream'},'gemini',true).truncated,true);
});
