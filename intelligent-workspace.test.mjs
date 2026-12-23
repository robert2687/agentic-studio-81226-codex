import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSettings } from './settings/store.mjs';
import { workspaceSettings } from './src/services/workspace/settings.mjs';
import { createNotifications } from './src/services/workspace/notifications.mjs';
import { normalizeLayout } from './src/features/workspace/profiles.js';
import { createCommandRegistry,rankCommands } from './src/components/navigation/commands.js';
import { resolveRoute } from './src/app/AppRouter.js';

const project='953c85b6-2a7c-498d-ac8a-f29e8db545bd';
async function directory(t){
  const dir=await mkdtemp(join(tmpdir(),'studio-intelligent-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('command registry ranks available commands and filters private actions until authorized',()=>{
  const registry=createCommandRegistry();
  assert.equal(rankCommands(registry.list(true),'build an app')[0].route,'studio');
  assert.equal(rankCommands(registry.list(true),'AI chat')[0].route,'history');
  assert.ok(!registry.list(false).some(item=>item.id==='clone'));
  assert.equal(rankCommands(registry.list(true),'clone')[0].route,'clone');
  assert.equal(rankCommands(registry.list(true),'model registry')[0].route,'settings/models');
  const stop=registry.register({id:'local-profile',title:'Switch to Test Layout',description:'Go to this layout',
    category:'Profile',route:'profile/example',permission:'session'});
  assert.equal(rankCommands(registry.list(true),'test layout')[0].id,'local-profile');
  assert.equal(rankCommands(registry.list(false),'test layout').length,0);
  stop();
  assert.equal(rankCommands(registry.list(true),'test layout').length,0);
  assert.deepEqual(resolveRoute('orchestration?tab=new'),['orchestration',{section:'new'}]);
  assert.deepEqual(resolveRoute('quality/'+project+'?run='+project),['quality',{project,run:project}]);
  assert.deepEqual(resolveRoute('workflows/monitor?run='+project),['workflows',{section:'monitor',run:project}]);
});

test('notifications de-duplicate lifecycle transitions, preserve unread state, and honor preferences',async t=>{
  const dir=await directory(t),filename=join(dir,'notifications.sqlite');
  let preferences;
  const options={getPreferences:()=>preferences,writePreferences:next=>{preferences=next;}};
  let store=createNotifications(filename,options);
  const event={type:'BUILD_COMPLETED',key:project,resource:'build',resourceId:project,message:'raw secret sample'};
  const delivered=[];
  const unsubscribe=store.subscribe(value=>delivered.push(value));
  assert.equal(store.record(event),true);
  assert.equal(store.record(event),false);
  assert.deepEqual(delivered,[{count:1,changed:true}]);
  const [notice]=store.list().items;
  assert.equal(notice.resourceId,project);
  assert.doesNotMatch(JSON.stringify(notice),/raw secret sample/);
  unsubscribe();
  store.close();

  store=createNotifications(filename,options);
  try{
    assert.equal(store.unread(),1);
    store.mark(notice.id);
    assert.equal(store.unread(),0);
    store.updatePreferences({groups:{build:false},quiet:true,days:7});
    assert.equal(store.record({...event,key:'new build'}),false);
    assert.equal(store.record({type:'SECURITY_WARNING',key:project,project,resource:'security',resourceId:project}),true);
    assert.throws(()=>store.updatePreferences({days:500}),/retention/);
    assert.equal(store.markAll().count,0);
    store.mark(notice.id,true);
    assert.equal(store.list().items.some(item=>item.id===notice.id),false);
    assert.equal(store.preferences().quiet,true);
  }finally{store.close();}
});

test('workspace profiles and setup progress share Settings persistence and validate layout bounds',async t=>{
  const dir=await directory(t),filename=join(dir,'settings.sqlite');
  let settings=createSettings(filename);
  let service=workspaceSettings({get:settings.workspaceGet,put:settings.workspacePut});
  try{
    assert.equal(service.list().profiles.length,7);
    const layout={sidebarWidth:9000,assistantShare:1,
      geometry:{editor:{mode:'floating',x:-100,width:9000,dockHeight:null},unexpected:{mode:'floating'}},
      editor:{project,active:'src/index.js',tabs:['src/index.js','../secrets','.git/config']}};
    const safe=normalizeLayout(layout);
    assert.equal(safe.sidebarWidth,400);
    assert.equal(safe.assistantShare,25);
    assert.deepEqual(safe.geometry,{editor:{mode:'floating',width:3840,dockHeight:null,x:0}});
    assert.deepEqual(safe.editor.tabs,['src/index.js']);
    const created=service.mutate('create',null,{name:'Review',layout}).profiles.at(-1);
    assert.deepEqual(created.layout,safe);
    service.mutate('activate',created.id);
    service.mutate('default',created.id);
    service.mutate('duplicate',created.id,{name:'Review Copy'});
    service.mutate('update',created.id,{name:'Review Work'});
    assert.throws(()=>service.mutate('delete','standard'),/built-in/);
    assert.throws(()=>service.mutate('create',null,{name:'review work',layout}),/already uses/);
    service.saveOnboarding({action:'next'});
    service.saveOnboarding({action:'optional'});
    service.saveOnboarding({action:'pause'});
    settings.close();
    settings=createSettings(filename);
    service=workspaceSettings({get:settings.workspaceGet,put:settings.workspacePut});
    assert.equal(service.list().active,created.id);
    assert.equal(service.list().default,created.id);
    assert.equal(service.list().profiles.find(item=>item.id===created.id).name,'Review Work');
    assert.equal(service.onboarding().step,2);
    assert.equal(service.onboarding().paused,true);
    assert.deepEqual(service.saveOnboarding({action:'resume'}).completed,[0]);
    assert.throws(()=>service.saveOnboarding({action:'finish'}),/summary/);
    for(let i=0;i<4;i++)service.saveOnboarding({action:'next'});
    assert.equal(service.saveOnboarding({action:'finish'}).done,true);
    service.saveOnboarding({action:'restart'});
    assert.equal(service.onboarding().step,0);
    assert.equal(service.list().active,created.id);
    assert.equal(service.mutate('delete',created.id).default,'standard');
  }finally{settings.close();}
});
