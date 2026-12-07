// API de gestion : comptes, Emprunteurs Agréés, invitations (parrainage).
// Aucune dépendance externe : Node 20+ uniquement.
import http from 'node:http';
import crypto from 'node:crypto';
import validatePartage from './validate_doc_update.js';
import { createFederation } from './federation.js';
import { migrate } from './migrate.js';

const COUCH = (process.env.COUCHDB_URL || 'http://couchdb:5984').replace(/\/+$/, '');
const ADMIN_AUTH =
  'Basic ' +
  Buffer.from(`${process.env.COUCHDB_USER || 'admin'}:${process.env.COUCHDB_PASSWORD || ''}`).toString('base64');
const SETUP_CODE = (process.env.SETUP_CODE || '').trim();
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const PORT = Number(process.env.PORT || 3000);
const APP_DB = 'partage_app';
const DESIGN_SOURCE = validatePartage.toString();
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// Sources de fiches de livres (modifiables par variables d'environnement, utile pour les tests).
const GOOGLE_BOOKS_URL = process.env.GOOGLE_BOOKS_URL || 'https://www.googleapis.com/books/v1/volumes';
const OPENLIBRARY_URL = process.env.OPENLIBRARY_URL || 'https://openlibrary.org/api/books';
const OPENLIBRARY_COVERS_URL = process.env.OPENLIBRARY_COVERS_URL || 'https://covers.openlibrary.org/b/isbn';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- Accès à CouchDB ----------

async function couch(method, path, body, opts = {}) {
  const headers = { Accept: 'application/json' };
  if (opts.auth !== 'none') headers.Authorization = ADMIN_AUTH;
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(COUCH + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: res.status, ok: res.ok, data };
}

