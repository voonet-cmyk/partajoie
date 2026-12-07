// Données locales (PouchDB), synchronisation avec le serveur et opérations métier.
import { api, uid, nowIso } from './util.js';

/* global PouchDB */

export const state = {
  me: null, // { name, displayName }
  circles: [], // [{ db, name, role, memberCount, canInvite, settings }]
  publicUrl: location.origin,
  resets: [], // demandes de mot de passe oublié (propriétaire de l'installation)
  sync: 'idle', // idle | active | ok | offline
};

const perDb = {}; // db -> { items, loans, requests, members, meta }
const locals = {};
const syncs = {};
const syncState = {};
const listeners = new Set();
const SESSION_KEY = 'partage.session';

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (e) {
      console.error(e);
    }
  });
}

// ---------- Session ----------

export function cachedSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

function cacheSession() {
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ me: state.me, circles: state.circles, publicUrl: state.publicUrl }),
    );
  } catch {
    /* stockage plein ou indisponible */
  }
}

// Retourne true si une session est active.
export async function loadSession() {
  let name = null;
  try {
    const res = await fetch('/couchdb/_session', { credentials: 'include' });
    const j = await res.json();
    name = j && j.userCtx && j.userCtx.name;
  } catch {
    // Hors ligne : on s'appuie sur la dernière session connue.
    const c = cachedSession();
    if (c && c.me) {
      state.me = c.me;
      state.circles = c.circles || [];
      state.publicUrl = c.publicUrl || location.origin;
      state.sync = 'offline';
      await Promise.all(state.circles.map((c2) => openCircle(c2.db)));
      return true;
    }
    return false;
  }
  if (!name) return false;
  await refreshCircles();
  return true;
}

export async function refreshCircles() {
  const r = await api('GET', '/me');
  state.me = r.user;
  state.circles = r.circles;
  state.publicUrl = r.publicUrl || location.origin;
  cacheSession();
  const wanted = new Set(state.circles.map((c) => c.db));
  for (const db of Object.keys(locals)) {
    if (!wanted.has(db)) await closeCircle(db, true);
  }
  await Promise.all(state.circles.map((c) => openCircle(c.db)));
  notify();
}

export async function refreshResets() {
  state.resets = state.me && state.me.serverAdmin ? (await api('GET', '/admin/resets')).resets : [];
}

export async function logout() {
  try {
    await fetch('/couchdb/_session', { method: 'DELETE', credentials: 'include' });
  } catch {
    /* hors ligne : le cookie expirera de lui-même */
  }
  for (const db of Object.keys(locals)) await closeCircle(db, true);
  localStorage.removeItem(SESSION_KEY);
  state.me = null;
  state.circles = [];
  state.resets = [];
  notify();
}

export async function login(name, password) {
  // Les identifiants sont « nom@serveur » ; on ne saisit que le nom.
  let full = String(name).trim().toLowerCase();
  if (!full.includes('@')) full += '@' + (await api('GET', '/status')).server.id;
  const res = await fetch('/couchdb/_session', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: full, password }),
  });
  if (!res.ok) {
    const e = new Error(res.status === 401 ? 'Identifiant ou mot de passe incorrect.' : 'Connexion impossible.');
    e.status = res.status;
    throw e;
  }
  await refreshCircles();
}

// ---------- Cercles : base locale + synchronisation ----------

function emptyDb() {
  return { items: [], loans: [], requests: [], wants: [], members: [], meta: null };
}

// Safari en navigation privée refuse les fichiers (Blob) dans IndexedDB. PouchDB le teste à l'ouverture, mais ce refus
// annule sa transaction et il attend ensuite sans fin. On fait donc l'essai nous-mêmes, à part : si c'est refusé, on fait
// échouer le test de PouchDB proprement, et il range les photos sous forme de texte.
let blobCheck = null;
function prepareStorage() {
  blobCheck ||= new Promise((resolve) => {
    const name = 'partage_essai';
    let idb = null;
    const done = (ok) => {
      if (idb) idb.close();
      try {
        indexedDB.deleteDatabase(name);
      } catch {
        /* sans importance */
      }
      resolve(ok);
    };
    try {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => open.result.createObjectStore('s');
      open.onerror = () => done(true); // stockage absent : openCircle le dira
      open.onsuccess = () => {
        idb = open.result;
        try {
          const tx = idb.transaction('s', 'readwrite');
          tx.oncomplete = () => done(true);
          tx.onabort = () => done(false);
          tx.objectStore('s').put(new Blob(['']), 'k');
        } catch {
          done(false);
        }
      };
    } catch {
      done(true);
    }
  }).then((ok) => {
    if (ok) return;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'detect-blob-support') throw new Error('Blob refusé par ce navigateur');
      return put.apply(this, args);
    };
  });
  return blobCheck;
}

