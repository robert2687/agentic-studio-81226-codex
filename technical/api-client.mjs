import http from 'node:http';
import https from 'node:https';
import { hostName, loopback, resolveHost } from './network.mjs';

export const methods=['GET','POST','PUT','PATCH','DELETE'];
function address(value){
  let target;
  try{target=new URL(value);}catch{throw Error('Enter an absolute HTTP or HTTPS API URL.');}
  hostName(target.hostname);
  if(target.username||target.password||target.hash||target.protocol!=='https:'&&!(target.protocol==='http:'&&loopback(target.hostname))){
    throw Error('Use HTTPS for public APIs or HTTP on explicit localhost. URL credentials and fragments are unsupported.');
  }
  return target;
}
export function authProfile(body){
  const target=address(body.origin);
  if(target.pathname!=='/'||target.search)throw Error('Enter an origin such as https://api.example.com.');
  if(!['bearer','basic','api-key'].includes(body.type))throw Error('Choose a supported credential type.');
  const header=body.type==='api-key'?cleanHeader(body.header).toLowerCase():'authorization';
  if(header!=='authorization'&&reserved(header))throw Error('Choose a valid header for this API key.');
  const username=body.type==='basic'?String(body.username??''):'';
  if(username.length>100||username.includes(':')||/[\x00-\x1f\x7f]/.test(username))throw Error('Enter a valid Basic authentication username.');
  return {name:label(body.name),origin:target.origin,type:body.type,header,username};
}
export function label(value){
  if(typeof value!=='string'||!value.trim()||value.length>90||/[\x00-\x1f\x7f]/.test(value))throw Error('Enter a name between 1 and 90 characters.');
  return value.trim();
}
function cleanHeader(value){
  if(typeof value!=='string'||value.length>80||!value)throw Error('Enter a valid header name.');
  try{http.validateHeaderName(value);}catch{throw Error('Enter a valid header name.');}
  return value;
}
const reserved=name=>/^(?:host|content-length|transfer-encoding|connection|upgrade|expect|cookie|set-cookie|forwarded|x-forwarded-.*|proxy-.*|sec-.*|origin|referer|te|trailer)$/i.test(name);
const authHeader=name=>/^(?:authorization|x-api-key|api-key)$/i.test(name);
function entries(value,title){
  if(value===undefined)return [];
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>40)throw Error('Enter '+title+' as a JSON object with up to 40 entries.');
  if(Object.values(value).some(item=>typeof item!=='string'||item.length>5000))throw Error(title+' values must be strings.');
  return Object.entries(value);
}
export function variables(body){
  return {name:label(body.name),values:Object.fromEntries(entries(body.values,'Environment variables').map(([key,value])=>{
    if(!/^[A-Za-z_][A-Za-z0-9_]{0,49}$/.test(key)||/(?:secret|token|key|password|credential)/i.test(key)){
      throw Error('Use named non-secret variables. Store credentials in an authentication profile.');
    }
    return [key,value];
  }))};
}
function expand(value,vars){
  return value.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g,(_,name)=>{
    if(!Object.hasOwn(vars,name))throw Error('Unknown environment variable: '+name);
    return vars[name];
  });
}
function replaceSecret(text,secrets){
  const items=secrets.filter(Boolean).flatMap(secret=>[secret,JSON.stringify(secret).slice(1,-1),encodeURIComponent(secret)]);
  return items.reduce((value,secret)=>value.split(secret).join('[redacted]'),text);
}
export async function sendApi(store,data,{studioPort}={}){
  if(!methods.includes(data.method))throw Error('Choose a supported HTTP method.');
  if(data.confirm!==true)throw Error('Review the outbound request and confirm sending it.');
  const environment=data.environment?store.profile('environment',data.environment).values:{};
  if(typeof data.url!=='string'||data.url.length>4000)throw Error('Enter a valid API URL.');
  const target=address(expand(data.url,environment));
  const port=Number(target.port||(target.protocol==='https:'?443:80));
  if(loopback(target.hostname)&&(port===Number(studioPort)||[2375,2376,6443,10250].includes(port)))throw Error('Choose a project API endpoint.');
  const resolved=await resolveHost(target.hostname);
  for(const [name,value] of entries(data.query,'Query parameters'))target.searchParams.append(name,expand(value,environment));
  const credential=data.authentication?store.connection('authentication',data.authentication):null;
  const headers=Object.create(null);
  for(const [name,value] of entries(data.headers,'Headers')){
    const key=cleanHeader(name).toLowerCase();
    if(reserved(key)||authHeader(key)||key===credential?.profile.header)throw Error('Use an authentication profile for authorization and omit reserved headers.');
    const expanded=expand(value,environment);
    try{http.validateHeaderValue(key,expanded);}catch{throw Error('Enter a valid header value for '+key+'.');}
    headers[key]=expanded;
  }
  const secrets=[];
  if(credential){
    const {profile,secret}=credential;
    if(target.origin!==profile.origin)throw Error('This authentication profile belongs to a different API origin.');
    if(!secret)throw Error('Set a credential for this authentication profile before sending.');
    const value=profile.type==='basic'?'Basic '+Buffer.from(profile.username+':'+secret).toString('base64'):profile.type==='bearer'?'Bearer '+secret:secret;
    headers[profile.header]=value;
    secrets.push(value,secret,...(profile.type==='basic'?[value.slice(6)]:[]));
  }
  let body;
  if(data.body!=null&&data.body!==''){
    if(typeof data.body!=='string'||data.body.length>400_000||data.method==='GET')throw Error('Use a smaller body with a request method that supports it.');
    body=expand(data.body,environment);
    if(Buffer.byteLength(body)>400_000)throw Error('The request body exceeds 400 KB.');
    if(data.json===true){
      try{body=JSON.stringify(JSON.parse(body));}catch{throw Error('The request body is not valid JSON.');}
      headers['content-type']='application/json';
    }
    headers['content-length']=String(Buffer.byteLength(body));
  }
  const started=Date.now();
  const outcome=await new Promise((resolve,reject)=>{
    const transport=target.protocol==='https:'?https:http;
    const request=transport.request(target,{method:data.method,headers,agent:false,family:4,signal:AbortSignal.timeout(10_000),
      lookup:(_hostname,options,done)=>options.all?done(null,[{address:resolved,family:4}]):done(null,resolved,4)},response=>{
      const chunks=[];
      let bytes=0;
      response.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>1_000_000){reject(Error('The API response exceeded 1 MB.'));response.destroy();}
        else chunks.push(chunk);
      });
      response.on('error',()=>reject(Error('The API response could not be read.')));
      response.on('end',()=>{
        const visible=Object.fromEntries(Object.entries(response.headers)
          .filter(([name])=>!reserved(name)&&!authHeader(name)&&name!=='location')
          .map(([name,value])=>[name,replaceSecret(String(value),secrets)]));
        resolve({status:response.statusCode,headers:visible,body:replaceSecret(Buffer.concat(chunks).toString('utf8'),secrets),
          bytes,duration:Date.now()-started,redirect:response.statusCode>=300&&response.statusCode<400});
      });
    });
    request.on('error',()=>reject(Error('The API request failed or timed out. Check the URL and availability.')));
    request.end(body);
  });
  store.record('api',{method:data.method,origin:target.origin,status:outcome.status,duration:outcome.duration,bytes:outcome.bytes});
  return outcome;
}