async function couchOk(method, path, body) {
  const r = await couch(method, path, body);
  if (!r.ok) {
    throw new Error(`CouchDB ${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  }
  return r.data;
}

const enc = encodeURIComponent;

// Lit un document, applique fn(doc|null) -> nouveau doc (ou null pour ne rien faire), réessaie en cas de conflit.
async function upsert(db, id, fn) {
  for (let i = 0; i < 6; i++) {
    const cur = await couch('GET', `/${db}/${enc(id)}`);
    const doc = cur.status === 200 ? cur.data : null;
    const next = await fn(doc ? structuredClone(doc) : null);
    if (!next) return doc;
    next._id = id;
    if (doc) next._rev = doc._rev;
    const put = await couch('PUT', `/${db}/${enc(id)}`, next);
    if (put.ok) return { ...next, _rev: put.data.rev };
    if (put.status !== 409) throw new Error(`upsert ${db}/${id} -> ${put.status} ${JSON.stringify(put.data)}`);
  }
  throw new HttpError(409, 'Conflit de mise à jour, réessayez.');
}

async function deleteDoc(db, id) {
  const cur = await couch('GET', `/${db}/${enc(id)}`);
  if (cur.status !== 200) return;
  await couch('DELETE', `/${db}/${enc(id)}?rev=${cur.data._rev}`);
}

async function listDocs(db, prefix) {
  const start = enc(JSON.stringify(prefix));
  const end = enc(JSON.stringify(prefix + '￰'));
  const r = await couchOk('GET', `/${db}/_all_docs?startkey=${start}&endkey=${end}&include_docs=true`);
  return r.rows.map((row) => row.doc);
}

// ---------- Utilitaires ----------

const hits = new Map();
function rateLimit(req, key, max, windowMs) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const k = `${key}|${ip}`;
  const now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw new HttpError(429, 'Trop de tentatives, réessayez dans quelques minutes.');
  arr.push(now);
  hits.set(k, arr);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) {
    const recent = arr.filter((t) => now - t < 3600_000);
    if (recent.length) hits.set(k, recent);
    else hits.delete(k);
  }
}, 600_000).unref();

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Codes d'invitation : un mot court (récup, nature, bons sentiments) + 4 caractères, ex. ABEILLE-7K2P.
// Les anciens codes de 10 caractères restent valables.
const CODE_WORDS = [
  'TROC', 'RECUP', 'COMPOST', 'GLANE', 'SEVE', 'MOUSSE', 'TREFLE', 'RUCHE', 'ABEILLE', 'JOIE',
  'SOURIRE', 'BRIN', 'PRAIRIE', 'LIERRE', 'FOUGERE', 'MERCI', 'BONHEUR', 'PLUME', 'NID', 'HERBE',
  'POTAGER', 'RECYCLE', 'BRICOLE', 'ENTRAIDE', 'SOLEIL', 'ROSEE', 'CHENE', 'ERABLE', 'ORTIE', 'GRAINE',
  'SEMIS', 'VERGER', 'SENTIER', 'HIBOU', 'MESANGE', 'MIEL', 'BISOUS', 'CALIN', 'RIRE', 'GAIETE',
  'DOUCEUR', 'CHOUETTE', 'ROBINET', 'RAMASSE', 'REPARE', 'BRANCHE', 'PETALE', 'CIGALE', 'LUCIOLE', 'COCON',
];
function makeCode() {
  const word = CODE_WORDS[crypto.randomInt(CODE_WORDS.length)];
  let tail = '';
  for (let i = 0; i < 4; i++) tail += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return { code: word + tail, display: `${word}-${tail}` };
}
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');


function cleanText(v, max, label, { required = false } = {}) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (required && !s) throw new HttpError(400, `${label} obligatoire.`);
  if (s.length > max) throw new HttpError(400, `${label} trop long (${max} caractères maximum).`);
  return s;
}

function assertDbName(db) {
  if (!/^c_[a-z0-9]{16}$/.test(db)) throw new HttpError(404, 'Groupe introuvable.');
}

// Lecture sûre de la liste des membres : sans cela, l'identifiant « constructor » (propriété native
// de tout objet JavaScript) passerait pour membre de tous les groupes.
const memberOf = (circle, name) =>
  circle.members && Object.hasOwn(circle.members, name) ? circle.members[name] : undefined;
const RESERVED_NAMES = new Set(['constructor', 'admin', (process.env.COUCHDB_USER || 'admin').toLowerCase()]);

const userDocId = (name) => `org.couchdb.user:${name}`;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new HttpError(413, 'Requête trop volumineuse.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (!size) return { raw, body: {} };
  try {
    return { raw, body: JSON.parse(raw.toString('utf8')) || {} };
  } catch {
    throw new HttpError(400, 'Requête illisible.');
  }
}

// ---------- Utilisateurs ----------

let usersExist = false;
async function hasUsers() {
  if (usersExist) return true;
  const start = enc(JSON.stringify('org.couchdb.user:'));
  const end = enc(JSON.stringify('org.couchdb.user:￰'));
  const r = await couchOk('GET', `/_users/_all_docs?startkey=${start}&endkey=${end}&limit=1`);
  usersExist = r.rows.length > 0;
  return usersExist;
}

async function currentUser(req) {
  const cookie = req.headers.cookie;
  if (!cookie) throw new HttpError(401, 'Connexion requise.');
  const r = await couch('GET', '/_session', undefined, { auth: 'none', cookie });
  const name = r.data && r.data.userCtx && r.data.userCtx.name;
  if (!name) throw new HttpError(401, 'Connexion requise.');
  const u = await couch('GET', `/_users/${enc(userDocId(name))}`);
  return {
    name,
    login: name.split('@')[0],
    displayName: (u.data && u.data.displayName) || name.split('@')[0],
    serverAdmin: !!(u.data && u.data.serverAdmin),
  };
}

async function createUser({ username, password, displayName, serverAdmin }) {
  if (!/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(username)) {
    throw new HttpError(400, "Identifiant : 3 à 30 caractères (minuscules, chiffres, . _ -).");
  }
  if (RESERVED_NAMES.has(username)) throw new HttpError(409, 'Cet identifiant est déjà pris.');
  if (String(password).length < 8 || String(password).length > 200) {
    throw new HttpError(400, 'Mot de passe : 8 caractères minimum.');
  }
  const dn = cleanText(displayName || username, 40, 'Nom affiché', { required: true });
  // Identifiant unique entre toutes les installations : « nom@serveur ». On se connecte avec le nom seul.
  const name = `${username}@${fed.self.id}`;
  const r = await couch('PUT', `/_users/${enc(userDocId(name))}`, {
    name,
    ...(serverAdmin ? { serverAdmin: true } : {}),
    password,
    roles: [],
    type: 'user',
    displayName: dn,
  });
  if (r.status === 409) throw new HttpError(409, 'Cet identifiant est déjà pris.');
  if (!r.ok) throw new Error(`création utilisateur -> ${r.status} ${JSON.stringify(r.data)}`);
  usersExist = true;
  return { name, displayName: dn };
}

// ---------- Cercles ----------

const circleDocId = (db) => `circle:${db}`;

async function ensureDesign(db) {
  await upsert(db, '_design/partage', (doc) => {
    if (doc && doc.validate_doc_update === DESIGN_SOURCE) return null;
    return { validate_doc_update: DESIGN_SOURCE };
  });
}

// Droits d'accès à la base du groupe, d'après ses fiches membres. Le rôle « _admin » garantit que la base
// n'est jamais ouverte à tous, même sans aucun membre.
async function applySecurity(db) {
  const names = (await listDocs(db, 'member:')).filter((m) => !m.removed).map((m) => m.name).sort();
  // Réglage « prêts sans confirmation », lu par les règles d'écriture (validate_doc_update.js).
  const meta = await couch('GET', `/${db}/circle:meta`);
  const free = !!(meta.status === 200 && meta.data.settings && meta.data.settings.noConfirm === true);
  const cur = await couch('GET', `/${db}/_security`);
  const old = cur.data && cur.data.members;
  if (old && !!cur.data.sansConfirmation === free && JSON.stringify(old.names) === JSON.stringify(names) && (old.roles || []).includes('_admin')) return;
  await couchOk('PUT', `/${db}/_security`, {
    admins: { names: [], roles: ['_admin'] },
    members: { names, roles: ['_admin'] },
    ...(free ? { sansConfirmation: true } : {}),
  });
}

const fed = createFederation({ couch, couchOk, upsert, listDocs, enc, HttpError, APP_DB, PUBLIC_URL, applySecurity, ensureDesign, circleDocId });

const ensureMeta = (c) => upsert(c.db, 'circle:meta', (doc) => (doc ? null : {
  type: 'circle', db: c.db, name: c.name, description: c.description || '', settings: c.settings, createdAt: c.createdAt,
}));

// Un groupe = sa base : « circle:meta » (réglages) et « member:… » (membres, retirés compris), répliqués entre
// hôtes. La base de l'API ne garde que la liste des groupes hébergés ici.
async function getCircle(db) {
  assertDbName(db);
  const reg = await couch('GET', `/${APP_DB}/${enc(circleDocId(db))}`);
  if (reg.status !== 200) throw new HttpError(404, 'Groupe introuvable.');
  const [meta, docs] = await Promise.all([couch('GET', `/${db}/circle%3Ameta`), listDocs(db, 'member:')]);
  const members = Object.create(null);
  for (const m of docs) {
    if (!m.removed) members[m.name] = { displayName: m.displayName, role: m.role, joinedAt: m.joinedAt, invitedBy: m.invitedBy };
  }
  const d = meta.status === 200 ? meta.data : {};
  return { db, name: d.name || 'Groupe', description: d.description || '', settings: d.settings || {}, members };
}

async function requireMember(db, username) {
  const circle = await getCircle(db);
  const m = memberOf(circle, username);
  if (!m) throw new HttpError(404, 'Groupe introuvable.');
  return { circle, member: m };
}

async function requireAdmin(db, username) {
  const r = await requireMember(db, username);
  if (r.member.role !== 'admin') throw new HttpError(403, "Réservé aux administrateurs du groupe.");
  return r;
}

async function createCircle(user, name, description) {
  const db = 'c_' + crypto.randomBytes(8).toString('hex');
  await couchOk('PUT', `/${db}`);
  await couchOk('PUT', `/${db}/_security`, { admins: { names: [], roles: ['_admin'] }, members: { names: [], roles: ['_admin'] } });
  await ensureDesign(db);
  const now = new Date().toISOString();
  await ensureMeta({ db, name, description, settings: { membersCanInvite: true }, createdAt: now });
  await upsert(db, `member:${user.name}`, () => memberDoc(user, 'admin', null));
  await fed.ensureSelfHost(db);
  await applySecurity(db);
  await couchOk('PUT', `/${APP_DB}/${enc(circleDocId(db))}`, { type: 'circle', db, createdAt: now, createdBy: user.name });
  return getCircle(db);
}

const memberDoc = (user, role, invitedBy) => ({
  type: 'member', name: user.name, displayName: user.displayName, role, joinedAt: new Date().toISOString(), invitedBy, removed: false,
});

async function addMember(db, user, invitedBy) {
  await getCircle(db);
  await upsert(db, `member:${user.name}`, (d) => (d && !d.removed ? null : { ...(d || {}), ...memberDoc(user, 'member', invitedBy || null) }));
  await applySecurity(db);
  return getCircle(db);
}

// Le retrait est noté dans la fiche (plutôt que de l'effacer) pour l'emporter sur une modification faite ailleurs.
async function removeMember(db, username) {
  await upsert(db, `member:${username}`, (d) => (d && !d.removed ? { ...d, removed: true, removedAt: new Date().toISOString() } : null));
  await applySecurity(db);
}

function circleSummary(circle, username) {
  const me = memberOf(circle, username);
  return {
    db: circle.db,
    name: circle.name,
    description: circle.description || '',
    role: me.role,
    memberCount: Object.keys(circle.members).length,
    canInvite: me.role === 'admin' || !!(circle.settings && circle.settings.membersCanInvite),
    settings: circle.settings,
  };
}

async function circlesOf(username) {
  const all = await Promise.all((await listDocs(APP_DB, 'circle:')).map((c) => getCircle(c.db).catch(() => null)));
  return all.filter((c) => c && memberOf(c, username));
}

// ---------- Invitations ----------

async function findInvite(codeRaw) {
  const code = normCode(codeRaw);
  if (code.length < 7 || code.length > 16) throw new HttpError(404, "Code d'invitation invalide ou expiré.");
  const r = await couch('GET', `/${APP_DB}/${enc('inv:' + code)}`);
  if (r.status !== 200) throw new HttpError(404, "Code d'invitation invalide ou expiré.");
  const inv = r.data;
  if (new Date(inv.expiresAt).getTime() < Date.now() || inv.uses >= inv.maxUses) {
    throw new HttpError(404, "Code d'invitation invalide ou expiré.");
  }
  return inv;
}

async function consumeInvite(code) {
  await upsert(APP_DB, 'inv:' + code, (inv) => {
    if (!inv) throw new HttpError(404, "Code d'invitation invalide ou expiré.");
    if (inv.uses >= inv.maxUses || new Date(inv.expiresAt).getTime() < Date.now()) {
      throw new HttpError(404, "Code d'invitation invalide ou expiré.");
    }
    inv.uses += 1;
    return inv;
  });
}


// ---------- Livres : recherche par ISBN ----------

function ean13Check(d12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

// Retourne l'ISBN-13 (chiffres seuls) si le code est un ISBN valide (10 ou 13 chiffres), sinon null.
function toIsbn13(raw) {
  const s = String(raw || '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(s)) {
    if (!/^97[89]/.test(s)) return null;
    return ean13Check(s.slice(0, 12)) === s[12] ? s : null;
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += (10 - i) * Number(s[i]);
    sum += s[9] === 'X' ? 10 : Number(s[9]);
    if (sum % 11 !== 0) return null;
    const core = '978' + s.slice(0, 9);
    return core + ean13Check(core);
  }
  return null;
}

const ALLOWED_HOSTS = [
  /(^|\.)googleapis\.com$/, /(^|\.)google\.com$/, /(^|\.)googleusercontent\.com$/, /(^|\.)gstatic\.com$/,
  /(^|\.)openlibrary\.org$/, /(^|\.)archive\.org$/,
];
for (const u of [GOOGLE_BOOKS_URL, OPENLIBRARY_URL, OPENLIBRARY_COVERS_URL]) {
  try {
    const h = new URL(u).hostname;
    ALLOWED_HOSTS.push(new RegExp(`^${h.replace(/\./g, '\\.')}$`));
  } catch {
    /* URL invalide : ignorée */
  }
}

// Appel sortant limité aux sites de livres connus, redirections vérifiées une par une.
async function safeFetch(url, headers = {}) {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if ((u.protocol !== 'https:' && !(local && u.protocol === 'http:')) || !ALLOWED_HOSTS.some((r) => r.test(u.hostname))) {
      throw new Error('Hôte non autorisé : ' + u.hostname);
    }
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': 'Partajoie/1.0 (appli auto-hébergée)', ...headers },
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      current = new URL(res.headers.get('location'), current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Trop de redirections');
}

const yearOf = (s) => {
  const m = String(s || '').match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return m ? Number(m[1]) : null;
};
const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

async function fromGoogleBooks(isbn) {
  const q = new URLSearchParams({ q: `isbn:${isbn}`, maxResults: '1', printType: 'books' });
  const res = await safeFetch(`${GOOGLE_BOOKS_URL}?${q}`);
  if (!res.ok) throw new Error(`Google Books ${res.status}`);
  const data = await res.json();
  const v = data && data.items && data.items[0] && data.items[0].volumeInfo;
  if (!v || !v.title) return null;
  let cover = v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail);
  if (cover) cover = cover.replace(/^http:/, 'https:').replace('&edge=curl', '');
  return {
    title: clip(v.title, 120),
    subtitle: clip(v.subtitle, 120),
    authors: (v.authors || []).slice(0, 5).map((a) => clip(a, 80)),
    publisher: clip(v.publisher, 80),
    year: yearOf(v.publishedDate),
    pages: Number(v.pageCount) || null,
    description: clip(v.description, 500),
    coverUrl: cover || null,
    source: 'Google Books',
  };
}

async function fromOpenLibrary(isbn) {
  const q = new URLSearchParams({ bibkeys: `ISBN:${isbn}`, format: 'json', jscmd: 'data' });
  const res = await safeFetch(`${OPENLIBRARY_URL}?${q}`);
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  const data = await res.json();
  const v = data && data[`ISBN:${isbn}`];
  if (!v || !v.title) return null;
  return {
    title: clip(v.title, 120),
    subtitle: clip(v.subtitle, 120),
    authors: (v.authors || []).slice(0, 5).map((a) => clip(a && a.name, 80)).filter(Boolean),
    publisher: clip(v.publishers && v.publishers[0] && v.publishers[0].name, 80),
    year: yearOf(v.publish_date),
    pages: Number(v.number_of_pages) || null,
    description: '',
    coverUrl: (v.cover && (v.cover.medium || v.cover.large || v.cover.small)) || null,
    source: 'Open Library',
  };
}

// Cherche d'abord dans le cache, puis auprès des sources. Un échec réseau n'est jamais mis en cache.
async function lookupIsbn(isbn) {
  const cacheId = 'isbn:' + isbn;
  const cached = await couch('GET', `/${APP_DB}/${enc(cacheId)}`);
  if (cached.status === 200) {
    const c = cached.data;
    if (c.found || Date.now() - Date.parse(c.checkedAt) < 86400_000) return c;
  }
  let info = null;
  let failures = 0;
  for (const source of [fromGoogleBooks, fromOpenLibrary]) {
    try {
      info = await source(isbn);
    } catch (e) {
      failures++;
      console.warn('Recherche ISBN :', e.message);
    }
    if (info) break;
  }
  if (!info && failures === 2) return { isbn, found: false, unavailable: true };
  const result = { isbn, found: !!info, ...(info || {}), checkedAt: new Date().toISOString() };
  if (!info && failures > 0) return { isbn, found: false }; // une source en panne : on ne mémorise pas le « introuvable »
  await upsert(APP_DB, cacheId, () => ({ type: 'isbn-cache', ...result }));
  return result;
}

async function fetchCover(isbn, info) {
  const candidates = [];
  if (info && info.coverUrl) candidates.push(info.coverUrl);
  candidates.push(`${OPENLIBRARY_COVERS_URL}/${isbn}-M.jpg?default=false`);
  for (const url of candidates) {
    try {
      const res = await safeFetch(url);
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 1_500_000 || buf.length < 500) continue;
      return { type, buf };
    } catch (e) {
      console.warn('Couverture ISBN :', e.message);
    }
  }
  return null;
}

// ---------- Routes ----------

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/health$/, async () => ({ ok: true }));

route('GET', /^\/api\/status$/, async () => ({ setupNeeded: !(await hasUsers()), server: { id: fed.self.id, name: fed.self.name } }));

route('GET', /^\/api\/me$/, async (ctx) => {
  const user = await currentUser(ctx.req);
  const circles = (await circlesOf(user.name)).map((c) => circleSummary(c, user.name));
  return { user, circles, publicUrl: PUBLIC_URL, server: { id: fed.self.id, name: fed.self.name } };
});

route('POST', /^\/api\/signup$/, async (ctx) => {
  rateLimit(ctx.req, 'signup', 10, 3600_000);
  const b = ctx.body;
  const username = String(b.username || '').trim().toLowerCase();
  if (!(await hasUsers())) {
    if (!SETUP_CODE || !safeEqual(String(b.code || '').trim(), SETUP_CODE)) {
      throw new HttpError(403, 'Code de création du premier compte incorrect.');
    }
    const user = await createUser({ username, password: b.password, displayName: b.displayName, serverAdmin: true });
    return { ok: true, user, first: true };
  }
  const inv = await findInvite(b.code);
  const user = await createUser({ username, password: b.password, displayName: b.displayName });
  await consumeInvite(inv.code);
  if (inv.circle) await addMember(inv.circle, user, inv.createdBy);
  return { ok: true, user, circle: inv.circle || null };
});

route('GET', /^\/api\/invites\/([A-Za-z0-9-]+)$/, async (ctx, code) => {
  rateLimit(ctx.req, 'invite-lookup', 30, 600_000);
  if (!(await hasUsers())) throw new HttpError(404, "Code d'invitation invalide ou expiré.");
  const inv = await findInvite(code);
  let circleName = null;
  if (inv.circle) {
    circleName = (await getCircle(inv.circle)).name;
  }
  const inviter = await couch('GET', `/_users/${enc(userDocId(inv.createdBy))}`);
  return {
    valid: true,
    circleName,
    inviterName: (inviter.data && inviter.data.displayName) || inv.createdBy,
  };
});

route('POST', /^\/api\/join$/, async (ctx) => {
  rateLimit(ctx.req, 'join', 20, 3600_000);
  const user = await currentUser(ctx.req);
  const inv = await findInvite(ctx.body.code);
  if (!inv.circle) throw new HttpError(400, "Cette invitation ne concerne aucun groupe.");
  const circle = await getCircle(inv.circle);
  if (memberOf(circle, user.name)) return { ok: true, circle: circleSummary(circle, user.name), already: true };
  await consumeInvite(inv.code);
  const updated = await addMember(inv.circle, user, inv.createdBy);
  return { ok: true, circle: circleSummary(updated, user.name) };
});

route('POST', /^\/api\/circles$/, async (ctx) => {
  rateLimit(ctx.req, 'circle-create', 20, 3600_000);
  const user = await currentUser(ctx.req);
  const name = cleanText(ctx.body.name, 60, 'Nom du groupe', { required: true });
  const description = cleanText(ctx.body.description, 300, 'Description');
  const circle = await createCircle(user, name, description);
  return { ok: true, circle: circleSummary(circle, user.name) };
});

route('GET', /^\/api\/circles\/(c_[a-z0-9]+)$/, async (ctx, db) => {
  const user = await currentUser(ctx.req);
  const { circle } = await requireMember(db, user.name);
  const members = Object.entries(circle.members).map(([name, m]) => ({ name, ...m }));
  return { circle: circleSummary(circle, user.name), members, hosts: await fed.hostsOf(db) };
});

route('PATCH', /^\/api\/circles\/(c_[a-z0-9]+)$/, async (ctx, db) => {
  const user = await currentUser(ctx.req);
  await requireAdmin(db, user.name);
  const b = ctx.body;
  await upsert(db, 'circle:meta', (c) => {
    if (b.name !== undefined) c.name = cleanText(b.name, 60, 'Nom du groupe', { required: true });
    if (b.description !== undefined) c.description = cleanText(b.description, 300, 'Description');
    if (b.membersCanInvite !== undefined) c.settings = { ...c.settings, membersCanInvite: !!b.membersCanInvite };
    if (b.noConfirm !== undefined) c.settings = { ...c.settings, noConfirm: !!b.noConfirm };
    return c;
  });
  await applySecurity(db);
  return { ok: true, circle: circleSummary(await getCircle(db), user.name) };
});

route('DELETE', /^\/api\/circles\/(c_[a-z0-9]+)$/, async (ctx, db) => {
  const user = await currentUser(ctx.req);
  const { circle } = await requireAdmin(db, user.name);
  if (String(ctx.body.confirmName || '').trim() !== circle.name) {
    throw new HttpError(400, 'Saisissez le nom exact du groupe pour confirmer la suppression.');
  }
  await fed.leave(db); // groupe partagé : les autres installations le gardent
  await deleteDoc(APP_DB, circleDocId(db));
  await couch('DELETE', `/${db}`);
  for (const inv of await listDocs(APP_DB, 'inv:')) {
    if (inv.circle === db) await deleteDoc(APP_DB, inv._id);
  }
  return { ok: true };
});

route('POST', /^\/api\/circles\/(c_[a-z0-9]+)\/invites$/, async (ctx, db) => {
  rateLimit(ctx.req, 'invite-create', 40, 3600_000);
  const user = await currentUser(ctx.req);
  const { circle, member } = await requireMember(db, user.name);
  if (member.role !== 'admin' && !(circle.settings && circle.settings.membersCanInvite)) {
    throw new HttpError(403, "Seuls les administrateurs peuvent inviter dans ce groupe.");
  }
  const maxUses = Math.min(Math.max(parseInt(ctx.body.maxUses, 10) || 1, 1), 50);
  const days = Math.min(Math.max(parseInt(ctx.body.days, 10) || 14, 1), 90);
  const { code, display } = makeCode();
  const inv = {
    type: 'invite',
    code,
    display,
    circle: db,
    createdBy: user.name,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + days * 86400_000).toISOString(),
    maxUses,
    uses: 0,
  };
  await couchOk('PUT', `/${APP_DB}/${enc('inv:' + code)}`, inv);
  return {
    ok: true,
    code: display,
    url: `${PUBLIC_URL}/#/join/${display}`,
    expiresAt: inv.expiresAt,
    maxUses,
  };
});

