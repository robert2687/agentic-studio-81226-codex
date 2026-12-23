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

function renderTable() {
  const filter=query.value.trim().toLowerCase();
  const matches=records.filter(record=>!filter || Object.values(record.values).some(value=>String(value).toLowerCase().includes(filter)));
  const chart=element('status-chart');
  const statusField=resource.fields.find(field=>field.id==='status'&&field.type==='select');
  chart.replaceChildren(...(statusField?.options??[]).map(label=>{
    const total=matches.filter(item=>item.values.status===label).length;
    const bar=node('meter');bar.max=Math.max(1,matches.length);bar.value=total;
    const row=node('label',label+' '+total+' ');row.append(bar);return row;
  }));
  element('record-count').textContent=filter?matches.length+' of '+records.length+' records':records.length+' records';
  element('empty-records').textContent=matches.length?'':filter?'No records match your search.':'Add your first record using the form.';
  table.hidden=!matches.length;
  const heading=node('tr');
  heading.append(...resource.fields.map(field=>node('th',field.label)),node('th','Actions'));
  element('record-head').replaceChildren(heading);
  element('record-body').replaceChildren(...matches.map(record=>{
    const row=node('tr');
    const actions=node('td');
    actions.className='record-actions';
    actions.append(action('Edit',()=>{
      showForm(record);
      form.elements[resource.fields[0].id].focus();
    },'secondary'),action('Delete',()=>confirmDelete(record),'danger'));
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
