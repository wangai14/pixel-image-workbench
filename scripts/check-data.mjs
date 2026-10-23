// Read-only sanity check for a migrated data directory:
//   node scripts/check-data.mjs            (run from the project root)
// Prints counts and whether the encrypted API keys still decrypt with data/.master-key.
// Never prints full secrets.
import { openStoreReadOnly } from '../lib/store.mjs';
import { unseal } from '../lib/security.mjs';
import path from 'node:path';

const directory = path.resolve(process.env.DATA_DIR || 'data');
const { db, key } = openStoreReadOnly(directory);

const mask = (value) => {
  if (!value) return '(empty)';
  const text = String(value);
  return text.length <= 6 ? text[0] + '***' : text.slice(0, 4) + '***' + text.slice(-2);
};

const users = db.prepare('SELECT email, role, disabled FROM users ORDER BY role, email').all();
console.log('data dir     :', directory);
console.log('users        :', users.length);
for (const user of users) console.log('  -', user.email, user.role, user.disabled ? 'disabled' : 'active');

console.log('assets       :', db.prepare('SELECT COUNT(*) AS n FROM assets').get().n);
const statuses = db.prepare('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status').all();
console.log('tasks        :', statuses.map((row) => row.status + '=' + row.n).join(', ') || '0');
console.log('sessions     :', db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n);

const settings = db.prepare('SELECT * FROM settings WHERE id=1').get();
console.log('team name    :', settings.team_name);
console.log('primary node :', mask(settings.base_url), settings.model || '(no model)');

const nodes = JSON.parse(settings.image_nodes || '[]');
console.log('image nodes  :', nodes.length);
for (const node of nodes) {
  let state;
  try {
    state = 'key ok ' + mask(unseal(node.api_key, key));
  } catch {
    state = 'KEY DECRYPT FAILED';
  }
  console.log(
    '  -', node.name || '(unnamed)',
    '|', node.base_url,
    '| enabled=' + (node.enabled !== false),
    '| edit=' + (node.edit_enabled ? 'on' : 'off'),
    '|', state,
  );
}

let textState;
try {
  textState = settings.text_base_url ? mask(unseal(settings.text_api_key, key)) : '(not configured)';
} catch {
  textState = 'KEY DECRYPT FAILED';
}
console.log('text service :', settings.text_base_url || '(not configured)', settings.text_model || '', textState);
console.log('image models :', settings.image_models);
db.close();
