// Fonctions utilitaires partagées par toute l'appli.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function uid() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const nowIso = () => new Date().toISOString();

export function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtShort(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export function isOverdue(iso) {
  if (!iso) return false;
  const d = new Date(iso);
  d.setHours(23, 59, 59, 999);
  return d.getTime() < Date.now();
}

export function fmtPrice(n) {
  if (n === null || n === undefined || n === '') return '';
  return Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
}

// ---------- Appels à l'API ----------

export async function api(method, path, body) {
  const opts = { method, credentials: 'include', headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    opts.headers['X-Partage'] = '1';
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body || {});
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch {
    const err = new Error('Pas de connexion au serveur.');
    err.offline = true;
    throw err;
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* réponse vide */
  }
  if (!res.ok) {
    const err = new Error(data.error || `Erreur ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- Messages éphémères ----------

let toastTimer;
export function toast(msg, kind = '') {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.className = 'show ' + kind;
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 3500);
}

// ---------- QR codes ----------

export function qrSvg(text, level = 'M', margin = 2) {
  // eslint-disable-next-line no-undef
  const qr = qrcode(0, level);
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin, scalable: true });
}

// ---------- Photos ----------

// Réduit une photo (max 1024 px, JPEG) pour garder la synchronisation légère.
export function resizeImage(file, maxSize = 1024, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let { width, height } = img;
      const scale = Math.min(1, maxSize / Math.max(width, height));
      width = Math.round(width * scale);
      height = Math.round(height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Photo illisible.'))), 'image/jpeg', quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Impossible de lire cette image."));
    };
    img.src = url;
  });
}

// ---------- Catégories et types ----------

export const KINDS = {
  give: { label: 'Don', verb: 'À donner', cls: 'k-give' },
  lend: { label: 'Prêt', verb: 'À prêter', cls: 'k-lend' },
  sell: { label: 'Vente', verb: 'À vendre', cls: 'k-sell' },
  service: { label: 'Service', verb: 'Service proposé', cls: 'k-service' },
};

export const CATEGORIES = [
  'Vêtements',
  'Outils et bricolage',
  'Livres',
  'Jardin',
  'Maison et cuisine',
  'Enfants et jeux',
  'Sport et loisirs',
  'Électronique',
  'Services et coups de main',
  'Autre',
];

// ---------- ISBN ----------

function ean13Check(d12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

// Retourne l'ISBN-13 (chiffres seuls) si le code est un ISBN valide (10 ou 13 chiffres), sinon null.
export function toIsbn13(raw) {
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