route('DELETE', /^\/api\/circles\/(c_[a-z0-9]+)\/members\/([a-z0-9_.@-]+)$/, async (ctx, db, target) => {
  const user = await currentUser(ctx.req);
  const { circle, member } = await requireMember(db, user.name);
  if (!memberOf(circle, target)) throw new HttpError(404, 'Réutile introuvable.');
  const self = target === user.name;
  if (!self && member.role !== 'admin') throw new HttpError(403, "Réservé aux administrateurs du groupe.");
  const admins = Object.values(circle.members).filter((m) => m.role === 'admin').length;
  const count = Object.keys(circle.members).length;
  if (circle.members[target].role === 'admin' && admins === 1 && count > 1) {
    throw new HttpError(409, "Désignez d'abord un autre administrateur.");
  }
  if (count === 1) {
    throw new HttpError(409, 'Vous êtes le dernier Réutile : supprimez plutôt le groupe.');
  }
  await removeMember(db, target);
  return { ok: true };
});

route('POST', /^\/api\/circles\/(c_[a-z0-9]+)\/members\/([a-z0-9_.@-]+)\/role$/, async (ctx, db, target) => {
  const user = await currentUser(ctx.req);
  await requireAdmin(db, user.name);
  const role = ctx.body.role === 'admin' ? 'admin' : 'member';
  const circle = await getCircle(db);
  if (!memberOf(circle, target)) throw new HttpError(404, 'Réutile introuvable.');
  circle.members[target].role = role;
  if (!Object.values(circle.members).some((m) => m.role === 'admin')) {
    throw new HttpError(409, 'Il faut au moins un administrateur.');
  }
  await upsert(db, `member:${target}`, (d) => ({ ...d, role }));
  return { ok: true };
});

