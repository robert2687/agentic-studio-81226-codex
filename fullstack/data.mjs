import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export class InputError extends Error {}

export function createStore(schema, filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      resource TEXT NOT NULL,
      id TEXT NOT NULL,
      fields TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (resource, id)
    );
  `);
  const select = db.prepare('SELECT * FROM records WHERE resource = ? AND id = ?');
  const list = db.prepare('SELECT * FROM records WHERE resource = ? ORDER BY created_at DESC, rowid DESC');
  const insert = db.prepare('INSERT INTO records VALUES (?, ?, ?, ?)');
  const update = db.prepare('UPDATE records SET fields = ? WHERE resource = ? AND id = ?');
  const remove = db.prepare('DELETE FROM records WHERE resource = ? AND id = ?');
  const record = row => row && {id:row.id, values:JSON.parse(row.fields), createdAt:row.created_at};

  function validate(resource, values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new InputError('Enter valid record fields.');
    const {fields} = schema.resources.find(entry => entry.id === resource);
    return Object.fromEntries(fields.map(field => {
      const raw = values[field.id] ?? '';
      const value = typeof raw === 'string' ? raw.trim() : raw;
      if (value === '') {
        if (field.required) throw new InputError(field.label + ' is required.');
        return [field.id, ''];
      }
      switch (field.type) {
        case 'number':
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new InputError(field.label + ' must be a number.');
          break;
        case 'date': {
          const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : new Date(NaN);
          if (!Number.isFinite(+date) || date.toISOString().slice(0,10) !== value) throw new InputError(field.label + ' must be a valid date.');
          break;
        }
        case 'select':
          if (!field.options.includes(value)) throw new InputError('Choose a valid ' + field.label.toLowerCase() + '.');
          break;
        default:
          if (typeof value !== 'string' || value.length > 2000) throw new InputError(field.label + ' must be text of up to 2,000 characters.');
      }
      return [field.id, value];
    }));
  }

  return {
    list(resource) { return list.all(resource).map(record); },
    get(resource,id) { return record(select.get(resource,id)); },
    create(resource,values) {
      const item = {id:randomUUID(), values:validate(resource,values), createdAt:new Date().toISOString()};
      insert.run(resource,item.id,JSON.stringify(item.values),item.createdAt);
      return item;
    },
    update(resource,id,values) {
      if (!select.get(resource,id)) return undefined;
      update.run(JSON.stringify(validate(resource,values)),resource,id);
      return record(select.get(resource,id));
    },
    remove(resource,id) { return remove.run(resource,id).changes > 0; },
    close() { db.close(); }
  };
}

export async function recordsEndpoint({schema, store, method, path, readBody}) {
  const match = /^\/api\/records\/([a-z0-9-]+)(?:\/([0-9a-f-]{36}))?$/.exec(path);
  const [, resource, id] = match ?? [];
  if (!schema.resources.some(entry => entry.id === resource)) return [404,{error:'Collection not found.'}];
  try {
    if (method === 'GET') {
      if (!id) return [200,store.list(resource)];
      const item=store.get(resource,id);
      return item ? [200,item] : [404,{error:'Record not found.'}];
    }
    if (method === 'POST' && !id) return [201,store.create(resource,await readBody())];
    if (method === 'PUT' && id) {
      const item=store.update(resource,id,await readBody());
      return item ? [200,item] : [404,{error:'Record not found.'}];
    }
    if (method === 'DELETE' && id) {
      return store.remove(resource,id) ? [204] : [404,{error:'Record not found.'}];
    }
    return [405,{error:'Method not allowed.'}];
  } catch (error) {
    if (error instanceof InputError) return [400,{error:error.message}];
    throw error;
  }
}
