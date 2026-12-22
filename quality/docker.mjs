import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { sanitize } from './diagnostics.mjs';
import { browserTest } from './discovery.mjs';
import { filePath } from '../source-control/git.mjs';

const reporter=fileURLToPath(new URL('./reporter.mjs',import.meta.url));
const defaultImage='node:22-bookworm-slim';
const defaultBrowserImage='agentic-studio-qa-browser:local';
const browserHarness=fileURLToPath(new URL('./browser.mjs',import.meta.url));
const limit=2_000_000;
const env=()=>({PATH:process.env.PATH,HOME:process.env.HOME,LC_ALL:'C'});

export function docker(args,{timeout=8000,signal,host}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return;}
    const child=spawn('docker',args,{env:{...env(),...(host?{DOCKER_HOST:host}:{})},stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='',failure;
    const abort=()=>{failure=signal.reason;child.kill('SIGKILL');};
    signal?.addEventListener('abort',abort,{once:true});
    const clock=setTimeout(()=>{failure=Error('The test sandbox timed out.');child.kill('SIGKILL');},timeout);
    const stop=()=>{clearTimeout(clock);signal?.removeEventListener('abort',abort);};
    const collect=(stream,chunk)=>{
      if(stream==='stdout')stdout+=chunk;
      else stderr+=chunk;
      if(Buffer.byteLength(stdout)+Buffer.byteLength(stderr)>limit){
        failure=Error('The test sandbox exceeded its log limit.');
        child.kill('SIGKILL');
      }
    };
    child.stdout.on('data',chunk=>collect('stdout',chunk));
    child.stderr.on('data',chunk=>collect('stderr',chunk));
    child.on('error',()=>{stop();reject(Error('Docker CLI is unavailable.'));});
    child.on('close',code=>{stop();if(failure)reject(failure);else resolve({code,stdout,stderr});});
  });
}

export async function requirements(image){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._/@:-]{0,180}$/.test(image))throw Error('The configured test image reference is invalid.');
  const context=await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  const host=context.stdout.trim();
  if(context.code!==0||!/^unix:\/\/\/[^\r\n]+$/.test(host))throw Error('Use a local Docker context with a Unix socket.');
  const result=await docker(['image','inspect','--format','{{json .}}',image],{host});
  if(result.code!==0)throw Error('Docker must be running with the test image available locally: '+image+'.');
  const data=JSON.parse(result.stdout);
  if(!/^sha256:[a-f0-9]{64}$/.test(data.Id)||Object.keys(data.Config?.Volumes??{}).length)throw Error('The configured test image must have no automatic volumes.');
  return {host,imageId:data.Id};
}
export function parseReport(stdout,stderr,code){
  const result={summary:null,coverage:null,cases:[],logs:[]};
  const logs=value=>{
    const clean=sanitize(value,4000);
    if(clean&&result.logs.length<150)result.logs.push(clean);
  };
  logs(stderr);
  for(const line of stdout.split('\n')){
    if(!line)continue;
    let item;
    try{item=JSON.parse(line);}catch{logs(line);continue;}
    const data=item?.data;
    if(!data)continue;
    if(item.kind==='log')logs(data.message);
    if(item.kind==='case'&&result.cases.length<250)result.cases.push({
      name:sanitize(data.name,200),file:sanitize(data.file,300),line:Number.isSafeInteger(data.line)?data.line:null,
      passed:data.passed===true,skipped:data.skip===true,duration:Number.isFinite(data.duration)?data.duration:null,
      error:sanitize(data.error,1400),stack:sanitize(data.stack,3000)
    });
    if(item.kind==='summary'&&['tests','passed','failed','skipped','todo','cancelled'].every(key=>Number.isSafeInteger(data.counts?.[key])&&data.counts[key]>=0)){
      const item=data.counts;
      result.summary={total:item.tests,passed:item.passed,failed:item.failed,skipped:item.skipped+item.todo,cancelled:item.cancelled,
        duration:Number.isFinite(data.duration)?data.duration:null};
    }
    if(item.kind==='coverage'&&['lines','branches','functions'].every(key=>Number.isFinite(data[key])&&data[key]>=0&&data[key]<=100)){
      result.coverage={lines:data.lines,branches:data.branches,functions:data.functions};
    }
  }
  if(!result.summary){
    result.error='The isolated runner exited without a complete test report (exit '+code+').';
  }else if(code!==0&&!result.summary.failed&&!result.summary.cancelled){
    result.error='The isolated runner reported an unsuccessful exit ('+code+').';
  }
  return result;
}