// ---------- Plusieurs installations pour un même groupe ----------

// Un administrateur du groupe crée un code pour qu'une autre installation l'héberge aussi.
route('POST', /^\/api\/circles\/(c_[a-z0-9]+)\/host-invites$/, async (ctx, db) => {
  rateLimit(ctx.req, 'host-invite', 20, 3600_000);
  const user = await currentUser(ctx.req);
  await requireAdmin(db, user.name);
  return { ok: true, code: await fed.createHostInvite(db, user) };
});

// Le propriétaire de cette installation saisit un tel code.
route('POST', /^\/api\/host-join$/, async (ctx) => {
  rateLimit(ctx.req, 'host-join', 20, 3600_000);
  const user = await currentUser(ctx.req);
  if (!user.serverAdmin) throw new HttpError(403, 'Réservé au propriétaire de cette installation.');
  const db = await fed.acceptHostInvite(ctx.body.code, user);
  return { ok: true, circle: circleSummary(await getCircle(db), user.name) };
});

route('DELETE', /^\/api\/circles\/(c_[a-z0-9]+)\/hosts\/([a-z2-7]{12})$/, async (ctx, db, id) => {
  const user = await currentUser(ctx.req);
  await requireAdmin(db, user.name);
  if (id === fed.self.id) throw new HttpError(400, 'Pour cesser de l\'héberger ici, supprimez le groupe de cette installation.');
  await fed.removeHost(db, id);
  fed.supervise();
  return { ok: true };
});

