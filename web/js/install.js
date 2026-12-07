// Installation sur l'écran d'accueil du téléphone, en une touche.
const KEY = 'partage.installLater';
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// Un iPad récent se présente comme un Mac, mais tactile.
export const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let prompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  prompt = e;
  renderInstall();
});
window.addEventListener('appinstalled', () => {
  prompt = null;
  renderInstall();
});

// Bandeau sous la barre du haut : seulement si l'installation est possible et pas déjà faite.
export function renderInstall() {
  const box = document.getElementById('installbar');
  if (!box) return;
  const later = Number(localStorage.getItem(KEY) || 0) > Date.now();
  const show = !standalone() && !later && (prompt || (ios && window.isSecureContext));
  box.hidden = !show;
  if (show) {
    box.innerHTML = `<span>📲 Mets Partajoie sur ton écran d'accueil</span>
      <button class="btn small primary" data-act="install">Installer</button>
      <button class="installx" data-act="install-later" aria-label="Plus tard">✕</button>`;
  }
}

export function installLater() {
  localStorage.setItem(KEY, String(Date.now() + 30 * 86400_000));
  renderInstall();
}

// true si le navigateur a pris la main ; sinon, il faut expliquer.
export async function install() {
  if (!prompt) return false;
  const p = prompt;
  prompt = null;
  await p.prompt();
  renderInstall();
  return true;
}

export const installHelp = ios
  ? `<p><strong>Sur iPhone ou iPad :</strong></p><ol><li>Touche le bouton <strong>Partager</strong> (un carré avec une flèche vers le haut ; il peut être dans le menu « ••• »).</li><li>Choisis <strong>« Sur l'écran d'accueil »</strong>.</li><li>Touche <strong>Ajouter</strong>.</li></ol>`
  : `<p>Ouvre le menu du navigateur (⋮), puis <strong>« Installer l'application »</strong> ou <strong>« Ajouter à l'écran d'accueil »</strong>.</p>`;