function withTimeout(promise, ms, message) {
  let t;
  return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(message)), ms); })]).finally(() => clearTimeout(t));
}

const opening = {};
export function openCircle(db) {
  if (locals[db]) return opening[db];
  opening[db] = doOpenCircle(db);
  return opening[db];
}

async function doOpenCircle(db) {
  const bad = "Ce navigateur ne laisse pas Partajoie enregistrer ses données. Fermez l'onglet et réessayez, hors navigation privée.";
  let local = null;
  perDb[db] = emptyDb();
  locals[db] = true; // réservé, pendant la préparation
  try {
    await withTimeout(prepareStorage(), 5000, bad);
    if (locals[db] !== true) return; // cercle fermé entre-temps
    local = new PouchDB('partage_' + db);
    locals[db] = local;
    await withTimeout(reload(db), 15000, bad);
  } catch (e) {
    // Ne pas laisser un cercle à moitié ouvert : il resterait vide pour toujours.
    if (locals[db] === local || locals[db] === true) {
      delete locals[db];
      delete perDb[db];
    }
    throw e.message === bad ? e : new Error(bad, { cause: e });
  }
  if (locals[db] === local) startSync(db, local);
}

function startSync(db, local) {
  const remote = new PouchDB(`${location.origin}/couchdb/${db}`, {
    skip_setup: true,
    fetch: (url, opts) => {
      opts.credentials = 'include';
      return PouchDB.fetch(url, opts);
    },
  });
  const sync = local.sync(remote, { live: true, retry: true, batch_size: 50 });
  syncs[db] = sync;
  syncState[db] = 'active';
  sync
    .on('change', () => scheduleReload(db))
    .on('active', () => setSync(db, 'active'))
    .on('paused', (err) => {
      if (err) {
        setSync(db, 'offline');
        if (err.status === 401 || err.status === 403) checkAccess();
      } else {
        setSync(db, 'ok');
        scheduleReload(db);
      }
    })
    .on('denied', (info) => {
      // Écriture refusée par le serveur (ne devrait pas arriver) : on garde une trace pour le diagnostic.
      console.warn('Écriture refusée par le serveur', info);
    })
    .on('error', (err) => {
      setSync(db, 'offline');
      if (err && (err.status === 401 || err.status === 403)) checkAccess();
    });
}

let accessCheck = null;
function checkAccess() {
  if (accessCheck) return;
  accessCheck = setTimeout(async () => {
    accessCheck = null;
    try {
      await refreshCircles();
    } catch (e) {
      if (e.status === 401) {
        // Session expirée : l'écran de connexion s'affichera.
        state.me = null;
        notify();
        location.hash = '#/login';
      }
    }
  }, 1000);
}

function setSync(db, s) {
  syncState[db] = s;
  const all = Object.values(syncState);
  state.sync = all.includes('offline') ? 'offline' : all.includes('active') ? 'active' : 'ok';
  notify();
}

export async function closeCircle(db, destroy) {
  if (syncs[db]) {
    syncs[db].cancel();
    delete syncs[db];
  }
  const local = locals[db];
  delete locals[db];
  delete perDb[db];
  delete syncState[db];
  if (local && local !== true) {
    try {
      if (destroy) await local.destroy();
      else await local.close();
    } catch {
      /* ignoré */
    }
  }
}

const timers = {};
function scheduleReload(db) {
  clearTimeout(timers[db]);
  timers[db] = setTimeout(() => reload(db), 200);
}

async function reload(db) {
  const local = locals[db];
  if (!local || local === true) return;
  const res = await local.allDocs({ include_docs: true });
  const out = emptyDb();
  for (const row of res.rows) {
    const d = row.doc;
    if (!d || row.id.startsWith('_design/')) continue;
    if (d.type === 'item') out.items.push(d);
    else if (d.type === 'loan') out.loans.push(d);
    else if (d.type === 'request') out.requests.push(d);
    else if (d.type === 'wanted') out.wants.push(d);
    else if (d.type === 'member') {
      if (!d.removed) out.members.push(d);
    }
    else if (d.type === 'circle') out.meta = d;
  }
  if (!locals[db]) return;
  perDb[db] = out;
  notify();
  reconcileLoans();
  tidyWants();
}

