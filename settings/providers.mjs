import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';

export const providerTypes = {
  openai:{label:'OpenAI',base:'https://api.openai.com/v1',host:'api.openai.com'},
  anthropic:{label:'Anthropic Claude',base:'https://api.anthropic.com/v1',host:'api.anthropic.com'},
  gemini:{label:'Google Gemini',base:'https://generativelanguage.googleapis.com/v1beta',host:'generativelanguage.googleapis.com'},
  azure:{label:'Azure OpenAI',base:'',azure:true},
  openrouter:{label:'OpenRouter',base:'https://openrouter.ai/api/v1',host:'openrouter.ai'},
  nvidia:{label:'NVIDIA API Catalog',base:'https://integrate.api.nvidia.com/v1',host:'integrate.api.nvidia.com'},
  ollama:{label:'Ollama',base:'http://127.0.0.1:11434',local:true},
  'local-compatible':{label:'Local OpenAI-compatible',base:'http://127.0.0.1:1234/v1',local:true},
  custom:{label:'Custom OpenAI-compatible',base:''}
};

export const modelTypes=['chat','code','reasoning','vision','embeddings','multimodal'];
export const capabilities=['tools','json','streaming','images','functions','sampling','penalties','seed','legacyTokens'];
export const agentRoles={planning:'Planning Agent',coding:'Coding Agent',research:'Research Agent',design:'UI Design Agent',review:'Review Agent',testing:'Testing Agent',deployment:'Deployment Agent'};

const loopback = hostname => hostname==='localhost' || hostname==='127.0.0.1';
export function endpoint(type,value) {
  let url;
  try { url=new URL(value); } catch { throw Error('Enter a valid API endpoint URL.'); }
  const definition=providerTypes[type];
  if (!definition || url.username || url.password || url.search || url.hash) throw Error('Endpoint URLs cannot contain credentials, query parameters, or fragments.');
  if (definition.local) {
    if (!loopback(url.hostname) || !['https:','http:'].includes(url.protocol)) throw Error('Local runtimes must use localhost or 127.0.0.1.');
  } else {
    if (url.protocol!=='https:' || loopback(url.hostname)) throw Error('Cloud API endpoints must use public HTTPS.');
    if (definition.host && url.hostname!==definition.host) throw Error('Use the official host for this provider type.');
    if (definition.azure && !/^[a-z0-9-]+\.(?:openai\.azure\.com|services\.ai\.azure\.com)$/i.test(url.hostname)) throw Error('Enter an Azure OpenAI resource URL.');
  }
  return url.href.replace(/\/+$/,'');
}

function publicIPv4(address) {
  const [a,b,c]=address.split('.').map(Number);
  return Boolean(a) && ![10,127].includes(a) && a<224 &&
    !(a===100 && b>=64 && b<=127) && !(a===169 && b===254) && !(a===172 && b>=16 && b<=31) &&
    !(a===192 && (b===168 || b===0 || b===88)) && !(a===198 && [18,19,51].includes(b)) &&
    !(a===203 && b===0 && c===113);
}

export class ProviderError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
const httpErrors={
  400:['invalid','The provider rejected the request. Check the endpoint, model, parameters, and context window.'],
  401:['auth','Authentication failed. Replace the saved credential and check provider permissions.'],
  403:['auth','Access denied. Check the credential, organization, or project permissions.'],
  404:['missing','Endpoint or model not found. Check the base URL and exact model identifier.'],
  408:['timeout','The provider timed out.'],
  429:['limited','The provider rate limit or usage quota was reached.'],
  413:['invalid','The request exceeded the provider context or payload limit.']
};

