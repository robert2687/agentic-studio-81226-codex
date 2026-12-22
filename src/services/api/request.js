export async function request(path,{method='GET',body,signal}={}){
  const response=await fetch('/api/'+path,{method,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),
    ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Object.assign(Error(result?.error??'Studio request failed ('+response.status+').'),{status:response.status});
  if(result===null)throw Error('Studio returned an unreadable response.');
  return result;
}