export function dockerRunner({image=process.env.STUDIO_TEST_IMAGE??defaultImage,browserImage=process.env.STUDIO_BROWSER_TEST_IMAGE??defaultBrowserImage}={}){
  async function status({browser=false}={}){
    const selected=browser?browserImage:image;
    try{await requirements(selected);return {available:true,image:selected};}
    catch(error){return {available:false,reason:sanitize(error.message,400)};}
  }
  async function lane({files,tests,coverage,signal,containerId,browser}){
      const {host,imageId}=await requirements(browser?browserImage:image);
      signal?.throwIfAborted();
      if(!/^[0-9a-f-]{36}$/.test(containerId))throw Error('Invalid test execution ID.');
      const temporary=await mkdtemp(join(tmpdir(),'studio-test-'));
      const directory=await realpath(temporary);
      const workspace=join(directory,'source'),tools=join(directory,'tools');
      const name='studio-test-'+containerId+(browser?'-browser':'');
      try{
        await mkdir(workspace,{mode:0o755});
        await mkdir(tools,{mode:0o755});
        await chmod(directory,0o755);
        for(const [path,value] of files){
          filePath(path);
          const target=join(workspace,path);
          await mkdir(dirname(target),{recursive:true,mode:0o755});
          await writeFile(target,value,{mode:0o644});
        }
        await copyFile(reporter,join(tools,'reporter.mjs'));
        if(browser){
          await copyFile(browserHarness,join(tools,'browser.mjs'));
          await writeFile(join(tools,'browser-specs.json'),JSON.stringify(tests),{mode:0o644});
        }
        signal?.throwIfAborted();
        const layout=[
          '--name',name,'--label','agentic-studio.qa=true','--pull=never','--network=none','--read-only',
          ...(browser?['--memory=768m','--memory-swap=768m','--shm-size=128m']:['--memory=512m','--memory-swap=512m']),
          '--cpus=1','--pids-limit=96','--cap-drop=ALL',
          '--security-opt=no-new-privileges','--user=65534:65534','--no-healthcheck','--log-driver=none',
          '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=64m','--env','HOME=/tmp','--env','NODE_OPTIONS=',
          '--workdir','/workspace','--mount','type=bind,source='+workspace+',target=/workspace,readonly',
          '--mount','type=bind,source='+tools+',target=/qa,readonly','--entrypoint','node'
        ];
        // Let container creation settle before handling cancellation so cleanup
        // cannot race an outstanding daemon request to create the container.
        const created=await docker(['create',...layout,imageId,'--test','--test-concurrency=1','--test-timeout=15000',
          '--test-reporter=/qa/reporter.mjs',...(coverage&&!browser?['--experimental-test-coverage']:[]),
          ...(browser?['/qa/browser.mjs']:tests.map(path=>'/workspace/'+filePath(path)))],{host,timeout:15000});
        if(created.code!==0)throw Error('Could not create an isolated test sandbox. '+sanitize(created.stderr,400));
        signal?.throwIfAborted();
        const output=await docker(['start','-a',name],{host,signal,timeout:90_000});
        return parseReport(output.stdout,output.stderr,output.code);
      }finally{
        await docker(['rm','-f','-v',name],{host}).catch(()=>{});
        await rm(directory,{force:true,recursive:true});
      }
  }
  return {
    image,browserImage,status,
    async cleanup(containerId){
      if(!/^[0-9a-f-]{36}$/.test(containerId))return;
      const {host}=await requirements(image).catch(()=>requirements(browserImage));
      await docker(['rm','-f','-v','studio-test-'+containerId,'studio-test-'+containerId+'-browser'],{host});
    },
    async run({files,tests,coverage,signal,containerId=randomUUID()}){
      const suites=[[false,tests.filter(path=>!browserTest(path))],[true,tests.filter(browserTest)]].filter(([,paths])=>paths.length);
      const reports=[];
      for(const [browser,paths] of suites)reports.push(await lane({files,tests:paths,coverage,signal,containerId,browser}));
      if(reports.length===1)return reports[0];
      const summaries=reports.map(item=>item.summary).filter(Boolean);
      const summary=Object.fromEntries(['total','passed','failed','skipped','cancelled','duration'].map(key=>[key,summaries.reduce((count,row)=>count+(row[key]??0),0)]));
      return {summary:summaries.length?summary:null,coverage:reports.find(item=>item.coverage)?.coverage??null,
        cases:reports.flatMap(item=>item.cases),logs:reports.flatMap(item=>item.logs),
        error:reports.filter(item=>item.error).map(item=>item.error).join(' · ')||undefined};
    }
  };
}