// ---------- Lecture agrégée (un objet peut exister dans plusieurs Emprunteurs Agréés) ----------

function merge(kind) {
  const map = new Map();
  for (const [db, d] of Object.entries(perDb)) {
    for (const doc of d[kind]) {
      const e = map.get(doc._id);
      if (!e) map.set(doc._id, { id: doc._id, doc, dbs: [db] });
      else {
        e.dbs.push(db);
        if ((doc.updatedAt || doc.createdAt || '') > (e.doc.updatedAt || e.doc.createdAt || '')) e.doc = doc;
      }
    }
  }
  return [...map.values()];
}

// Un cercle « sans confirmation » (réglage de ses administrateurs).
export const noConfirm = (db) => !!(perDb[db] && perDb[db].meta && perDb[db].meta.settings && perDb[db].meta.settings.noConfirm);

// Seul le propriétaire peut écrire sur la fiche d'un objet. Quand c'est l'autre qui a emprunté ou rendu, on montre donc
// l'état réel d'après les prêts, sans attendre que l'appli du propriétaire mette la fiche à jour (voir reconcileLoans).
const rawItem = (id) => merge('items').find((e) => e.id === id) || null;
const takenAlone = (l) => l.doc.noConfirm && l.doc.kind !== 'gift' && l.doc.status === 'active' && !l.doc.returnedAt;

export function allItems() {
  const loans = merge('loans');
  const byId = new Map(loans.map((l) => [l.id, l]));
  const taken = new Map();
  for (const l of loans.filter(takenAlone).sort((a, b) => (a.doc.outAt || '').localeCompare(b.doc.outAt || ''))) {
    if (!taken.has(l.doc.itemId)) taken.set(l.doc.itemId, l);
  }
  return merge('items').map((e) => {
    let d = e.doc;
    const cur = d.currentLoanId && byId.get(d.currentLoanId);
    if (d.status === 'loaned' && cur && cur.doc.returnedAt) d = { ...d, status: 'available', currentLoanId: null };
    const t = taken.get(e.id);
    if (d.status === 'available' && t && t.doc.lenderId === d.ownerId) d = { ...d, status: 'loaned', currentLoanId: t.id };
    return d === e.doc ? e : { ...e, doc: d };
  });
}
export const allLoans = () => merge('loans');
export const allRequests = () => merge('requests');
export const getItem = (id) => allItems().find((e) => e.id === id) || null;

// Étiquette QR d'un objet : celle qu'on lui a attribuée ensuite (labelId), sinon celle d'origine (son identifiant).
export const labelOf = (e) => (isLabelId(e.doc.labelId) ? e.doc.labelId : e.id);

// Objet qui porte cette étiquette. L'objet d'origine est prioritaire, puis les miens :
// un autre Réutile ne peut pas s'approprier une étiquette déjà utilisée.
export function getByLabel(label) {
  const found = allItems().filter((e) => labelOf(e) === label);
  return found.find((e) => e.id === label) || found.find((e) => state.me && e.doc.ownerId === state.me.name) || found[0] || null;
}

// Change l'étiquette d'un objet ; si elle est sur un autre de mes objets, les deux sont échangées.
export async function setLabel(id, label) {
  const item = getItem(id);
  if (!item || item.doc.ownerId !== state.me.name) throw new Error('Objet introuvable.');
  if (!isLabelId(label)) throw new Error('Étiquette invalide.');
  const old = labelOf(item);
  if (old === label) return;
  const other = getByLabel(label);
  if (other && other.doc.ownerId !== state.me.name) throw new Error("Cette étiquette est déjà collée sur l'objet de quelqu'un d'autre.");
  const write = (target, labelId) => updateCopies(target, 'items', (d) => ({ ...d, labelId, updatedAt: nowIso() }));
  await write(id, label);
  if (other) await write(other.id, old);
}

export function circleName(db) {
  const c = state.circles.find((x) => x.db === db);
  return c ? c.name : db;
}

export function membersOf(db) {
  return (perDb[db] && perDb[db].members) || [];
}

