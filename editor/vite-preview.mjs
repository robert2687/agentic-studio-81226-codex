import {preparePreview} from './preview-input.mjs';
import {sourceDigest} from './approvals.mjs';
import {workerCall} from '../quality/worker-client.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { docker, requirements } from '../quality/docker.mjs';
import { editableName } from './validation.mjs';
import { sanitize } from '../quality/diagnostics.mjs';

const types={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',woff:'font/woff',woff2:'font/woff2'};
const artifact=/^(?:[\w.-]+\/)*[\w.-]+$/;
const exportBuild=`
const fs=require('node:fs');
const root=['dist','build','out','_site','.output/public'].find(path=>fs.existsSync(path+'/index.html'));
if(!root)throw Error('No static index.html in dist, build, out, _site or .output/public. Server apps require a separate runtime.');
const out={};
let bytes=0;
function collect(dir){
  for(const entry of fs.readdirSync(root+'/'+dir,{withFileTypes:true})){
    const name=dir+entry.name;
    if(entry.isDirectory())collect(name+'/');
    else if(entry.isFile()&&/\\.(?:html|m?js|css|png|jpe?g|webp|gif|woff2?)$/.test(name)){
      bytes+=fs.statSync(root+'/'+name).size;
      if(bytes>1200000||Object.keys(out).length>=200)throw Error('Built preview exceeds 1.2 MB or 200 files.');
      out[name]=fs.readFileSync(root+'/'+name).toString('base64');
    }
  }
}
collect('');
console.log('STUDIO_PREVIEW_ARTIFACTS '+JSON.stringify(out));
`;
const buildCommand=(tailwind,custom)=>[
  'cp -R /source/. /work/',
  'cp -R /dependencies/node_modules /work/node_modules',
  ...(tailwind?["node node_modules/tailwindcss/lib/cli.js -i studio-preview.css -o studio-preview.css --content './index.html,./*.tsx,./components/**/*.tsx,./src/**/*.{js,ts,jsx,tsx}' --minify 1>&2"]:[]),
  custom?'PUBLIC_URL=. npm run build --ignore-scripts 1>&2':'node node_modules/vite/bin/vite.js build --base ./ 1>&2',
  'node -e "$STUDIO_EXPORT"'
].join(' && ');

export function createVitePreview(sourceControl,socket){
  const active=new Set(),artifacts=new Map();
  const capture=project=>sourceControl.captureTestSource(project,path=>(editableName(path)||/\.(?:png|jpe?g|webp|gif|woff2?)$/i.test(path))&&!/(^|\/)(?:node_modules|dist|\.jules|\.github)\//i.test(path)&&
        !/(^|\/)\.env(?:\.|$)/i.test(path));
  const latest=new Map();
  async function cached(project,target){
    const entry=latest.get(project);
    if(entry&&entry.target===target&&artifacts.has(entry.token)&&entry.digest===sourceDigest((await capture(project)).files))return entry.url;
    return null;
  }
  async function build(project,signal,expected,target){
    if(active.size>=2||active.has(project))throw Error('Wait for a running preview build to finish.');
    active.add(project);
    let temp,host;
    const token=randomUUID();
    const prefix='studio-vite-'+token;
    try{
      const snapshot=await capture(project);
      if(expected&&sourceDigest(snapshot.files)!==expected)throw Error('Build source changed since approval.');
      function publish(files,logs){
        const url='/api/editor/vite-preview/'+token+'/index.html';
        latest.delete(project);
        latest.set(project,{token,target,digest:sourceDigest(snapshot.files),url});
        artifacts.set(token,files);
        if(artifacts.size>8)artifacts.delete(artifacts.keys().next().value);
        if(latest.size>8)latest.delete(latest.keys().next().value);
        return {url,logs};
      }
      if(socket){
        const {assets,logs}=await workerCall(socket,'vite',{files:snapshot.files,signal,target});
        const files=new Map();
        for(const [name,value] of assets){
          const ext=name.split('.').at(-1);
          if(!artifact.test(name)||!Object.hasOwn(types,ext))throw Error('Invalid preview asset.');
          files.set(name,{body:Buffer.from(value,'base64'),type:types[ext]});
        }
        if(!files.has('index.html'))throw Error('Missing preview entry.');
        return publish(files,logs);
      }
      const {files:inputs,manifest,lock,logs,tailwind,custom}=preparePreview(snapshot.files,target);
      const config=JSON.parse(manifest),locked=lock&&JSON.parse(lock);
      if(lock){
        if(config.workspaces||![2,3].includes(locked.lockfileVersion)||!locked.packages||
          Object.entries(locked.packages).some(([path,item])=>path&&(!item||item.link||item.resolved&&!/^https:\/\/registry\.npmjs\.org\//.test(item.resolved)||
            item.resolved&&!/^sha(?:256|384|512)-[a-z0-9+/=]+$/i.test(item.integrity??'')))){
          throw Error('Preview requires a standalone npm lockfile with integrity-pinned npm registry packages.');
        }
        if(Object.values({...config.dependencies,...config.devDependencies,...config.optionalDependencies}).some(value=>
          typeof value!=='string'||/^(?:git|file:|link:|workspace:|https?:|ssh:)|[\\/#]/i.test(value)&&!/^npm:@?[\w.-]+(?:\/[\w.-]+)?@[~^\w.* -]+$/.test(value)))
          throw Error('Preview dependencies must use npm registry versions.');
      }
      const runtime=await requirements('node:22-bookworm-slim');
      host=runtime.host;
      const {imageId}=runtime;
      temp=await mkdtemp(join(tmpdir(),'studio-vite-'));
      const source=join(temp,'source'),install=join(temp,'install');
      await mkdir(source);await mkdir(install);
      for(const [path,contents] of inputs){
        const target=join(source,path);
        await mkdir(dirname(target),{recursive:true});
        if(path==='src/services/agentService.ts'){
          const original='const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY as string });';
          const code=contents.toString('utf8');
          if(code.includes(original)&&code.includes("from '@google/genai'")){
            const deferred="function getAI() { const key = process.env.GEMINI_API_KEY; if (!key) throw new Error('Gemini is unavailable in this isolated preview.'); return new GoogleGenAI({ apiKey: key }); }";
            await writeFile(target,code.replace(original,deferred).replace(/\bai\.(models|chats)\b/g,'getAI().$1'));
            continue;
          }
        }
        await writeFile(target,contents);
      }
      // Always create the dependency directory, including for zero-dependency builds.
      await writeFile(join(install,'package.json'),manifest);
      if(lock)await writeFile(join(install,'package-lock.json'),lock);

      const volume=prefix+'-deps';
      const opts=['--rm','--cpus','2','--memory','2g','--pids-limit','180','--cap-drop','ALL','--security-opt','no-new-privileges','--read-only',
        '--tmpfs','/tmp:rw,size=256m','-e','HOME=/tmp','-e','npm_config_cache=/tmp/npm'];
      async function run(args,timeout,stage){
        const result=await docker(args,{host,timeout,signal});
        const output=sanitize(result.stderr||(stage==='Install dependencies'?result.stdout:''),4000);
        if(output)logs.push(stage+' · '+output);
        if(result.code!==0)throw Error(stage+': '+(output||sanitize(result.stdout,3000)||'Docker command failed.'));
        return result.stdout;
      }
      await run(['volume','create',volume],8000,'Prepare build');
      await run(['run',...opts,'--name',prefix+'-install','--mount','type=bind,src='+install+',dst=/manifest,readonly',
        '--mount','type=volume,src='+volume+',dst=/dependencies','-w','/dependencies',imageId,
        'sh','-c','cp /manifest/* . && mkdir -p node_modules && npm '+(lock?'ci':'install')+' --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org'],165_000,'Install dependencies');
      const output=await run(['run',...opts,'--network','none','--name',prefix+'-build','--tmpfs','/work:rw,exec,size=768m',
        '--mount','type=bind,src='+source+',dst=/source,readonly','--mount','type=volume,src='+volume+',dst=/dependencies,readonly',
        '-e','STUDIO_EXPORT='+exportBuild,'-w','/work',imageId,'sh','-c',buildCommand(tailwind,custom)],90_000,'Build preview');
      const marker=output.split('\n').at(-2);
      if(!marker?.startsWith('STUDIO_PREVIEW_ARTIFACTS '))throw Error('The build did not return preview assets.');
      const response=JSON.parse(marker.slice('STUDIO_PREVIEW_ARTIFACTS '.length));
      const files=new Map();
      for(const [name,value] of Object.entries(response)){
        const extension=name.split('.').at(-1);
        if(!artifact.test(name)||name.split('/').some(part=>['.','..'].includes(part))||!Object.hasOwn(types,extension)||
          typeof value!=='string'||(extension==='html'&&name!=='index.html'))continue;
        files.set(name,{body:Buffer.from(value,'base64'),type:types[extension]});
      }
      if(!files.has('index.html'))throw Error('The build did not produce dist/index.html.');
      return publish(files,logs);
    }finally{
      if(host){
        await docker(['rm','-f',prefix+'-install',prefix+'-build'],{host}).catch(()=>{});
        await docker(['volume','rm',prefix+'-deps'],{host}).catch(()=>{});
      }
      if(temp)await rm(temp,{recursive:true,force:true});
      active.delete(project);
    }
  }
  return {build,cached,capture,exportAssets:url=>Array.from(artifacts.get(url.split('/').at(-2)),([name,file])=>[name,file.body.toString('base64')]),isBuilding:project=>active.has(project),asset:(token,path)=>artifacts.get(token)?.get(path)};
}
