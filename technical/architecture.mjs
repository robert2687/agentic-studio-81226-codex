import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import { parseDocument } from 'yaml';
import { transform } from 'esbuild';
import { posix } from 'node:path';

const code=/\.[cm]?[jt]sx?$/i;
const evidenceExtensions=/\.(?:[cm]?[jt]sx?|json|ya?ml|sql|prisma)$/i;
const npmModules=['dependencies','devDependencies','peerDependencies','optionalDependencies'];
const methodNames=new Set(['get','post','put','patch','delete','head','options']);
const limit=200;

export const supportsArchitecture=path=>evidenceExtensions.test(path)&&!/(^|\/)(?:node_modules|dist|build|coverage)\//i.test(path)&&!/(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i.test(path);
function literal(node){
  if(node?.type==='Literal'&&typeof node.value==='string')return node.value;
  if(node?.type==='TemplateLiteral'&&node.expressions.length===0)return node.quasis[0].value.cooked;
  return null;
}
function name(node){return node?.type==='Identifier'?node.name:literal(node);}
function routePath(value){
  return typeof value==='string'&&value.startsWith('/')&&!value.startsWith('//')&&value.length<=240;
}
function json(source){try{return JSON.parse(source);}catch{return null;}}
function document(source,path){
  if(path.endsWith('.json'))return json(source);
  try{
    const parsed=parseDocument(source,{uniqueKeys:true});
    return parsed.errors.length?null:parsed.toJS({maxAliasCount:0});
  }catch{return null;}
}
function importName(value){
  if(value.startsWith('@'))return value.split('/').slice(0,2).join('/');
  return value.split('/')[0];
}
function resolveImport(from,specifier,files){
  if(!specifier.startsWith('.'))return null;
  const path=posix.join(posix.dirname(from),specifier);
  const suffixes=['','.js','.mjs','.cjs','.ts','.tsx','.jsx','.json','.css','/index.js','/index.ts','/index.tsx','/index.jsx'];
  return suffixes.map(suffix=>path+suffix).find(candidate=>files.has(candidate))??null;
}
async function syntax(path,source){
  try{return {ast:parse(source,{ecmaVersion:'latest',sourceType:'module',locations:true,allowHashBang:true}),original:true};}
  catch{
    if(!/\.(?:[cm]?ts|jsx|tsx)$/i.test(path))return null;
    const loader=path.endsWith('.tsx')?'tsx':path.endsWith('.jsx')?'jsx':'ts';
    try{
      const normalized=await transform(source,{loader,logLevel:'silent',jsx:'transform'});
      return {ast:parse(normalized.code,{ecmaVersion:'latest',sourceType:'module',locations:true}),original:false};
    }catch{return null;}
  }
}
function usesElementFactory(node){
  let found=false;
  simple(node,{CallExpression(call){
    const callee=call.callee;
    if(callee.type==='MemberExpression'&&name(callee.property)==='createElement'||['jsx','jsxs','_jsx','_jsxs'].includes(name(callee)))found=true;
  }});
  return found;
}
function sqlModels(source,emit){
  for(const match of source.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([a-z_][\w.]*)"|`([a-z_][\w.]*)`|([a-z_][\w.]*))\s*\(/gi)){
    emit('model',match[1]??match[2]??match[3],'CREATE TABLE literal');
  }
}
export async function analyzeArchitecture(files,paths=[...files.keys()]){
  const visible=new Set(paths),nodes=[],edges=[],endpoints=[],warnings=[];
  const fileNodes=new Map(paths.map(path=>[path,'file:'+path]));
  const knownNodes=new Set(),knownEdges=new Set(),knownEndpoints=new Set();
  const add=entry=>{
    if(knownNodes.has(entry.id))return entry.id;
    knownNodes.add(entry.id);nodes.push(entry);return entry.id;
  };
  const relate=(from,to,kind,evidence)=>{
    const key=from+'\0'+to+'\0'+kind+'\0'+evidence;
    if(knownEdges.has(key)||edges.length>=800)return;
    knownEdges.add(key);edges.push({from,to,kind,evidence});
  };
  const route=(path,method,url,evidence,line,server)=>{
    const key=[path,method,url].join(' ');
    if(!routePath(url)||knownEndpoints.has(key)||endpoints.length>=300)return;
    knownEndpoints.add(key);
    const id=add({id:'endpoint:'+key,type:'endpoint',name:method+' '+url,path,line,evidence});
    endpoints.push({id,path,method,url,evidence,line,server});
    relate(fileNodes.get(path),id,'declares',evidence);
  };
  for(const path of paths) add({id:fileNodes.get(path),type:'file',name:path,path,evidence:'Project file'});
  for(const [path,source] of [...files].slice(0,limit)){
    const emit=(type,n,evidence,line)=>{
      const id=add({id:type+':'+path+':'+n,type,name:n,path,line,evidence});
      relate(fileNodes.get(path),id,'declares',evidence);
    };
    if(posix.basename(path)==='package.json'){
      const manifest=json(source);
      for(const field of npmModules)for(const [dependency,version] of Object.entries(manifest?.[field]??{}).slice(0,160)){
        if(typeof version!=='string')continue;
        const id=add({id:'dependency:'+dependency,type:'dependency',name:dependency,evidence:field+' '+version});
        relate(fileNodes.get(path),id,'declares',field+' '+version);
      }
    }
    if(/\.(?:json|ya?ml)$/i.test(path)&&/\b(?:openapi|swagger)\b/i.test(source.slice(0,6000))){
      const spec=document(source,path);
      if(spec&&(typeof spec.openapi==='string'||typeof spec.swagger==='string')&&spec.paths&&typeof spec.paths==='object'){
        const server=Array.isArray(spec.servers)?spec.servers.find(item=>typeof item?.url==='string')?.url:undefined;
        for(const [url,operation] of Object.entries(spec.paths).slice(0,250)){
          for(const method of methodNames)if(operation&&Object.hasOwn(operation,method)){
            route(path,method.toUpperCase(),url,'OpenAPI path and operation',null,server);
          }
        }
      }
    }
    if(path.endsWith('.sql'))sqlModels(source,emit);
    if(path.endsWith('.prisma'))for(const match of source.matchAll(/^\s*model\s+([A-Za-z_][\w]*)\s*\{/gm))emit('model',match[1],'Prisma model declaration');
    if(!code.test(path))continue;
    const parsed=await syntax(path,source);
    if(!parsed){if(warnings.length<20)warnings.push(path+' could not be parsed.');continue;}
    const {ast,original}=parsed,line=node=>original?node.loc?.start.line??null:null;
    const imports=new Map(),factories=new Set(),routers=new Set(),reactRoutes=new Set(),instances=new Map();
    function consume(value,node){
      if(!value)return;
      const resolved=resolveImport(path,value,visible);
      if(resolved)relate(fileNodes.get(path),fileNodes.get(resolved),'imports',value);
      else if(!value.startsWith('.')&&!value.startsWith('/')){
        const dependency=importName(value);
        const id=add({id:'dependency:'+dependency,type:'dependency',name:dependency,evidence:'Module specifier'});
        relate(fileNodes.get(path),id,'imports',value+(line(node)?' · line '+line(node):''));
      }
    }
    simple(ast,{
      ImportDeclaration(node){
        const value=literal(node.source);
        consume(value,node);
        for(const spec of node.specifiers){
          const local=spec.local.name,imported=spec.imported?.name??spec.type;
          imports.set(local,value);
          if(value==='express'&&spec.type==='ImportDefaultSpecifier'||value==='fastify'&&spec.type==='ImportDefaultSpecifier')factories.add(local);
          if(value==='express'&&imported==='Router')routers.add(local);
          if(value==='react-router-dom'&&imported==='Route')reactRoutes.add(local);
        }
      },ExportNamedDeclaration(node){consume(literal(node.source),node);},
      ExportAllDeclaration(node){consume(literal(node.source),node);},
      ImportExpression(node){consume(literal(node.source),node);}
    });
    simple(ast,{
      VariableDeclarator(node){
        const key=name(node.id),init=node.init;
        if(!key)return;
        if(/^[A-Z]/.test(key)&&['ArrowFunctionExpression','FunctionExpression'].includes(init?.type)&&usesElementFactory(init.body)){
          emit('component',key,'Named function with an element factory call',line(node));
        }
        if(init?.type!=='CallExpression')return;
        if(name(init.callee)==='require'){
          const value=literal(init.arguments[0]);consume(value,node);
          if(value==='express'||value==='fastify')factories.add(key);
        }else if(factories.has(name(init.callee))||routers.has(name(init.callee))||
            init.callee.type==='MemberExpression'&&factories.has(name(init.callee.object))&&name(init.callee.property)==='Router'){
          instances.set(key,'HTTP application factory');
          emit('service',key,'HTTP application factory',line(node));
        }
      },
      FunctionDeclaration(node){
        const key=node.id?.name;
        if(!key||!(/^[A-Z]/.test(key)))return;
        if(usesElementFactory(node.body))emit('component',key,'Named function with an element factory call',line(node));
      },
      CallExpression(node){
        const callee=node.callee;
        if(callee.type==='MemberExpression'){
          const object=name(callee.object),member=name(callee.property);
          if(instances.has(object)&&methodNames.has(member)){
            route(path,member.toUpperCase(),literal(node.arguments[0]),object+'.'+member+' with literal path',line(node));
          }
          if(member==='createServer'&&['http','node:http','https','node:https'].includes(imports.get(object))){
            emit('service',object+'.createServer','Node HTTP server declaration',line(node));
          }
          if(['exec','prepare','query'].includes(member)){
            const sql=literal(node.arguments[0]);
            if(sql)sqlModels(sql,(type,n,evidence)=>emit(type,n,evidence,line(node)));
          }
          if(member==='createElement'&&reactRoutes.has(name(node.arguments[0]))){
            const attrs=node.arguments[1];
            const url=attrs?.type==='ObjectExpression'?literal(attrs.properties.find(item=>name(item.key)==='path')?.value):null;
            if(routePath(url))emit('route',url,'React Router Route element with literal path',line(node));
          }
        }
      }
    });
    // The exported Studio template dispatches its records API with a regular
    // expression and a schema. Report only patterns whose guards are present.
    if(path==='data.mjs'&&source.includes('^\\/api\\/records\\/')&&files.get('server.mjs')?.includes("path.startsWith('/api/records/')")){
      const resources=json(files.get('schema.json'))?.resources;
      for(const item of Array.isArray(resources)?resources.slice(0,100):[]){
        if(typeof item?.id!=='string'||!/^[-a-z0-9]+$/.test(item.id))continue;
        const base='/api/records/'+item.id,detail=base+'/{id}';
        if(/method\s*===\s*'GET'/.test(source)){
          route(path,'GET',base,'Records path guard, GET handler, and schema resource',null);
          if(source.includes('store.get(resource,id)'))route(path,'GET',detail,'Records path guard and item lookup',null);
        }
        for(const [method,found,target] of [['POST',/method\s*===\s*'POST'\s*&&\s*!id/,base],
          ['PUT',/method\s*===\s*'PUT'\s*&&\s*id/,detail],['DELETE',/method\s*===\s*'DELETE'\s*&&\s*id/,detail]]){
          if(found.test(source))route(path,method,target,'Records handler and declared schema resource',null);
        }
      }
    }
  }
  return {nodes,edges,endpoints,scanned:Math.min(files.size,limit),warnings};
}
