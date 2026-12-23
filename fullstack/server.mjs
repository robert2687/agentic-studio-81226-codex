import {createHash,timingSafeEqual} from 'node:crypto';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createStore, InputError, recordsEndpoint } from './data.mjs';

const schema = JSON.parse(await readFile(new URL('schema.json',import.meta.url),'utf8'));
const database = process.env.APP_DATABASE ?? fileURLToPath(new URL('app.sqlite',import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const digest=value=>createHash('sha256').update(value).digest();
const expected=process.env.APP_PASSWORD?digest('Basic '+Buffer.from('studio:'+process.env.APP_PASSWORD).toString('base64')):null;
const store = createStore(schema,database);
const assets = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js', ['app.js','text/javascript']],
  ['/style.css', ['style.css','text/css']]
]);
const policy = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume();
    throw new InputError('Send a JSON request body.');
  }
  let size=0;
  const chunks=[];
  for await (const chunk of request.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    if (size>32768) {
      request.resume();
      throw new InputError('The record is too large.');
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new InputError('Enter valid JSON.'); }
}

const server = http.createServer(async (request,response) => {
  const host=request.headers.host ?? '';
  const reply=(status,type,body)=> {
    response.writeHead(status,{
      'Content-Type':type+'; charset=utf-8',
      'Content-Security-Policy':policy,
      'X-Content-Type-Options':'nosniff',
      'Cache-Control':'no-store'
    });
    response.end(body);
  };
  const json=(status,body)=>reply(status,'application/json',JSON.stringify(body));
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host)) return json(403,{error:'Use the local app address.'});
  if (!['GET','HEAD'].includes(request.method) && ((request.headers.origin && request.headers.origin!=='http://'+host) ||
      request.headers['sec-fetch-site']==='cross-site')) return json(403,{error:'Open the local app to update records.'});
  if(expected&&!timingSafeEqual(expected,digest(request.headers.authorization??''))){
    response.setHeader('WWW-Authenticate','Basic realm="Local application", charset="UTF-8"');
    return json(401,{error:'Sign in to continue.'});
  }
  try {
    const path=new URL(request.url,'http://localhost').pathname;
    const asset=assets.get(path);
    if (request.method==='GET' && asset) return reply(200,asset[1],await readFile(new URL(asset[0],import.meta.url)));
    if (path.startsWith('/api/records/')) {
      const [status, body]=await recordsEndpoint({schema,store,method:request.method,path,readBody:()=>readBody(request)});
      return json(status,body);
    }
    return json(404,{error:'Page not found.'});
  } catch (error) {
    console.error('Record request failed');
    if (!response.headersSent) json(500,{error:'The app could not complete this request.'});
  }
});
server.on('close',()=>store.close());
server.listen(port,'127.0.0.1',()=>console.log('App running at http://127.0.0.1:'+server.address().port));
