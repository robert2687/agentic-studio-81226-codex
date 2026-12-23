import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compile } from 'tailwindcss';
import { build, transform } from 'esbuild';
import { parse, serialize } from 'parse5';
import { format } from 'prettier';
import { extname, posix } from 'node:path';
import { filePath } from '../source-control/git.mjs';

const scriptTypes={'.js':'js','.mjs':'js','.cjs':'js','.jsx':'jsx','.ts':'ts','.tsx':'tsx'};
const formats={'.html':'html','.css':'css','.json':'json','.js':'babel','.mjs':'babel','.cjs':'babel','.jsx':'babel','.ts':'typescript','.tsx':'typescript','.md':'markdown'};
const extraSources=new Set(['.yaml','.yml','.txt','.sql','.py','.sh','.xml','.toml','.svg','.vue','.svelte','.scss','.less']);
const confidential=/(^|\/)(?:\.env(?:$|\.(?!example$|sample$|template$))|\.npmrc$|\.netrc$|\.ssh(?:\/|$)|credentials\.json$|[^/]+\.(?:p12|pfx|pem|key)$)/i;
export function editableName(name){
  const suffix=extname(name).toLowerCase();
  return !confidential.test(name)&&(Object.hasOwn(formats,suffix)||extraSources.has(suffix)||/^(?:Dockerfile|Makefile|\.gitignore)$/.test(posix.basename(name)));
}
export const canFormat=name=>Object.hasOwn(formats,extname(name).toLowerCase());

export function requireEditable(path){
  filePath(path);
  if(!editableName(path))throw Error('Choose a supported source file. Credential files are excluded.');
  return path;
}
export async function formatFile(path,contents){
  requireEditable(path);
  if(!canFormat(path))throw Error('Formatting is unavailable for this file type.');
  const original=String(contents??'');
  if(Buffer.byteLength(original)>500_000)throw Error('Formatting is limited to 500 KB per file.');
  return format(original,{parser:formats[extname(path).toLowerCase()],singleQuote:true,printWidth:100});
}
export async function validateFile(path,contents){
  const extension=extname(path).toLowerCase();
  try{
    if(extension==='.json') JSON.parse(contents);
    if(scriptTypes[extension]) await transform(contents,{loader:scriptTypes[extension],sourcefile:path,logLevel:'silent'});
    if(extension==='.css'){
      const result=await transform(contents,{loader:'css',sourcefile:path,logLevel:'silent'});
      return result.warnings.map(value=>({path,line:value.location?.line,message:value.text,severity:'warning'}));
    }
    if(extension==='.html'){
      const issues=[];
      parse(contents,{onParseError:error=>{
        if(error.code!=='missing-doctype')issues.push({path,line:error.startLine,message:error.code.replaceAll('-',' '),severity:'warning'});
      }});
      return issues.slice(0,20);
    }
    return [];
  }catch(error){
    return [{path,line:error.errors?.[0]?.location?.line??null,
      message:error.errors?.[0]?.text??error.message,severity:'error'}];
  }
}

