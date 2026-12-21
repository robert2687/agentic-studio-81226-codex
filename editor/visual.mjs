import { parse } from 'parse5';

export const visualProperties=['color','background-color','padding','margin','gap','width','height','font-family','font-size','font-weight','border-radius'];
const appendable=new Set(['body','main','section','article','div','header','footer','aside','nav','figure','address']);
const excluded=new Set(['script','style','template','iframe','object','embed','noscript','svg','math','input','textarea','select','option']);
const additions={heading:'<h2>New heading</h2>',paragraph:'<p>New paragraph</p>',button:'<button type="button">New button</button>',section:'<section><h2>New section</h2></section>',divider:'<hr>'};
const escapeText=value=>value.replace(/[&<>]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[char]));
const escapeAttribute=value=>escapeText(value).replaceAll('"','&quot;');
const slice=(source,location)=>source.slice(location.startOffset,location.endOffset);

function outline(source){
  if(typeof source!=='string'||Buffer.byteLength(source)>500_000)throw Error('The visual editor supports HTML files under 500 KB.');
  const document=parse(source,{sourceCodeLocationInfo:true});
  const html=document.childNodes.find(node=>node.tagName==='html');
  const body=html.childNodes.find(node=>node.tagName==='body');
  const elements=new Map();
  function visit(node,key,depth){
    if(depth>24||elements.size>=250||excluded.has(node.tagName))return;
    if(node.sourceCodeLocation?.startTag)elements.set(key,{node,key,depth});
    for(const [index,child] of (node.childNodes??[]).entries()){
      if(child.tagName)visit(child,key+'.'+index,depth+1);
    }
  }
  visit(body,'body',0);
  return elements;
}
function properties(node){
  const style=node.attrs.find(item=>item.name==='style')?.value??'';
  const values={};
  for(const name of visualProperties){
    const rule=style.split(';').findLast(item=>item.split(':')[0].trim().toLowerCase()===name);
    values[name]=rule?.slice(rule.indexOf(':')+1).trim()??'';
  }
  return {style,values};
}
const textEditable=node=>node.sourceCodeLocation.endTag&&node.childNodes.every(child=>child.nodeName==='#text')&&!['body','html'].includes(node.tagName);
function adjacent(node,direction){
  const list=node.parentNode.childNodes;
  for(let i=list.indexOf(node)+direction;i>=0&&i<list.length;i+=direction){
    const item=list[i];
    if(item.tagName&&!excluded.has(item.tagName)&&item.sourceCodeLocation)return item;
    if(item.nodeName!=='#text'||item.value.trim())break;
  }
}
function summary(node,key,depth){
  const id=node.attrs.find(attr=>attr.name==='id')?.value;
  const classes=node.attrs.find(attr=>attr.name==='class')?.value;
  const text=node.childNodes?.filter(child=>child.nodeName==='#text').map(child=>child.value).join('')??'';
  return {key,depth,tag:node.tagName,id,classes,text:textEditable(node)?text:null,
    label:text.trim().slice(0,90)||id||classes||'',
    values:properties(node).values,canAdd:appendable.has(node.tagName)&&Boolean(node.sourceCodeLocation.endTag),
    canRemove:node.tagName!=='body',up:node.tagName!=='body'&&Boolean(adjacent(node,-1)),down:node.tagName!=='body'&&Boolean(adjacent(node,1))};
}
export function inspectVisual(source){
  return [...outline(source).values()].map(({node,key,depth})=>summary(node,key,depth));
}
export function editVisual(source,body){
  const found=outline(source).get(body.key);
  if(!found)throw Error('Select a supported HTML component.');
  const {node}=found,location=node.sourceCodeLocation;
  const replace=(start,end,value)=>source.slice(0,start)+value+source.slice(end);
  if(body.action==='text'){
    if(!textEditable(node)||typeof body.value!=='string'||body.value.length>10_000)throw Error('Open the code editor for text with nested markup.');
    return replace(location.startTag.endOffset,location.endTag.startOffset,escapeText(body.value));
  }
  if(body.action==='style'){
    const {name,value}=body;
    if(!visualProperties.includes(name)||typeof value!=='string'||value.length>150||/[;{}<>\\]/.test(value)||/url\s*\(/i.test(value))throw Error('Enter a supported CSS property value.');
    const {style}=properties(node);
    // Keep unrelated declarations and comments intact, including complex shorthand values.
    const declaration=new RegExp('(^|;)\\s*'+name+'\\s*:[^;]*','gi');
    const without=value?style:style.replace(declaration,'$1');
    const next=value?without.trim().replace(/;?$/,';')+' '+name+': '+value+';':without;
    const attr=location.attrs?.style;
    const markup='style="'+escapeAttribute(next.replace(/^;\s*/,''))+'"';
    if(attr)return replace(attr.startOffset,attr.endOffset,markup);
    const end=location.startTag.endOffset;
    const offset=source[end-2]==='/'?end-2:end-1;
    return replace(offset,offset,' '+markup);
  }
  if(body.action==='add'){
    if(!appendable.has(node.tagName)||!location.endTag||!Object.hasOwn(additions,body.value))throw Error('Choose a container and supported component.');
    return replace(location.endTag.startOffset,location.endTag.startOffset,'\n'+additions[body.value]+'\n');
  }
  if(body.action==='remove'){
    if(node.tagName==='body'||body.confirm!==true)throw Error('Confirm removing the selected component.');
    return replace(location.startOffset,location.endOffset,'');
  }
  if(body.action==='up'||body.action==='down'){
    const neighbor=adjacent(node,body.action==='up'?-1:1);
    if(node.tagName==='body'||!neighbor)throw Error('This component cannot move further.');
    const other=neighbor.sourceCodeLocation;
    const [first,second]=other.startOffset<location.startOffset?[other,location]:[location,other];
    return replace(first.startOffset,second.endOffset,slice(source,second)+source.slice(first.endOffset,second.startOffset)+slice(source,first));
  }
  throw Error('Choose a supported visual edit.');
}
