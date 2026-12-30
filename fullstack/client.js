const schema = JSON.parse(document.getElementById('schema').textContent);
const preview = document.body.hasAttribute('data-preview');
const element = id => document.getElementById(id);
const form = element('record-form');
const query = element('record-search');
const table = element('records');
let resource = schema.resources[0];
let records = [];
let editing;
let requestVersion = 0;
let previewId = 0;

function node(tag,text) {
  const item=document.createElement(tag);
  if (text!==undefined) item.textContent=text;
  return item;
}
const previewRecords = new Map();
async function request(method,collection,id,values) {
  if (preview) {
    const entries=previewRecords.get(collection) ?? [];
    previewRecords.set(collection,entries);
    if (method==='GET') return [...entries];
    if (method==='POST') entries.unshift({id:String(++previewId),values});
    const index=entries.findIndex(entry=>entry.id===id);
    if (method==='PUT' && index>=0) entries[index]={id,values};
    if (method==='DELETE' && index>=0) entries.splice(index,1);
    return;
  }
  const response=await fetch('/api/records/'+collection+(id?'/'+id:''),{
    method,
    ...(values ? { headers:{'Content-Type':'application/json'},body:JSON.stringify(values) } : {})
  });
  if (response.status===204) return;
  const result=await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The request could not be completed.');
  return result;
}

function status(message,failed=false) {
  const output=element('status');
  output.textContent=message;
  output.classList.toggle('error',failed);
}

function showForm(record) {
  editing=record?.id;
  element('form-title').textContent=editing?'Edit record':'New record';
  element('save-record').textContent=editing?'Save changes':'Add record';
  element('cancel-edit').hidden=!editing;
  element('record-fields').replaceChildren(...resource.fields.map(field=>{
    const label=node('label',field.label+(field.required?' *':''));
    const control=node(field.type==='select'?'select':field.type==='multiline'?'textarea':'input');
    control.name=field.id;
    control.required=field.required;
    if (field.type==='select') {
      const blank=node('option','Choose '+field.label.toLowerCase());
      blank.value='';
      control.append(blank,...field.options.map(value=>node('option',value)));
    } else if (field.type==='number' || field.type==='date') {
      control.type=field.type;
      if (field.type==='number') control.step='any';
    } else {
      control.maxLength=2000;
    }
    control.value=record?.values[field.id] ?? '';
    label.append(control);
    return label;
  }));
}

function action(text,handler,className) {
  const button=node('button',text);
  button.type='button';
  button.className=className;
  button.addEventListener('click',handler);
  return button;
}