fed.mountRoutes(route, rateLimit);

route('POST', /^\/api\/me\/password$/, async (ctx) => {
  rateLimit(ctx.req, 'password', 10, 3600_000);
  const user = await currentUser(ctx.req);
  const { oldPassword, newPassword } = ctx.body;
  if (String(newPassword || '').length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum.');
  const check = await couch('POST', '/_session', { name: user.name, password: String(oldPassword || '') }, { auth: 'none' });
  if (!check.ok) throw new HttpError(403, 'Mot de passe actuel incorrect.');
  await upsert('_users', userDocId(user.name), (doc) => {
    doc.password = String(newPassword);
    return doc;
  });
  return { ok: true };
});

// ---------- Mot de passe oublié ----------
//
// 1. La personne fait une demande : son appareil reçoit un jeton secret, et elle un code à 6 caractères.
// 2. Elle donne ce code de vive voix au propriétaire de l'installation, qui le saisit : c'est ce qui prouve
//    que la demande vient bien d'elle, et pas de quelqu'un qui connaît seulement son identifiant.
// 3. Son appareil peut alors choisir le nouveau mot de passe. Le propriétaire ne le connaît jamais.
// La réponse est la même que le compte existe ou non.

const RESET_PENDING = 3 * 86400_000;
const RESET_APPROVED = 86400_000;
const resetId = (token) => 'reset:' + crypto.createHash('sha256').update(String(token)).digest('hex');
const resetAlive = (d) => (d.status === 'pending' && Date.now() - Date.parse(d.createdAt) < RESET_PENDING)
  || (d.status === 'approved' && Date.now() - Date.parse(d.approvedAt) < RESET_APPROVED);

// Demandes en cours. Les anciennes sont effacées au passage, mais pas tout de suite : l'appareil qui attend doit
// pouvoir apprendre qu'il a été refusé.
async function liveResets() {
  const out = [];
  for (const d of await listDocs(APP_DB, 'reset:')) {
    if (resetAlive(d)) out.push(d);
    else if (Date.now() - Date.parse(d.createdAt) > 2 * RESET_PENDING) await deleteDoc(APP_DB, d._id);
  }
  return out;
}

async function requireOwner(req) {
  const user = await currentUser(req);
  if (!user.serverAdmin) throw new HttpError(403, 'Réservé au propriétaire de cette installation.');
  return user;
}

function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8 || p.length > 200) throw new HttpError(400, 'Mot de passe : 8 caractères minimum.');
}

