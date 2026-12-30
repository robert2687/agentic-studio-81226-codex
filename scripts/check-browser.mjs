import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtemp,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'studio-browser-'));
const out='qa-results/'+(process.argv[2]==='before'?'before':'after');
await mkdir(out,{recursive:true});
const live=process.argv.includes('--ollama');
if(live){
  const {createSettings}=await import('../settings/store.mjs');
  const settings=createSettings(join(dir,'settings.sqlite'));
  const provider=settings.providerSave(null,{name:'Local Ollama',type:'ollama',base:'http://127.0.0.1:11434',timeout:110000});
  settings.modelSave(null,{name:'Local Qwen',identifier:'qwen2.5-coder:0.5b',provider,type:'code',context:4096,max:128,capabilities:['streaming','sampling','json'],parameters:{streaming:true,temperature:0,retries:0}});
  settings.close();
}
const server=spawn(process.execPath,['server.mjs'],{env:{PATH:process.env.PATH,HOME:dir,STUDIO_LOW_RESOURCE:'1',STUDIO_DATA_DIR:dir,PORT:'0'},stdio:['ignore','pipe','inherit']});
let browser;
try{
  const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(20000)});
  const url=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser=await chromium.launch({executablePath:process.env.STUDIO_TEST_CHROMIUM||undefined});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name+' '+e.message.slice(0,100)));
  page.on('console',e=>{if(e.type()==='error')errors.push('console '+e.location().url.split('/').pop()?.split('?')[0]);});
  page.setDefaultTimeout(9000);
  const requests=[];
  page.on('request',req=>requests.push(new URL(req.url()).pathname));
  const started=Date.now();
  await page.goto(url);
  const prompt=page.getByPlaceholder('What would you like to build?');
  await prompt.waitFor();
  console.log('Home ms',Date.now()-started);
  async function check(name){
    for(const [width,height] of [[1280,800],[1366,768],[1440,900],[1920,1080],[768,1024],[390,844]]){
      await page.setViewportSize({width,height});
      await page.screenshot({animations:'disabled',path:out+'/'+name+'-'+width+'.png'});
      const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(extra>1)errors.push(name+' '+width+' overflow '+extra);
    }
    await page.setViewportSize({width:1280,height:800});
    console.log(name,errors);
  }
  assert.ok(!requests.includes('/settings.js')&&!requests.includes('/application-editor.js'));
  await check('home');
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog',{name:'Command palette'}).waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:844});
  await page.locator('#mobile-navigation').click();
  await page.locator('#app-sidebar').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#app-sidebar').waitFor({state:'hidden'});
  await page.setViewportSize({width:1280,height:800});
  await prompt.fill('Build a calculator with history');
  await page.locator('#home form button[type=submit]').click();
  await page.waitForURL(/#edit\/run\//);
  await page.locator('#application-surface iframe').first().waitFor();
  await check('editor');
  if(live){
    const assistant=page.locator('.assistant-context');
    await assistant.locator('select:has(option[value=ask])').selectOption('ask');
    await assistant.locator('select:has(option[value=agent])').filter({hasText:'Local Qwen'}).selectOption({label:'Local Qwen'});
    await assistant.getByPlaceholder('Ask about this project or describe a change').fill('What does this page calculate? Reply in one short sentence.');
    await assistant.getByRole('checkbox',{name:/Share saved/}).check();
    await assistant.getByRole('button',{name:'Ask',exact:true}).click();
    await assistant.locator('article[data-role=assistant]').waitFor({timeout:115000});
    console.log('Live local model answered through editor UI');
  }
  const toolbar=page.locator('#application-toolbar');
  await toolbar.locator('summary').click();
  await toolbar.getByRole('button',{name:'Delete Project',exact:true}).click();
  await page.getByRole('button',{name:'Close window',exact:true}).click();
  await page.getByRole('dialog',{name:'Delete Project?'}).waitFor({state:'hidden'});
  const filesPanel=page.locator('#application-files-panel');
  await filesPanel.getByRole('button',{name:'Close Application Files'}).click();
  await filesPanel.waitFor({state:'hidden'});
  await page.locator('#panel-toggle').click();
  const filesTab=page.getByRole('button',{name:'Toggle Application Files'});
  await filesTab.click();
  await filesPanel.getByRole('button',{name:'Float Application Files'}).click();
  await filesPanel.getByRole('button',{name:'Close Application Files'}).click();
  await filesTab.click();
  assert.equal(await filesPanel.getAttribute('data-panel-mode'),'docked');
  await page.locator('#panel-toggle').click();
  const press=label=>toolbar.getByRole('button',{name:label,exact:true}).click();
  const preview=page.frameLocator('#application-surface iframe');
  await preview.locator('[name=first]').fill('8');
  await preview.locator('[name=second]').fill('9');
  await preview.locator('[name=second]').press('Enter');
  console.log('Result',await preview.locator('output').innerText(),errors);
  await preview.getByText('8 + 9 = 17').waitFor();
  await press('Code');
  const source=page.getByLabel('Editing index.html',{exact:true});
  const initial=await source.inputValue();
  const changed=initial.replace('<h1>','<h1>Test ');
  await source.fill(changed);
  await press('Save');
  await page.getByText('Saved index.html.',{exact:true}).waitFor();
  await press('Undo');
  await page.getByText('Undid the last saved edit.').waitFor();
  assert.equal(await source.inputValue(),initial);
  await press('Redo');
  await page.getByText('Redid the saved edit.').waitFor();
  assert.equal(await source.inputValue(),changed);
  const download=page.waitForEvent('download');
  await press('Export');
  assert.equal(await (await download).failure(),null);
  await toolbar.getByText('More',{exact:true}).click();
  await press('Versions');
  await page.getByRole('dialog',{name:'Application versions'}).getByText('Close',{exact:true}).click();
  await page.reload();
  assert.equal(await source.inputValue(),changed);
  await press('Preview');
  await preview.getByRole('heading',{name:/Test Calculator/i}).waitFor();
  console.log('Keyboard, history, file save, undo, redo, export, versions, reload verified');
  for(const name of ['studio','history','settings','settings/providers','settings/models','orchestration','library','workflows','technical','command','quality']){
    await page.goto(url+'#'+name);
    await page.locator('#'+name.split('/')[0]+':visible').waitFor();
    await page.locator('#'+name.split('/')[0]).getByRole('heading').first().waitFor({state:'attached'});
    if(name==='settings/providers'){
      const panel=page.locator('#settings-body');
      await panel.getByRole('heading',{name:'AI Providers',exact:true}).waitFor();
      if(live){
        await panel.getByRole('button',{name:'Test Connection',exact:true}).click();
        await panel.locator('.config-details dd').filter({hasText:/^Connected$/}).first().waitFor();
      }
    }
    if(['studio','history','settings/providers'].includes(name))await check(name.replace('/','-'));
    else console.log(name,await page.locator('button:visible').count());
  }
  await page.goto(url+'#settings/general');
  const nav=page.getByRole('navigation',{name:'Settings sections'});
  await nav.getByRole('button',{name:'General',exact:true}).waitFor();
  const labels=await nav.locator('button').allTextContents();
  assert.ok(labels.length>=14);
  for(const name of labels){
    const button=nav.getByRole('button',{name,exact:true});
    if(!await button.isVisible())await nav.locator('summary').click();
    await button.click();
    assert.equal(await button.getAttribute('aria-current'),'page');
  }
  console.log('Settings sections visited',labels.length);
  await page.goto(url+'#history');
  const history=page.locator('#history');
  const action=history.locator('summary[aria-label^="Actions for Calculator"]').first();
  await action.click();
  await history.getByRole('button',{name:'Delete Project',exact:true}).click();
  await page.getByRole('button',{name:'Move to Trash',exact:true}).click();
  await action.waitFor({state:'detached'});
  await history.getByRole('button',{name:'Trash',exact:true}).click();
  await action.click();
  await history.getByRole('button',{name:'Restore Project',exact:true}).click();
  await page.getByRole('button',{name:'Restore',exact:true}).click();
  await action.waitFor({state:'detached'});
  await history.getByRole('button',{name:'Active',exact:true}).click();
  await action.waitFor({state:'attached'});
  console.log('Trash and restore passed');
  await page.goto(url+'#home');
  await prompt.fill('Build another task manager');
  await page.locator('#home form button[type=submit]').click();
  await page.locator('#cancel').click();
  await page.locator('#run-status[data-status=cancelled]').waitFor({state:'attached'});
  console.log('Cancelled build through UI');
  assert.deepEqual(errors,[]);
}finally{
  await browser?.close();
  if(server.exitCode===null){server.kill();await once(server,'exit');}
  await rm(dir,{recursive:true,force:true});
}
