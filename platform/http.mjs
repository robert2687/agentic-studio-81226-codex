import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';

export class HttpProblem extends Error {
  constructor(status,code,message){
    super(message);
    this.status=status;
    this.code=code;
  }
}

// Existing clients consume the error string. Typed failures add a stable code.
export function problem(error){
  if(error instanceof HttpProblem)return {status:error.status,value:{error:error.message,code:error.code}};
  if(typeof error?.code==='string'&&/^(?:ERR_SQLITE|EACCES|EPERM|ENOENT|ENOTDIR|ENOSPC|EIO|EROFS|EMFILE|ENFILE)/.test(error.code)){
    return {status:500,value:{error:'Studio could not access its local data.',code:'storage_error'}};
  }
  if(!(error instanceof Error)||error instanceof TypeError||error instanceof ReferenceError){
    return {status:500,value:{error:'Studio could not complete the request.',code:'internal_error'}};
  }
  const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:400;
  return {status,value:{error:error.message}};
}

export function requireSession(request,authorized,message){
  if(!authorized(request))throw new HttpProblem(401,'session_required',message);
}

// Node supplies the peer address independently of Host and forwarding headers.
export function isLoopback(address){
  return address==='::1'||(typeof address==='string'&&isIP(address)!==0&&/^(?:::ffff:)?127\./.test(address));
}

export function requireRemoteSession(request,path,authorized){
  if(!request.studioHttps&&isLoopback(request.socket?.remoteAddress))return;
  if(!process.env.STUDIO_SETTINGS_PASSWORD?.trim())
    throw new HttpProblem(403,'remote_disabled','Remote access requires a Studio password.');
  if(request.method==='POST'&&path==='/api/settings/session')return;
  // Serve the login UI without exposing configuration or workspace data.
  if(request.method==='GET'&&!path.startsWith('/api/'))return;
  requireSession(request,authorized,'Sign in to access Studio.');
}

export function localRequestProblem(request,hostedDomain=null){
  const host=request.headers.host??'';
  if(hostedDomain&&host===hostedDomain){
    // Prisma terminates TLS directly. Only the exact configured deployment
    // may use Studio password authentication without Cloudflare Access.
    const prisma=/^[a-z0-9-]+\.[a-z0-9-]+\.prisma\.build$/.test(hostedDomain);
    if(request.headers['x-forwarded-proto']!=='https')
      return new HttpProblem(403,'access_required','Use the configured Studio HTTPS endpoint.');
    if(!prisma&&!request.headers['cf-access-jwt-assertion'])
      return new HttpProblem(403,'access_required','Use the protected Cloudflare HTTPS endpoint.');
    if(request.method!=='GET'&&(request.headers.origin!=='https://'+host||request.headers['sec-fetch-site']==='cross-site'))
      return new HttpProblem(403,'cross_origin_mutation','Use the configured Studio origin.');
    request.studioHttps=true;
    return;
  }
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)){
    return new HttpProblem(403,'invalid_host','Use the local studio URL.');
  }
  if(request.method!=='GET'&&(request.headers.origin&&request.headers.origin!=='http://'+host||request.headers['sec-fetch-site']==='cross-site')){
    return new HttpProblem(403,'cross_origin_mutation','Open the local studio to modify runs.');
  }
}

export function beginRequest(response){
  const id=randomUUID();
  response.setHeader('X-Request-Id',id);
  return id;
}

export async function readJsonObject(request,{limit=17_000_000}={}){
  const chunks=[];
  let size=0;
  // Do not tear down the request stream before the caller can send a 413.
  for await(const chunk of request.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>limit)throw new HttpProblem(413,'body_too_large','Request is too large.');
    chunks.push(chunk);
  }
  let value;
  try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  catch{throw new HttpProblem(400,'invalid_json','Send a valid JSON request body.');}
  if(!value||typeof value!=='object'||Array.isArray(value)){
    throw new HttpProblem(400,'invalid_body','Send a JSON object.');
  }
  return value;
}

export function send(res,status,value,type='application/json',headers={}){
  res.writeHead(status,{'Content-Type':type+(type.startsWith('application/zip')?'':'; charset=utf-8'),
    'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers});
  res.end(type==='application/json'?JSON.stringify(value):value);
}

export function sendProblem(response,error){
  const failure=problem(error);
  return send(response,failure.status,failure.value);
}