// Qui appeler pour faire valider : OWNER_NAME dans .env, sinon le nom affiché du propriétaire.
async function ownerName() {
  const env = (process.env.OWNER_NAME || '').trim();
  if (env) return env.slice(0, 40);
  const owner = (await listDocs('_users', 'org.couchdb.user:')).find((u) => u.serverAdmin);
  return (owner && owner.displayName) || '';
}

route('POST', /^\/api\/reset\/request$/, async (ctx) => {
  rateLimit(ctx.req, 'reset-request', 5, 3600_000);
  const username = String(ctx.body.username || '').trim().toLowerCase().split('@')[0];
  const token = crypto.randomBytes(24).toString('base64url');
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  if (/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(username)) {
    const name = `${username}@${fed.self.id}`;
    const u = await couch('GET', `/_users/${enc(userDocId(name))}`);
    const pending = u.status === 200 ? (await liveResets()).filter((d) => d.user === name) : [];
    if (u.status === 200 && pending.length < 10) {
      await couchOk('PUT', `/${APP_DB}/${enc(resetId(token))}`, {
        type: 'reset', user: name, displayName: u.data.displayName || username, code, status: 'pending', createdAt: new Date().toISOString(),
      });
    }
  }
  return { ok: true, token, code, contact: await ownerName() };
});

