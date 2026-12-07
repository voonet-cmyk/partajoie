// Écrans de l'application.
import * as S from './store.js';
import {
  esc, api, toast, qrSvg, resizeImage, fmtDate, fmtShort, fmtPrice, isOverdue, toIsbn13, KINDS, CATEGORIES,
} from './util.js';
import { startCamera } from './scanner.js';
import { helpHtml } from './help.js';
import { renderInstall, install, installLater, installHelp, ios } from './install.js';
import { labelsPdf, sharePdf, SIZES, MARGIN_MM } from './pdf.js';

const view = () => document.getElementById('view');
let cleanup = null;
let formPhoto = null; // { blob, remove }
const ui = { q: '', kind: '', circle: '', cat: '', mine: false, filters: false, list: localStorage.getItem('partage.vue') === 'liste' };

// ---------- Aides générales ----------

export function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

let lastRendered = '';
function setView(html) {
  view().innerHTML = html;
  hydratePhotos(view());
  if (location.hash !== lastRendered) window.scrollTo(0, 0);
  lastRendered = location.hash;
}

function baseUrl() {
  const u = S.state.publicUrl || '';
  return /localhost|127\.0\.0\.1/.test(u) ? location.origin : u.replace(/\/+$/, '');
}
// #/item/… est l'adresse écrite dans les étiquettes ; #/obj/… désigne l'objet lui-même dans l'appli.
const itemUrl = (id) => `${baseUrl()}/#/item/${encodeURIComponent(id)}`;
const labelCode = (id) => String(id).replace(/^item:/, '').slice(-5).toUpperCase();
const itemHref = (id) => `#/obj/${encodeURIComponent(id)}`;
const isMine = (doc) => S.state.me && doc.ownerId === S.state.me.name;

// Les images déjà affichées sont remises en place telles quelles quand un écran est redessiné : sans cela,
// les photos clignoteraient à chaque synchronisation.
const shownPhotos = new Map(); // « id|empreinte » -> <img>

function hydratePhotos(root) {
  for (const el of root.querySelectorAll('[data-photo]')) {
    const [db, id, ver] = el.dataset.photo.split('|');
    const key = `${id}|${ver}`;
    const old = shownPhotos.get(key);
    if (old && !old.isConnected) {
      el.replaceChildren(old);
      continue;
    }
    S.photoUrl(db, id, ver).then((url) => {
      if (!url || !el.isConnected) return;
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.src = url;
      el.replaceChildren(img);
      shownPhotos.set(key, img);
    });
  }
}

// Change seulement quand la photo change, pas à chaque prêt ou retour.
const photoVersion = (d) => (d._attachments && d._attachments.photo && d._attachments.photo.digest) || d.updatedAt || '';

function photoBox(entry, cls = 'thumb') {
  const d = entry.doc;
  if (!d.hasPhoto) return `<div class="${cls} nophoto" aria-hidden="true">${kindEmoji(d.kind)}</div>`;
  return `<div class="${cls}" data-photo="${esc(entry.dbs[0])}|${esc(entry.id)}|${esc(photoVersion(d))}"></div>`;
}

function kindEmoji(k) {
  return { give: '🎁', lend: '🔧', sell: '🏷️', service: '🤝' }[k] || '📦';
}

const kindBadge = (k) => `<span class="badge ${KINDS[k] ? KINDS[k].cls : ''}">${esc(KINDS[k] ? KINDS[k].label : k)}</span>`;

function statusBadge(doc) {
  if (doc.status === 'loaned') return '<span class="badge st-loaned">Prêté</span>';
  if (doc.status === 'reserved') return '<span class="badge st-loaned">Réservé</span>';
  if (doc.status === 'gone') return `<span class="badge st-gone">${doc.goneKind === 'sold' ? 'Vendu' : 'Donné'}</span>`;
  return '<span class="badge st-ok">Disponible</span>';
}

function loanOf(entry) {
  if (!entry.doc.currentLoanId) return null;
  const l = S.allLoans().find((x) => x.id === entry.doc.currentLoanId);
  return l ? l.doc : null;
}

const isGift = (l) => l.doc.kind === 'gift';

// Retour déclaré par l'une des parties : l'autre doit confirmer.
function returnPanel(loan, me) {
  if (!loan || loan.returnStatus !== 'pending' || loan.returnedAt) return '';
  const other = loan.lenderId === me ? loan.borrowerName : loan.lenderName;
  if (loan.returnBy === me) {
    return `<div class="panel">⏳ Vous avez déclaré le retour : <strong>${esc(other)}</strong> doit le confirmer.
      <div class="actions"><button class="btn" data-act="return-reject" data-id="${esc(loan._id)}">Retirer ma déclaration</button></div></div>`;
  }
  return `<div class="panel warn"><strong>${esc(other)}</strong> indique ${loan.lenderId === me ? 'vous avoir rendu cet objet' : 'avoir récupéré cet objet'}. Est-ce exact ?
    <div class="actions"><button class="btn primary" data-act="return-confirm" data-id="${esc(loan._id)}">✅ Oui, c'est exact</button>
    <button class="btn" data-act="return-reject" data-id="${esc(loan._id)}">Pas encore</button></div></div>`;
}

function circleNames(dbs) {
  return dbs.map((d) => S.circleName(d)).join(', ');
}

function empty(icon, title, text, action = '') {
  return `<div class="empty"><div class="empty-icon" aria-hidden="true">${icon}</div><h2>${esc(title)}</h2><p>${text}</p>${action}</div>`;
}

function dialog(html) {
  closeDialog();
  const dlg = document.createElement('dialog');
  dlg.id = 'dlg';
  dlg.innerHTML = html;
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) closeDialog();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  return dlg;
}
function closeDialog() {
  const d = document.getElementById('dlg');
  if (d) {
    d.close();
    d.remove();
  }
}

// ---------- Coque de l'appli ----------

const BRAND = '<strong>Partajoie :</strong> <span>Partage et réjouis-toi… ça fera ça de moins à acheter</span>';

