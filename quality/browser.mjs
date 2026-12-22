import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, lstat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from '/opt/studio-browser/node_modules/playwright/index.mjs';
import png from '/opt/studio-browser/node_modules/pngjs/lib/png.js';

const {PNG}=png;
const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.jpeg':'image/jpeg','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2'};
const workspace='/workspace';
const manifest=JSON.parse(await readFile('/qa/browser-specs.json','utf8'));
let browser,server,base;
function filePath(value){
  if(typeof value!=='string'||value.includes('\\')||value.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Use a project-relative file path.');
  return join(workspace,value);
}
async function serve(request,response){
  try{
    const pathname=new URL(request.url,'http://127.0.0.1').pathname;
    const relative=decodeURIComponent(pathname).slice(1)||'index.html';
    const path=filePath(relative);
    const stat=await lstat(path);
    if(!stat.isFile())throw Error('File unavailable');
    response.writeHead(200,{'Content-Type':mime[extname(path)]??'application/octet-stream','X-Content-Type-Options':'nosniff'});
    response.end(await readFile(path));
  }catch{response.writeHead(404).end('Project asset not found');}
}

before(async()=>{
  server=createServer(serve);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,chromiumSandbox:false});
});
after(async()=>{
  await browser?.close();
  if(server)await new Promise(resolve=>server.close(resolve));
});

function comparePng(actual,reference,tolerance){
  const first=PNG.sync.read(actual),second=PNG.sync.read(reference);
  assert.deepEqual([first.width,first.height],[second.width,second.height],'The baseline has different viewport dimensions.');
  let changed=0;
  for(let offset=0;offset<first.data.length;offset+=4){
    if(first.data[offset]!==second.data[offset]||first.data[offset+1]!==second.data[offset+1]||
      first.data[offset+2]!==second.data[offset+2]||first.data[offset+3]!==second.data[offset+3])changed++;
  }
  const fraction=changed/(first.width*first.height);
  assert.ok(fraction<=tolerance,`${(fraction*100).toFixed(2)}% of pixels differ. Allowed difference is ${(tolerance*100).toFixed(2)}%.`);
}

for(const path of manifest){
  test(path,{timeout:16000},async()=>{
    const spec=JSON.parse(await readFile(filePath(path),'utf8'));
    const width=spec.viewport?.width??800,height=spec.viewport?.height??600;
    assert.ok(Number.isInteger(width)&&width>=240&&width<=1440&&Number.isInteger(height)&&height>=240&&height<=1200,'Choose a viewport between 240×240 and 1440×1200.');
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce'});
    try{
      const entry=spec.entry??'index.html';
      filePath(entry);
      const result=await page.goto(base+'/'+entry.split('/').map(encodeURIComponent).join('/'),{timeout:5000});
      assert.ok(result?.ok(),'The HTML entry could not be opened.');
      const steps=spec.steps??[];
      assert.ok(Array.isArray(steps)&&steps.length<=25,'Choose up to 25 browser test steps.');
      for(const step of steps){
        assert.ok(typeof step?.selector==='string'&&step.selector.length<=250,'Provide a selector for each browser step.');
        const element=page.locator(step.selector);
        if(step.action==='click')await element.click({timeout:2500});
        else if(step.action==='fill')await element.fill(String(step.value??''),{timeout:2500});
        else if(step.action==='visible')await element.waitFor({state:'visible',timeout:2500});
        else if(step.action==='text')assert.ok((await element.innerText({timeout:2500})).includes(String(step.value??'')),'Expected text is missing from '+step.selector+'.');
        else throw Error('Supported browser steps are click, fill, visible, and text.');
      }
      if(path.endsWith('.visual.json')){
        assert.ok(typeof spec.baseline==='string'&&spec.baseline.endsWith('.png'),'Select a checked-in PNG baseline.');
        const baseline=await readFile(filePath(spec.baseline)).catch(()=>{throw Error('The visual regression baseline is missing.');});
        const tolerance=spec.tolerance??0;
        assert.ok(typeof tolerance==='number'&&tolerance>=0&&tolerance<=.1,'Pixel tolerance must be between zero and 0.1.');
        const screenshot=await page.screenshot({animations:'disabled',timeout:5000});
        comparePng(screenshot,baseline,tolerance);
      }else assert.ok(steps.length,'Add at least one browser assertion or interaction.');
    }finally{await page.close();}
  });
}