function workspaceAsset(value,from='',editable=true){
  if(typeof value!=='string'||/^(?:[a-z][a-z+.-]*:|\/\/|#)/i.test(value))return null;
  try{
    const pathname=decodeURIComponent(value.split(/[?#]/)[0]);
    const path=pathname.startsWith('/')?posix.normalize(pathname.slice(1)):posix.join(posix.dirname(from),pathname);
    return editable?requireEditable(path):filePath(path);
  }catch{return null;}
}
// Only Studio's pinned browser libraries may enter esbuild's filesystem namespace.
const libraries=new Set(['react','react/jsx-runtime','react-dom','react-dom/client','lucide-react']);
async function browserScript(source,path,read,files,markup){
  const sources=[source,markup];
  let tailwind=false;
  const loaders={...scriptTypes,'.json':'json','.css':'css'};
  const output=await build({stdin:{contents:source,sourcefile:path,loader:scriptTypes[extname(path)]??'js'},
    jsx:'automatic',minify:true,legalComments:'inline',
    bundle:true,outfile:'preview.js',write:false,platform:'browser',format:'iife',target:'es2020',logLevel:'silent',
    plugins:[{name:'project-files-only',setup(context){
      context.onResolve({filter:/.*/},async args=>{
        if(args.namespace==='file')return;
        if(libraries.has(args.path))return {path:fileURLToPath(import.meta.resolve(args.path))};
        if(!args.path.startsWith('.')&&!args.path.startsWith('/'))return {errors:[{text:'Package import '+JSON.stringify(args.path)+' requires an isolated project build.'}]};
        const name=workspaceAsset(args.path,args.importer==='\u003cstdin>'?path:args.importer||path,false);
        const candidates=name?(loaders[extname(name)]?[name]:
          Object.keys(scriptTypes).flatMap(extension=>[name+extension,posix.join(name,'index'+extension)])):[];
        for(const candidate of candidates){
          if(files&&!files.has(candidate))continue;
          try{requireEditable(candidate);}catch{continue;}
          try{await read(candidate);return {path:candidate,namespace:'studio-source'};}
          catch(error){if(error.message!=='File not found.'&&error.message!=='Project file is missing: '+candidate)throw error;}
        }
        return {errors:[{text:'Preview cannot resolve '+args.path+' from '+(args.importer||path)}]};
      });
      context.onLoad({filter:/.*/,namespace:'studio-source'},async args=>{
        const loader=loaders[extname(args.path)];
        let contents=await read(args.path);
        if(loader==='css'){
          contents=contents.replace(/@import\s+["']tailwindcss["']\s*;/g,()=>{
            tailwind=true;
            return '';
          });
        }else sources.push(contents);
        return {contents,loader};
      });
    }}]});
  let css=output.outputFiles.find(file=>file.path.endsWith('.css'))?.text;
  if(tailwind){
    const base=await readFile(new URL(import.meta.resolve('tailwindcss/index.css')),'utf8');
    const compiler=await compile(base+'\n'+(css??''));
    const tokens=new Set(sources.join(' ').match(/[^\s"'`<>\x7b\x7d]+/g));
    if(tokens.size>50000)throw Error('Too many Tailwind candidates for inline preview.');
    css=compiler.build([...tokens]);
  }
  return {code:output.outputFiles.find(file=>file.path.endsWith('.js')).text,css};
}

const previewBootstrap=visual=>`(() => {
  const post = (message, stack, file, line) => parent.postMessage({studioEditorPreview:true,
    message:String(message).slice(0,500),stack:typeof stack==='string'?stack.slice(0,3800):'',file,line}, '*');
  addEventListener('error', event => post(event.message || 'An application resource failed to load.', event.error?.stack, event.filename, event.lineno));
  addEventListener('unhandledrejection', event => post(event.reason?.message || event.reason || 'Unhandled application error.', event.reason?.stack));
  addEventListener('click', event => {
    const component = event.target.closest?.('[data-studio-component]');
    if (${visual} && component) {
      event.preventDefault();
      event.stopImmediatePropagation();
      parent.postMessage({ studioEditorPreview: true, component: component.getAttribute('data-studio-component') }, '*');
    } else if (event.target.closest?.('a[href]')) event.preventDefault();
  }, true);
  addEventListener('submit', event => event.preventDefault(), true);
})();`;
function fragment(html){
  const document=parse('<!doctype html><html><head></head><body>'+html+'</body></html>');
  return document.childNodes.find(node=>node.tagName==='html').childNodes.find(node=>node.tagName==='body').childNodes[0];
}
function rawElement(tag,contents){
  const item=fragment('<'+tag+'></'+tag+'>');
  item.childNodes=[{nodeName:'#text',value:contents.replace(new RegExp('</'+tag,'gi'),'<\\/'+tag),parentNode:item}];
  return item;
}

export async function renderWorkingPreview(entry,read,{fullStack=false,visual=false,files,strict=false}={}){
  const markup=await read(entry);
  const document=parse(markup);
  const html=document.childNodes.find(node=>node.tagName==='html');
  const head=html.childNodes.find(node=>node.tagName==='head');
  const body=html.childNodes.find(node=>node.tagName==='body');
  const diagnostics=[];
  const scripts=[];
  let bytes=0;
  const loaded=new Map();
  const readAsset=async path=>{
    if(loaded.has(path))return loaded.get(path);
    if(loaded.size>=80)throw Error('Preview supports up to 80 source assets.');
    const value=await read(path);
    bytes+=Buffer.byteLength(value);
    if(bytes>3_000_000)throw Error('Preview source assets exceed 3 MB.');
    loaded.set(path,value);
    return value;
  };
  if(visual){
    function annotate(node,key){
      node.attrs=node.attrs.filter(attribute=>attribute.name!=='data-studio-component');
      node.attrs.push({name:'data-studio-component',value:key});
      for(const [index,child] of (node.childNodes??[]).entries())if(child.tagName)annotate(child,key+'.'+index);
    }
    annotate(body,'body');
  }
  async function visit(parent){
    const safe=[];
    for(const node of parent.childNodes??[]){
      const attributes=Object.fromEntries((node.attrs??[]).map(attribute=>[attribute.name,attribute.value]));
      if(['base','iframe','frame','frameset','object','embed'].includes(node.tagName)||node.tagName==='meta'&&attributes['http-equiv'])continue;
      if(node.tagName==='link'){
        if(attributes.rel==='stylesheet'){
          if(attributes.href?.startsWith('https://fonts.googleapis.com/'))continue;
          try{
            const href=workspaceAsset(attributes.href,entry);
            if(!href||extname(href)!=='.css')throw Error('Preview stylesheets must be local CSS files.');
            safe.push(rawElement('style',await readAsset(href)));
          }catch(error){diagnostics.push(error.message);}
        }
        continue;
      }
      if(node.tagName==='script'){
        if(!attributes.type||['module','text/javascript','application/javascript'].includes(attributes.type)){
          try{
            const name=attributes.src?workspaceAsset(attributes.src,entry):entry.replace(/\.html$/i,'.js');
            if(!name)throw Error('Preview scripts must be local project files.');
            const source=attributes.src?await readAsset(name):node.childNodes.map(child=>child.value??'').join('');
            const isModule=attributes.type==='module'||['.ts','.tsx','.jsx'].includes(extname(name));
            const {code,css}=isModule?await browserScript(source,name,readAsset,files,markup):await transform(source,{loader:'js',sourcefile:name,logLevel:'silent'});
            if(css)safe.push(rawElement('style',css));
            if(attributes.defer!==undefined||attributes.type==='module')scripts.push(rawElement('script',code));
            else safe.push(rawElement('script',code));
          }catch(error){diagnostics.push(error.errors?[...new Set(error.errors.map(item=>item.text))].join('; '):error.message);}
        }else if(['application/json','application/ld+json'].includes(attributes.type))safe.push(node);
        continue;
      }
      if(node.attrs){
        node.attrs=node.attrs.filter(attribute=>!['srcset','ping','action','formaction','autofocus'].includes(attribute.name)&&
          !(node.tagName==='a'&&attribute.name==='href'&&!attribute.value.startsWith('#'))&&
          !(attribute.name==='src'&&!attribute.value.startsWith('data:image/')));
      }
      await visit(node);
      safe.push(node);
    }
    parent.childNodes=safe;
  }
  await visit(document);
  head.childNodes.unshift(rawElement('script',previewBootstrap(visual)));
  if(fullStack){
    body.attrs.push({name:'data-preview',value:''});
  }
  if(strict&&diagnostics.length)throw Error('Preview compilation: '+diagnostics.join(' · '));
  if(diagnostics.length){
    const notice=fragment('<p role="alert"></p>');
    notice.childNodes=[{nodeName:'#text',value:'Preview compilation: '+diagnostics.join(' · '),parentNode:notice}];
    body.childNodes.unshift(notice);
    body.childNodes.push(rawElement('script',`parent.postMessage({studioEditorPreview:true,message:${JSON.stringify('Compilation: '+diagnostics.join(' · '))}}, '*')`));
  }
  body.childNodes.push(...scripts);
  return serialize(document);
}
