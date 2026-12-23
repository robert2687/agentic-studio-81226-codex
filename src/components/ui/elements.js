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

export function actionButton(text,action,style='subtle'){
  const control=button(text,()=>action(control),style);
  return control;
}

export function projectDialog(title,description,fields,submit,perform){
  const dialog=element('dialog',undefined,'config-dialog'),form=element('form'),error=element('p',undefined,'danger-text');
  error.setAttribute('role','alert');
  const cancel=element('button','Cancel','subtle'),apply=element('button',submit,'primary');
  cancel.type='button';apply.type='submit';cancel.onclick=()=>dialog.close();
  dialog.setAttribute('aria-label',title);
  form.append(element('h2',title),...(description?[element('p',description)]:[]),...fields,error,cancel,apply);
  form.onsubmit=async event=>{
    event.preventDefault();apply.disabled=true;cancel.disabled=true;error.textContent='';
    try{await perform();dialog.close();}
    catch(problem){error.textContent=problem.message;}
    finally{apply.disabled=false;cancel.disabled=false;}
  };
  dialog.addEventListener('cancel',event=>{if(apply.disabled)event.preventDefault();});
  dialog.onclose=()=>dialog.remove();dialog.append(form);document.body.append(dialog);dialog.showModal();
}

export function downloadText(filename,contents){
  const download=element('a');
  const url=URL.createObjectURL(new Blob([contents],{type:'text/plain;charset=utf-8'}));
  download.href=url;
  download.download=filename;
  download.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