const choice=element('choice');
const layout=element('layout');
let stage,boardMode=false;
function matchingRecords(){
  const filter=query.value.trim().toLowerCase();
  return records.filter(({values})=>
    (!choice.value||values[stage.id]===choice.value)&&
    (!filter||Object.values(values).some(value=>String(value).toLowerCase().includes(filter))));
}
choice.onchange=renderTable;
layout.onclick=()=>{boardMode=!boardMode;renderTable();};
element('export').onclick=()=>{
  const link=node('a');
  const url=URL.createObjectURL(new Blob([JSON.stringify(matchingRecords(),null,2)],{type:'application/json'}));
  link.href=url;
  link.download=resource.id+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
function edit(record){
  showForm(record);
  form.querySelector('input,textarea,select').focus();
}
function renderTable() {
  const matches=matchingRecords();
  const chart=element('status-chart');
  const statusField=resource.fields.find(field=>field.id==='status'&&field.type==='select');
  chart.replaceChildren(...(statusField?.options??[]).map(label=>{
    const total=matches.filter(item=>item.values.status===label).length;
    const bar=node('meter');bar.max=Math.max(1,matches.length);bar.value=total;
    const row=node('label',label+' '+total+' ');row.append(bar);return row;
  }));
  const metrics=element('metrics');
  metrics.replaceChildren();
  function metric(label,value){
    const card=node('div');
    card.append(node('span',label),node('strong',value.toLocaleString()));
    metrics.append(card);
  }
  metric('Matching records',matches.length);
  for(const field of resource.fields.filter(f=>f.type==='number')){
    metric('Total · '+field.label,matches.reduce((sum,row)=>sum+(row.values[field.id]||0),0));
  }
  element('record-count').textContent=matches.length+' of '+records.length+' records';
  element('empty-records').textContent=matches.length?'':records.length?'No matching records.':'Add your first record using the form.';
  table.hidden=boardMode||!matches.length;
  layout.textContent=boardMode?'Table':'Board';
  const board=element('board');
  board.replaceChildren();
  if(boardMode){
    for(const value of [...stage.options,'']){
      const group=matches.filter(row=>(row.values[stage.id]||'')===value);
      if(!value&&!group.length)continue;
      const column=node('section');
      column.append(node('h3',(value||'Unassigned')+' · '+group.length));
      for(const row of group){
        const title=resource.fields.find(field=>field!==stage&&row.values[field.id]);
        column.append(action(title?row.values[title.id]:'Edit record',()=>edit(row),'secondary'));
      }
      board.append(column);
    }
    return;
  }
  const heading=node('tr');
  heading.append(...resource.fields.map(field=>node('th',field.label)),node('th','Actions'));
  element('record-head').replaceChildren(heading);
  element('record-body').replaceChildren(...matches.map(record=>{
    const row=node('tr');
    const actions=node('td');
    actions.className='record-actions';
    actions.append(action('Edit',()=>edit(record),'secondary'),action('Delete',()=>confirmDelete(record),'danger'));
    row.append(...resource.fields.map(field=>node('td',String(record.values[field.id] ?? ''))),actions);
    return row;
  }));
}

async function loadRecords() {
  const version=++requestVersion;
  const current=resource;
  try {
    const loaded=await request('GET',current.id);
    if (version!==requestVersion) return false;
    records=loaded;
    renderTable();
    return true;
  } catch (error) {
    if (version===requestVersion) status(error.message,true);
    return false;
  }
}

const deleteDialog=element('delete-dialog');
let pendingDeletion;
element('deny-delete').addEventListener('click',()=>deleteDialog.close());
element('confirm-delete').addEventListener('click',()=>{
  deleteDialog.close();
  if (pendingDeletion) deleteRecord(pendingDeletion);
});
function confirmDelete(record) {
  pendingDeletion=record;
  deleteDialog.showModal();
}
async function deleteRecord(record) {
  const current=resource;
  try {
    await request('DELETE',current.id,record.id);
    if (resource!==current) return;
    if (editing===record.id) showForm();
    if (await loadRecords() && resource===current) status('Record deleted.');
  } catch (error) {
    if (resource===current) status(error.message,true);
  }
}

function openCollection(collection) {
  resource=collection;
  stage=resource.fields.find(f=>f.id==='status'&&f.type==='select')??resource.fields.find(f=>f.type==='select');
  boardMode=false;
  choice.hidden=layout.hidden=!stage;
  const all=node('option',stage?'All · '+stage.label:'All');
  all.value='';
  choice.replaceChildren(all,...(stage?.options??[]).map(value=>node('option',value)));
  element('collection-title').textContent=resource.label;
  for (const button of element('collections').children) {
    button.setAttribute('aria-pressed',String(button.dataset.resource===resource.id));
  }
  records=[];
  query.value='';
  status('');
  showForm();
  renderTable();
  loadRecords();
}
element('collections').append(...schema.resources.map(collection=>{
  const button=action(collection.label,()=>{if(location.hash==='#'+collection.id)openCollection(collection);else location.hash=collection.id;},'collection');
  button.dataset.resource=collection.id;
  return button;
}));

query.addEventListener('input',renderTable);
element('cancel-edit').addEventListener('click',()=>showForm());
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const current=resource;
  const id=editing;
  const values=Object.fromEntries(current.fields.map(field=>{
    const control=form.elements.namedItem(field.id);
    return [field.id,field.type==='number' && control.value!==''?control.valueAsNumber:control.value];
  }));
  const submit=element('save-record');
  submit.disabled=true;
  status('');
  try {
    await request(id?'PUT':'POST',current.id,id,values);
    if (resource!==current) return;
    showForm();
    if (await loadRecords() && resource===current) status(id?'Changes saved.':'Record added.');
  } catch (error) {
    if (resource===current) status(error.message,true);
  } finally { submit.disabled=false; }
});
function route(){openCollection(schema.resources.find(item=>'#'+item.id===location.hash)??schema.resources[0]);}
window.addEventListener('hashchange',route);
route();
