import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {CallToolRequestSchema,ListToolsRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {Session} from './client.mjs';

// Each call receives one capability. No client-controlled command, URL or path
// crosses the transport. The host supplies only pre-authorized project data.
export function hostedSession(name,read){
  const [client,transport]=InMemoryTransport.createLinkedPair();
  const server=new Server({name:'studio-hosted',version:'1.0.0'},{capabilities:{tools:{}}});
  server.setRequestHandler(ListToolsRequestSchema,()=>({tools:[{name,inputSchema:{type:'object',properties:{},additionalProperties:false}}]}));
  server.setRequestHandler(CallToolRequestSchema,async({params})=>{
    if(params.name!==name||Object.keys(params.arguments??{}).length)throw Error('Invalid hosted tool request.');
    const text=await read();
    return {content:[{type:'text',text:text.slice(0,8000)}]};
  });
  const session=new Session(()=>client);
  return {
    async connect(signal,timeout){
      await server.connect(transport);
      return session.connect(signal,timeout);
    },
    invoke:(...args)=>session.invoke(...args),
    async close(){try{await session.close();}finally{await server.close();}}
  };
}