route('POST', /^\/api\/reset\/status$/, async (ctx) => {
  rateLimit(ctx.req, 'reset-status', 1500, 3600_000);
  const r = await couch('GET', `/${APP_DB}/${enc(resetId(ctx.body.token))}`);
  if (r.status !== 200) return { status: 'pending' };
  return { status: resetAlive(r.data) ? r.data.status : 'closed' };
});

route('POST', /^\/api\/reset\/finish$/, async (ctx) => {
  rateLimit(ctx.req, 'reset-finish', 20, 3600_000);
  checkPassword(ctx.body.newPassword);
  const bad = new HttpError(403, "Cette demande n'est plus valable. Refaites-en une.");
  const done = await upsert(APP_DB, resetId(ctx.body.token), (d) => {
    if (!d || d.status !== 'approved' || !resetAlive(d)) throw bad;
    return { ...d, status: 'used' };
  });
  await upsert('_users', userDocId(done.user), (doc) => {
    if (!doc) throw bad;
    doc.password = ctx.body.newPassword;
    return doc;
  });
  // Les autres demandes pour ce compte n'ont plus lieu d'être.
  for (const d of await listDocs(APP_DB, 'reset:')) if (d.user === done.user) await deleteDoc(APP_DB, d._id);
  console.log(`Mot de passe réinitialisé : ${done.user} (validé par ${done.approvedBy})`);
  return { ok: true, login: done.user.split('@')[0] };
});

