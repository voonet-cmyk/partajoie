// Secours pour le propriétaire de l'installation : changer un mot de passe depuis le serveur.
//   docker compose exec api node reset-password.js identifiant
import readline from 'node:readline';
import { Writable } from 'node:stream';

const COUCH = (process.env.COUCHDB_URL || 'http://couchdb:5984').replace(/\/+$/, '');
const headers = {
  'Content-Type': 'application/json',
  Authorization: 'Basic ' + Buffer.from(`${process.env.COUCHDB_USER}:${process.env.COUCHDB_PASSWORD}`).toString('base64'),
};
const call = async (method, path, body) => {
  const r = await fetch(COUCH + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: r.status, ok: r.ok, data: await r.json() };
};

const login = String(process.argv[2] || '').trim().toLowerCase();
const all = (await call('GET', '/_users/_all_docs?include_docs=true')).data.rows.map((r) => r.doc).filter((d) => d.type === 'user');
const user = all.find((u) => u.name.split('@')[0] === login);
if (!user) {
  console.error(`Usage : node reset-password.js identifiant\nComptes : ${all.map((u) => u.name.split('@')[0]).join(', ')}`);
  process.exit(1);
}
// Sortie muette : ce qui est tapé ne s'affiche pas.
const mute = new Writable({ write: (chunk, enc, cb) => cb() });
const rl = readline.createInterface({ input: process.stdin, output: mute, terminal: process.stdin.isTTY });
rl.on('SIGINT', () => process.exit(1));
const lines = rl[Symbol.asyncIterator]();
const ask = async (q) => {
  process.stdout.write(q);
  const { value } = await lines.next();
  process.stdout.write('\n');
  return value || '';
};
const p1 = await ask(`Nouveau mot de passe pour ${login} (8 caractères minimum, invisible) : `);
const p2 = await ask('Encore une fois : ');
rl.close();
if (p1 !== p2 || p1.length < 8 || p1.length > 200) {
  console.error(p1 !== p2 ? 'Les deux saisies diffèrent : rien de changé.' : 'Il faut 8 caractères minimum : rien de changé.');
  process.exit(1);
}
const r = await call('PUT', `/_users/${encodeURIComponent(user._id)}`, { ...user, password: p1 });
console.log(r.ok ? 'Mot de passe changé.' : `Échec : ${r.status}`);
process.exit(r.ok ? 0 : 1);
