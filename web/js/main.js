// Point d'entrée : démarrage, routage, service worker.
import * as S from './store.js';
import { toast } from './util.js';
import { route, onStoreChange, bindEvents, go } from './views.js';

async function boot() {
  bindEvents();
  S.subscribe(onStoreChange);
  window.addEventListener('hashchange', route);

  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  try {
    await S.loadSession();
  } catch (e) {
    console.warn('Session indisponible', e);
    if (S.state.me) toast(e.message, 'err');
  }
  if (!S.state.me && !/^#\/(login|signup|join|help|forgot)/.test(location.hash)) {
    if (location.hash && location.hash !== '#/') sessionStorage.setItem('partage.after', location.hash);
    return go('#/login');
  }
  await route();
}

window.addEventListener('online', () => {
  if (S.state.me) S.refreshCircles().catch(() => {});
});

// Propriétaire de l'installation : demandes de mot de passe oublié en attente ?
const checkResets = () => {
  if (S.state.me && S.state.me.serverAdmin && !document.hidden) S.refreshResets().then(onStoreChange).catch(() => {});
};
setInterval(checkResets, 60_000);
document.addEventListener('visibilitychange', checkResets);

boot().then(checkResets);