export async function exchange(url, type, {headers={},body,signal,timeout=30000,query,onDelta}={}) {
  const target=new URL(endpoint(type,url));
  if(query) target.search=query;
  const stop=AbortSignal.any([signal ?? new AbortController().signal,AbortSignal.timeout(timeout)]);
  try {
    const local=providerTypes[type].local;
    const {address} = local ? {address:'127.0.0.1'} : await lookup(target.hostname,{family:4});
    if (!local && !publicIPv4(address)) throw new ProviderError('invalid','Cloud endpoints must resolve to a public address.');
    stop.throwIfAborted();
    const result=await new Promise((resolve,reject)=>{
      const transport=target.protocol==='https:'?https:http;
      const request=transport.request(target,{
        method:body===undefined?'GET':'POST',headers,signal:stop,agent:false,family:4,
        lookup:(_hostname, options, done)=>options.all?done(null,[{address,family:4}]):done(null,address,4)
      },response=>{
        const code=response.statusCode;
        if (code<200 || code>=300){
          response.destroy();
          const [status,message]=httpErrors[code] ?? (code<400?['invalid','Redirects are disabled. Enter the final API URL.']:['unavailable','The provider returned HTTP '+code+'.']);
          reject(new ProviderError(status,message));
          return;
        }
        let size=0;
        const chunks=[];
        const decoder=new TextDecoder();
        let pending='',accumulated='',last=0;
        const streaming=onDelta&&/event-stream|ndjson/i.test(response.headers['content-type']??'');
        response.on('data',chunk=>{
          size+=chunk.length;
          if(size>4_000_000) response.destroy(new ProviderError('invalid','The provider response exceeded 4 MB.'));
          else chunks.push(chunk);
          if(streaming&&size<=4000000){
            pending+=decoder.decode(chunk,{stream:true});
            const lines=pending.split(/\r?\n/);
            pending=lines.pop();
            for(const line of lines){
              if(!line.startsWith('data:')&&type!=='ollama')continue;
              try{
                const data=JSON.parse(line.replace(/^data:\s*/,''));
                const part=type==='anthropic'?data.delta?.text:type==='gemini'?textParts(data.candidates?.[0]?.content?.parts):
                  type==='ollama'?data.message?.content:data.choices?.[0]?.delta?.content;
                if(typeof part==='string')accumulated+=part;
              }catch{ /* The final decoder checks the complete response. */ }
            }
            if(accumulated&&Date.now()-last>=150){
              last=Date.now();
              try{onDelta(accumulated);}catch(error){response.destroy(error);}
            }
          }
        });
        response.on('error',reject);
        response.on('end',()=>resolve({type:response.headers['content-type']??'',text:Buffer.concat(chunks).toString('utf8')}));
      });
      request.on('error',reject);
      request.end(body===undefined?undefined:JSON.stringify(body));
    });
    return result;
  } catch(error) {
    if (signal?.aborted) throw signal.reason;
    if (stop.aborted) throw new ProviderError('timeout','Connection timed out. Check the endpoint and timeout.');
    if (error instanceof ProviderError) throw error;
    if (['ENOTFOUND','ECONNREFUSED','EAI_AGAIN','ENETUNREACH'].includes(error.code)) throw new ProviderError('unavailable','The provider could not be reached. Check the host and whether the runtime is running.');
    throw new ProviderError('unavailable','Connection failed. Check the endpoint and TLS configuration.');
  }
}

function auth(provider,secret) {
  const key=secret?.key;
  const headers={...secret?.headers,'content-type':'application/json'};
  if (provider.type==='anthropic') return {...headers,'anthropic-version':'2023-06-01',...(key?{'x-api-key':key}:{})};
  if (provider.type==='gemini') return {...headers,...(key?{'x-goog-api-key':key}:{})};
  if (provider.type==='azure') return {...headers,...(key?{'api-key':key}:{})};
  return {...headers,...(key?{authorization:'Bearer '+key}:{}),
    ...(provider.type==='openai' && provider.organization?{'openai-organization':provider.organization}:{}),
    ...(provider.type==='openai' && provider.project?{'openai-project':provider.project}:{})};
}
const path=(base,suffix)=>base.replace(/\/+$/,'')+suffix;
function jsonResponse(response) {
  try {return JSON.parse(response.text);}
  catch {throw new ProviderError('invalid','The endpoint returned invalid JSON. Verify the API base URL.');}
}
export async function verifyCredential(provider,secret) {
  if(provider.type!=='openrouter') return;
  await exchange(path(provider.base,'/key'),provider.type,{headers:auth(provider,secret),timeout:provider.timeout});
}
export async function discover(provider,secret) {
  const suffix=provider.type==='ollama'?'/api/tags':'/models';
  const data=jsonResponse(await exchange(path(provider.base,suffix),provider.type,{headers:auth(provider,secret),timeout:provider.timeout}));
  const models=data.models??data.data;
  if (!Array.isArray(models)) throw new ProviderError('invalid','The endpoint did not return a model catalog.');
  return models.map(item=>item.id??item.model??item.name).filter(item=>typeof item==='string').slice(0,200);
}

const textParts = parts => (parts??[]).filter(part=>!part.thought).map(part=>part.text??'').join('');
export function decoded(response,type,streaming) {
  let items;
  try {
    if (streaming && /event-stream|ndjson/i.test(response.type)) {
      items=response.text.split(/\r?\n/).flatMap(line=>{
        if (!line.trim() || (!line.startsWith('data:') && type!=='ollama')) return [];
        const value=line.replace(/^data:\s*/,'').trim();
        return value==='[DONE]'?[]:[JSON.parse(value)];
      });
      if (!items.length) throw Error();
    } else items=[JSON.parse(response.text)];
  } catch { throw new ProviderError('invalid','The model returned an unreadable response.'); }
  let text='',input,output,truncated=false;
  for (const data of items) {
    if (data.error || data.type==='error') throw new ProviderError('invalid','The provider reported an error while generating.');
    if (type==='anthropic'){
      text+=textParts(data.content)+(data.delta?.text??'');
      input=data.usage?.input_tokens??data.message?.usage?.input_tokens??input;
      output=data.usage?.output_tokens??data.message?.usage?.output_tokens??output;
    }else if(type==='gemini'){
      truncated ||= data.candidates?.[0]?.finishReason==='MAX_TOKENS';
      text+=textParts(data.candidates?.[0]?.content?.parts);
      const usage=data.usageMetadata;
      input=usage?.promptTokenCount??input;
      if (usage?.candidatesTokenCount!==undefined) output=usage.candidatesTokenCount+(usage.thoughtsTokenCount??0);
    }else if(type==='ollama'){
      text+=data.message?.content??'';
      input=data.prompt_eval_count??input;
      output=data.eval_count??output;
    }else{
      const choice=data.choices?.[0];
      text+=choice?.message?.content??choice?.delta?.content??'';
      input=data.usage?.prompt_tokens??input;
      output=data.usage?.completion_tokens??output;
    }
  }
  if (!truncated&&!text.trim()) throw new ProviderError('invalid','The model returned no usable text. Check the model, output limit, and provider access.');
  return {text,input,output,truncated};
}

