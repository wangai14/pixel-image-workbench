// Read-only upstream check: unseals each configured node's key and calls GET /v1/models.
//   node scripts/check-nodes.mjs          (run from the project root)
// Prints HTTP status and the model count only; never prints keys.
import { openStoreReadOnly } from '../lib/store.mjs';
import { unseal } from '../lib/security.mjs';
import path from 'node:path';

const { db, key } = openStoreReadOnly(path.resolve(process.env.DATA_DIR || 'data'));
const settings = db.prepare('SELECT * FROM settings WHERE id=1').get();
const nodes = JSON.parse(settings.image_nodes || '[]');

async function probe(label, baseUrl, apiKey) {
  const trimmed = baseUrl.replace(/\/+$/, '');
  const url = trimmed.endsWith('/v1') ? trimmed + '/models' : trimmed + '/v1/models';
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + apiKey },
      signal: AbortSignal.timeout(25000),
    });
    const text = await response.text();
    let count = '?';
    try {
      const parsed = JSON.parse(text);
      const list = parsed.data || parsed.models || [];
      count = Array.isArray(list) ? list.length : '?';
    } catch {}
    console.log(label.padEnd(14), 'HTTP', response.status, '| models=' + count, '|', Date.now() - started + 'ms');
  } catch (error) {
    console.log(label.padEnd(14), 'FAILED', error.name + ': ' + error.message);
  }
}

console.log('primary       ', 'HTTP n/a |', settings.base_url, settings.model);
for (const node of nodes) {
  if (node.enabled === false) {
    console.log((node.name || '(unnamed)').padEnd(14), 'skipped (disabled)');
    continue;
  }
  await probe(node.name || '(unnamed)', node.base_url, unseal(node.api_key, key));
}
if (settings.text_base_url) {
  const base = settings.text_base_url.replace(/\/v1\/?$/, '');
  await probe('text:' + settings.text_model, base, unseal(settings.text_api_key, key));
}
db.close();