// Réutiles (autres que moi) de l'ensemble des Emprunteurs Agréés donnés.
export function peopleIn(dbs) {
  const map = new Map();
  for (const db of dbs) {
    for (const m of membersOf(db)) {
      if (m.name !== state.me.name && !map.has(m.name)) map.set(m.name, { name: m.name, displayName: m.displayName });
    }
  }
  return [...map.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'));
}

// ---------- Compteurs ----------
//
// Calculés à partir des prêts et dons déjà synchronisés. Ne comptent que ceux acceptés par les deux Réutiles :
// ni en attente, ni refusés, ni annulés, ni avec une personne hors appli. Dans un cercle
// sans confirmation, un prêt compte dès qu'il est enregistré.
// (Les prêts d'avant la validation n'ont pas de statut : ils comptent.)
const isDone = (d) => d.borrowerId && d.borrowerId !== d.lenderId && d.status !== 'pending' && d.status !== 'declined';
const zero = () => ({ lent: 0, borrowed: 0, given: 0, sold: 0 });

function countLoans(docs) {
  const total = { all: 0, loans: 0, given: 0, sold: 0 };
  const people = new Map();
  const of = (name) => {
    if (!people.has(name)) people.set(name, zero());
    return people.get(name);
  };
  for (const d of docs) {
    if (!isDone(d)) continue;
    total.all++;
    if (d.kind === 'gift') {
      const k = d.transfer === 'sold' ? 'sold' : 'given';
      total[k]++;
      of(d.lenderId)[k]++;
    } else {
      total.loans++;
      of(d.lenderId).lent++;
      of(d.borrowerId).borrowed++;
    }
  }
  return { total, of: (name) => people.get(name) || zero() };
}

// Dans un cercle ; ou, pour une personne, dans tous les cercles que j'ai en commun avec elle.
export const circleStats = (db) => countLoans((perDb[db] && perDb[db].loans) || []);
export const personStats = (name) => countLoans(allLoans().map((l) => l.doc)).of(name);

export function dbsHolding(id, kind) {
  return Object.keys(perDb).filter((db) => perDb[db][kind].some((d) => d._id === id));
}

// ---------- Photos ----------

const photoCache = new Map();
export async function photoUrl(db, id, rev) {
  const key = `${id}|${rev}`;
  if (photoCache.has(key)) return photoCache.get(key);
  const local = locals[db];
  if (!local) return null;
  try {
    const blob = await local.getAttachment(id, 'photo');
    const url = URL.createObjectURL(blob);
    photoCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}

// ---------- Écritures ----------

async function putIn(db, doc) {
  const local = locals[db];
  if (!local) throw new Error('Groupe indisponible.');
  await local.put(doc);
}

async function getIn(db, id) {
  try {
    return await locals[db].get(id);
  } catch {
    return null;
  }
}

async function updateCopies(id, kind, fn) {
  const dbs = dbsHolding(id, kind);
  for (const db of dbs) {
    const cur = await getIn(db, id);
    if (!cur) continue;
    const next = fn(structuredClone(cur));
    if (next) await putIn(db, next);
  }
  await Promise.all(dbs.map(reload));
}

// Identifiant d'objet généré à l'avance pour une étiquette imprimée en lot.
export const isLabelId = (id) => /^item:[a-z0-9]{8,40}$/i.test(String(id || ''));
export function newLabelId() {
  return 'item:' + uid();
}

// ---------- Objets recherchés ----------
// Une demande (« want:… ») est écrite dans chaque cercle choisi. Y répondre, c'est publier un objet qui porte son
// identifiant dans « wantIds » : rien d'autre à écrire, et chacun ne modifie que ses propres fiches.

export const wantAnswers = (wantId) => allItems().filter((e) => (e.doc.wantIds || []).includes(wantId));

// Trouvé : le demandeur a bien reçu l'un des objets proposés.
function isFound(w) {
  const ids = new Set(wantAnswers(w.id).map((e) => e.id));
  return ids.size > 0 && allLoans().some((l) => ids.has(l.doc.itemId) && l.doc.borrowerId === w.doc.fromUser
    && l.doc.status === 'active' && (l.doc.createdAt || '') >= w.doc.createdAt);
}

export function allWants() {
  return merge('wants')
    .filter((w) => w.dbs.some((db) => membersOf(db).some((m) => m.name === w.doc.fromUser)) && !isFound(w))
    .sort((a, b) => b.doc.createdAt.localeCompare(a.doc.createdAt));
}
export const getWant = (id) => allWants().find((w) => w.id === id) || null;

export async function addWant({ title, note, dbs }) {
  if (!title) throw new Error("Indiquez l'objet que vous cherchez.");
  if (!dbs.length) throw new Error('Choisissez au moins un cercle.');
  const _id = 'want:' + uid();
  const createdAt = nowIso();
  for (const db of dbs) {
    await putIn(db, { _id, type: 'wanted', title, note, fromUser: state.me.name, fromName: state.me.displayName, createdAt });
  }
  await Promise.all(dbs.map(reload));
  return _id;
}

export async function removeWant(id) {
  const dbs = dbsHolding(id, 'wants');
  for (const db of dbs) {
    const cur = await getIn(db, id);
    if (cur) await locals[db].remove(cur);
  }
  await Promise.all(dbs.map(reload));
}

// Proposer un objet que j'ai déjà publié.
export const answerWant = (wantId, itemId) => updateCopies(itemId, 'items', (d) => ({
  ...d, wantIds: [...new Set([...(d.wantIds || []), wantId])], updatedAt: nowIso(),
}));

// L'appli du demandeur retire ses demandes satisfaites.
let tidying = false;
async function tidyWants() {
  if (tidying || !state.me) return;
  tidying = true;
  try {
    for (const w of merge('wants')) if (w.doc.fromUser === state.me.name && isFound(w)) await removeWant(w.id);
  } catch (e) {
    console.warn(e);
  } finally {
    tidying = false;
  }
}

export async function saveItem({ id, labelId, fields, photoBlob, removePhoto, dbs }) {
  if (!dbs.length) throw new Error('Choisissez au moins un groupe.');
  if (!id && labelId) {
    if (!isLabelId(labelId)) throw new Error('Étiquette invalide.');
    if (getByLabel(labelId)) throw new Error('Cette étiquette est déjà collée sur un autre objet.');
  }
  // Étiquette d'origine d'un objet qui en a changé depuis : réutilisable, mais il faut un nouvel identifiant.
  const recycled = !id && labelId && getItem(labelId);
  const itemId = id || (recycled ? '' : labelId) || 'item:' + uid();
  const known = id ? getItem(id) : null;
  const keepLabel = recycled ? labelId : known && known.doc.labelId;
  const previous = id ? dbsHolding(itemId, 'items') : [];
  // Ajout dans un nouveau groupe : on part de la fiche existante (prêté, réservé, donné…), sans les champs
  // techniques de CouchDB. La photo est recopiée plus bas.
  const shared = known ? Object.fromEntries(Object.entries(known.doc).filter(([k]) => !k.startsWith('_') && k !== 'hasPhoto')) : {};
  const stamp = nowIso();
  for (const db of dbs) {
    const cur = await getIn(db, itemId);
    const doc = {
      status: 'available',
      ...(cur || shared),
      ...fields,
      ...(keepLabel ? { labelId: keepLabel } : {}),
      _id: itemId,
      type: 'item',
      ownerId: state.me.name,
      ownerName: state.me.displayName,
      createdAt: (cur || shared).createdAt || stamp,
      updatedAt: stamp,
    };
    if (photoBlob) {
      doc._attachments = { photo: { content_type: 'image/jpeg', data: photoBlob } };
      doc.hasPhoto = true;
    } else if (removePhoto) {
      delete doc._attachments;
      doc.hasPhoto = false;
    } else if (!cur && id) {
      // Ajout dans un nouveau groupe : on recopie la photo existante.
      const src = previous.length ? await getIn(previous[0], itemId) : null;
      if (src && src._attachments && src._attachments.photo) {
        try {
          const blob = await locals[previous[0]].getAttachment(itemId, 'photo');
          doc._attachments = { photo: { content_type: 'image/jpeg', data: blob } };
          doc.hasPhoto = true;
        } catch {
          /* photo indisponible */
        }
      }
    }
    await putIn(db, doc);
  }
  for (const db of previous) {
    if (!dbs.includes(db)) {
      const cur = await getIn(db, itemId);
      if (cur) await locals[db].remove(cur);
    }
  }
  await Promise.all([...new Set([...dbs, ...previous])].map(reload));
  return itemId;
}

// Mes objets qui ne sont pas encore visibles dans ce cercle.
export const shareableItems = (db) => allItems()
  .filter((e) => e.doc.ownerId === state.me.name && e.doc.status !== 'gone' && !e.dbs.includes(db))
  .sort((a, b) => a.doc.title.localeCompare(b.doc.title, 'fr'));

// Rend des objets déjà enregistrés visibles dans un cercle de plus (leurs autres cercles ne changent pas).
export async function shareItems(ids, db) {
  let n = 0;
  try {
    for (const id of ids) {
      const e = rawItem(id);
      if (!e || e.doc.ownerId !== state.me.name || e.dbs.includes(db)) continue;
      const doc = { ...Object.fromEntries(Object.entries(e.doc).filter(([k]) => !k.startsWith('_'))), _id: id, hasPhoto: false };
      if (e.doc.hasPhoto) {
        for (const from of e.dbs) {
          try {
            const blob = await locals[from].getAttachment(id, 'photo');
            doc._attachments = { photo: { content_type: 'image/jpeg', data: blob } };
            doc.hasPhoto = true;
            break;
          } catch {
            /* photo indisponible dans ce cercle */
          }
        }
      }
      await putIn(db, doc);
      n += 1;
    }
  } finally {
    await reload(db);
  }
  return n;
}

export async function deleteItem(id) {
  const dbs = dbsHolding(id, 'items');
  for (const db of dbs) {
    const cur = await getIn(db, id);
    if (cur) await locals[db].remove(cur);
  }
  await Promise.all(dbs.map(reload));
}

// Dossiers (groupes) où la fiche d'un prêt ou d'un don peut être écrite : ceux que le donateur partage avec le destinataire.
function dbsForRecipient(item, recipientId) {
  if (!recipientId) return item.dbs;
  const dbs = item.dbs.filter((db) => membersOf(db).some((m) => m.name === recipientId));
  if (!dbs.length) throw new Error("Cette personne n'est Réutile d'aucun groupe où cet objet est visible.");
  return dbs;
}

// Prêt ou don à un Réutile : il démarre « en attente » et ne devient actif que lorsque le destinataire valide.
// Pour quelqu'un hors appli (nom libre), il n'y a personne pour valider : c'est enregistré tout de suite.
async function propose(id, { kind, transfer, borrowerId, borrowerName, dueAt, note }) {
  const item = getItem(id);
  if (!item) throw new Error('Objet introuvable.');
  if (item.doc.status !== 'available') throw new Error("Cet objet n'est pas disponible.");
  let dbs = dbsForRecipient(item, borrowerId);
  // Si l'un des cercles communs est sans confirmation, le prêt s'y fait, et il est actif tout de suite.
  const free = kind === 'loan' && borrowerId ? dbs.filter(noConfirm) : [];
  if (free.length) dbs = free;
  const loanId = 'loan:' + uid();
  const stamp = nowIso();
  for (const db of dbs) {
    await putIn(db, {
      _id: loanId,
      type: 'loan',
      ...(kind === 'gift' ? { kind: 'gift', transfer } : {}),
      status: borrowerId && !free.length ? 'pending' : 'active',
      ...(free.length ? { noConfirm: true } : {}),
      itemId: id,
      itemTitle: item.doc.title,
      lenderId: state.me.name,
      lenderName: state.me.displayName,
      borrowerId: borrowerId || null,
      borrowerName,
      outAt: stamp,
      dueAt: dueAt || null,
      returnedAt: null,
      note: note || '',
      createdAt: stamp,
      updatedAt: stamp,
    });
  }
  await updateCopies(id, 'items', (d) => ({
    ...d,
    status: kind === 'gift' ? 'reserved' : 'loaned',
    currentLoanId: loanId,
    updatedAt: nowIso(),
  }));
  return !!borrowerId && !free.length; // true : le destinataire doit valider
}

// Cercles où je peux emprunter cet objet moi-même, sans confirmation.
export function borrowDbs(item) {
  if (item.doc.kind !== 'lend' || item.doc.status !== 'available' || item.doc.ownerId === state.me.name) return [];
  return item.dbs.filter((db) => noConfirm(db) && membersOf(db).some((m) => m.name === item.doc.ownerId));
}

export async function borrowItem(id, { dueAt }) {
  const item = getItem(id);
  const dbs = item ? borrowDbs(item) : [];
  if (!dbs.length) throw new Error("Cet objet n'est plus disponible.");
  const loanId = 'loan:' + uid();
  const stamp = nowIso();
  for (const db of dbs) {
    await putIn(db, {
      _id: loanId,
      type: 'loan',
      status: 'active',
      noConfirm: true,
      itemId: id,
      itemTitle: item.doc.title,
      lenderId: item.doc.ownerId,
      lenderName: item.doc.ownerName,
      borrowerId: state.me.name,
      borrowerName: state.me.displayName,
      outAt: stamp,
      dueAt: dueAt || null,
      returnedAt: null,
      note: '',
      createdAt: stamp,
      updatedAt: stamp,
    });
  }
  await Promise.all(dbs.map(reload));
}

export const lendItem = (id, o) => propose(id, { kind: 'loan', ...o });

// Don ou vente à un Réutile (à valider par lui) ; sans compte, l'objet est marqué donné directement.
export async function giveItem(id, { recipientId, recipientName, note }) {
  const item = getItem(id);
  if (!item) throw new Error('Objet introuvable.');
  const transfer = item.doc.kind === 'sell' ? 'sold' : 'given';
  if (!recipientId) return markGone(id, recipientName, null);
  return propose(id, { kind: 'gift', transfer, borrowerId: recipientId, borrowerName: recipientName, note });
}

// L'emprunteur accepte ou refuse un prêt en attente.
export async function answerLoan(loanId, accept) {
  const l = allLoans().find((x) => x.id === loanId);
  if (!l || l.doc.borrowerId !== state.me.name) throw new Error('Prêt introuvable.');
  if (l.doc.status !== 'pending') throw new Error('Ce prêt a déjà reçu une réponse.');
  const stamp = nowIso();
  await updateCopies(loanId, 'loans', (d) => ({ ...d, status: accept ? 'active' : 'declined', respondedAt: stamp, updatedAt: stamp }));
}

// Côté prêteur : seul le propriétaire peut écrire sur la fiche de l'objet. Quand le destinataire a répondu
// (accepté un don, refusé, confirmé un retour…), l'appli du propriétaire met la fiche à jour.
let reconciling = false;
async function reconcileLoans() {
  if (reconciling || !state.me) return;
  const mine = allLoans().filter((l) => l.doc.lenderId === state.me.name);
  const todo = [];
  for (const l of mine.filter(takenAlone).sort((a, b) => (a.doc.outAt || '').localeCompare(b.doc.outAt || ''))) {
    const it = rawItem(l.doc.itemId);
    if (it && it.doc.status === 'available' && it.doc.ownerId === state.me.name && !todo.some((t) => t.it.id === it.id)) todo.push({ l, it, act: 'take' });
  }
  for (const l of mine) {
    const it = rawItem(l.doc.itemId);
    if (!it || it.doc.currentLoanId !== l.id) continue;
    const d = l.doc;
    if (d.kind === 'gift') {
      if (d.status === 'active' && it.doc.status === 'reserved') todo.push({ l, it, act: 'gone' });
      else if (d.status === 'declined' && it.doc.status === 'reserved') todo.push({ l, it, act: 'free' });
    } else if ((d.status === 'declined' || d.returnedAt) && it.doc.status === 'loaned') {
      todo.push({ l, it, act: 'free' });
    }
  }
  const stale = mine.filter((l) => l.doc.status === 'declined' && !l.doc.returnedAt);
  if (!todo.length && !stale.length) return;
  reconciling = true;
  try {
    const stamp = nowIso();
    for (const { l, it, act } of todo) {
      if (act === 'gone') {
        await updateCopies(it.id, 'items', (d) => ({
          ...d,
          status: 'gone',
          goneKind: l.doc.transfer === 'sold' ? 'sold' : 'given',
          goneTo: l.doc.borrowerName,
          goneToId: l.doc.borrowerId,
          goneAt: l.doc.respondedAt || stamp,
          currentLoanId: null,
          updatedAt: stamp,
        }));
        await updateCopies(l.id, 'loans', (d) => (d.returnedAt ? null : { ...d, returnedAt: stamp, updatedAt: stamp }));
      } else if (act === 'take') {
        await updateCopies(it.id, 'items', (d) => (d.status === 'available' ? { ...d, status: 'loaned', currentLoanId: l.id, updatedAt: stamp } : null));
      } else {
        await updateCopies(it.id, 'items', (d) => ({ ...d, status: 'available', currentLoanId: null, updatedAt: stamp }));
      }
    }
    for (const l of stale) {
      await updateCopies(l.id, 'loans', (d) => (d.returnedAt ? null : { ...d, returnedAt: stamp, updatedAt: stamp }));
    }
  } catch (e) {
    console.warn('Mise à jour des prêts et dons :', e.message);
  } finally {
    reconciling = false;
  }
}

const currentLoan = (itemId) => {
  const it = getItem(itemId);
  if (!it || !it.doc.currentLoanId) return null;
  return allLoans().find((x) => x.id === it.doc.currentLoanId) || null;
};

// Retour direct : prêt hors appli, prêt ancien, ou annulation d'un prêt ou d'un don en attente par le prêteur.
export async function returnItem(id) {
  const item = getItem(id);
  if (!item) return;
  const loanId = item.doc.currentLoanId;
  const stamp = nowIso();
  if (loanId) {
    await updateCopies(loanId, 'loans', (d) => ({ ...d, returnedAt: stamp, updatedAt: stamp }));
  }
  await updateCopies(id, 'items', (d) => ({ ...d, status: 'available', currentLoanId: null, updatedAt: stamp }));
}

// Retour sans confirmation : possible si tous les cercles où ce prêt est inscrit le permettent.
export const returnsFreely = (l) => l.doc.kind !== 'gift' && l.dbs.every(noConfirm);

// L'objet revient : celui qui l'annonce (prêteur ou emprunteur) le déclare, l'autre doit confirmer.
// Sans compte côté emprunteur, ou pour un ancien prêt, le retour est enregistré directement par le prêteur.
export async function requestReturn(itemId) {
  const l = currentLoan(itemId);
  if (!l) return returnItem(itemId);
  const d = l.doc;
  if (!d.borrowerId || d.status !== 'active') return returnItem(itemId);
  const stamp = nowIso();
  if (returnsFreely(l)) {
    await updateCopies(l.id, 'loans', (x) => ({ ...x, returnStatus: 'done', returnBy: state.me.name, returnedAt: stamp, updatedAt: stamp }));
    if (d.lenderId === state.me.name) {
      await updateCopies(itemId, 'items', (it) => (it.currentLoanId === l.id ? { ...it, status: 'available', currentLoanId: null, updatedAt: stamp } : null));
    }
    return;
  }
  if (d.returnStatus === 'pending') throw new Error('Un retour est déjà en attente de confirmation.');
  await updateCopies(l.id, 'loans', (x) => ({ ...x, returnStatus: 'pending', returnBy: state.me.name, returnRequestedAt: stamp, updatedAt: stamp }));
}

// L'autre partie répond à la déclaration de retour (accepte = l'objet est bien revenu).
export async function answerReturn(loanId, accept) {
  const l = allLoans().find((x) => x.id === loanId);
  if (!l) throw new Error('Prêt introuvable.');
  const d = l.doc;
  if (d.returnStatus !== 'pending') throw new Error('Aucun retour en attente.');
  const me = state.me.name;
  const stamp = nowIso();
  if (!accept || d.returnBy === me) {
    // refus, ou retrait de sa propre déclaration
    await updateCopies(loanId, 'loans', (x) => ({ ...x, returnStatus: null, returnBy: null, returnRequestedAt: null, updatedAt: stamp }));
    return;
  }
  await updateCopies(loanId, 'loans', (x) => ({ ...x, returnStatus: 'done', returnedAt: stamp, updatedAt: stamp }));
  if (d.lenderId === me) {
    await updateCopies(d.itemId, 'items', (it) => (it.currentLoanId === loanId
      ? { ...it, status: 'available', currentLoanId: null, updatedAt: stamp } : null));
  }
  // Si c'est l'emprunteur qui confirme, l'appli du prêteur remet l'objet à disposition (voir reconcileLoans).
}

export async function updateLoan(loanId, patch) {
  await updateCopies(loanId, 'loans', (d) => ({ ...d, ...patch, updatedAt: nowIso() }));
}

export async function markGone(id, goneTo, goneToId) {
  const item = getItem(id);
  const stamp = nowIso();
  await updateCopies(id, 'items', (d) => ({
    ...d,
    status: 'gone',
    goneKind: item && item.doc.kind === 'sell' ? 'sold' : 'given',
    goneTo: goneTo || '',
    goneToId: goneToId || null,
    goneAt: stamp,
    updatedAt: stamp,
  }));
}

export async function reopenItem(id) {
  await updateCopies(id, 'items', (d) => ({
    ...d,
    status: 'available',
    goneKind: null,
    goneTo: '',
    goneAt: null,
    updatedAt: nowIso(),
  }));
}

export async function sendRequest(itemId, db, message) {
  const item = getItem(itemId);
  if (!item) throw new Error('Objet introuvable.');
  const stamp = nowIso();
  await putIn(db, {
    _id: 'req:' + uid(),
    type: 'request',
    itemId,
    itemTitle: item.doc.title,
    fromUser: state.me.name,
    fromName: state.me.displayName,
    toUser: item.doc.ownerId,
    message: message || '',
    status: 'pending',
    reply: '',
    createdAt: stamp,
    updatedAt: stamp,
  });
  await reload(db);
}

export async function answerRequest(reqId, status, reply) {
  await updateCopies(reqId, 'requests', (d) => ({
    ...d,
    status,
    reply: reply || d.reply || '',
    updatedAt: nowIso(),
  }));
}

export async function removeRequest(reqId) {
  const dbs = dbsHolding(reqId, 'requests');
  for (const db of dbs) {
    const cur = await getIn(db, reqId);
    if (cur) await locals[db].remove(cur);
  }
  await Promise.all(dbs.map(reload));
}