function shell() {
  if (document.querySelector('.topbar')) return;
  document.getElementById('app').innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/">${BRAND}</a>
      <span id="syncdot" class="syncdot" title="Synchronisation"></span>
      <a class="helpbtn" href="#/help" aria-label="Aide" title="Aide">?</a>
      <a class="avatar" href="#/me" id="avatar" aria-label="Mon compte"></a>
    </header>
    <div id="installbar" hidden></div>
    <main id="view" tabindex="-1"></main>
    <nav class="bottomnav" aria-label="Navigation">
      <a href="#/" data-nav=""><span>📦</span>Objets</a>
      <a href="#/loans" data-nav="loans"><span>🔁</span>Prêts<b id="navbadge" hidden></b></a>
      <a href="#/new" data-nav="new" class="plus"><span>＋</span>Ajouter</a>
      <a href="#/scan" data-nav="scan"><span>📷</span>Scanner</a>
      <a href="#/circles" data-nav="circles"><span>👥</span>Mes cercles</a>
    </nav>`;
}

function bare(html) {
  document.getElementById('app').innerHTML = `
    <header class="barebar"><a class="brand" href="#/login">${BRAND}</a><a class="helpbtn" href="#/help" aria-label="Aide" title="Aide">?</a></header>
    <div class="bare" id="bare">${html}</div>`;
}

function updateChrome(name) {
  renderInstall();
  const dot = document.getElementById('syncdot');
  if (dot) {
    const s = S.state.sync;
    dot.className = 'syncdot ' + s;
    dot.title = { ok: 'Synchronisé', active: 'Synchronisation…', offline: 'Hors ligne : vos modifications seront envoyées au retour du réseau', idle: '' }[s] || '';
    dot.textContent = s === 'offline' ? 'Hors ligne' : '';
  }
  const av = document.getElementById('avatar');
  if (av && S.state.me) {
    av.textContent = S.state.me.displayName.slice(0, 1).toUpperCase();
    const n = S.state.resets.length;
    av.dataset.n = n || '';
    av.setAttribute('aria-label', n ? `Mon compte (${n} mot de passe à réinitialiser)` : 'Mon compte');
  }
  document.querySelectorAll('.bottomnav a').forEach((a) => {
    const n = a.dataset.nav;
    a.classList.toggle('on', n === name || (n === 'circles' && name === 'circle'));
  });
  updateBadge();
}

// Ce qui attend l'utilisateur. « badge » : compté dans la pastille de l'onglet Prêts.
function todo() {
  const me = S.state.me.name;
  const loans = S.allLoans().map((l) => l.doc).filter((d) => !d.returnedAt);
  const count = (arr, f) => arr.filter(f).length;
  const late = (d) => d.status !== 'pending' && d.status !== 'declined' && isOverdue(d.dueAt);
  const p = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  return [
    ['📥', count(loans, (d) => d.borrowerId === me && d.status === 'pending'), 'objet à confirmer', 'objets à confirmer', true],
    ['↩️', count(loans, (d) => d.returnStatus === 'pending' && d.returnBy !== me && (d.lenderId === me || d.borrowerId === me)), 'retour à confirmer', 'retours à confirmer', true],
    ['🙋', count(S.allRequests(), (x) => x.doc.toUser === me && x.doc.status === 'pending'), 'demande reçue', 'demandes reçues', true],
    ['⏰', count(loans, (d) => d.lenderId === me && isOverdue(d.dueAt)), 'objet à récupérer', 'objets à récupérer', true],
    ['🎒', count(loans, (d) => d.borrowerId === me && late(d)), 'objet à rendre', 'objets à rendre', false],
  ].filter((x) => x[1]).map(([icon, n, one, many, badge]) => ({ icon, n, text: p(n, one, many), badge }));
}

function updateBadge() {
  const b = document.getElementById('navbadge');
  if (!b || !S.state.me) return;
  const n = todo().reduce((t, x) => t + (x.badge ? x.n : 0), 0);
  b.hidden = n === 0;
  b.textContent = n;
}

// ---------- Routage ----------

export async function route() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  closeDialog();
  const parts = location.hash.replace(/^#\/?/, '').split('/').map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const name = parts[0] || '';
  const open = ['login', 'signup', 'join', 'help', 'forgot'];
  if (!S.state.me && !open.includes(name)) {
    sessionStorage.setItem('partage.after', location.hash);
    return go('#/login');
  }
  try {
    if (name === 'login') return await viewLogin();
    if (name === 'signup') return await viewSignup(parts[1]);
    if (name === 'join') return await viewJoin(parts[1]);
    if (name === 'forgot') return viewForgot();
    if (name === 'help' && !S.state.me) return bare(helpHtml(false));
    shell();
    updateChrome(name);
    if (name === 'help') return setView(helpHtml(true));
    if (name === '') return viewHome();
    if (name === 'item') {
      const labelled = S.getByLabel(parts[1]);
      return viewItem(labelled ? labelled.id : parts[1]);
    }
    if (name === 'obj') return viewItem(parts[1]);
    if (name === 'new') return viewForm(null, parts[1]);
    if (name === 'ask') return viewAsk(parts[1]);
    if (name === 'wanted') return viewWanted();
    if (name === 'want') return viewWant(parts[1]);
    if (name === 'have') return viewForm(null, '', parts[1]);
    if (name === 'isbn') return viewIsbn(parts[1]);
    if (name === 'labels') return viewLabels();
    if (name === 'give') return viewGive(parts[1]);
    if (name === 'edit') return viewForm(parts[1]);
    if (name === 'loans') return viewLoans();
    if (name === 'scan') return viewScan();
    if (name === 'circles') return viewCircles();
    if (name === 'circle') return viewCircle(parts[1]);
    if (name === 'fill') return viewFill(parts[1], parts[2] === 'new');
    if (name === 'me') return viewMe();
    if (name === 'carte') return viewCard();
    go('#/');
  } catch (e) {
    console.error(e);
    toast(e.message || 'Erreur', 'err');
  }
}

// Rafraîchit l'écran courant quand les données changent.
export function onStoreChange() {
  if (!S.state.me) return;
  updateChrome(location.hash.replace(/^#\/?/, '').split('/')[0]);
  const name = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (document.getElementById('dlg')) return;
  const ae = document.activeElement;
  if (ae && ae.closest && ae.closest('#view') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName) && name !== '') return;
  if (name === '') return refreshList();
  if (['item', 'obj', 'loans', 'circles', 'circle', 'want', 'wanted'].includes(name)) route();
}

// ---------- Connexion / inscription ----------

async function viewLogin() {
  let setup = false;
  try {
    setup = (await api('GET', '/status')).setupNeeded;
  } catch {
    /* hors ligne */
  }
  bare(`
    <div class="auth">
      <h1>Partajoie</h1>
      <p class="lead">Prêtez, donnez et vendez entre voisins, amis et famille.</p>
      ${setup ? '<div class="notice">Première utilisation : <a href="#/signup">créez le premier compte</a>.</div>' : ''}
      <form data-form="login" class="stack">
        <label>Identifiant<input name="username" autocomplete="username" autocapitalize="none" required></label>
        <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="btn primary" type="submit">Se connecter</button>
      </form>
      <p class="center"><a href="#/signup">J'ai un code d'invitation</a></p>
      <p class="center"><a href="#/forgot">Mot de passe oublié ?</a></p>
    </div>`);
}

// ---------- Mot de passe oublié ----------

const RESET_KEY = 'partage.reset';
function savedReset() {
  try {
    const r = JSON.parse(localStorage.getItem(RESET_KEY) || 'null');
    return r && Date.now() - r.at < 4 * 86400_000 ? r : null;
  } catch {
    return null;
  }
}

function viewForgot() {
  const r = savedReset();
  if (!r) {
    return bare(`<div class="auth">
      <h1>Mot de passe oublié</h1>
      <p class="lead">La personne qui héberge cette appli devra confirmer que c'est bien vous.</p>
      <form data-form="forgot" class="stack">
        <label>Votre identifiant<input name="username" autocomplete="username" autocapitalize="none" required></label>
        <button class="btn primary" type="submit">Faire une demande</button>
      </form>
      <p class="center"><a href="#/login">Retour à la connexion</a></p>
    </div>`);
  }
  bare(`<div class="auth">
    <h1>Demande envoyée</h1>
    <p class="notice callout">📞 <strong>Appelle ${esc(r.contact || 'la personne qui héberge cette appli')} pour faire valider ce changement</strong>, et donne-lui ce code :</p>
    <p class="center"><strong class="code">${esc(r.code.slice(0, 3))} ${esc(r.code.slice(3))}</strong></p>
    <p class="notice" id="resetState" aria-live="polite">⏳ En attente de validation…</p>
    <p class="muted">Ensuite, tu choisiras ton nouveau mot de passe ici, sur cet appareil. Tu peux fermer l'appli et revenir plus tard par « Mot de passe oublié ? ».</p>
    <p class="center"><button class="btn small" data-act="reset-restart">Recommencer</button> <a class="btn small" href="#/login">Retour</a></p>
  </div>`);
  let timer = null;
  let stopped = false;
  cleanup = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const check = async () => {
    let status = 'pending';
    try {
      status = (await api('POST', '/reset/status', { token: r.token })).status;
    } catch {
      /* hors ligne : on réessaiera */
    }
    if (stopped) return;
    if (status === 'approved') return viewNewPassword();
    if (status === 'closed') {
      localStorage.removeItem(RESET_KEY);
      document.getElementById('resetState').textContent = '❌ Cette demande a été refusée ou a expiré.';
      return;
    }
    timer = setTimeout(check, 5000);
  };
  check();
}

function viewNewPassword() {
  bare(`<div class="auth">
    <h1>Nouveau mot de passe</h1>
    <p class="notice">✅ Votre demande a été validée.</p>
    <form data-form="reset-finish" class="stack">
      <label>Nouveau mot de passe<input name="p1" type="password" minlength="8" maxlength="200" autocomplete="new-password" required><small>8 caractères minimum.</small></label>
      <label>Encore une fois<input name="p2" type="password" minlength="8" maxlength="200" autocomplete="new-password" required></label>
      <button class="btn primary" type="submit">Enregistrer</button>
    </form>
  </div>`);
}

async function viewSignup(code) {
  let setup = false;
  try {
    setup = (await api('GET', '/status')).setupNeeded;
  } catch {
    /* hors ligne */
  }
  let invite = '';
  if (code && !setup) {
    try {
      const i = await api('GET', '/invites/' + encodeURIComponent(code));
      invite = `<div class="notice"><strong>${esc(i.inviterName)}</strong> vous invite${i.circleName ? ` dans le groupe <strong>${esc(i.circleName)}</strong>` : ''}.</div>`;
    } catch (e) {
      invite = `<div class="notice err">${esc(e.message)}</div>`;
    }
  }
  bare(`
    <div class="auth">
      <h1>${setup ? 'Premier compte' : 'Créer un compte'}</h1>
      ${invite}
      <form data-form="signup" class="stack" data-setup="${setup ? '1' : ''}">
        <label ${code && !invite.includes('notice err') ? 'hidden' : ''}>${setup ? "Le code affiché à la fin de l'installation" : "Le code d'invitation"}
          <input name="code" value="${esc(code || '')}" autocapitalize="characters" autocomplete="off" required>
        </label>
        <label>Votre prénom<input name="displayName" maxlength="40" autocomplete="given-name" required></label>
        <label>Identifiant de connexion
          <input name="username" autocapitalize="none" autocomplete="username" pattern="[a-z0-9][a-z0-9_.\\-]{2,29}" required>
          <small>3 à 30 caractères : minuscules, chiffres, point, tiret.</small>
        </label>
        <label>Mot de passe<input name="password" type="password" minlength="8" autocomplete="new-password" required>
          <small>8 caractères minimum.</small></label>
        <button class="btn primary" type="submit">Créer mon compte</button>
      </form>
      <p class="center"><a href="#/login">J'ai déjà un compte</a></p>
    </div>`);
  // L'identifiant se remplit d'après le prénom, tant qu'on n'y a pas touché.
  const f = document.querySelector('form[data-form=signup]');
  let touched = false;
  f.username.addEventListener('input', () => { touched = true; });
  f.displayName.addEventListener('input', () => {
    if (!touched) f.username.value = f.displayName.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  });
}

async function viewJoin(code) {
  if (!S.state.me) {
    sessionStorage.setItem('partage.pendingJoin', code || '');
    return viewSignup(code);
  }
  let info;
  try {
    info = await api('GET', '/invites/' + encodeURIComponent(code));
  } catch (e) {
    shell();
    updateChrome('circles');
    return setView(`<div class="page">${empty('⚠️', 'Invitation invalide', esc(e.message), '<a class="btn" href="#/circles">Retour à mes cercles</a>')}</div>`);
  }
  shell();
  updateChrome('circles');
  setView(`<div class="page">
    <h1>Invitation</h1>
    <div class="panel">
      <p><strong>${esc(info.inviterName)}</strong> vous invite à rejoindre le groupe <strong>${esc(info.circleName || '')}</strong>.</p>
      <p class="muted">Les Réutiles de ce groupe pourront voir les objets que vous y publiez.</p>
      <button class="btn primary" data-act="join" data-code="${esc(code)}">Rejoindre ce groupe</button>
      <a class="btn" href="#/circles">Plus tard</a>
    </div></div>`);
}

// ---------- Liste des objets ----------

function viewHome() {
  if (!S.state.circles.length) {
    return setView(`<div class="page">${empty('👥', 'Commencez par un groupe',
      "Les Emprunteurs Agréés sont des groupes de confiance (famille, rue, quartier…). Créez le vôtre, puis invitez vos proches avec un code.",
      '<a class="btn primary" href="#/circles">Créer ou rejoindre un groupe</a>')}</div>`);
  }
  const circleSel = S.state.circles.length > 1
    ? `<select data-filter="circle" aria-label="Groupe"><option value="">Tous les Emprunteurs Agréés</option>${S.state.circles
        .map((c) => `<option value="${esc(c.db)}" ${ui.circle === c.db ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`
    : '';
  const chips = [['', '✨', 'Tout'], ['give', '🎁', 'Dons'], ['lend', '🔁', 'Prêts'], ['sell', '🏷️', 'Ventes'], ['service', '🤝', 'Services']]
    .map(([k, i, l]) => `<button class="chip c-${k || 'all'} ${ui.kind === k ? 'on' : ''}" data-act="kind" data-kind="${k}" aria-pressed="${ui.kind === k}"><span aria-hidden="true">${i}</span> ${l}</button>`).join('');
  const active = [ui.circle, ui.mine].filter(Boolean).length;
  setView(`<div class="page home">
    <div id="welcome"></div>
    <div class="searchrow">
      <input type="search" id="q" placeholder="Rechercher un objet, un service…" value="${esc(ui.q)}" aria-label="Rechercher">
      <button class="btn filterbtn ${ui.filters || active ? 'on' : ''}" data-act="filters" aria-expanded="${ui.filters}" aria-label="Filtres">☰<span>Filtres</span>${active ? `<b>${active}</b>` : ''}</button>
    </div>
    <div class="chips" role="group" aria-label="Type">${chips}</div>
    <div class="viewrow">
      <select data-filter="cat" class="${ui.cat ? 'on' : ''}" aria-label="Catégorie"><option value="">Toutes catégories</option>${CATEGORIES
        .map((c) => `<option ${ui.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="-" ${ui.cat === '-' ? 'selected' : ''}>Sans catégorie</option></select>
      <div class="viewswitch" role="group" aria-label="Affichage">
        <button type="button" data-act="view" data-view="galerie" aria-pressed="${!ui.list}" aria-label="Galerie" title="Galerie"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/></svg></button>
        <button type="button" data-act="view" data-view="liste" aria-pressed="${ui.list}" aria-label="Liste" title="Liste"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h4v3H4zM10 5h10v3H10zM4 10.5h4v3H4zM10 10.5h10v3H10zM4 16h4v3H4zM10 16h10v3H10z"/></svg></button>
      </div>
    </div>
    <div class="filters panel" ${ui.filters ? '' : 'hidden'}>
      ${circleSel}
      <label class="check"><input type="checkbox" data-filter="mine" ${ui.mine ? 'checked' : ''}> Mes objets seulement</label>
      ${active ? '<button class="btn small" data-act="filters-clear">Tout effacer</button>' : ''}
    </div>
    <div id="list"></div>
  </div>`);
  refreshList();
}

// Mot d'accueil et choses à faire ; masqués pendant une recherche.
function fillWelcome() {
  const box = document.getElementById('welcome');
  if (!box) return;
  const searching = ui.q.trim() || ui.kind || ui.circle || ui.cat || ui.mine;
  box.hidden = !!searching;
  if (searching) return;
  const list = todo();
  const html = `<h1 class="hello">Bonjour ${esc(S.state.me.displayName)} !</h1>
    ${list.length
      ? `<a class="todo" href="#/loans"><strong>On t'attend</strong><span class="todo-list">${list.map((x) => `<span>${x.icon} ${x.text}</span>`).join('')}</span><span class="todo-go" aria-hidden="true">›</span></a>`
      : '<p class="muted hello-sub">Rien à faire pour l\'instant. Que vas-tu partager aujourd\'hui ?</p>'}
    ${wantsHome()}`;
  if (box.dataset.html !== html) {
    box.dataset.html = html;
    box.innerHTML = html;
  }
}

function refreshList() {
  const box = document.getElementById('list');
  if (!box) return;
  fillWelcome();
  const q = ui.q.trim().toLowerCase();
  let items = S.allItems().filter((e) => {
    const d = e.doc;
    if (!ui.mine && d.status === 'gone') return false;
    if (ui.mine && !isMine(d)) return false;
    if (ui.kind && d.kind !== ui.kind) return false;
    if (ui.cat && (d.category || '-') !== ui.cat) return false;
    if (ui.circle && !e.dbs.includes(ui.circle)) return false;
    if (q && !`${d.title} ${d.author || ''} ${d.isbn || ''} ${d.description || ''} ${d.category || ''} ${d.ownerName || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
  // Ce qui est disponible d'abord, puis le plus récent.
  const free = (e) => (e.doc.status === 'available' ? 0 : 1);
  items.sort((a, b) => free(a) - free(b) || (b.doc.createdAt || '').localeCompare(a.doc.createdAt || ''));
  if (!items.length) {
    box.shown = '';
    box.innerHTML = empty('🔎', 'Aucun objet',
      ui.mine || ui.q || ui.kind || ui.cat || ui.circle
        ? 'Aucun résultat avec ces filtres.'
        : 'Les objets publiés dans vos Emprunteurs Agréés apparaîtront ici.',
      `<a class="btn primary" href="#/ask/${encodeURIComponent(ui.q.trim())}">🙏 Demander un objet</a> <a class="btn" href="#/new">Ajouter un objet</a>`);
    return;
  }
  const printBtn = ui.mine
    ? `<p class="right"><button class="btn small" data-act="print-all">🖨️ Imprimer les étiquettes QR</button></p>`
    : '';
  const head = `<h2 class="listhead">${ui.mine ? 'Mes objets' : 'À partager près de chez toi'} <span>${items.length}</span></h2>`;
  const html = head + printBtn + (ui.list ? `<ul class="lines">${items.map(lineHtml).join('')}</ul>` : `<ul class="cards">${items.map(cardHtml).join('')}</ul>`);
  if (box.shown === html) return; // rien de neuf
  box.shown = html;
  box.innerHTML = html;
  hydratePhotos(box);
}

const isNew = (d) => d.createdAt && Date.now() - Date.parse(d.createdAt) < 7 * 86400_000;
const knownKind = (k) => (Object.hasOwn(KINDS, k) ? k : 'other');

// Le même objet, en affichage liste.
function lineHtml(e) {
  const d = e.doc;
  const price = d.kind === 'sell' && d.price !== null && d.price !== undefined && d.price !== '' ? `<b class="price">${fmtPrice(d.price)}</b>` : '';
  return `<li><a class="line kind-${knownKind(d.kind)}" href="${itemHref(e.id)}">
    ${photoBox(e, 'thumb mini')}
    <span class="line-body"><strong>${esc(d.title)}</strong><span class="muted">${isMine(d) ? 'Toi' : esc(d.ownerName || '')}${d.category ? ` · ${esc(d.category)}` : ''}</span></span>
    <span class="line-end"><span class="tag">${esc(KINDS[knownKind(d.kind)] ? KINDS[d.kind].label : d.kind)}</span>${d.status !== 'available' ? statusBadge(d) : price}</span>
  </a></li>`;
}

function cardHtml(e) {
  const d = e.doc;
  const price = d.kind === 'sell' && d.price !== null && d.price !== undefined && d.price !== '' ? `<b class="price">${fmtPrice(d.price)}</b>` : '';
  const busy = d.status !== 'available';
  return `<li><a class="card kind-${knownKind(d.kind)} ${busy ? 'busy' : ''}" href="${itemHref(e.id)}">
    <div class="card-photo">
      ${photoBox(e, 'photo')}
      <span class="ribbon">${esc(KINDS[knownKind(d.kind)] ? KINDS[d.kind].label : d.kind)}</span>
      ${busy ? `<span class="veil">${statusBadge(d)}</span>` : isNew(d) ? '<span class="new">Nouveau</span>' : ''}
    </div>
    <div class="card-body">
      <h3>${esc(d.title)}</h3>
      <p class="who"><span class="dot" aria-hidden="true">${esc((d.ownerName || '?').slice(0, 1).toUpperCase())}</span><span class="name">${isMine(d) ? 'Toi' : esc(d.ownerName || '')}</span>${price}</p>
    </div></a></li>`;
}

// ---------- Fiche d'un objet ----------

function viewItem(id) {
  const e = S.getItem(id);
  if (!e && S.isLabelId(id)) {
    return setView(`<div class="page">${empty('🏷️', 'Étiquette libre',
      "Cette étiquette n'est encore collée sur aucun objet de vos Emprunteurs Agréés. Si l'objet vient d'être créé sur un autre appareil, patientez quelques secondes le temps de la synchronisation.",
      `<a class="btn primary" href="#/new/${encodeURIComponent(id)}">Créer un objet avec cette étiquette</a>`)}</div>`);
  }
  if (!e) {
    return setView(`<div class="page">${empty('🔍', 'Objet introuvable',
      "Cet objet n'est pas (ou pas encore) dans vos Emprunteurs Agréés. S'il vient d'être ajouté, patientez quelques secondes le temps de la synchronisation.",
      '<a class="btn" href="#/">Retour à la liste</a>')}</div>`);
  }
  const d = e.doc;
  const mine = isMine(d);
  const loan = loanOf(e);
  const me = S.state.me.name;
  let status = '';
  if (d.status === 'reserved' && loan) {
    status = `<div class="panel">⏳ ${loan.transfer === 'sold' ? 'Vente' : 'Don'} proposé${loan.transfer === 'sold' ? 'e' : ''} à <strong>${esc(loan.borrowerName)}</strong>, en attente de sa validation.</div>`;
  } else if (d.status === 'loaned' && loan && loan.status === 'pending') {
    status = `<div class="panel">⏳ Prêt proposé à <strong>${esc(loan.borrowerName)}</strong>, en attente de sa validation.${
      loan.dueAt ? `<br>Retour prévu le ${fmtDate(loan.dueAt)}` : ''}</div>`;
  } else if (d.status === 'loaned' && loan) {
    const late = isOverdue(loan.dueAt);
    status = `<div class="panel ${late ? 'warn' : ''}">🔁 Prêté à <strong>${esc(loan.borrowerName)}</strong> depuis le ${fmtDate(loan.outAt)}${
      loan.dueAt ? `<br>Retour prévu le <strong>${fmtDate(loan.dueAt)}</strong>${late ? ' — en retard' : ''}` : ''}${
      loan.note ? `<br><span class="muted">${esc(loan.note)}</span>` : ''}</div>`;
  } else if (d.status === 'gone') {
    status = `<div class="panel">✅ ${d.goneKind === 'sold' ? 'Vendu' : 'Donné'}${d.goneTo ? ` à <strong>${esc(d.goneTo)}</strong>` : ''}${d.goneAt ? ` le ${fmtDate(d.goneAt)}` : ''}</div>`;
  }

  const reqs = S.allRequests().filter((r) => r.doc.itemId === id);
  let body = '';
  if (mine) {
    const pending = reqs.filter((r) => r.doc.status === 'pending');
    const history = S.allLoans().filter((l) => l.doc.itemId === id && !isGift(l)).sort((a, b) => b.doc.outAt.localeCompare(a.doc.outAt));
    const actions = [];
    if (d.status === 'available') {
      if (d.kind === 'lend') actions.push(`<button class="btn primary" data-act="lend" data-id="${esc(id)}">🔁 Prêter à quelqu'un</button>`);
      if (d.kind === 'sell' || d.kind === 'give') actions.push(`<a class="btn primary" href="#/give/${encodeURIComponent(id)}">${d.kind === 'sell' ? '🏷️ Vendre à quelqu\'un' : '🎁 Donner à quelqu\'un'}</a>`);
    }
    if (d.status === 'reserved') actions.push(`<button class="btn" data-act="loan-cancel" data-id="${esc(id)}">Annuler</button>`);
    if (d.status === 'loaned') {
      if (loan && loan.status === 'pending') actions.push(`<button class="btn" data-act="loan-cancel" data-id="${esc(id)}">Annuler ce prêt</button>`);
      else if (!loan || loan.returnStatus !== 'pending') actions.push(`<button class="btn primary" data-act="return" data-id="${esc(id)}">✅ Objet rendu</button>`);
    }
    if (d.status === 'gone') actions.push(`<button class="btn" data-act="reopen" data-id="${esc(id)}">Remettre à disposition</button>`);
    body += returnPanel(loan, me);
    body += wantedPanel(e);
    body += `<div class="actions">${actions.join('')}</div>`;
    if (pending.length) {
      body += `<h2>Demandes</h2>` + pending.map((r) => requestHtml(r, true)).join('');
    }
    if (history.length) {
      body += `<h2>Historique des prêts</h2><ul class="plain">${history.map((l) => `<li>${esc(l.doc.borrowerName)} — ${fmtShort(l.doc.outAt)}${l.doc.status === 'declined' ? ' (refusé)' : l.doc.status === 'pending' ? ' (en attente de validation)' : l.doc.returnedAt ? ` → ${fmtShort(l.doc.returnedAt)}` : ' (en cours)'}</li>`).join('')}</ul>`;
    }
    body += `<h2>Étiquette QR</h2>
      <div class="qrbox">${qrSvg(itemUrl(S.labelOf(e)))}</div>
      <p class="center">n° <strong>${esc(labelCode(S.labelOf(e)))}</strong></p>
      <p class="muted center">Collez cette étiquette sur l'objet : en la scannant, vous (ou la personne à qui vous le confiez) ouvrez cette fiche pour enregistrer le prêt ou le retour.</p>
      <div class="actions"><button class="btn" data-act="print" data-id="${esc(id)}">🖨️ Imprimer l'étiquette</button>
      <button class="btn" data-act="label-change" data-id="${esc(id)}">🔄 Changer le QR code</button>
      <a class="btn" href="#/edit/${encodeURIComponent(id)}">✏️ Modifier</a>
      <button class="btn danger" data-act="delete" data-id="${esc(id)}">Supprimer</button></div>`;
  } else {
    const mineReqs = reqs.filter((r) => r.doc.fromUser === me);
    if (loan && loan.borrowerId === me && loan.status === 'pending' && !loan.returnedAt) {
      const giftTxt = loan.kind === 'gift' ? (loan.transfer === 'sold' ? 'vous vendre' : 'vous donner') : 'vous prêter';
      body += `<div class="panel warn"><strong>${esc(d.ownerName)}</strong> déclare ${giftTxt} cet objet${loan.dueAt ? ` jusqu'au ${fmtDate(loan.dueAt)}` : ''}. Confirmez-vous l'avoir bien reçu ?
        <div class="actions"><button class="btn primary" data-act="loan-accept" data-id="${esc(loan._id)}">✅ Oui, je l'ai reçu</button>
        <button class="btn" data-act="loan-decline" data-id="${esc(loan._id)}">Non, refuser</button></div></div>`;
    } else if (loan && loan.borrowerId === me && !loan.returnedAt) {
      body += `<div class="panel">Cet objet vous est prêté par ${esc(d.ownerName)}${loan.dueAt ? ` jusqu'au ${fmtDate(loan.dueAt)}` : ''}.</div>`;
      body += returnPanel(loan, me);
      if (loan.status === 'active' && loan.returnStatus !== 'pending') {
        body += `<div class="actions"><button class="btn primary" data-act="return" data-id="${esc(id)}">↩️ Je l'ai rendu</button></div>`;
      }
    }
    if (mineReqs.length) body += `<h2>Mes demandes</h2>` + mineReqs.map((r) => requestHtml(r, false)).join('');
    const freeDbs = S.borrowDbs(e);
    if (freeDbs.length) {
      body += `<h2>Emprunter</h2><form data-form="borrow" data-id="${esc(id)}" class="stack">
        <label>Retour prévu (facultatif)<input type="date" name="due"></label>
        <button class="btn primary" type="submit">🎒 J'emprunte cet objet</button>
      </form><p class="muted">⚡ Cercle sans confirmation (${esc(circleNames(freeDbs))}) : l'emprunt est enregistré tout de suite.</p>`;
    }
    if (d.status === 'available') {
      const dbOptions = e.dbs.length > 1
        ? `<label>Via le groupe<select name="db">${e.dbs.map((db) => `<option value="${esc(db)}">${esc(S.circleName(db))}</option>`).join('')}</select></label>`
        : `<input type="hidden" name="db" value="${esc(e.dbs[0])}">`;
      body += `<h2>${d.kind === 'service' ? 'Demander ce service' : freeDbs.length ? `Écrire à ${esc(d.ownerName)}` : 'Je suis intéressé·e'}</h2>
        <form data-form="request" data-id="${esc(id)}" class="stack">
          ${dbOptions}
          <label>Message pour ${esc(d.ownerName)}<textarea name="message" rows="3" maxlength="500" placeholder="Bonjour, serait-il possible de… ?"></textarea></label>
          <button class="btn primary" type="submit">Envoyer la demande</button>
        </form>
        <p class="muted">Le paiement éventuel se fait de la main à la main. Les échanges se poursuivent ensuite entre vous.</p>`;
    }
  }

  setView(`<div class="page item">
    <a class="back" href="#/">← Retour</a>
    ${photoBox(e, 'hero')}
    <div class="badges">${kindBadge(d.kind)}${statusBadge(d)}</div>
    <h1>${esc(d.title)}</h1>
    <p class="muted">${esc(d.ownerName)} · ${esc(circleNames(e.dbs))}<br>${statsHtml(S.personStats(d.ownerId))}</p>
    <dl class="facts">
      ${d.author ? `<div><dt>Auteur</dt><dd>${esc(d.author)}</dd></div>` : ''}
      ${d.category ? `<div><dt>Catégorie</dt><dd>${esc(d.category)}</dd></div>` : ''}
      ${d.isbn ? `<div><dt>ISBN</dt><dd>${esc(d.isbn)} · <a href="#/isbn/${esc(d.isbn)}">autres exemplaires</a></dd></div>` : ''}
      ${d.condition ? `<div><dt>État</dt><dd>${esc(d.condition)}</dd></div>` : ''}
      ${d.kind === 'sell' && d.price !== null && d.price !== undefined && d.price !== '' ? `<div><dt>Prix</dt><dd>${fmtPrice(d.price)}</dd></div>` : ''}
    </dl>
    ${d.description ? `<p class="desc">${esc(d.description).replace(/\n/g, '<br>')}</p>` : ''}
    ${status}
    ${body}
  </div>`);
}

function requestHtml(r, forOwner) {
  const d = r.doc;
  const label = { pending: 'En attente', accepted: 'Acceptée', declined: 'Refusée' }[d.status] || esc(d.status);
  let actions = '';
  if (forOwner && d.status === 'pending') {
    actions = `<form data-form="answer" data-id="${esc(r.id)}" class="stack">
      <input name="reply" maxlength="300" placeholder="Réponse (facultatif) : quand et où se retrouver ?" aria-label="Réponse">
      <div class="actions"><button class="btn primary" name="status" value="accepted">Accepter</button>
      <button class="btn" name="status" value="declined">Refuser</button></div></form>`;
  } else if (!forOwner && d.status === 'pending') {
    actions = `<button class="btn small" data-act="req-delete" data-id="${esc(r.id)}">Annuler ma demande</button>`;
  }
  return `<div class="panel req ${esc(d.status)}">
    <p><strong>${esc(forOwner ? d.fromName : 'Ma demande')}</strong> · <span class="badge">${label}</span> <span class="muted">${fmtShort(d.createdAt)}</span></p>
    ${d.message ? `<p>${esc(d.message)}</p>` : ''}
    ${d.reply ? `<p class="reply">↳ ${esc(d.reply)}</p>` : ''}
    ${actions}</div>`;
}

// ---------- Objets recherchés ----------

const wantHref = (id) => '#/want/' + encodeURIComponent(id);

function wantRow(w) {
  const mine = w.doc.fromUser === S.state.me.name;
  const n = S.wantAnswers(w.id).length;
  const right = mine
    ? (n ? `<span class="badge st-ok">${n} réponse${n > 1 ? 's' : ''}</span>` : '<span class="badge">En attente</span>')
    : `<a class="btn small primary" href="${wantHref(w.id)}">J'ai ça</a>`;
  return `<li class="row"><a href="${wantHref(w.id)}"><strong>${esc(w.doc.title)}</strong><br>
    <span class="muted">${mine ? 'Votre demande' : `pour ${esc(w.doc.fromName)}`} · ${esc(circleNames(w.dbs))} · ${fmtShort(w.doc.createdAt)}</span></a>${right}</li>`;
}

function wantsHome() {
  const me = S.state.me.name;
  const all = S.allWants();
  // D'abord mes demandes qui ont une réponse, puis celles des autres auxquelles je n'ai pas encore répondu.
  const show = [...all.filter((w) => w.doc.fromUser === me && S.wantAnswers(w.id).length),
    ...all.filter((w) => w.doc.fromUser !== me && !S.wantAnswers(w.id).some((e) => isMine(e.doc)))];
  return `${show.length ? `<h2 class="listhead">On cherche… <span>${show.length}</span></h2><ul class="rows">${show.slice(0, 3).map(wantRow).join('')}</ul>` : ''}
    <div class="actions"><a class="btn small" href="#/ask">🙏 Demander un objet</a>${all.length ? `<a class="btn small" href="#/wanted">Les demandes (${all.length})</a>` : ''}</div>`;
}

function viewWanted() {
  const me = S.state.me.name;
  const all = S.allWants();
  const mine = all.filter((w) => w.doc.fromUser === me);
  const others = all.filter((w) => w.doc.fromUser !== me);
  setView(`<div class="page">
    <a class="back" href="#/">← Retour</a>
    <h1>Objets recherchés</h1>
    <div class="actions"><a class="btn primary" href="#/ask">🙏 Demander un objet</a></div>
    <h2>Dans mes cercles (${others.length})</h2>
    ${others.length ? `<ul class="rows">${others.map(wantRow).join('')}</ul>` : '<p class="muted">Personne ne cherche rien pour le moment.</p>'}
    <h2>Mes demandes (${mine.length})</h2>
    ${mine.length ? `<ul class="rows">${mine.map(wantRow).join('')}</ul>` : '<p class="muted">Aucune demande en cours.</p>'}
  </div>`);
}

function viewAsk(title) {
  const cs = S.state.circles;
  if (!cs.length) return go('#/circles');
  setView(`<div class="page">
    <a class="back" href="#/">← Annuler</a>
    <h1>Demander un objet</h1>
    <form data-form="ask" class="stack">
      <label>Que cherchez-vous ?<input name="title" maxlength="80" required value="${esc(title || '')}" placeholder="Une échelle, un moule à gâteau…"></label>
      <label>Précisions (facultatif)<textarea name="note" rows="3" maxlength="500" placeholder="Pour quand, pour combien de temps…"></textarea></label>
      ${cs.length > 1
        ? `<fieldset><legend>Qui reçoit la demande ?</legend>${cs.map((c) => `<label class="check"><input type="checkbox" name="circles" value="${esc(c.db)}"> ${esc(c.name)}</label>`).join('')}</fieldset>`
        : `<input type="hidden" name="circles" value="${esc(cs[0].db)}"><p class="muted">La demande sera visible dans « ${esc(cs[0].name)} ».</p>`}
      <button class="btn primary" type="submit">Envoyer la demande</button>
    </form></div>`);
}

function viewWant(id) {
  const w = S.getWant(id);
  if (!w) {
    return setView(`<div class="page">${empty('🔍', 'Demande introuvable', "Elle a été satisfaite ou retirée, ou n'est pas encore arrivée sur cet appareil.", '<a class="btn" href="#/">Retour</a>')}</div>`);
  }
  const mine = w.doc.fromUser === S.state.me.name;
  const answers = S.wantAnswers(id);
  const ready = S.allItems().filter((e) => isMine(e.doc) && e.doc.status === 'available' && !answers.some((a) => a.id === e.id) && e.dbs.some((db) => w.dbs.includes(db)))
    .sort((a, b) => a.doc.title.localeCompare(b.doc.title, 'fr'));
  const body = mine
    ? `${answers.length ? '' : '<p class="muted">Pas encore de réponse. Elle apparaîtra ici et sur la page d\'accueil.</p>'}
      <div class="actions"><button class="btn" data-act="want-remove" data-id="${esc(id)}">Retirer ma demande</button></div>`
    : `<div class="actions"><a class="btn primary" href="#/have/${encodeURIComponent(id)}">✅ J'ai ça : j'enregistre l'objet</a></div>
      ${ready.length ? `<h2>Déjà dans Partajoie ?</h2><form data-form="want-answer" data-id="${esc(id)}" class="stack">
        <label>Un de mes objets<select name="objet" required><option value="">— Choisir —</option>${ready.map((e) => `<option value="${esc(e.id)}">${esc(e.doc.title)}</option>`).join('')}</select></label>
        <button class="btn" type="submit">Proposer cet objet</button></form>` : ''}`;
  setView(`<div class="page">
    <a class="back" href="#/wanted">← Objets recherchés</a>
    <h1>${esc(w.doc.title)}</h1>
    <p class="muted">${mine ? 'Votre demande' : `Demandé par <strong>${esc(w.doc.fromName)}</strong>`} · ${esc(circleNames(w.dbs))} · ${fmtShort(w.doc.createdAt)}</p>
    ${w.doc.note ? `<p class="desc">${esc(w.doc.note).replace(/\n/g, '<br>')}</p>` : ''}
    ${answers.length ? `<h2>Réponses</h2><ul class="rows">${answers.map((e) => `<li class="row"><a href="${itemHref(e.id)}"><strong>${esc(e.doc.title)}</strong><br><span class="muted">${isMine(e.doc) ? 'Votre objet' : `proposé par ${esc(e.doc.ownerName)}`}</span></a>${statusBadge(e.doc)}</li>`).join('')}</ul>` : ''}
    ${body}
  </div>`);
}

// Sur la fiche de mon objet : qui l'a demandé ?
function wantedPanel(e) {
  if (e.doc.status !== 'available') return '';
  const kind = e.doc.kind;
  return S.allWants().filter((w) => (e.doc.wantIds || []).includes(w.id) && w.doc.fromUser !== S.state.me.name).map((w) => {
    const who = esc(w.doc.fromName);
    const btn = kind === 'lend' ? `<button class="btn primary" data-act="lend" data-id="${esc(e.id)}" data-to="${esc(w.doc.fromUser)}">🔁 Prêter à ${who}</button>` : '';
    return `<div class="panel warn">🙏 <strong>${who}</strong> cherche « ${esc(w.doc.title)} » et voit maintenant votre réponse.${btn ? `<div class="actions">${btn}</div>` : ''}</div>`;
  }).join('');
}

// ---------- Formulaire d'objet ----------

function viewForm(id, arg, wantId) {
  const want = wantId ? S.getWant(wantId) : null;
  if (wantId && !want) return go(wantHref(wantId));
  formPhoto = { blob: null, remove: false };
  const labelArg = S.isLabelId(arg) ? arg : '';
  const isbnArg = labelArg ? '' : arg;
  if (labelArg && S.getByLabel(labelArg)) return go(itemHref(S.getByLabel(labelArg).id));
  let e = null;
  if (id) {
    e = S.getItem(id);
    if (!e || !isMine(e.doc)) return go('#/');
  }
  if (!S.state.circles.length) return go('#/circles');
  const d = e ? e.doc : { kind: 'lend', title: want ? want.doc.title : '' };
  let selected;
  if (e) selected = e.dbs;
  else if (want) selected = want.dbs;
  else {
    try {
      selected = JSON.parse(localStorage.getItem('partage.lastCircles') || '[]').filter((x) => S.state.circles.some((c) => c.db === x));
    } catch {
      selected = [];
    }
    if (!selected.length) selected = S.state.circles.map((c) => c.db);
  }
  const kinds = Object.entries(KINDS).map(([k, v]) =>
    `<label class="seg-item"><input type="radio" name="kind" value="${k}" ${d.kind === k ? 'checked' : ''}><span>${kindEmoji(k)} ${esc(v.verb)}</span></label>`).join('');
  const circleBoxes = S.state.circles.length > 1
    ? `<fieldset><legend>Visible dans</legend>${S.state.circles.map((c) =>
        `<label class="check"><input type="checkbox" name="circles" value="${esc(c.db)}" ${selected.includes(c.db) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</fieldset>`
    : `<input type="hidden" name="circles" value="${esc(S.state.circles[0].db)}">`;
  setView(`<div class="page">
    <a class="back" href="${e ? itemHref(id) : want ? wantHref(wantId) : '#/'}">← Annuler</a>
    <h1>${e ? "Modifier l'objet" : want ? 'Enregistrer mon objet' : 'Ajouter'}</h1>
    ${want ? `<p class="notice">🙏 ${esc(want.doc.fromName)} cherche « ${esc(want.doc.title)} ». Complétez la fiche de votre objet et enregistrez : votre réponse lui sera envoyée.</p>`
      : e ? '' : '<p class="muted">Vous cherchez quelque chose ? <a href="#/ask">Demander un objet</a></p>'}
    <form data-form="item" data-id="${esc(id || '')}" class="stack">
      ${e ? '' : `<div class="panel labelbox">
        <strong>🏷️ Étiquette QR</strong>
        <p class="muted">Vous avez imprimé des étiquettes à l'avance ? Scannez-en une pour la coller sur cet objet. Sinon, une étiquette sera créée automatiquement (à imprimer ensuite depuis la fiche). <a href="#/labels">Imprimer un lot d'étiquettes vierges</a>.</p>
        <div id="labelState" class="muted" aria-live="polite">${labelArg ? `✅ Étiquette n° <strong>${esc(labelCode(labelArg))}</strong> attachée` : 'Aucune étiquette scannée.'}</div>
        <button type="button" class="btn" data-act="label-scan">📷 Scanner une étiquette</button>
      </div>
      <div class="panel bookbox">
        <strong>📚 C'est un livre ?</strong>
        <p class="muted">Scannez son code-barres ou saisissez l'ISBN : titre, auteur et couverture se remplissent seuls.</p>
        <div class="isbnrow">
          <input id="isbnInput" inputmode="numeric" autocomplete="off" placeholder="ISBN (10 ou 13 chiffres)" aria-label="ISBN" value="${esc(isbnArg || '')}">
          <button type="button" class="btn" data-act="isbn-lookup">Chercher</button>
          <button type="button" class="btn" data-act="isbn-scan" aria-label="Scanner le code-barres">📷</button>
        </div>
        <div id="isbnMsg" class="muted" aria-live="polite"></div>
      </div>`}
      <input type="hidden" name="isbn" value="${esc(d.isbn || '')}">
      <input type="hidden" name="want" value="${esc(want ? wantId : '')}">
      <input type="hidden" name="label" value="${esc(labelArg)}">
      <div class="seg" role="radiogroup" aria-label="Type">${kinds}</div>
      <label>Titre<input name="title" maxlength="80" required value="${esc(d.title || '')}" placeholder="Perceuse, roman policier, cours de maths…"></label>
      <label id="authorRow">Auteur(s)<input name="author" maxlength="120" value="${esc(d.author || '')}"></label>
      <label>Catégorie<select name="category"><option value="">— Choisir —</option>${CATEGORIES.map((c) => `<option ${d.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label id="priceRow">Prix (€)<input name="price" type="number" min="0" step="0.5" inputmode="decimal" value="${esc(d.price ?? '')}"></label>
      <label>État<select name="condition">${['', 'Neuf', 'Très bon état', 'Bon état', 'À réparer'].map((c) => `<option ${d.condition === c ? 'selected' : ''} value="${esc(c)}">${c || '—'}</option>`).join('')}</select></label>
      <label>Description<textarea name="description" rows="4" maxlength="1000" placeholder="Marque, taille, conditions de prêt…">${esc(d.description || '')}</textarea></label>
      ${circleBoxes}
      <div class="photo-field">
        <span>Photo</span>
        <div id="photoPreview" class="thumb big ${e && d.hasPhoto ? '' : 'nophoto'}" ${e && d.hasPhoto ? `data-photo="${esc(e.dbs[0])}|${esc(id)}|${esc(d.updatedAt || '')}"` : ''}>${e && d.hasPhoto ? '' : '📷'}</div>
        <input id="photoInput" type="file" accept="image/*">
        ${e && d.hasPhoto ? '<button type="button" class="btn small" data-act="photo-remove">Retirer la photo</button>' : ''}
      </div>
      <button class="btn primary" type="submit">Enregistrer</button>
    </form></div>`);
  syncPriceRow();
  syncAuthorRow();
  if (isbnArg) applyIsbn(isbnArg);
}

function syncAuthorRow() {
  const f = document.querySelector('form[data-form="item"]');
  const row = document.getElementById('authorRow');
  if (!f || !row) return;
  row.hidden = !(f.elements['category'].value === 'Livres' || f.elements['author'].value || f.elements['isbn'].value);
}

function syncPriceRow() {
  const f = document.querySelector('form[data-form="item"]');
  if (!f) return;
  const kind = f.elements.kind.value;
  document.getElementById('priceRow').hidden = kind !== 'sell';
}

// ---------- Prêts et demandes ----------

function viewLoans() {
  const me = S.state.me.name;
  const loans = S.allLoans();
  const open = (l) => !l.doc.returnedAt && l.doc.status !== 'declined';
  const toValidate = loans.filter((l) => l.doc.borrowerId === me && l.doc.status === 'pending' && open(l));
  const retToConfirm = loans.filter((l) => open(l) && l.doc.returnStatus === 'pending' && l.doc.returnBy !== me && (l.doc.lenderId === me || l.doc.borrowerId === me));
  const giftsOut = loans.filter((l) => isGift(l) && l.doc.lenderId === me && l.doc.status === 'pending' && open(l));
  const out = loans.filter((l) => l.doc.lenderId === me && !isGift(l) && open(l)).sort((a, b) => (a.doc.dueAt || '9').localeCompare(b.doc.dueAt || '9'));
  const inn = loans.filter((l) => l.doc.borrowerId === me && !isGift(l) && l.doc.status !== 'pending' && open(l));
  const hist = loans.filter((l) => (l.doc.returnedAt || l.doc.status === 'declined') && (l.doc.lenderId === me || l.doc.borrowerId === me))
    .sort((a, b) => (b.doc.returnedAt || b.doc.updatedAt || '').localeCompare(a.doc.returnedAt || a.doc.updatedAt || '')).slice(0, 30);
  const reqs = S.allRequests();
  const received = reqs.filter((r) => r.doc.toUser === me && r.doc.status === 'pending');
  const sent = reqs.filter((r) => r.doc.fromUser === me).sort((a, b) => b.doc.createdAt.localeCompare(a.doc.createdAt));

  const loanRow = (l, mode) => {
    const late = !l.doc.returnedAt && l.doc.status !== 'pending' && isOverdue(l.doc.dueAt);
    const who = mode === 'out' ? `à ${esc(l.doc.borrowerName)}` : `de ${esc(l.doc.lenderName)}`;
    const gift = isGift(l) ? (l.doc.transfer === 'sold' ? ' · vente' : ' · don') : '';
    const state = gift + (l.doc.status === 'pending' ? ' · <b>⏳ en attente de validation</b>'
      : l.doc.status === 'declined' ? ' · <b>refusé</b>'
        : l.doc.returnStatus === 'pending' && !l.doc.returnedAt ? ' · <b>⏳ retour à confirmer</b>'
          : l.doc.returnedAt ? (isGift(l) ? ` · accepté le ${fmtShort(l.doc.respondedAt || l.doc.returnedAt)}` : ` · rendu le ${fmtShort(l.doc.returnedAt)}`) : '');
    const canReturn = l.doc.status === 'active' && !l.doc.returnedAt && l.doc.returnStatus !== 'pending' && !isGift(l);
    let btn = '';
    if (l.doc.status === 'pending' && mode === 'out') btn = `<button class="btn small" data-act="loan-cancel" data-id="${esc(l.doc.itemId)}">Annuler</button>`;
    else if (canReturn) btn = `<button class="btn small" data-act="return" data-id="${esc(l.doc.itemId)}">${mode === 'out' ? 'Rendu' : 'Je l\'ai rendu'}</button>`;
    return `<li class="row ${late ? 'late' : ''}">
      <a href="${itemHref(l.doc.itemId)}"><strong>${esc(l.doc.itemTitle)}</strong><br>
      <span class="muted">${who} · depuis le ${fmtShort(l.doc.outAt)}${l.doc.dueAt ? ` · retour ${fmtShort(l.doc.dueAt)}` : ''}${late ? ' · <b>en retard</b>' : ''}${state}</span></a>
      ${btn}
    </li>`;
  };
  const validateRow = (l) => `<li class="row">
      <a href="${itemHref(l.doc.itemId)}"><strong>${esc(l.doc.itemTitle)}</strong><br>
      <span class="muted">${esc(l.doc.lenderName)} dit vous ${isGift(l) ? (l.doc.transfer === 'sold' ? 'le vendre' : 'le donner') : 'le prêter'}${l.doc.dueAt ? ` jusqu'au ${fmtShort(l.doc.dueAt)}` : ''}</span></a>
      <span class="rowbtns"><button class="btn small primary" data-act="loan-accept" data-id="${esc(l.id)}">${isGift(l) ? 'Reçu' : 'Je valide'}</button>
      <button class="btn small" data-act="loan-decline" data-id="${esc(l.id)}">Refuser</button></span>
    </li>`;
  const returnRow = (l) => `<li class="row">
      <a href="${itemHref(l.doc.itemId)}"><strong>${esc(l.doc.itemTitle)}</strong><br>
      <span class="muted">${esc(l.doc.lenderId === me ? l.doc.borrowerName : l.doc.lenderName)} indique ${l.doc.lenderId === me ? 'vous l\'avoir rendu' : 'l\'avoir récupéré'}</span></a>
      <span class="rowbtns"><button class="btn small primary" data-act="return-confirm" data-id="${esc(l.id)}">Confirmer</button>
      <button class="btn small" data-act="return-reject" data-id="${esc(l.id)}">Pas encore</button></span>
    </li>`;
  setView(`<div class="page">
    <h1>Heureux Prêts et demandes</h1>
    <div class="actions"><a class="btn primary" href="#/give">➕ Prêter ou donner un objet</a></div>
    ${toValidate.length ? `<h2>À valider (${toValidate.length})</h2><p class="muted">Un Réutile indique vous avoir prêté ou donné ces objets. Validez si c'est exact.</p><ul class="rows">${toValidate.map(validateRow).join('')}</ul>` : ''}
    ${retToConfirm.length ? `<h2>Retours à confirmer (${retToConfirm.length})</h2><ul class="rows">${retToConfirm.map(returnRow).join('')}</ul>` : ''}
    ${giftsOut.length ? `<h2>Dons et ventes en attente (${giftsOut.length})</h2><ul class="rows">${giftsOut.map((l) => loanRow(l, 'out')).join('')}</ul>` : ''}
    ${received.length ? `<h2>Demandes reçues (${received.length})</h2>${received.map((r) => `<div class="reqwrap">${requestHtml(r, true)}<p><a href="${itemHref(r.doc.itemId)}">Voir « ${esc(r.doc.itemTitle)} »</a></p></div>`).join('')}` : ''}
    <h2>Je prête (${out.length})</h2>
    ${out.length ? `<ul class="rows">${out.map((l) => loanRow(l, 'out')).join('')}</ul>` : '<p class="muted">Rien en cours.</p>'}
    <h2>J'emprunte (${inn.length})</h2>
    ${inn.length ? `<ul class="rows">${inn.map((l) => loanRow(l, 'in')).join('')}</ul>` : '<p class="muted">Aucun objet emprunté.</p>'}
    ${sent.length ? `<h2>Mes demandes</h2><ul class="rows">${sent.map((r) => `<li class="row"><a href="${itemHref(r.doc.itemId)}"><strong>${esc(r.doc.itemTitle)}</strong><br><span class="muted">${{ pending: 'En attente', accepted: 'Acceptée', declined: 'Refusée' }[r.doc.status]}${r.doc.reply ? ` · « ${esc(r.doc.reply)} »` : ''}</span></a>
      ${r.doc.status !== 'pending' ? `<button class="btn small" data-act="req-delete" data-id="${esc(r.id)}">Effacer</button>` : ''}</li>`).join('')}</ul>` : ''}
    ${hist.length ? `<h2>Historique</h2><ul class="rows">${hist.map((l) => loanRow(l, l.doc.lenderId === me ? 'out' : 'in').replace(/<button.*?<\/button>/, '')).join('')}</ul>` : ''}
  </div>`);
}

// ---------- Prêter ou donner sans scanner ----------

function viewGive(presetItem) {
  const me = S.state.me.name;
  if (!S.state.circles.length) return go('#/circles');
  const preset = presetItem ? S.getItem(presetItem) : null;
  const circleOpts = S.state.circles.map((c) => `<option value="${esc(c.db)}">${esc(c.name)}</option>`).join('');
  setView(`<div class="page">
    <a class="back" href="#/loans">← Retour</a>
    <h1>Prêter ou donner</h1>
    <p class="muted">Choisissez le groupe, la personne, puis l'objet. Pour un prêt à un Réutile, il confirmera lui-même l'avoir reçu (sauf dans un cercle sans confirmation).</p>
    <form data-form="give" class="stack">
      <label>1. Groupe<select name="circle">${circleOpts}</select></label>
      <label>2. Personne<select name="who"></select></label>
      <label id="giveOther" hidden>Nom de la personne<input name="other" maxlength="60"></label>
      <label>3. Objet<select name="objet" required></select></label>
      <p id="giveNone" class="muted" hidden>Aucun objet disponible dans ce groupe. <a href="#/new">Ajouter un objet</a></p>
      <label id="giveDue">Retour prévu le (facultatif)<input name="due" type="date"></label>
      <label>Note (facultative)<input name="note" maxlength="200" placeholder="Avec ses accessoires, à rendre propre…"></label>
      <button class="btn primary" type="submit" id="giveBtn">Enregistrer</button>
    </form>
  </div>`);
  const f = view().querySelector('form[data-form="give"]');
  if (preset && isMine(preset.doc)) f.elements['circle'].value = preset.dbs[0];
  fillGive(f, preset ? preset.id : '');
  if (S.state.circles.length === 1) f.elements['circle'].closest('label').hidden = true;
}

// Remplit personnes et objets selon le groupe choisi.
function fillGive(f, presetId = '') {
  const db = f.elements['circle'].value;
  const keepWho = f.elements['who'].value;
  const people = S.membersOf(db).filter((m) => m.name !== S.state.me.name);
  f.elements['who'].innerHTML = people.map((p) => `<option value="${esc(p.name)}">${esc(p.displayName)}</option>`).join('')
    + '<option value="">Autre personne (pas dans l\'appli)…</option>';
  if (people.some((p) => p.name === keepWho)) f.elements['who'].value = keepWho;
  const items = S.allItems()
    .filter((e) => isMine(e.doc) && e.dbs.includes(db) && e.doc.status === 'available' && ['lend', 'give', 'sell'].includes(e.doc.kind))
    .sort((a, b) => a.doc.title.localeCompare(b.doc.title, 'fr'));
  const keepItem = presetId || f.elements['objet'].value;
  f.elements['objet'].innerHTML = items.map((e) => `<option value="${esc(e.id)}" data-kind="${esc(e.doc.kind)}">${kindEmoji(e.doc.kind)} ${esc(e.doc.title)}</option>`).join('');
  if (items.some((e) => e.id === keepItem)) f.elements['objet'].value = keepItem;
  document.getElementById('giveNone').hidden = items.length > 0;
  syncGive(f);
}

function syncGive(f) {
  if (!f) return;
  const opt = f.elements['objet'].selectedOptions[0];
  const kind = opt ? opt.dataset.kind : '';
  const member = f.elements['who'].value !== '';
  document.getElementById('giveOther').hidden = member;
  document.getElementById('giveDue').hidden = kind !== 'lend';
  const btn = document.getElementById('giveBtn');
  btn.disabled = !opt;
  btn.textContent = kind === 'give' ? (member ? 'Proposer le don' : 'Enregistrer le don')
    : kind === 'sell' ? (member ? 'Proposer la vente' : 'Enregistrer la vente') : member ? 'Proposer le prêt' : 'Enregistrer le prêt';
}

// ---------- Scanner ----------

function viewScan() {
  setView(`<div class="page">
    <h1>Scanner</h1>
    <div class="scanbox"><video id="cam" playsinline muted></video><div class="reticle"></div></div>
    <p id="scanMsg" class="muted center">Démarrage de la caméra…</p>
    <p class="muted center">Étiquette QR d'un objet : ouvre sa fiche (prêt, retour). Code-barres d'un livre : montre qui l'a dans vos Emprunteurs Agréés, ou vous laisse l'ajouter.</p>
    <p class="center"><a href="#/labels">🖨️ Imprimer des étiquettes vierges</a> · <a href="#/give">Prêter / donner sans scanner</a></p>
    <form data-form="isbn-go" class="isbnrow"><input name="isbn" inputmode="numeric" autocomplete="off" placeholder="Ou saisissez un ISBN" aria-label="ISBN"><button class="btn" type="submit">OK</button></form>
  </div>`);
  const msg = document.getElementById('scanMsg');
  let cam = null;
  let stopped = false;
  cleanup = () => {
    stopped = true;
    if (cam) cam.stop();
  };
  startCamera({
    video: document.getElementById('cam'),
    mode: 'both',
    onCode: async (text) => {
      const i = text.indexOf('#/');
      if (i >= 0 && /#\/(item|join)\//.test(text)) {
        if (navigator.vibrate) navigator.vibrate(60);
        go(text.slice(i));
        return true;
      }
      const isbn = toIsbn13(text);
      if (isbn) {
        if (navigator.vibrate) navigator.vibrate(60);
        go('#/isbn/' + isbn);
        return true;
      }
      msg.textContent = "Ce code n'est ni une étiquette de l'appli ni un ISBN de livre.";
      return false;
    },
  })
    .then((c) => {
      if (stopped) return c.stop();
      cam = c;
      msg.textContent = 'Placez le QR code ou le code-barres dans le cadre.';
    })
    .catch((e) => {
      msg.textContent = e.message + " Utilisez l'appareil photo du téléphone pour les étiquettes, ou saisissez l'ISBN ci-dessous.";
    });
}

// ---------- Livres : recherche par ISBN ----------

function sameBookHtml(isbn) {
  const items = S.allItems().filter((e) => e.doc.isbn === isbn && e.doc.status !== 'gone');
  const mine = items.filter((e) => isMine(e.doc));
  const others = items.filter((e) => !isMine(e.doc));
  let html = '';
  if (mine.length) html += `<p>⚠️ Vous avez déjà ce livre : <a href="${itemHref(mine[0].id)}">${esc(mine[0].doc.title)}</a>.</p>`;
  if (others.length) {
    html += `<p>📖 Déjà dans vos Emprunteurs Agréés : ${others.map((e) => `<a href="${itemHref(e.id)}">${esc(e.doc.title)}</a> (${esc(e.doc.ownerName)}, ${esc(circleNames(e.dbs))})`).join(', ')}.</p>`;
  }
  return html;
}

async function applyIsbn(raw) {
  const f = document.querySelector('form[data-form="item"]');
  const msg = document.getElementById('isbnMsg');
  if (!f || !msg) return;
  const isbn = toIsbn13(raw);
  if (!isbn) {
    msg.textContent = "Ce n'est pas un ISBN valide (10 chiffres, ou 13 chiffres commençant par 978 ou 979).";
    return;
  }
  document.getElementById('isbnInput').value = isbn;
  f.elements['isbn'].value = isbn;
  f.elements['category'].value = 'Livres';
  syncAuthorRow();
  msg.innerHTML = `Recherche du livre… ${sameBookHtml(isbn)}`;
  let info;
  try {
    info = await api('GET', '/isbn/' + isbn);
  } catch (e) {
    if (!document.body.contains(f)) return;
    msg.innerHTML = `${esc(e.message)} Saisissez le titre et l'auteur à la main. ${sameBookHtml(isbn)}`;
    return;
  }
  if (!document.body.contains(f)) return;
  if (info.unavailable) {
    msg.innerHTML = `Recherche indisponible pour le moment (pas d'accès aux bases de livres). Saisissez le titre et l'auteur à la main. ${sameBookHtml(isbn)}`;
    return;
  }
  if (!info.found) {
    msg.innerHTML = `Livre introuvable dans les bases en ligne : saisissez le titre et l'auteur (l'ISBN est conservé). ${sameBookHtml(isbn)}`;
    return;
  }
  f.elements['title'].value = info.subtitle && info.title.length + info.subtitle.length < 90 ? `${info.title} : ${info.subtitle}` : info.title;
  f.elements['author'].value = (info.authors || []).join(', ');
  syncAuthorRow();
  if (!f.elements['description'].value) {
    f.elements['description'].value = [info.publisher, info.year, info.pages ? `${info.pages} p.` : ''].filter(Boolean).join(' · ');
  }
  msg.innerHTML = `✅ Trouvé : <strong>${esc(info.title)}</strong>${info.source ? ` <span class="muted">(${esc(info.source)})</span>` : ''}. ${sameBookHtml(isbn)}`;
  if (!formPhoto.blob) {
    try {
      const res = await fetch(`/api/isbn/${isbn}/cover`, { credentials: 'include' });
      if (res.ok && document.body.contains(f) && !formPhoto.blob) {
        const blob = await resizeImage(await res.blob());
        formPhoto = { blob, remove: false };
        const p = document.getElementById('photoPreview');
        p.className = 'thumb big';
        p.innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="Couverture">`;
      }
    } catch {
      /* pas de couverture : sans importance */
    }
  }
}

async function viewIsbn(raw) {
  const isbn = toIsbn13(raw);
  if (!isbn) return go('#/');
  setView(`<div class="page"><a class="back" href="#/scan">← Scanner</a><p class="muted">Recherche du livre…</p></div>`);
  let info = null;
  try {
    info = await api('GET', '/isbn/' + isbn);
  } catch {
    /* hors ligne : on s'appuie sur les exemplaires déjà connus */
  }
  if (!location.hash.startsWith('#/isbn/')) return;
  const items = S.allItems().filter((e) => e.doc.isbn === isbn && e.doc.status !== 'gone');
  items.sort((a, b) => (b.doc.updatedAt || '').localeCompare(a.doc.updatedAt || ''));
  const known = items[0] && items[0].doc;
  const title = info && info.found ? info.title : known ? known.title : `Livre ${isbn}`;
  const authors = info && info.found ? (info.authors || []).join(', ') : known ? known.author : '';
  const detail = info && info.found ? [info.publisher, info.year].filter(Boolean).join(' · ') : '';
  setView(`<div class="page">
    <a class="back" href="#/scan">← Scanner</a>
    <div class="bookhead">
      ${info && info.found ? `<img class="bookcover" src="/api/isbn/${isbn}/cover" alt="" loading="lazy">` : ''}
      <div><h1>${esc(title)}</h1>
      ${authors ? `<p>${esc(authors)}</p>` : ''}
      ${detail ? `<p class="muted">${esc(detail)}</p>` : ''}
      <p class="muted">ISBN ${isbn}</p></div>
    </div>
    <h2>Dans vos Emprunteurs Agréés</h2>
    ${items.length ? `<ul class="cards">${items.map(cardHtml).join('')}</ul>` : '<p class="muted">Personne ne l\'a encore dans vos Emprunteurs Agréés.</p>'}
    <div class="actions"><a class="btn primary" href="#/new/${isbn}">➕ Ajouter mon exemplaire</a></div>
  </div>`);
}

// ---------- Cercles ----------

const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;

// « 4 prêts · 2 emprunts », plus les dons et ventes s'il y en a.
function statsHtml(s) {
  const parts = [`🤲 ${plural(s.lent, 'prêt')}`, `🎒 ${plural(s.borrowed, 'emprunt')}`];
  if (s.given) parts.push(`🎁 ${plural(s.given, 'don')}`);
  if (s.sold) parts.push(`🏷️ ${plural(s.sold, 'vente')}`);
  return `<span class="stats">${parts.map((p) => `<span>${p}</span>`).join('')}</span>`;
}

function circleStatsHtml({ total }) {
  const tile = (n, one, many) => `<div><b>${n}</b>${n > 1 ? many : one}</div>`;
  return `<div class="tiles"><div class="main"><b>${total.all}</b>${total.all > 1 ? 'transactions' : 'transaction'}</div>
    ${tile(total.loans, 'prêt', 'prêts')}${tile(total.given, 'don', 'dons')}${tile(total.sold, 'vente', 'ventes')}</div>`;
}

function viewCircles() {
  const list = S.state.circles.map((c) => `<li><a class="row" href="#/circle/${esc(c.db)}"><span><strong>${esc(c.name)}</strong><br>
    <span class="muted">${plural(c.memberCount, 'Réutile')} · ${plural(S.circleStats(c.db).total.all, 'transaction')}${c.role === 'admin' ? ' · administrateur' : ''}</span></span><span aria-hidden="true">›</span></a></li>`).join('');
  setView(`<div class="page">
    <h1>Mes cercles : Les Emprunteurs Agréés</h1>
    ${list ? `<ul class="rows">${list}</ul>` : '<p class="muted">Vous n\'appartenez à aucun groupe pour l\'instant.</p>'}
    <h2>Créer un groupe</h2>
    <form data-form="circle-new" class="stack">
      <label>Nom<input name="name" maxlength="60" required placeholder="Famille, Rue des Lilas, Quartier…"></label>
      <label>Description (facultative)<input name="description" maxlength="300"></label>
      <button class="btn primary" type="submit">Créer le groupe</button>
    </form>
    <h2>Rejoindre un groupe</h2>
    <form data-form="join" class="stack">
      <label>Le code d'invitation<input name="code" autocapitalize="characters" autocomplete="off" required placeholder="ABEILLE-7K2P"></label>
      <button class="btn" type="submit">Rejoindre</button>
    </form>
    ${S.state.me.serverAdmin ? `<h2>Héberger le groupe d'une autre installation</h2>
    <p class="muted">Un voisin qui a sa propre installation vous a donné un code d'hébergement ? Son groupe sera copié ici et restera à jour des deux côtés : si l'une s'arrête, l'autre continue. Vos autres groupes ne sont pas partagés.</p>
    <form data-form="host-join" class="stack">
      <label>Le code d'hébergement<textarea name="code" rows="3" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="PJ1.…"></textarea></label>
      <button class="btn" type="submit">Héberger ce groupe</button>
    </form>` : ''}
  </div>`);
}

// Choisir, parmi mes objets déjà enregistrés, ceux à rendre visibles dans ce cercle.
function viewFill(db, fresh) {
  const c = S.state.circles.find((x) => x.db === db);
  if (!c) return go('#/circles');
  const items = S.shareableItems(db);
  if (!items.length) return go('#/circle/' + db);
  setView(`<div class="page">
    <a class="back" href="#/circle/${esc(db)}">← ${esc(c.name)}</a>
    <h1>${fresh ? 'Quels objets y partager ?' : 'Ajouter mes objets'}</h1>
    <p class="muted">Cochez les objets à rendre visibles dans « ${esc(c.name)} ». Ils restent aussi dans leurs autres cercles.</p>
    <form data-form="fill" data-db="${esc(db)}" class="stack">
      ${items.length > 1 ? `<label class="row pick"><input type="checkbox" data-pickall> <strong>Tout cocher (${items.length})</strong></label>` : ''}
      ${items.map((e) => `<label class="row pick"><input type="checkbox" name="ids" value="${esc(e.id)}">${photoBox(e, 'thumb mini')}<span><strong>${esc(e.doc.title)}</strong><br><span class="muted">${esc(circleNames(e.dbs))}</span></span></label>`).join('')}
      <div class="pickbar"><button class="btn primary" type="submit">Ajouter à ce cercle</button>
      <a class="btn" href="#/circle/${esc(db)}">${fresh ? 'Plus tard' : 'Annuler'}</a></div>
    </form></div>`);
}

function viewCircle(db) {
  const c = S.state.circles.find((x) => x.db === db);
  if (!c) return go('#/circles');
  const admin = c.role === 'admin';
  const me = S.state.me.name;
  const members = S.membersOf(db).slice().sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'));
  const stats = S.circleStats(db);
  const byName = Object.fromEntries(members.map((m) => [m.name, m.displayName]));
  const rows = members.map((m) => `<li class="row"><span><strong>${esc(m.displayName)}</strong>${m.name === me ? ' (vous)' : ''}<br>
    <span class="muted">${m.role === 'admin' ? 'Administrateur' : 'Réutile'}${m.invitedBy && byName[m.invitedBy] ? ` · invité·e par ${esc(byName[m.invitedBy])}` : ''}</span><br>${statsHtml(stats.of(m.name))}</span>
    ${admin && m.name !== me ? `<span class="rowbtns"><button class="btn small" data-act="role" data-db="${esc(db)}" data-user="${esc(m.name)}" data-role="${m.role === 'admin' ? 'member' : 'admin'}">${m.role === 'admin' ? 'Retirer admin' : 'Nommer admin'}</button>
    <button class="btn small danger" data-act="kick" data-db="${esc(db)}" data-user="${esc(m.name)}" data-label="${esc(m.displayName)}">Retirer</button></span>` : ''}</li>`).join('');
  setView(`<div class="page">
    <a class="back" href="#/circles">← Mes cercles</a>
    <h1>${esc(c.name)}</h1>
    ${c.description ? `<p class="muted">${esc(c.description)}</p>` : ''}
    ${c.canInvite ? `<button class="btn primary" data-act="invite" data-db="${esc(db)}">➕ Inviter quelqu'un</button>` : '<p class="muted">Seuls les administrateurs peuvent inviter dans ce groupe.</p>'}
    ${S.shareableItems(db).length ? `<a class="btn" href="#/fill/${esc(db)}">📦 Ajouter mes objets</a>` : ''}
    ${S.noConfirm(db) ? '<p class="notice">⚡ Prêts sans confirmation : empruntez et rendez en une touche.</p>' : ''}
    ${circleStatsHtml(stats)}
    <h2>Réutiles (${members.length})</h2>
    <p class="muted">Compteurs de ce cercle, visibles par tous ses membres.</p>
    <ul class="rows">${rows}</ul>
    <h2>Installations</h2>
    <div id="hosts" data-db="${esc(db)}">${hostsCache[db] || '<p class="muted">Chargement…</p>'}</div>
    ${admin ? `<button class="btn" data-act="host-invite" data-db="${esc(db)}">🏠 Partager avec une autre installation</button>` : ''}
    ${admin ? `<h2>Réglages</h2>
      <form data-form="circle-edit" data-db="${esc(db)}" class="stack">
        <label>Nom<input name="name" maxlength="60" required value="${esc(c.name)}"></label>
        <label>Description<input name="description" maxlength="300" value="${esc(c.description)}"></label>
        <label class="check"><input type="checkbox" name="membersCanInvite" ${c.settings && c.settings.membersCanInvite ? 'checked' : ''}> Tous les Réutiles peuvent inviter (parrainage)</label>
        <label class="check"><input type="checkbox" name="noConfirm" ${S.noConfirm(db) ? 'checked' : ''}> Prêts sans confirmation</label>
        <p class="muted">Sans confirmation, chacun peut emprunter un objet à prêter en une touche, et le prêteur comme l'emprunteur peut enregistrer le retour, sans l'accord de l'autre. À réserver aux cercles de confiance. Les dons et les ventes se confirment toujours.</p>
        <button class="btn" type="submit">Enregistrer</button>
      </form>` : ''}
    <h2>Zone sensible</h2>
    <div class="actions">
      <button class="btn danger" data-act="leave" data-db="${esc(db)}" data-name="${esc(c.name)}">Quitter ce groupe</button>
      ${admin ? `<button class="btn danger" data-act="delete-circle" data-db="${esc(db)}" data-name="${esc(c.name)}">Supprimer le groupe</button>` : ''}
    </div>
    <p class="muted">Les Réutiles voient les objets publiés dans ce groupe. Un Réutile retiré perd l'accès, mais ce qu'il avait déjà synchronisé sur son appareil peut y rester.</p>
  </div>`);
  fillHosts(db, admin);
}

// Installations qui hébergent ce groupe, et état de la liaison avec chacune.
const hostsCache = {};
const hostsAt = {};
async function fillHosts(db, admin) {
  if (Date.now() - (hostsAt[db] || 0) < 5000) return;
  hostsAt[db] = Date.now();
  try {
    const { hosts } = await api('GET', '/circles/' + db);
    const line = (h) => {
      if (h.self) return h.removed ? '⚠️ Cette installation a été retirée : elle ne reçoit plus les nouveautés.' : 'Cette installation';
      if (h.error) return `🔴 ${esc(h.error)}${h.lastOk ? ` · vue le ${fmtShort(h.lastOk)}` : ''}`;
      return h.lastOk ? '🟢 À jour' : '⏳ Connexion…';
    };
    hostsCache[db] = `<ul class="rows">${hosts.map((h) => `<li class="row"><span><strong>${esc(h.name)}</strong><br><span class="muted">${line(h)}</span></span>
      ${admin && !h.self ? `<button class="btn small danger" data-act="host-remove" data-db="${esc(db)}" data-id="${esc(h.id)}" data-name="${esc(h.name)}">Retirer</button>` : ''}</li>`).join('')}</ul>`;
  } catch (e) {
    hostsCache[db] = `<p class="muted">${esc(e.message)}</p>`;
  }
  const box = document.querySelector(`#hosts[data-db="${db}"]`);
  if (box) box.innerHTML = hostsCache[db];
}

// ---------- Mon compte ----------

function viewMe() {
  const me = S.state.me;
  setView(`<div class="page">
    <h1>Mon compte</h1>
    <div class="panel"><strong>${esc(me.displayName)}</strong><br><span class="muted">Identifiant : ${esc(me.login || me.name)}</span><br>${statsHtml(S.personStats(me.name))}</div>
    ${me.serverAdmin ? '<div id="resets"></div>' : ''}
    <h2>Changer de mot de passe</h2>
    <form data-form="password" class="stack">
      <label>Mot de passe actuel<input name="oldPassword" type="password" autocomplete="current-password" required></label>
      <label>Nouveau mot de passe<input name="newPassword" type="password" minlength="8" autocomplete="new-password" required></label>
      <button class="btn" type="submit">Modifier</button>
    </form>
    <h2>Installer l'appli</h2>
    <button class="btn" data-act="install">📲 Mettre Partajoie sur l'écran d'accueil</button>
    <h2>Un Partajoie chez un voisin</h2>
    <a class="btn" href="#/carte">💾 La carte mémoire prête à l'emploi</a>
    <h2>Session</h2>
    <button class="btn danger" data-act="logout">Se déconnecter</button>
    <p class="muted">La déconnexion efface aussi les données stockées sur cet appareil.</p>
  </div>`);
  if (me.serverAdmin) fillResets();
}

// ---------- Carte mémoire pour Raspberry Pi ----------

const CARD = '/api/telecharger/partajoie-carte.img.xz';

async function viewCard() {
  setView(`<div class="page">
    <a class="back" href="#/me">← Mon compte</a>
    <h1>La carte mémoire prête à l'emploi</h1>
    <p>Pour qu'un voisin ait <strong>son propre Partajoie</strong>, sans écran, clavier ni terminal. Pour seulement utiliser l'appli, une invitation suffit !</p>
    <div id="carddl" class="panel"><p class="muted">Recherche du fichier…</p></div>
    <div class="panel help">
      <h3>1. Ce qu'il faut</h3>
      <ul><li>Un Raspberry Pi 4 ou 5 (2 Go ou plus) et son alimentation</li><li>Une carte microSD de 16 Go ou plus</li><li>Un câble réseau vers la box</li></ul>
      <h3>2. Graver la carte, sur un ordinateur</h3>
      <ol><li>Téléchargez le fichier ci-dessus. Ne le décompressez pas.</li>
      <li>Installez <a href="https://www.raspberrypi.com/software/" target="_blank" rel="noopener">Raspberry Pi Imager</a>.</li>
      <li>Choisissez le modèle, puis « Utiliser une image personnalisée » et le fichier.</li>
      <li>Choisissez la carte et lancez l'écriture. <strong>Tout son contenu sera effacé.</strong> Si on vous propose de personnaliser les réglages, répondez non.</li></ol>
      <h3>3. Brancher</h3>
      <p>La carte, le câble réseau, puis le courant. Attendez cinq minutes.</p>
      <h3>4. Se laisser guider</h3>
      <p>Sur un téléphone connecté au wifi de la maison, ouvrez <strong>http://partajoie.local</strong>. Comptez une demi-heure, surtout de l'attente.</p>
      <p><a href="https://github.com/voonet-cmyk/partajoie/blob/main/carte/README.md" target="_blank" rel="noopener">Notice complète</a></p>
    </div>
  </div>`);
  let html;
  try {
    const r = await fetch(CARD, { method: 'HEAD', cache: 'no-store' });
    if (r.ok) {
      const mo = Math.round(Number(r.headers.get('Content-Length')) / 1048576);
      const s = await fetch(CARD + '.sha256', { cache: 'no-store' });
      const sum = s.ok ? ((await s.text()).match(/^[0-9a-f]{64}/) || [''])[0] : '';
      html = `<p><strong>À faire depuis un ordinateur.</strong> Ouvrez-y cette adresse :<br><span class="linkline">${esc(baseUrl())}/#/carte</span></p>
        <a class="btn primary" href="${CARD}" download="partajoie-carte.img.xz">⬇️ Télécharger${mo ? ` (${mo} Mo)` : ''}</a>
        <p class="muted">Version d'essai : pas encore testée sur un vrai Raspberry Pi.</p>
        ${sum ? `<details class="muted"><summary>Vérifier le fichier (SHA-256)</summary><span class="linkline">${sum}</span></details>` : ''}`;
    } else if (r.status === 401) html = '<p>Reconnectez-vous pour télécharger le fichier.</p>';
    else html = "<p>Cette installation ne propose pas le fichier. Demandez-le à la personne qui vous a fait connaître Partajoie.</p>";
  } catch {
    html = '<p>Il faut Internet pour télécharger le fichier.</p>';
  }
  const box = document.getElementById('carddl');
  if (box) box.innerHTML = html;
}

// Demandes de mot de passe oublié, pour le propriétaire de l'installation.
async function fillResets() {
  try {
    await S.refreshResets();
  } catch {
    return; // hors ligne
  }
  const box = document.getElementById('resets');
  if (!box || !S.state.resets.length) {
    if (box) box.innerHTML = '';
    return;
  }
  box.innerHTML = `<h2>Mots de passe oubliés (${S.state.resets.length})</h2>
    <p class="muted">Demandez à la personne, <strong>de vive voix ou par téléphone</strong>, le code à 6 caractères affiché sur son appareil. Si elle n'a rien demandé, refusez.</p>
    ${S.state.resets.map((r) => `<form class="panel stack" data-form="reset-approve" data-user="${esc(r.user)}">
      <div><strong>${esc(r.displayName)}</strong> <span class="muted">(${esc(r.login)}) · ${fmtDate(r.createdAt)}</span></div>
      <label>Code donné par cette personne<input name="code" autocapitalize="characters" autocomplete="off" maxlength="9" required></label>
      <div class="actions"><button class="btn primary" type="submit">Valider</button>
      <button class="btn danger" type="button" data-act="reset-refuse" data-user="${esc(r.user)}" data-name="${esc(r.displayName)}">Refuser</button></div>
    </form>`).join('')}`;
}

// ---------- Lots d'étiquettes vierges ----------

function viewLabels() {
  setView(`<div class="page">
    <a class="back" href="#/new">← Retour</a>
    <h1>Étiquettes à l'avance</h1>
    <p>Imprimez une planche d'étiquettes QR vierges et collez-les sur vos objets avant de les enregistrer.
    Ensuite, en ajoutant chaque objet, vous <strong>scannez son étiquette</strong> (bouton « Scanner une étiquette ») pour la lui attribuer.</p>
    <p class="muted">Chaque étiquette porte un numéro à 5 caractères. Une étiquette non utilisée peut être scannée par n'importe qui : elle propose simplement de créer un objet.</p>
    <form data-form="labels" class="stack">
      ${sizeSelect()}
      <label>Nombre de pages<select name="n">${[1, 2, 3, 4].map((n) => `<option>${n}</option>`).join('')}</select></label>
      <button class="btn primary" type="submit">🖨️ Imprimer la planche</button>
      ${ios ? '<p class="muted">Le menu Partager va s\'ouvrir : choisis <strong>Imprimer</strong>. Pas d\'imprimante ici ? Envoie-toi le PDF par mail, ou choisis « Enregistrer dans Fichiers ».</p>' : ''}
    </form>
  </div>`);
}

// ---------- Impression d'étiquettes ----------

const SIZE_KEY = 'partage.labelSize';
const savedSize = () => {
  const k = localStorage.getItem(SIZE_KEY);
  return Object.hasOwn(SIZES, k) ? k : 'moyenne';
};

function sizeSelect() {
  const cur = savedSize();
  const opt = ([k, z]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${z.label} : QR de ${z.qr} mm, ${z.cols * z.rows} par page</option>`;
  return `<label>Taille<select name="size">${Object.entries(SIZES).map(opt).join('')}</select></label>`;
}

function printBlankLabels(pages, size) {
  const n = pages * SIZES[size].cols * SIZES[size].rows;
  return printSheet(Array.from({ length: n }, () => S.newLabelId()).map((id) => ({ url: itemUrl(id), text: `n° ${labelCode(id)}` })), size);
}

function printLabels(entries, size) {
  return printSheet(entries.map((e) => ({ url: itemUrl(S.labelOf(e)), title: e.doc.title, text: `${e.doc.ownerName} · n° ${labelCode(S.labelOf(e))}` })), size);
}

// Demande la taille, puis imprime les étiquettes de ces objets.
function askPrint(ids) {
  dialog(`<form class="stack" data-form="print-items" data-ids="${esc(ids.join(' '))}">
    <h2>Imprimer ${ids.length > 1 ? `${ids.length} étiquettes` : "l'étiquette"}</h2>
    ${sizeSelect()}
    <button class="btn primary" type="submit">🖨️ Imprimer</button>
    <button class="btn" type="button" data-act="close">Annuler</button></form>`);
}

// Sur iPhone et iPad, l'impression d'une page web n'est pas fiable (surtout depuis l'écran d'accueil) : on passe par un PDF.
function printSheet(labels, size) {
  localStorage.setItem(SIZE_KEY, size);
  const z = SIZES[size];
  if (ios) return sharePdf(labelsPdf(labels, z), 'etiquettes-partajoie.pdf');
  let area = document.getElementById('print-area');
  if (!area) {
    area = document.createElement('div');
    area.id = 'print-area';
    document.body.appendChild(area);
  }
  const per = z.cols * z.rows;
  let html = '';
  for (let i = 0; i < labels.length; i += per) {
    html += `<div class="a4" style="padding:${MARGIN_MM}mm;grid-template:repeat(${z.rows},minmax(0,1fr))/repeat(${z.cols},minmax(0,1fr));font-size:${z.font}pt">${labels.slice(i, i + per).map((l) => `<div class="label" style="padding-top:${z.pad}mm"><div style="width:${z.qr}mm;height:${z.qr}mm">${qrSvg(l.url, z.level, 0)}</div>${l.title ? `<strong>${esc(l.title)}</strong>` : ''}<span>${esc(l.text)}</span></div>`).join('')}</div>`;
  }
  area.innerHTML = html;
  startPrint();
}

function startPrint() {
  if (document.body.classList.contains('printing')) return; // une seule boîte d'impression à la fois
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    window.removeEventListener('afterprint', done);
    document.removeEventListener('pointerdown', done, true);
  };
  window.addEventListener('afterprint', done);
  // Certains mobiles ne signalent pas la fin de l'impression : le prochain toucher rétablit l'écran.
  setTimeout(() => document.addEventListener('pointerdown', done, true), 1500);
  setTimeout(() => window.print(), 100);
}

// ---------- Lecture d'une étiquette QR ----------

// Ouvre la caméra ; onLabel(id, msg) renvoie true quand l'étiquette convient (ferme la fenêtre).
async function scanLabel(onLabel) {
  const dlg = dialog(`<div class="stack">
    <h2>Scanner l'étiquette</h2>
    <div class="scanbox short"><video id="cam3" playsinline muted></video><div class="reticle"></div></div>
    <p id="scanMsg3" class="muted center">Démarrage de la caméra…</p>
    <button class="btn" data-act="close">Annuler</button></div>`);
  const msg = dlg.querySelector('#scanMsg3');
  let cam = null;
  let closed = false;
  dlg.addEventListener('close', () => {
    closed = true;
    if (cam) cam.stop();
  });
  try {
    cam = await startCamera({
      video: dlg.querySelector('video'),
      mode: 'qr',
      onCode: async (text) => {
        if (closed) return true;
        const m = /#\/item\/([^\s?#]+)/.exec(text);
        let id = '';
        try {
          id = m ? decodeURIComponent(m[1]) : '';
        } catch {
          /* code illisible */
        }
        if (!S.isLabelId(id)) {
          msg.textContent = "Ce QR code n'est pas une étiquette de l'appli.";
          return false;
        }
        if (!onLabel(id, msg)) return false;
        if (navigator.vibrate) navigator.vibrate(60);
        closeDialog();
        return true;
      },
    });
    if (closed) cam.stop();
    else msg.textContent = "Placez l'étiquette dans le cadre.";
  } catch (e) {
    msg.textContent = e.message;
  }
}

const changeLabel = (itemId, label, done) => guarded(async () => {
  await S.setLabel(itemId, label);
  closeDialog();
  toast(done);
  go(itemHref(itemId));
});

// ---------- Actions (clics) ----------

async function guarded(fn) {
  try {
    await fn();
  } catch (e) {
    toast(e.message || 'Erreur', 'err');
  }
}

const actions = {
  kind(el) {
    ui.kind = el.dataset.kind;
    viewHome();
  },
  view(el) {
    ui.list = el.dataset.view === 'liste';
    localStorage.setItem('partage.vue', el.dataset.view);
    viewHome();
  },
  filters() {
    ui.filters = !ui.filters;
    viewHome();
  },
  'filters-clear'() {
    Object.assign(ui, { circle: '', cat: '', mine: false });
    viewHome();
  },
  'isbn-lookup'() {
    applyIsbn(document.getElementById('isbnInput').value);
  },
  async 'isbn-scan'() {
    const dlg = dialog(`<div class="stack">
      <h2>Scanner le code-barres</h2>
      <div class="scanbox short"><video id="cam2" playsinline muted></video><div class="reticle wide"></div></div>
      <p id="scanMsg2" class="muted center">Démarrage de la caméra…</p>
      <p class="muted center">Code-barres au dos du livre (il commence par 978 ou 979).</p>
      <button class="btn" data-act="close">Annuler</button></div>`);
    const msg = dlg.querySelector('#scanMsg2');
    let cam = null;
    let closed = false;
    dlg.addEventListener('close', () => {
      closed = true;
      if (cam) cam.stop();
    });
    try {
      cam = await startCamera({
        video: dlg.querySelector('video'),
        mode: 'barcode',
        onCode: async (text) => {
          const isbn = toIsbn13(text);
          if (!isbn) {
            msg.textContent = "Ce code-barres n'est pas un ISBN de livre.";
            return false;
          }
          if (navigator.vibrate) navigator.vibrate(60);
          closeDialog();
          applyIsbn(isbn);
          return true;
        },
      });
      if (closed) cam.stop();
      else msg.textContent = 'Placez le code-barres dans le cadre.';
    } catch (e) {
      msg.textContent = `${e.message} Saisissez l'ISBN à la main.`;
    }
  },
  'photo-remove'() {
    formPhoto.remove = true;
    formPhoto.blob = null;
    const p = document.getElementById('photoPreview');
    p.className = 'thumb big nophoto';
    p.innerHTML = '📷';
    document.querySelector('[data-act="photo-remove"]').remove();
  },
  lend(el) {
    const e = S.getItem(el.dataset.id);
    const people = S.peopleIn(e.dbs);
    const dlg = dialog(`<form class="stack" data-form="lend" data-id="${esc(e.id)}">
      <h2>Prêter « ${esc(e.doc.title)} »</h2>
      <label>À qui ?<select name="who">${people.map((p) => `<option value="${esc(p.name)}">${esc(p.displayName)}</option>`).join('')}<option value="">Autre personne…</option></select></label>
      <label id="otherRow" ${people.length ? 'hidden' : ''}>Nom de la personne<input name="other" maxlength="60"></label>
      <label>Retour prévu le (facultatif)<input name="due" type="date"></label>
      <label>Note (facultative)<input name="note" maxlength="200" placeholder="Avec ses accessoires, à rendre propre…"></label>
      <div class="actions"><button class="btn primary" type="submit">Enregistrer le prêt</button><button class="btn" type="button" data-act="close">Annuler</button></div>
    </form>`);
    const sel = dlg.querySelector('select[name=who]');
    const other = dlg.querySelector('#otherRow');
    if (el.dataset.to && people.some((p) => p.name === el.dataset.to)) sel.value = el.dataset.to;
    const upd = () => { other.hidden = sel.value !== ''; };
    sel.addEventListener('change', upd);
    upd();
  },
  'label-scan'() {
    scanLabel((id, msg) => {
      const used = S.getByLabel(id);
      if (used) {
        msg.textContent = `Cette étiquette est déjà collée sur « ${used.doc.title} ». Prenez-en une autre.`;
        return false;
      }
      const f = document.querySelector('form[data-form="item"]');
      if (f) {
        f.elements['label'].value = id;
        document.getElementById('labelState').innerHTML = `✅ Étiquette n° <strong>${esc(labelCode(id))}</strong> attachée`;
      }
      return true;
    });
  },
  'label-change'(el) {
    const e = S.getItem(el.dataset.id);
    dialog(`<div class="stack">
      <h2>Changer le QR code</h2>
      <p>« ${esc(e.doc.title)} » porte l'étiquette n° <strong>${esc(labelCode(S.labelOf(e)))}</strong>. Les prêts et l'historique sont conservés.</p>
      <button class="btn primary" data-act="label-rescan" data-id="${esc(e.id)}">📷 Scanner une autre étiquette</button>
      <button class="btn" data-act="label-new" data-id="${esc(e.id)}">✨ Créer un nouveau QR code à imprimer</button>
      <button class="btn" data-act="close">Annuler</button></div>`);
  },
  'label-rescan'(el) {
    const itemId = el.dataset.id;
    scanLabel((id, msg) => {
      const used = S.getByLabel(id);
      if (used && used.id === itemId) {
        msg.textContent = 'Cette étiquette est déjà celle de cet objet.';
        return false;
      }
      if (used && !isMine(used.doc)) {
        msg.textContent = `Cette étiquette est déjà collée sur « ${used.doc.title} » (${used.doc.ownerName}). Prenez-en une autre.`;
        return false;
      }
      if (used && !confirm(`Cette étiquette est celle de « ${used.doc.title} ». Échanger les étiquettes des deux objets ?`)) {
        return true;
      }
      changeLabel(itemId, id, used ? 'Étiquettes échangées.' : 'Étiquette changée.');
      return true;
    });
  },
  'label-new'(el) {
    changeLabel(el.dataset.id, S.newLabelId(), "Nouveau QR code créé : imprimez l'étiquette.");
  },
  'loan-accept': (el) => guarded(async () => {
    await S.answerLoan(el.dataset.id, true);
    toast('Prêt validé.');
    route();
  }),
  'loan-decline': (el) => guarded(async () => {
    if (!confirm('Refuser ce prêt ? Le prêteur en sera informé.')) return;
    await S.answerLoan(el.dataset.id, false);
    toast('Prêt refusé.');
    route();
  }),
  'loan-cancel': (el) => guarded(async () => {
    if (!confirm('Annuler ce prêt en attente ?')) return;
    await S.returnItem(el.dataset.id);
    route();
  }),
  close: closeDialog,
  return: (el) => guarded(async () => {
    const id = el.dataset.id;
    const it = S.getItem(id);
    const l = it && it.doc.currentLoanId ? S.allLoans().find((x) => x.id === it.doc.currentLoanId) : null;
    const direct = !l || !l.doc.borrowerId || l.doc.status !== 'active' || S.returnsFreely(l);
    const other = l ? (l.doc.lenderId === S.state.me.name ? l.doc.borrowerName : l.doc.lenderName) : '';
    const msg = direct ? 'Confirmer que cet objet a été rendu ?' : `Déclarer cet objet rendu ? ${other} devra le confirmer.`;
    if (!confirm(msg)) return;
    await S.requestReturn(id);
    toast(direct ? 'Objet rendu.' : `Retour déclaré : ${other} doit confirmer.`);
    route();
  }),
  'return-confirm': (el) => guarded(async () => {
    await S.answerReturn(el.dataset.id, true);
    toast('Retour confirmé.');
    route();
  }),
  'return-reject': (el) => guarded(async () => {
    await S.answerReturn(el.dataset.id, false);
    route();
  }),
  gone: (el) => {
    const e = S.getItem(el.dataset.id);
    const sold = e.doc.kind === 'sell';
    dialog(`<form class="stack" data-form="gone" data-id="${esc(e.id)}">
      <h2>${sold ? 'Vendu' : 'Donné'} : « ${esc(e.doc.title)} »</h2>
      <label>${sold ? 'Acheteur' : 'Bénéficiaire'} (facultatif)<input name="to" maxlength="60"></label>
      <div class="actions"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" data-act="close">Annuler</button></div>
    </form>`);
  },
  reopen: (el) => guarded(async () => {
    await S.reopenItem(el.dataset.id);
    route();
  }),
  delete: (el) => guarded(async () => {
    if (!confirm('Supprimer définitivement cet objet de tous vos Emprunteurs Agréés ?')) return;
    await S.deleteItem(el.dataset.id);
    toast('Objet supprimé.');
    go('#/');
  }),
  print: (el) => askPrint([el.dataset.id]),
  'print-all': () => {
    const mine = S.allItems().filter((e) => isMine(e.doc) && e.doc.status !== 'gone');
    if (!mine.length) return toast('Aucun objet à imprimer.');
    askPrint(mine.map((e) => e.id));
  },
  'want-remove': (el) => guarded(async () => {
    if (!confirm('Retirer votre demande ?')) return;
    await S.removeWant(el.dataset.id);
    toast('Demande retirée.');
    go('#/wanted');
  }),
  'req-delete': (el) => guarded(async () => {
    await S.removeRequest(el.dataset.id);
    route();
  }),
  join: (el) => guarded(async () => {
    const r = await api('POST', '/join', { code: el.dataset.code });
    await S.refreshCircles();
    toast(`Bienvenue dans « ${r.circle.name} ».`);
    go('#/circle/' + r.circle.db);
  }),
  invite: (el) => {
    const db = el.dataset.db;
    dialog(`<form class="stack" data-form="invite" data-db="${esc(db)}">
      <h2>Inviter quelqu'un</h2>
      <label>Nombre de personnes pouvant utiliser le code d'invitation<select name="maxUses"><option value="1">1 personne</option><option value="3">3 personnes</option><option value="10">10 personnes</option><option value="20">20 personnes</option><option value="50">50 personnes</option></select></label>
      <label>Validité<select name="days"><option value="7">7 jours</option><option value="14" selected>14 jours</option><option value="30">30 jours</option></select></label>
      <div class="actions"><button class="btn primary" type="submit">Créer l'invitation</button><button class="btn" type="button" data-act="close">Annuler</button></div>
    </form>`);
  },
  copy: async (el) => {
    try {
      await navigator.clipboard.writeText(el.dataset.text);
      toast('Copié.');
    } catch {
      toast('Copie impossible : sélectionnez le texte à la main.', 'err');
    }
  },
  share: async (el) => {
    try {
      await navigator.share({ text: el.dataset.text });
    } catch {
      /* annulé */
    }
  },
  'install': async () => {
    if (await install()) return;
    document.getElementById('installdlg')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<dialog id="installdlg"><h2>Installer l'appli</h2>${installHelp}<form method="dialog"><button class="btn primary">J'ai compris</button></form></dialog>`);
    document.getElementById('installdlg').showModal();
  },
  'install-later': () => installLater(),
  'reset-restart'() {
    localStorage.removeItem(RESET_KEY);
    route();
  },
  'reset-refuse': (el) => guarded(async () => {
    if (!confirm(`Refuser la demande de ${el.dataset.name} ?`)) return;
    await api('POST', '/admin/resets/refuse', { user: el.dataset.user });
    toast('Demande refusée.');
    await fillResets();
    updateChrome('me');
  }),
  'host-invite': (el) => guarded(async () => {
    const db = el.dataset.db;
    if (!confirm("La personne qui héberge l'autre installation aura une copie complète de ce groupe et en deviendra administratrice. Ne le proposez qu'à quelqu'un de confiance. Continuer ?")) return;
    const r = await api('POST', `/circles/${db}/host-invites`);
    dialog(`<div class="stack">
      <h2>Code d'hébergement</h2>
      <p>Sur son installation, votre voisin ouvre <strong>Mes cercles</strong>, puis <strong>Héberger le groupe d'une autre installation</strong>, et colle ce code :</p>
      <textarea rows="5" readonly id="hostCode">${esc(r.code)}</textarea>
      <p class="muted">Valable 24 heures, une seule fois. Envoyez-le en privé : il donne accès à tout le groupe.</p>
      <div class="actions"><button class="btn primary" data-act="copy" data-text="${esc(r.code)}">Copier le code</button>
      ${navigator.share ? `<button class="btn" data-act="share" data-text="${esc(r.code)}">Partager…</button>` : ''}
      <button class="btn" data-act="close">Fermer</button></div></div>`);
  }),
  'host-remove': (el) => guarded(async () => {
    if (!confirm(`Retirer l'installation « ${el.dataset.name} » ? Elle gardera ce qu'elle a déjà copié, mais ne recevra plus rien, et ses Réutiles quitteront le groupe.`)) return;
    await api('DELETE', `/circles/${el.dataset.db}/hosts/${el.dataset.id}`);
    hostsAt[el.dataset.db] = 0;
    await S.refreshCircles();
    route();
  }),
  role: (el) => guarded(async () => {
    await api('POST', `/circles/${el.dataset.db}/members/${el.dataset.user}/role`, { role: el.dataset.role });
    await S.refreshCircles();
    route();
  }),
  kick: (el) => guarded(async () => {
    if (!confirm(`Retirer ${el.dataset.label} de ce groupe ?`)) return;
    await api('DELETE', `/circles/${el.dataset.db}/members/${el.dataset.user}`);
    await S.refreshCircles();
    route();
  }),
  leave: (el) => guarded(async () => {
    if (!confirm(`Quitter le groupe « ${el.dataset.name} » ? Vous n'y aurez plus accès.`)) return;
    await api('DELETE', `/circles/${el.dataset.db}/members/${S.state.me.name}`);
    await S.refreshCircles();
    go('#/circles');
  }),
  'delete-circle': (el) => guarded(async () => {
    const typed = prompt(`Cette action supprime le groupe et tous ses objets sur cette installation. S'il est partagé, les autres installations le gardent, mais les Réutiles inscrits ici n'y auront plus accès.\nPour confirmer, saisissez le nom du groupe : ${el.dataset.name}`);
    if (typed === null) return;
    await api('DELETE', `/circles/${el.dataset.db}`, { confirmName: typed });
    await S.refreshCircles();
    toast('Groupe supprimé.');
    go('#/circles');
  }),
  logout: () => guarded(async () => {
    if (!confirm('Se déconnecter et effacer les données de cet appareil ?')) return;
    await S.logout();
    go('#/login');
  }),
};

// ---------- Formulaires ----------

const forms = {
  async ask(f) {
    const dbs = [...f.querySelectorAll('[name=circles]')].filter((x) => x.type === 'hidden' || x.checked).map((x) => x.value);
    const id = await S.addWant({ title: f.elements['title'].value.trim(), note: f.elements['note'].value.trim(), dbs });
    toast('Demande envoyée.');
    go(wantHref(id));
  },
  async 'want-answer'(f) {
    const itemId = f.elements['objet'].value;
    await S.answerWant(f.dataset.id, itemId);
    toast('Objet proposé.');
    go(itemHref(itemId));
  },
  async borrow(f) {
    await S.borrowItem(f.dataset.id, { dueAt: f.elements['due'].value || null });
    toast('Emprunt enregistré. Bonne utilisation !');
    route();
  },
  async 'print-items'(f) {
    const entries = f.dataset.ids.split(' ').map((id) => S.getItem(id)).filter(Boolean);
    const size = f.elements['size'].value;
    f.closest('dialog')?.close();
    await printLabels(entries, size);
  },
  async labels(f) {
    await printBlankLabels(Number(f.n.value), f.elements['size'].value);
  },
  async give(f) {
    const itemId = f.elements['objet'].value;
    const e = S.getItem(itemId);
    if (!e) throw new Error('Choisissez un objet.');
    const whoId = f.elements['who'].value;
    const person = S.membersOf(f.elements['circle'].value).find((m) => m.name === whoId);
    const name = whoId ? (person ? person.displayName : whoId) : f.elements['other'].value.trim();
    if (!whoId && !name) throw new Error('Indiquez le nom de la personne.');
    if (e.doc.kind === 'lend') {
      const wait = await S.lendItem(itemId, { borrowerId: whoId || null, borrowerName: name, dueAt: f.elements['due'].value || null, note: f.elements['note'].value.trim() });
      toast(wait ? `Prêt proposé : ${name} doit le valider.` : 'Prêt enregistré.');
    } else {
      await S.giveItem(itemId, { recipientId: whoId || null, recipientName: name });
      const what = e.doc.kind === 'sell' ? 'Vente' : 'Don';
      toast(whoId ? `${what} proposé${e.doc.kind === 'sell' ? 'e' : ''} : ${name} doit valider.` : `${what} enregistré${e.doc.kind === 'sell' ? 'e' : ''}.`);
    }
    go('#/loans');
  },
  'isbn-go'(f) {
    const isbn = toIsbn13(f.elements['isbn'].value);
    if (!isbn) throw new Error("Ce n'est pas un ISBN valide.");
    go('#/isbn/' + isbn);
  },
  async forgot(f) {
    const username = f.username.value.trim().toLowerCase();
    const r = await api('POST', '/reset/request', { username });
    localStorage.setItem(RESET_KEY, JSON.stringify({ token: r.token, code: r.code, contact: r.contact, at: Date.now() }));
    route();
  },
  async 'reset-finish'(f) {
    if (f.p1.value !== f.p2.value) throw new Error('Les deux mots de passe sont différents.');
    const r = await api('POST', '/reset/finish', { token: (savedReset() || {}).token, newPassword: f.p1.value });
    localStorage.removeItem(RESET_KEY);
    await S.login(r.login, f.p1.value);
    toast('Mot de passe changé.');
    go('#/');
  },
  async 'reset-approve'(f) {
    await api('POST', '/admin/resets/approve', { user: f.dataset.user, code: f.elements['code'].value });
    toast('Validé : la personne peut choisir son nouveau mot de passe.');
    await fillResets();
    updateChrome('me');
  },
  async login(f) {
    await S.login(f.username.value, f.password.value);
    afterLogin();
  },
  async signup(f) {
    const username = f.username.value.trim().toLowerCase();
    const r = await api('POST', '/signup', {
      code: f.code.value, displayName: f.displayName.value, username, password: f.password.value,
    });
    await S.login(username, f.password.value);
    toast('Compte créé. Bienvenue !');
    if (r.circle) {
      sessionStorage.removeItem('partage.pendingJoin');
      return go('#/circle/' + r.circle);
    }
    go('#/circles');
  },
  async join(f) {
    const code = f.code.value.trim();
    const r = await api('POST', '/join', { code });
    await S.refreshCircles();
    toast(`Bienvenue dans « ${r.circle.name} ».`);
    go('#/circle/' + r.circle.db);
  },
  async 'host-join'(f) {
    const r = await api('POST', '/host-join', { code: f.elements['code'].value });
    await S.refreshCircles();
    toast(`Le groupe « ${r.circle.name} » est maintenant hébergé ici.`);
    go('#/circle/' + r.circle.db);
  },
  async 'circle-new'(f) {
    const r = await api('POST', '/circles', { name: f.elements['name'].value, description: f.elements['description'].value });
    await S.refreshCircles();
    const fill = S.shareableItems(r.circle.db).length;
    toast(fill ? 'Cercle créé.' : 'Cercle créé. Invitez vos proches !');
    go(fill ? `#/fill/${r.circle.db}/new` : '#/circle/' + r.circle.db);
  },
  async fill(f) {
    const ids = [...f.querySelectorAll('[name=ids]:checked')].map((x) => x.value);
    if (!ids.length) throw new Error('Cochez au moins un objet.');
    const n = await S.shareItems(ids, f.dataset.db);
    toast(n > 1 ? `${n} objets ajoutés au cercle.` : 'Objet ajouté au cercle.');
    go('#/circle/' + f.dataset.db);
  },
  async 'circle-edit'(f) {
    await api('PATCH', '/circles/' + f.dataset.db, {
      name: f.elements['name'].value, description: f.elements['description'].value, membersCanInvite: f.elements['membersCanInvite'].checked,
      noConfirm: f.elements['noConfirm'].checked,
    });
    await S.refreshCircles();
    toast('Réglages enregistrés.');
    route();
  },
  async invite(f) {
    const r = await api('POST', `/circles/${f.dataset.db}/invites`, { maxUses: f.maxUses.value, days: f.days.value });
    const c = S.state.circles.find((x) => x.db === f.dataset.db);
    const text = `${S.state.me.displayName} vous invite à rejoindre le groupe « ${c.name} » sur Partajoie : ${r.url.replace(/^https?:\/\/[^/]+/, baseUrl())}\nLe code d'invitation : ${r.code}`;
    const link = r.url.replace(/^https?:\/\/[^/]+/, baseUrl());
    dialog(`<div class="stack">
      <h2>Invitation prête</h2>
      <div class="qrbox">${qrSvg(link)}</div>
      <p class="center">Le code d'invitation :<br><strong class="code">${esc(r.code)}</strong></p>
      <p class="center linkline"><a href="${esc(link)}">${esc(link)}</a></p>
      <p class="muted center">Valable jusqu'au ${fmtDate(r.expiresAt)} pour ${r.maxUses} personne${r.maxUses > 1 ? 's' : ''}.</p>
      <div class="actions">
        <button class="btn primary" data-act="copy" data-text="${esc(text)}">Copier le message</button>
        <button class="btn" data-act="copy" data-text="${esc(link)}">Copier le lien</button>
        ${navigator.share ? `<button class="btn" data-act="share" data-text="${esc(text)}">Partager…</button>` : ''}
        <button class="btn" data-act="close">Fermer</button>
      </div></div>`);
  },
  async lend(f) {
    const people = S.peopleIn(S.getItem(f.dataset.id).dbs);
    const who = f.who.value;
    let borrowerId = null;
    let borrowerName;
    if (who) {
      borrowerId = who;
      borrowerName = (people.find((p) => p.name === who) || {}).displayName || who;
    } else {
      borrowerName = f.other.value.trim();
      if (!borrowerName) throw new Error('Indiquez le nom de la personne.');
    }
    const wait = await S.lendItem(f.dataset.id, { borrowerId, borrowerName, dueAt: f.due.value || null, note: f.note.value.trim() });
    closeDialog();
    toast(wait ? `Prêt proposé : ${borrowerName} doit le valider.` : 'Prêt enregistré.');
    route();
  },
  async gone(f) {
    await S.markGone(f.dataset.id, f.to.value.trim());
    closeDialog();
    route();
  },
  async request(f) {
    await S.sendRequest(f.dataset.id, f.db.value, f.message.value.trim());
    toast('Demande envoyée.');
    route();
  },
  async answer(f, ev) {
    const status = ev.submitter && ev.submitter.value;
    await S.answerRequest(f.dataset.id, status, f.reply.value.trim());
    route();
  },
  async password(f) {
    await api('POST', '/me/password', { oldPassword: f.oldPassword.value, newPassword: f.newPassword.value });
    await S.login(S.state.me.name, f.newPassword.value);
    f.reset();
    toast('Mot de passe modifié.');
  },
  async item(f) {
    const dbs = [...f.querySelectorAll('[name=circles]')]
      .filter((x) => x.type === 'hidden' || x.checked).map((x) => x.value);
    const kind = f.kind.value;
    const price = kind === 'sell' && f.price.value !== '' ? Number(f.price.value) : null;
    const fields = {
      kind,
      title: f.elements['title'].value.trim(),
      category: f.category.value,
      description: f.description.value.trim(),
      condition: f.condition.value,
      price,
      isbn: f.elements['isbn'].value || null,
      author: f.elements['author'].value.trim(),
    };
    const wantId = f.elements['want'].value;
    const want = wantId ? S.getWant(wantId) : null;
    if (want && !dbs.some((db) => want.dbs.includes(db))) {
      throw new Error(`Cochez au moins un cercle où la demande a été faite : ${circleNames(want.dbs)}.`);
    }
    if (wantId) fields.wantIds = [wantId];
    const id = await S.saveItem({
      id: f.dataset.id || null,
      labelId: f.elements['label'].value || null,
      fields,
      photoBlob: formPhoto.blob,
      removePhoto: formPhoto.remove,
      dbs,
    });
    if (!wantId && S.state.circles.length > 1) localStorage.setItem('partage.lastCircles', JSON.stringify(dbs));
    toast(want ? `Objet enregistré et proposé à ${want.doc.fromName}.` : 'Objet enregistré.');
    go(itemHref(id));
  },
};

function afterLogin() {
  const pending = sessionStorage.getItem('partage.pendingJoin');
  if (pending) {
    sessionStorage.removeItem('partage.pendingJoin');
    return go('#/join/' + pending);
  }
  const after = sessionStorage.getItem('partage.after');
  sessionStorage.removeItem('partage.after');
  go(after && !/login|signup/.test(after) ? after : '#/');
}

// ---------- Écouteurs globaux ----------

export function bindEvents() {
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    const fn = actions[el.dataset.act];
    if (fn) {
      ev.preventDefault();
      Promise.resolve(fn(el, ev)).catch((e) => toast(e.message || 'Erreur', 'err'));
    }
  });

  document.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('form[data-form]');
    if (!f) return;
    ev.preventDefault();
    const fn = forms[f.dataset.form];
    if (!fn) return;
    const btns = f.querySelectorAll('button');
    btns.forEach((b) => (b.disabled = true));
    try {
      await fn(f, ev);
    } catch (e) {
      toast(e.message || 'Erreur', 'err');
    } finally {
      btns.forEach((b) => (b.disabled = false));
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.id === 'isbnInput') {
      ev.preventDefault();
      applyIsbn(ev.target.value);
    }
  });

  // Couverture introuvable : on retire simplement l'image.
  document.addEventListener('error', (ev) => {
    if (ev.target.classList && ev.target.classList.contains('bookcover')) ev.target.remove();
  }, true);

  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'q') {
      ui.q = ev.target.value;
      refreshList();
    }
  });

  document.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (t.dataset && t.dataset.filter) {
      const k = t.dataset.filter;
      ui[k] = k === 'mine' ? t.checked : t.value;
      viewHome();
    }
    if (t.closest && t.closest('form[data-form="give"]')) {
      const gf = t.closest('form');
      if (t.name === 'circle') fillGive(gf);
      else syncGive(gf);
    }
    if (t.dataset.pickall !== undefined) t.form.querySelectorAll('[name=ids]').forEach((x) => { x.checked = t.checked; });
    if (t.name === 'ids') {
      const all = t.form.querySelector('[data-pickall]');
      if (all) all.checked = [...t.form.querySelectorAll('[name=ids]')].every((x) => x.checked);
    }
    if (t.name === 'kind' && t.closest('form[data-form="item"]')) syncPriceRow();
    if (t.name === 'category' && t.closest('form[data-form="item"]')) syncAuthorRow();
    if (t.id === 'photoInput' && t.files[0]) {
      try {
        const blob = await resizeImage(t.files[0]);
        formPhoto = { blob, remove: false };
        const p = document.getElementById('photoPreview');
        p.className = 'thumb big';
        p.innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="Aperçu">`;
      } catch (e) {
        toast(e.message, 'err');
      }
    }
  });
}
