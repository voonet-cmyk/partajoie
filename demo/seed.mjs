// Remplit les deux installations de démonstration, en passant par les mêmes règles que l'appli
// (chacun écrit avec son propre compte).   node seed.mjs URL_A CODE_A URL_B CODE_B
import fs from 'node:fs';
import { PASSWORD, people, circles, items, loans, gone, requests } from './data.mjs';
const [, , urlA, codeA, urlB, codeB] = process.argv;
const base = { A: urlA, B: urlB };
const setup = { A: codeA, B: codeB };
const day = (n) => new Date(Date.now() - n * 86400_000).toISOString();
const date = (n) => (n === undefined ? null : day(n).slice(0, 10));
const id = (p, k) => `${p}:demo${k.padEnd(12, '0')}`;

class Client {
  constructor(home) { this.base = base[home]; }
  async call(method, path, body) {
    const r = await fetch(this.base + path, {
      method, headers: { 'X-Partage': '1', 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const c = r.headers.get('set-cookie');
    if (c) this.cookie = c.split(';')[0];
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`), { status: r.status });
    return data;
  }
  get(db, docId) { return this.call('GET', `/couchdb/${db}/${encodeURIComponent(docId)}`); }
  put(db, doc) { return this.call('PUT', `/couchdb/${db}/${encodeURIComponent(doc._id)}`, doc); }
  async patch(db, docId, fields) { return this.put(db, { ...(await eventually(() => this.get(db, docId))), ...fields }); }
}
async function eventually(fn, ms = 40_000) {
  const t = Date.now();
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() - t > ms) throw e;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

const C = {};
async function login(k) {
  const c = (C[k] = C[k] || new Client(people[k].home));
  const { server } = await c.call('GET', '/api/status');
  c.name = `${k}@${server.id}`;
  await eventually(() => c.call('POST', '/couchdb/_session', { name: c.name, password: PASSWORD })); // nginx limite le rythme
}
async function signup(k, code) {
  await new Client(people[k].home).call('POST', '/api/signup', { username: k, password: PASSWORD, displayName: people[k].name, code });
  await login(k);
}
const invite = async (k, db) => (await C[k].call('POST', `/api/circles/${db}/invites`, {})).code;
async function enter(k, host, db) {
  const code = await invite(host, db);
  if (C[k]) await C[k].call('POST', '/api/join', { code });
  else await signup(k, code);
}

// 1. Comptes et groupes
const owner = { A: 'camille', B: 'karim' };
for (const h of ['A', 'B']) await signup(owner[h], setup[h]);
const db = {};
for (const [k, c] of Object.entries(circles)) {
  db[k] = (await C[owner[c.home]].call('POST', '/api/circles', { name: c.name, description: c.desc })).circle.db;
  for (const m of c.members) await enter(m, owner[c.home], db[k]);
}
// 2. Groupe partagé entre les deux maisons
for (const [k, c] of Object.entries(circles)) {
  if (!c.shared) continue;
  const { code } = await C[owner[c.home]].call('POST', `/api/circles/${db[k]}/host-invites`, {});
  await C.karim.call('POST', '/api/host-join', { code });
  for (const m of c.later) await enter(m, 'karim', db[k]);
}
console.log('comptes et groupes créés');

// 3. Objets
for (const [k, [own, cs, kind, title, category, , , extra]] of Object.entries(items)) {
  const n = Object.keys(items).indexOf(k);
  for (const c of cs) {
    await eventually(() => C[own].put(db[c], {
      _id: id('item', k), type: 'item', kind, title, category, description: '', condition: '', price: null, isbn: null, author: '', ...extra,
      status: 'available', ownerId: C[own].name, ownerName: people[own].name, createdAt: day(106 - n * 5), updatedAt: day(106 - n * 5), hasPhoto: true,
      _attachments: { photo: { content_type: 'image/jpeg', data: fs.readFileSync(`photos/${k}.jpg`).toString('base64') } },
    }));
  }
}
const updateItem = async (k, fields) => {
  for (const c of items[k][1]) await C[items[k][0]].patch(db[c], id('item', k), { ...fields, updatedAt: day(0) });
};
console.log('objets créés');

// 4. Prêts, dons et historique
for (const [n, l] of loans.entries()) {
  const own = items[l.item][0];
  const d = db[l.circle];
  const loanId = id('loan', 'n' + String(n).padStart(2, '0'));
  await C[own].put(d, {
    _id: loanId, type: 'loan', ...(l.gift ? { kind: 'gift', transfer: l.gift } : {}), status: l.to ? 'pending' : 'active',
    itemId: id('item', l.item), itemTitle: items[l.item][3], lenderId: C[own].name, lenderName: people[own].name,
    borrowerId: l.to ? C[l.to].name : null, borrowerName: l.to ? people[l.to].name : l.name,
    outAt: day(l.out), dueAt: date(l.due), returnedAt: null, note: l.note || '', createdAt: day(l.out), updatedAt: day(l.out),
  });
  if (l.state === 'pending') {
    await updateItem(l.item, { status: l.gift ? 'reserved' : 'loaned', currentLoanId: loanId });
    continue;
  }
  if (l.to) await C[l.to].patch(d, loanId, { status: 'active', respondedAt: day(l.out), updatedAt: day(l.out) });
  // Le prêteur doit voir la validation (venue parfois de l'autre maison) avant la suite.
  await eventually(async () => {
    if ((await C[own].get(d, loanId)).status !== 'active') throw new Error('validation pas encore reçue');
  });
  if (l.state === 'returned') {
    if (l.to) {
      await C[own].patch(d, loanId, { returnStatus: 'pending', returnBy: C[own].name, returnRequestedAt: day(l.back) });
      await eventually(async () => {
        const x = await C[l.to].get(d, loanId);
        if (x.returnStatus !== 'pending') throw new Error('retour pas encore reçu');
        await C[l.to].put(d, { ...x, returnStatus: 'done', returnedAt: day(l.back), updatedAt: day(l.back) });
      });
    } else await C[own].patch(d, loanId, { returnedAt: day(l.back), updatedAt: day(l.back) });
    continue;
  }
  await updateItem(l.item, { status: 'loaned', currentLoanId: loanId });
  if (l.state === 'returning') await C[l.by].patch(d, loanId, { returnStatus: 'pending', returnBy: C[l.by].name, returnRequestedAt: day(0), updatedAt: day(0) });
}
for (const g of gone) await updateItem(g.item, { status: 'gone', goneKind: 'given', goneTo: g.to, goneToId: C[g.toId].name, goneAt: day(g.at) });
console.log('prêts créés');

// 5. Demandes
for (const [n, r] of requests.entries()) {
  const own = items[r.item][0];
  const reqId = id('req', 'n' + String(n).padStart(2, '0'));
  await C[r.from].put(db[r.circle], {
    _id: reqId, type: 'request', itemId: id('item', r.item), itemTitle: items[r.item][3], fromUser: C[r.from].name, fromName: people[r.from].name,
    toUser: C[own].name, message: r.msg, status: 'pending', reply: '', createdAt: day(r.at), updatedAt: day(r.at),
  });
  if (r.status) await C[own].patch(db[r.circle], reqId, { status: r.status, reply: r.reply, updatedAt: day(r.at - 0.5) });
}
// 6. Contrôle : les deux maisons ont bien le même contenu dans le groupe partagé
const ids = async (k) => JSON.stringify((await C[k].call('GET', `/couchdb/${db.rue}/_all_docs`)).rows.filter((r) => !r.id.startsWith('_')).map((r) => [r.id, r.value.rev]));
await eventually(async () => {
  if ((await ids('camille')) !== (await ids('karim'))) throw new Error('les deux maisons diffèrent');
});
console.log(`✅ ${Object.keys(items).length} objets, ${loans.length} prêts ou dons, ${requests.length} demandes ; les deux maisons sont synchronisées`);
