// Cercles partagés entre plusieurs installations (« hôtes »).
//
// - Chaque installation possède une paire de clés ; son identifiant est l'empreinte de sa clé publique.
// - Les hôtes d'un cercle sont des documents « host:<id> » de la base du cercle, donc répliqués avec lui.
// - Chaque hôte TIRE les nouveautés de tous les autres. Personne n'est chef : si l'un s'arrête, les autres continuent.
// - Les requêtes entre hôtes sont signées ; aucun mot de passe ne circule.
import crypto from 'node:crypto';
import net from 'node:net';

const INSECURE = process.env.INSECURE_PEERS === '1'; // tests uniquement : autorise http et les noms internes
const CLOCK_SKEW = 5 * 60_000;
const INVITE_TTL = 24 * 3600_000;
const RESCAN = 24 * 3600_000; // une fois par jour, on revérifie tout depuis le début
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (x) => crypto.createHash('sha256').update(x);

function fingerprint(publicKey) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  return [...sha256(Buffer.from(publicKey, 'base64')).digest().subarray(0, 12)].map((b) => alphabet[b % 32]).join('');
}

export function createFederation({ couch, couchOk, upsert, listDocs, enc, HttpError, APP_DB, PUBLIC_URL, applySecurity, ensureDesign, circleDocId }) {
  let self = null;
  let privateKey = null;

  // ---------- Identité ----------

  async function initSelf() {
    const doc = await upsert(APP_DB, 'server:self', (d) => {
      if (d) return null;
      const k = crypto.generateKeyPairSync('ed25519');
      const publicKey = k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      return {
        type: 'server',
        id: fingerprint(publicKey),
        publicKey,
        privateKey: k.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
        createdAt: new Date().toISOString(),
      };
    });
    let name = (process.env.SERVER_NAME || '').trim();
    if (!name) name = new URL(PUBLIC_URL).hostname.split('.')[0];
    self = { id: doc.id, publicKey: doc.publicKey, name: name.slice(0, 40), url: new URL(PUBLIC_URL).origin };
    privateKey = crypto.createPrivateKey({ key: Buffer.from(doc.privateKey, 'base64'), type: 'pkcs8', format: 'der' });
    return self;
  }

  const hostDoc = (h) => ({ type: 'host', id: h.id, name: h.name, url: h.url, publicKey: h.publicKey, removed: false });

  // Inscrit cette installation parmi les hôtes du cercle, ou met à jour son nom et son adresse.
  // Un hôte exclu ne se réinscrit pas tout seul.
  const ensureSelfHost = (db) => upsert(db, 'host:' + self.id, (d) => {
    if (d && (d.removed || (d.name === self.name && d.url === self.url))) return null;
    return { ...(d || { addedAt: new Date().toISOString() }), ...hostDoc(self) };
  });

  // Adresse d'un autre hôte : https et nom public, pour ne jamais être envoyé vers le réseau interne.
  function checkUrl(raw) {
    let u;
    try {
      u = new URL(String(raw));
    } catch {
      throw new HttpError(400, 'Adresse de serveur invalide.');
    }
    if (INSECURE) return u.origin;
    const h = u.hostname;
    if (u.protocol !== 'https:' || net.isIP(h.replace(/[[\]]/g, '')) || !h.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/.test(h)) {
      throw new HttpError(400, `L'adresse ${u.origin} n'est pas une adresse publique en https.`);
    }
    return u.origin;
  }

  // ---------- Requêtes signées ----------

  const payload = (method, to, path, time, body) =>
    Buffer.from(['partajoie-1', method, to, path, time, sha256(body || '').digest('hex')].join('\n'));

  async function peerFetch(peer, method, path, bodyObj, timeout = 60_000) {
    const body = bodyObj === undefined ? '' : JSON.stringify(bodyObj);
    const time = String(Date.now());
    const res = await fetch(checkUrl(peer.url) + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        'X-Partage': '1',
        'Content-Type': 'application/json',
        'X-Peer-Id': self.id,
        'X-Peer-Time': time,
        'X-Peer-Sig': crypto.sign(null, payload(method, peer.id, path, time, body), privateKey).toString('base64'),
      },
      body: body || undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* réponse illisible */
    }
    if (!res.ok || !data) throw new HttpError(502, (data && data.error) || `Réponse ${res.status} de l'autre installation.`);
    return data;
  }

  async function hello(url, id) {
    let r;
    try {
      const res = await fetch(checkUrl(url) + '/api/peer/hello', { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      r = await res.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `L'installation ${url} est injoignable.`);
    }
    if (!r || r.id !== id) throw new HttpError(502, `L'adresse ${url} ne correspond pas à l'installation attendue.`);
    return r;
  }

  function verify(req, raw, publicKey) {
    const time = String(req.headers['x-peer-time'] || '');
    if (!(Math.abs(Date.now() - Number(time)) < CLOCK_SKEW)) throw new HttpError(403, "L'horloge d'une des deux installations est fausse.");
    let ok = false;
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
      ok = key.asymmetricKeyType === 'ed25519'
        && crypto.verify(null, payload(req.method, self.id, req.url, time, raw), key, Buffer.from(String(req.headers['x-peer-sig'] || ''), 'base64'));
    } catch {
      /* signature illisible */
    }
    if (!ok) throw new HttpError(403, 'Signature invalide.');
  }

  // ---------- Hôtes d'un cercle ----------

  async function registry(db) {
    if (!/^c_[a-z0-9]{16}$/.test(db)) throw new HttpError(404, 'Groupe introuvable.');
    const r = await couch('GET', `/${APP_DB}/${enc(circleDocId(db))}`);
    return r.status === 200 ? r.data : null;
  }

  // Les autres hôtes actifs. « seed » : l'hôte qui nous a invités, connu avant la première copie.
  async function peersOf(reg) {
    const docs = await listDocs(reg.db, 'host:');
    const me = docs.find((h) => h.id === self.id);
    if (me && me.removed) return [];
    const out = docs.filter((h) => h.id !== self.id && !h.removed && h._id === 'host:' + h.id);
    if (reg.seed && !docs.some((h) => h.id === reg.seed.id)) out.push(reg.seed);
    return out;
  }

  async function authPeer(req, raw, db) {
    const reg = await registry(db);
    const id = String(req.headers['x-peer-id'] || '');
    const peer = reg && (await peersOf(reg)).find((h) => h.id === id);
    if (!peer) throw new HttpError(403, "Cette installation n'héberge pas (ou plus) ce groupe.");
    verify(req, raw, peer.publicKey);
    return { reg, peer };
  }

  async function removeHost(db, id) {
    const stamp = new Date().toISOString();
    await upsert(db, 'host:' + id, (d) => (d && !d.removed ? { ...d, removed: true, removedAt: stamp } : null));
    for (const m of await listDocs(db, 'member:')) {
      if (!m.removed && m.name.endsWith('@' + id)) {
        await upsert(db, m._id, (d) => (d ? { ...d, removed: true, removedAt: stamp } : null));
      }
    }
    await applySecurity(db);
  }

  // ---------- Réplication ----------

  const TYPES = { item: 'item:', loan: 'loan:', request: 'req:', wanted: 'want:', member: 'member:', host: 'host:' };
  const acceptId = (id) => id === 'circle:meta' || Object.values(TYPES).some((p) => id.startsWith(p));
  function acceptDoc(d) {
    if (!d || typeof d._id !== 'string' || !acceptId(d._id)) return false;
    if (d._deleted) return true;
    if (d._id === 'circle:meta') return d.type === 'circle' && !d._attachments;
    if (!Object.hasOwn(TYPES, d.type) || !d._id.startsWith(TYPES[d.type])) return false;
    if (d.type === 'member' && d._id !== 'member:' + d.name) return false;
    if (d.type === 'host' && (d._id !== 'host:' + d.id || d.id !== fingerprint(String(d.publicKey)))) return false;
    return d.type === 'item' || !d._attachments;
  }

  // Deux hôtes ont modifié le même membre (ou hôte) chacun de son côté : un retrait l'emporte sur le reste.
  async function settle(db, id) {
    const r = await couch('GET', `/${db}/${enc(id)}?conflicts=true`);
    if (r.status !== 200 || !r.data._conflicts) return;
    const { _conflicts, ...winner } = r.data;
    let keep = winner;
    for (const rev of _conflicts) {
      const c = await couch('GET', `/${db}/${enc(id)}?rev=${rev}`);
      if (c.status === 200 && c.data.removed && !keep.removed && !((keep.joinedAt || keep.addedAt || '') > (c.data.removedAt || ''))) {
        keep = { ...c.data, _rev: winner._rev };
      }
    }
    if (keep !== winner) await couch('PUT', `/${db}/${enc(id)}`, keep);
    for (const rev of _conflicts) await couch('DELETE', `/${db}/${enc(id)}?rev=${rev}`);
  }

  async function pull(db, peer, st, wait) {
    const q = new URLSearchParams({ since: st.since, wait: wait ? '1' : '0' });
    const ch = await peerFetch(peer, 'GET', `/api/peer/db/${db}/changes?${q}`);
    const revs = {};
    for (const row of ch.results) if (acceptId(row.id)) revs[row.id] = row.changes.map((c) => c.rev);
    let structural = false;
    if (Object.keys(revs).length) {
      const diff = await couchOk('POST', `/${db}/_revs_diff`, revs);
      const need = Object.entries(diff).flatMap(([id, x]) => x.missing.map((rev) => ({ id, rev })));
      for (let i = 0; i < need.length; i += 10) {
        const got = await peerFetch(peer, 'POST', `/api/peer/db/${db}/docs`, { docs: need.slice(i, i + 10) }, 180_000);
        const docs = got.results.flatMap((x) => x.docs.map((y) => y.ok)).filter(acceptDoc);
        if (!docs.length) continue;
        await couchOk('POST', `/${db}/_bulk_docs`, { docs, new_edits: false });
        for (const d of docs) {
          if (/^(member|host):|^circle:meta$/.test(d._id)) {
            structural = true;
            await settle(db, d._id);
          }
        }
      }
    }
    if (structural) await applySecurity(db);
    st.since = ch.last_seq;
    return ch.results.length;
  }

  const loops = new Map(); // « db|hôte » -> { peer, stop, since, lastOk, error }

  async function loop(db, st) {
    let backoff = 2000;
    let scanned = Date.now();
    while (!st.stop) {
      try {
        if (Date.now() - scanned > RESCAN) {
          scanned = Date.now();
          st.since = '0';
        }
        await pull(db, st.peer, st, true);
        st.lastOk = new Date().toISOString();
        st.error = null;
        backoff = 2000;
      } catch (e) {
        if (st.stop) return;
        if (!st.error) console.warn(`Synchro ${db} <- ${st.peer.name} : ${e.message}`);
        st.error = e instanceof HttpError && e.message ? e.message : 'injoignable';
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  let supervising = false;
  async function supervise() {
    if (supervising) return;
    supervising = true;
    try {
      const wanted = new Map();
      for (const reg of await listDocs(APP_DB, 'circle:')) {
        for (const p of await peersOf(reg)) wanted.set(`${reg.db}|${p.id}`, { db: reg.db, peer: p });
      }
      for (const [k, st] of loops) {
        const w = wanted.get(k);
        if (!w || w.peer.url !== st.peer.url) {
          st.stop = true;
          loops.delete(k);
        }
      }
      for (const [k, w] of wanted) {
        if (loops.has(k)) continue;
        const st = { peer: w.peer, stop: false, since: '0', lastOk: null, error: null };
        loops.set(k, st);
        loop(w.db, st);
      }
    } catch (e) {
      console.warn('Synchro entre installations :', e.message);
    } finally {
      supervising = false;
    }
  }

  async function start() {
    for (const reg of await listDocs(APP_DB, 'circle:')) {
      for (const p of await peersOf(reg)) {
        // Prévient les autres d'un éventuel changement d'adresse.
        peerFetch(p, 'POST', `/api/peer/db/${reg.db}/announce`, { url: self.url, name: self.name }, 15_000).catch(() => {});
      }
    }
    await supervise();
    setInterval(supervise, 5000).unref();
  }

  // ---------- Pour l'appli ----------

  async function hostsOf(db) {
    const docs = (await listDocs(db, 'host:')).filter((h) => !h.removed || h.id === self.id);
    return docs.map((h) => {
      const st = loops.get(`${db}|${h.id}`);
      return { id: h.id, name: h.name, url: h.url, self: h.id === self.id, removed: !!h.removed, lastOk: st ? st.lastOk : null, error: st ? st.error : null };
    });
  }

  async function createHostInvite(db, user) {
    checkUrl(self.url);
    const secret = crypto.randomBytes(18).toString('base64url');
    await couchOk('PUT', `/${APP_DB}/${enc('hostinv:' + sha256(secret).digest('hex'))}`, {
      type: 'hostinvite', circle: db, createdBy: user.name, expiresAt: new Date(Date.now() + INVITE_TTL).toISOString(), used: false,
    });
    return 'PJ1.' + Buffer.from(JSON.stringify({ u: self.url, i: self.id, d: db, s: secret })).toString('base64url');
  }

  // Côté invité : le propriétaire de cette installation accepte d'héberger un cercle.
  async function acceptHostInvite(codeRaw, user) {
    let c;
    try {
      const m = /PJ1\.([A-Za-z0-9_-]+)/.exec(String(codeRaw).replace(/\s+/g, ''));
      c = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    } catch {
      throw new HttpError(400, "Ce code d'hébergement est illisible.");
    }
    const url = checkUrl(c.u);
    const db = String(c.d);
    checkUrl(self.url);
    const old = await registry(db);
    if (c.i === self.id) throw new HttpError(400, 'Ce code vient de cette installation : saisissez-le chez votre voisin.');
    if (old) {
      // Retour après une exclusion (dont on n'a pas forcément été prévenu). L'inviteur doit être un hôte déjà
      // connu de ce cercle : un code ne doit jamais pouvoir viser un cercle privé d'ici.
      const docs = await listDocs(db, 'host:');
      const me = docs.find((h) => h.id === self.id);
      const st = loops.get(`${db}|${c.i}`);
      const cut = (me && me.removed) || !st || st.error;
      if (!docs.some((h) => h.id === c.i) || !cut) throw new HttpError(409, 'Ce groupe est déjà hébergé ici.');
    }
    await hello(url, c.i);
    const r = await peerFetch({ id: c.i, url }, 'POST', '/api/peer/join', {
      db, secret: c.s, host: self, user: { name: user.name, displayName: user.displayName },
    });
    if (!r.host || r.host.id !== c.i || fingerprint(String(r.host.publicKey)) !== c.i) throw new HttpError(502, "Réponse incohérente de l'autre installation.");
    const mk = await couch('PUT', `/${db}`);
    if (!mk.ok && mk.status !== 412) throw new Error(`création ${db} -> ${mk.status}`);
    await applySecurity(db); // fermée à tous tant que les membres ne sont pas copiés
    await ensureDesign(db);
    const seed = { id: c.i, name: r.host.name, url, publicKey: r.host.publicKey };
    await upsert(APP_DB, circleDocId(db), (d) => ({ ...(d || {}), type: 'circle', db, createdAt: new Date().toISOString(), seed }));
    const st = { since: '0' };
    while (await pull(db, seed, st, false));
    await applySecurity(db);
    supervise();
    return db;
  }

  // Côté hôte existant : une installation se présente avec un code.
  async function handleJoin(req, raw, b) {
    const h = b.host || {};
    const pub = String(h.publicKey || '');
    if (!/^[a-z2-7]{12}$/.test(String(h.id)) || fingerprint(pub) !== h.id || h.id !== req.headers['x-peer-id']) throw new HttpError(400, 'Identité invalide.');
    verify(req, raw, pub);
    const userName = String((b.user && b.user.name) || '');
    if (!/^[a-z0-9][a-z0-9_.-]{2,29}@[a-z2-7]{12}$/.test(userName) || !userName.endsWith('@' + h.id)) throw new HttpError(400, 'Utilisateur invalide.');
    const displayName = String(b.user.displayName || userName).slice(0, 40);
    const invId = 'hostinv:' + sha256(String(b.secret)).digest('hex');
    const bad = new HttpError(403, "Code d'hébergement invalide, expiré ou déjà utilisé.");
    const inv = await couch('GET', `/${APP_DB}/${enc(invId)}`);
    const valid = (x) => x && x.circle === b.db && !x.used && Date.parse(x.expiresAt) > Date.now();
    if (inv.status !== 200 || !valid(inv.data) || !(await registry(b.db))) throw bad;
    const author = await couch('GET', `/${b.db}/${enc('member:' + inv.data.createdBy)}`);
    if (author.status !== 200 || author.data.removed || author.data.role !== 'admin') throw bad;
    const url = checkUrl(h.url);
    await hello(url, h.id); // l'autre doit être joignable, sinon rien ne circulerait dans ce sens
    await upsert(APP_DB, invId, (x) => {
      if (!valid(x)) throw bad;
      return { ...x, used: true, usedBy: h.id };
    });
    const now = new Date().toISOString();
    await upsert(b.db, 'host:' + h.id, (d) => ({
      ...(d || {}), ...hostDoc({ id: h.id, name: String(h.name || 'sans nom').slice(0, 40), url, publicKey: pub }), addedAt: now, addedBy: inv.data.createdBy,
    }));
    await upsert(b.db, 'member:' + userName, (d) => (d && !d.removed
      ? { ...d, role: 'admin' }
      : { ...(d || {}), type: 'member', name: userName, displayName, role: 'admin', joinedAt: now, invitedBy: inv.data.createdBy, removed: false }));
    await applySecurity(b.db);
    supervise();
    return { ok: true, host: { id: self.id, name: self.name, publicKey: self.publicKey } };
  }

  // Cesser d'héberger : on ne supprime la copie locale qu'une fois les données récupérées par un autre hôte.
  async function leave(db) {
    const reg = await registry(db);
    const peers = reg ? await peersOf(reg) : [];
    if (!peers.length) return;
    const res = await Promise.allSettled(peers.map((p) => peerFetch(p, 'POST', `/api/peer/db/${db}/leave`, {}, 120_000)));
    if (!res.some((r) => r.status === 'fulfilled')) {
      throw new HttpError(503, "Aucune autre installation n'est joignable pour reprendre ce groupe. Réessayez plus tard.");
    }
    for (const [k, st] of loops) {
      if (k.startsWith(db + '|')) {
        st.stop = true;
        loops.delete(k);
      }
    }
  }

  function mountRoutes(route, rateLimit) {
    route('GET', /^\/api\/peer\/hello$/, async () => ({ app: 'partajoie', protocol: 1, id: self.id, name: self.name }));

    route('POST', /^\/api\/peer\/join$/, async (ctx) => {
      rateLimit(ctx.req, 'peer-join', 20, 3600_000);
      return handleJoin(ctx.req, ctx.raw, ctx.body);
    });

    route('GET', /^\/api\/peer\/db\/(c_[a-z0-9]+)\/changes$/, async (ctx, db) => {
      await authPeer(ctx.req, ctx.raw, db);
      const feed = ctx.query.get('wait') === '1' ? '&feed=longpoll&timeout=20000' : '';
      const r = await couchOk('GET', `/${db}/_changes?style=all_docs&limit=100&since=${enc(ctx.query.get('since') || '0')}${feed}`);
      return { results: r.results.map((x) => ({ id: x.id, changes: x.changes })), last_seq: r.last_seq };
    });

    route('POST', /^\/api\/peer\/db\/(c_[a-z0-9]+)\/docs$/, async (ctx, db) => {
      await authPeer(ctx.req, ctx.raw, db);
      const docs = (Array.isArray(ctx.body.docs) ? ctx.body.docs : []).slice(0, 10)
        .map((d) => ({ id: String(d.id), rev: String(d.rev) })).filter((d) => acceptId(d.id));
      return couchOk('POST', `/${db}/_bulk_get?revs=true&attachments=true`, { docs });
    });

    route('POST', /^\/api\/peer\/db\/(c_[a-z0-9]+)\/announce$/, async (ctx, db) => {
      const { peer } = await authPeer(ctx.req, ctx.raw, db);
      const url = checkUrl(ctx.body.url);
      const name = String(ctx.body.name || peer.name).slice(0, 40);
      await upsert(db, 'host:' + peer.id, (d) => (d && (d.url !== url || d.name !== name) ? { ...d, url, name } : null));
      return { ok: true };
    });

    route('POST', /^\/api\/peer\/db\/(c_[a-z0-9]+)\/leave$/, async (ctx, db) => {
      const { peer } = await authPeer(ctx.req, ctx.raw, db);
      const st = { since: '0' };
      while (await pull(db, peer, st, false)); // dernières nouveautés avant son départ
      await removeHost(db, peer.id);
      return { ok: true };
    });
  }

  return {
    initSelf, ensureSelfHost, start, supervise, mountRoutes, hostsOf, createHostInvite, acceptHostInvite, removeHost, leave,
    get self() { return self; },
  };
}
