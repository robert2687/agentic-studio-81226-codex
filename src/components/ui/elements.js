export function element(tag,text,className){
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  if(className)item.className=className;
  return item;
}

export function link(text,route,className=''){
  const item=element('a',text,className);
  item.href='#'+route;
  return item;
}
export function button(text,action,className='studio-control'){
  const item=element('button',text,className);
  item.type='button';
  item.onclick=action;
  return item;
}
export function glyph(name){
  const item=element('span',undefined,'studio-glyph');
  item.dataset.icon=name;
  item.setAttribute('aria-hidden','true');
  return item;
}
export const formatDate=value=>{
  if(!value)return 'Unavailable';
  const date=new Date(value);
  return Number.isNaN(+date)?'Unavailable':new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(date);
};
