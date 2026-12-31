import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';

export function gateway(){
  return new StdioClientTransport({command:'docker',args:['mcp','gateway','run','--servers=time','--tools=get_current_time,convert_time','--block-network','--block-secrets','--watch=false','--cpus=1','--memory=256Mb'],stderr:'ignore'});
}

export class Session {
  constructor(factory=gateway){this.factory=factory;}
  async connect(signal,timeout=15000){
    if(this.ready)return this.ready;
    this.ready=this.start(signal,timeout);
    try{return await this.ready;}catch{await this.close();throw Error('MCP initialization failed. Check Docker Desktop and Gateway.');}
  }
  async start(signal,timeout){
    const client=this.client=new Client({name:'agentic-studio',version:'1.0.0'},{capabilities:{}});
    client.onclose=()=>{if(client===this.client){this.ready=null;this.client=null;}};
    const options={signal,timeout};
    await client.connect(this.factory(),options);
    const caps=client.getServerCapabilities();
    if(!caps?.tools)throw Error('Missing tools');
    const {tools}=await client.listTools({},options);
    this.tools=new Map(tools.map(item=>[item.name,item]));
    const names=items=>items.slice(0,100).map(i=>i.name).filter(n=>/^[\w.-]{1,80}$/.test(n));
    return {tools:names(tools),resources:caps.resources?names((await client.listResources({},options)).resources):[],
      prompts:caps.prompts?names((await client.listPrompts({},options)).prompts):[]};
  }
  async invoke(name,args,signal,timeout){
    await this.connect(signal,timeout);
    signal.throwIfAborted();
    const tool=this.tools.get(name);
    if(!tool)throw Error('MCP tool unavailable.');
    const Validator=tool.inputSchema.$schema?.includes('2020-12')?Ajv2020:Ajv;
    if(!new Validator({strict:false,ownProperties:true}).validate(tool.inputSchema,args))throw Error('Invalid MCP arguments.');
    const result=await this.client.callTool({name,arguments:args},undefined,{signal,timeout});
    if(result.isError)throw Error('Tool failed.');
    return result.content.filter(c=>c.type==='text').map(c=>c.text).join('\n').slice(0,8000);
  }
  async close(){
    const client=this.client;
    this.client=null;this.ready=null;
    await client?.close().catch(()=>{});
  }
}