route('GET', /^\/api\/admin\/resets$/, async (ctx) => {
  await requireOwner(ctx.req);
  const list = (await liveResets()).filter((d) => d.status === 'pending');
  // Une ligne par personne, même si elle a fait plusieurs demandes. Le code n'est jamais montré.
  const byUser = new Map();
  for (const d of list) byUser.set(d.user, { user: d.user, login: d.user.split('@')[0], displayName: d.displayName, createdAt: d.createdAt });
  return { resets: [...byUser.values()] };
});

route('POST', /^\/api\/admin\/resets\/(approve|refuse)$/, async (ctx, action) => {
  rateLimit(ctx.req, 'reset-admin', 30, 3600_000);
  const owner = await requireOwner(ctx.req);
  const list = (await liveResets()).filter((d) => d.status === 'pending' && d.user === ctx.body.user);
  if (action === 'refuse') {
    for (const d of list) await upsert(APP_DB, d._id, (x) => ({ ...x, status: 'refused' }));
    return { ok: true };
  }
  const hit = list.find((d) => safeEqual(d.code, normCode(ctx.body.code)));
  if (!hit) throw new HttpError(400, "Ce code ne correspond pas. N'acceptez que si la personne vous l'a donné elle-même.");
  await upsert(APP_DB, hit._id, (x) => ({ ...x, status: 'approved', approvedAt: new Date().toISOString(), approvedBy: owner.name }));
  return { ok: true };
});

route('GET', /^\/api\/isbn\/([0-9Xx-]+)$/, async (ctx, raw) => {
  rateLimit(ctx.req, 'isbn', 120, 3600_000);
  await currentUser(ctx.req);
  const isbn = toIsbn13(raw);
  if (!isbn) throw new HttpError(400, "Ce code n'est pas un ISBN valide.");
  const r = await lookupIsbn(isbn);
  const { checkedAt, type, _id, _rev, coverUrl, ...pub } = r;
  return { ...pub, isbn, hasCover: !!coverUrl || undefined };
});

route('GET', /^\/api\/isbn\/([0-9Xx-]+)\/cover$/, async (ctx, raw) => {
  rateLimit(ctx.req, 'isbn-cover', 120, 3600_000);
  await currentUser(ctx.req);
  const isbn = toIsbn13(raw);
  if (!isbn) throw new HttpError(400, "Ce code n'est pas un ISBN valide.");
  const info = await lookupIsbn(isbn);
  const cover = await fetchCover(isbn, info);
  if (!cover) throw new HttpError(404, 'Pas de couverture disponible.');
  return { __raw: true, status: 200, headers: { 'Content-Type': cover.type, 'Cache-Control': 'private, max-age=86400' }, body: cover.buf };
});

// ---------- Serveur HTTP ----------

const server = http.createServer(async (req, res) => {
  const send = (status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method !== 'GET' && req.headers['x-partage'] !== '1') {
      throw new HttpError(400, 'En-tête manquant.');
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.pattern.exec(path);
      if (!m) continue;
      const { raw, body } = req.method === 'GET' ? { raw: '', body: {} } : await readBody(req);
      const out = await r.handler({ req, body, raw, query: url.searchParams }, ...m.slice(1));
      if (out && out.__raw) {
        res.writeHead(out.status, { ...out.headers, 'Content-Length': out.body.length });
        return res.end(out.body);
      }
      return send(200, out);
    }
    throw new HttpError(404, 'Route inconnue.');
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message });
    console.error('Erreur API :', e);
    send(500, { error: 'Erreur interne du serveur.' });
  }
});

// ---------- Démarrage ----------

async function init() {
  for (let i = 0; ; i++) {
    try {
      const r = await couch('GET', '/');
      if (r.ok) break;
    } catch {
      /* CouchDB pas encore prêt */
    }
    if (i > 60) throw new Error('CouchDB injoignable');
    await new Promise((r) => setTimeout(r, 2000));
  }
  for (const sysdb of ['_users', '_replicator']) {
    const r = await couch('PUT', `/${sysdb}`);
    if (!r.ok && r.status !== 412) throw new Error(`création ${sysdb} -> ${r.status}`);
  }
  const r = await couch('PUT', `/${APP_DB}`);
  if (!r.ok && r.status !== 412) throw new Error(`création ${APP_DB} -> ${r.status}`);
  await couchOk('PUT', `/${APP_DB}/_security`, {
    admins: { names: [], roles: ['_admin'] },
    members: { names: [], roles: ['_admin'] },
  });
  await fed.initSelf();
  await migrate({ couch, couchOk, upsert, listDocs, deleteDoc, enc, APP_DB, serverId: fed.self.id, ensureMeta });
  // Met à jour les règles d'écriture et les droits de tous les Emprunteurs Agréés (utile après une mise à jour de l'appli).
  for (const c of await listDocs(APP_DB, 'circle:')) {
    await ensureDesign(c.db);
    await fed.ensureSelfHost(c.db);
    await applySecurity(c.db);
  }
  await hasUsers();
  server.listen(PORT, () => console.log(`API prête sur le port ${PORT} (installation « ${fed.self.name} », ${fed.self.id})`));
  await fed.start();
}

init().catch((e) => {
  console.error('Échec du démarrage :', e);
  process.exit(1);
});