export async function generate(provider,model,secret,config,{system,prompt,images=[],signal,onDelta,plainText=false,responseSchema}) {
  const base=model.endpoint||provider.base;
  const flags=model.capabilities;
  const stream=flags.includes('streaming') && config.streaming===true;
  const json=!plainText && flags.includes('json') && config.json===true;
  const sample=flags.includes('sampling') && model.type!=='reasoning';
  const sampling={...(sample && config.temperature!==undefined?{temperature:config.temperature}:{}),
    ...(sample && config.top_p!==undefined?{top_p:config.top_p}:{})};
  const media=images.map(image=>({type:'image_url',image_url:{url:'data:'+image.type+';base64,'+image.data}}));
  const messages=[{role:'system',content:system},{role:'user',content:media.length?[{type:'text',text:prompt},...media]:prompt}];
  let body,url;
  switch(provider.type) {
    case 'anthropic':
      url=path(base,'/messages');
      body={model:model.identifier,system,stream,max_tokens:config.max_tokens,...sampling,
        messages:[{role:'user',content:[{type:'text',text:prompt},...images.map(a=>({type:'image',source:{type:'base64',media_type:a.type,data:a.data}}))]}]};
      break;
    case 'gemini':
      url=path(base,'/models/'+encodeURIComponent(model.identifier.replace(/^models\//,''))+(stream?':streamGenerateContent':':generateContent'));
      body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:prompt},...images.map(a=>({inlineData:{mimeType:a.type,data:a.data}}))]}],
        generationConfig:{maxOutputTokens:config.max_tokens,...(sampling.temperature!==undefined?{temperature:sampling.temperature}:{}),...(sampling.top_p!==undefined?{topP:sampling.top_p}:{}),...(json?{responseMimeType:'application/json'}:{})}};
      // Gemini's streaming REST endpoint needs SSE framing.
      break;
    case 'ollama':
      url=path(base,'/api/chat');
      body={model:model.identifier,stream,messages:[messages[0],{role:'user',content:prompt,...(images.length?{images:images.map(a=>a.data)}:{})}],
        ...(json?{format:responseSchema??'json'}:{}),options:{num_predict:config.max_tokens,...sampling,...(flags.includes('seed')&&config.seed!==undefined?{seed:config.seed}:{})}};
      break;
    default:
      url=path(base,'/chat/completions');
      body={model:model.identifier,messages,stream,...(stream&&provider.type==='openai'?{stream_options:{include_usage:true}}:{}),
        [flags.includes('legacyTokens')||['openrouter','nvidia','custom','local-compatible'].includes(provider.type)?'max_tokens':'max_completion_tokens']:config.max_tokens,
        ...(provider.type==='nvidia'&&model.identifier==='nvidia/nemotron-3.5-lightning-30b-a3b'
          ?{chat_template_kwargs:{enable_thinking:false}}:{}),
        ...sampling,...(json?{response_format:{type:'json_object'}}:{}),
        ...Object.fromEntries(['frequency_penalty','presence_penalty','seed'].filter(key=>config[key]!==undefined && flags.includes(key==='seed'?'seed':'penalties')).map(key=>[key,config[key]]))};
  }
  const response=await exchange(url,provider.type,{headers:auth(provider,secret),body,signal,timeout:config.timeout,
    onDelta:stream?onDelta:undefined,query:provider.type==='gemini' && stream?'alt=sse':undefined});
  return decoded(response,provider.type,stream);
}

export async function testEmbedding(provider,model,secret,timeout) {
  const base=model.endpoint||provider.base;
  let suffix='/embeddings';
  let body={model:model.identifier,input:'ping'};
  if (provider.type==='anthropic') throw new ProviderError('invalid','This adapter does not provide Anthropic embeddings.');
  if (provider.type==='ollama') suffix='/api/embed';
  if (provider.type==='gemini'){
    suffix='/models/'+encodeURIComponent(model.identifier.replace(/^models\//,''))+':embedContent';
    body={content:{parts:[{text:'ping'}]}};
  }
  const data=jsonResponse(await exchange(path(base,suffix),provider.type,{headers:auth(provider,secret),body,timeout}));
  if (!data.embedding && !Array.isArray(data.embeddings) && !Array.isArray(data.data)) throw new ProviderError('invalid','The model did not return an embedding.');
  return {input:data.usage?.prompt_tokens??data.prompt_eval_count,output:0};
}
