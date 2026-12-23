import assert from 'node:assert/strict';
const base=process.env.QA_BASE;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
let cookie='';
async function api(path,body,status=200){
  const res=await fetch(base+path,{headers:{cookie,'content-type':'application/json'},method:body?'POST':'GET',body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,status,path+' '+res.status);
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
  return res.headers.get('content-type').includes('json')?res.json():res.text();
}
assert.match(await api('/'),/Build an app/);
assert.ok((await api('/api/ready')).ready);
await api('/api/runs',undefined,401);
await api('/api/settings/session',{password:process.env.STUDIO_SETTINGS_PASSWORD});
if(process.argv[2]==='reopen'){
  const list=await api('/api/editor/projects');
  assert.equal(list.length,1);
  const info=await api('/api/editor/projects/'+list[0].id+'/file?path=index.html');
  assert.match(info.contents,/Calculate/);
  console.log('Reopened saved calculator');
}else{
  const {id}=await api('/api/runs',{brief:'Build a calculator',buildType:'prototype',mode:'fast',route:'local'},202);
  await api('/api/runs',{brief:'This run should be refused',mode:'fast',route:'local'},429);
  for(let i=0;i<80;i++){
    if((await api('/api/runs/'+id)).status!=='running')break;
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  assert.match(await api('/api/runs/'+id+'/preview'),/Calculate/);
  await api('/api/editor/run/'+id,{});
  console.log('Generated, previewed, saved calculator');
}
