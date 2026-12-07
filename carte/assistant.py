#!/usr/bin/env python3
"""Assistant de la carte prête à l'emploi : une page sur le réseau de la maison (http://partajoie.local)
qui installe Partajoie sans écran, clavier ni terminal, puis montre son état.

Tourne en root, sans dépendance. Réservé au réseau local : IPv4 seulement, adresses privées seulement.
Le seul texte saisi (le prénom) est passé en argument de programme, jamais dans une ligne de commande.
"""
import html, ipaddress, json, os, re, secrets, shutil, subprocess, sys, threading, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VAR = os.environ.get('PJ_VAR', '/var/lib/partajoie')
DIR = os.environ.get('PJ_DIR', '/opt/partajoie')
PORT = int(os.environ.get('PJ_PORT', '80'))
INSTALL_URL = 'https://raw.githubusercontent.com/voonet-cmyk/partajoie/main/install.sh'
SELF = os.path.abspath(__file__)
STATE, LOG = f'{VAR}/etat.json', f'{VAR}/installation.log'
ENV = {**os.environ, 'HOME': '/root', 'DEBIAN_FRONTEND': 'noninteractive', 'LC_ALL': 'C.UTF-8',
       'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'}

lock = threading.Lock()
live = {'busy': False, 'step': '', 'link': '', 'linktext': '', 'error': ''}


# ---------- Mémoire (survit à une coupure de courant) ----------

def load():
    try:
        with open(STATE, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save(**kw):
    data = {**load(), **kw}
    fd = os.open(STATE + '.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(data, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(STATE + '.tmp', STATE)


def env_value(key):
    try:
        with open(f'{DIR}/.env', encoding='utf-8') as f:
            for line in f:
                if line.startswith(key + '='):
                    return line.split('=', 1)[1].strip().strip('"')
    except OSError:
        pass
    return ''


# ---------- Commandes ----------

def step(text):
    live.update(step=text, link='', linktext='')
    log(f'\n=== {text}\n')


def log(text):
    with open(LOG, 'a', encoding='utf-8') as f:
        f.write(text)


def run(*cmd, watch=None, check=True):
    """Lance un programme ; sa sortie va dans le journal, et chaque ligne est montrée à « watch »."""
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=ENV,
                         text=True, errors='replace')
    for line in p.stdout:
        log(line)
        if watch:
            watch(line)
    if p.wait() and check:
        raise RuntimeError(f'{os.path.basename(cmd[0])} a échoué (code {p.returncode})')
    return p.returncode


def retry(fn, times=4, wait=20):
    for i in range(times):
        try:
            return fn()
        except Exception as e:  # réseau lent, apt occupé ailleurs…
            log(f'Essai {i + 1} : {e}\n')
            if i == times - 1:
                raise
            time.sleep(wait)


def fetch(url, dest):
    with urllib.request.urlopen(url, timeout=60) as r, open(dest, 'wb') as f:
        shutil.copyfileobj(r, f)


def script(url, *args, watch=None):
    path = f'{VAR}/script.sh'
    retry(lambda: fetch(url, path))
    run('bash', path, *args, watch=watch)


def tailscale_state():
    try:
        out = subprocess.run(['tailscale', 'status', '--json'], capture_output=True, text=True, timeout=15, env=ENV).stdout
        return json.loads(out)
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}


# ---------- Les étapes ----------

def wait_internet():
    step("Connexion à Internet")
    for i in range(90):
        try:
            urllib.request.urlopen('https://github.com', timeout=10).close()
            return
        except Exception:  # pas de réseau, ou horloge pas encore à l'heure (certificats refusés)
            if i == 12:
                live['step'] = "Pas d'Internet : le câble est-il bien branché à la box ?"
            time.sleep(5)
    raise RuntimeError("Pas d'accès à Internet. Vérifiez le câble entre le boîtier et la box.")


def install_programs():
    step('Installation des programmes (5 à 15 minutes)')
    retry(lambda: run('apt-get', 'update', '-q'))
    retry(lambda: run('apt-get', 'install', '-y', '-q', 'git', 'curl', 'ca-certificates', 'unattended-upgrades'))
    with open('/etc/apt/apt.conf.d/20auto-upgrades', 'w') as f:  # correctifs de sécurité automatiques
        f.write('APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n')
    if not shutil.which('docker', path=ENV['PATH']):
        retry(lambda: script('https://get.docker.com'))
    if not shutil.which('tailscale', path=ENV['PATH']):
        retry(lambda: script('https://tailscale.com/install.sh'))
        run('tailscale', 'set', '--auto-update', check=False)


def connect_tailscale():
    if tailscale_state().get('BackendState') == 'Running':
        return
    step('À toi de jouer : connecte-toi à Tailscale')
    proc = None
    try:
        while True:
            s = tailscale_state()
            b = s.get('BackendState')
            if b == 'Running':
                return
            if proc is None or proc.poll() is not None:
                with open(LOG, 'a') as f:
                    proc = subprocess.Popen(['tailscale', 'up', '--hostname=partajoie'], stdin=subprocess.DEVNULL,
                                            stdout=f, stderr=f, env=ENV)
            url = s.get('AuthURL') or ''
            if b == 'NeedsMachineAuth':
                live.update(link='https://login.tailscale.com/admin/machines', linktext='Approuver cette machine')
            elif url.startswith('https://login.tailscale.com/'):
                live.update(link=url, linktext='Se connecter à Tailscale')
            time.sleep(3)
    finally:
        if proc and proc.poll() is None:
            proc.terminate()


def install_app():
    step('Installation de Partajoie (5 à 10 minutes)')

    def watch(line):
        m = re.search(r'https://login\.tailscale\.com/f/\S+', line)
        if m:
            live.update(step="À toi de jouer : autorise l'adresse publique", link=m.group(0), linktext="Autoriser l'adresse")
        elif 'Adresse publique vérifiée' in line or 'ne répond pas encore' in line or 'Partajoie est installé' in line:
            live.update(step='Dernières vérifications', link='', linktext='')

    owner = load().get('prenom', '')
    script(INSTALL_URL, '--yes', '--dir', DIR, '--name', f'Chez {owner}' if owner else 'Partajoie', '--owner', owner or 'Partajoie', watch=watch)
    new = f'{DIR}/carte/assistant.py'
    if os.path.isfile(new) and open(new, 'rb').read() != open(SELF, 'rb').read():
        shutil.copyfile(new, SELF + '.tmp')
        os.replace(SELF + '.tmp', SELF)
        return True
    return False


def reachable(url):
    try:
        with urllib.request.urlopen(url + '/api/status', timeout=8) as r:
            return json.load(r)
    except Exception:
        return None


def work():
    restart = False
    try:
        wait_internet()
        install_programs()
        connect_tailscale()
        restart = install_app()
        save(installe=True)
        live.update(error='')
    except Exception as e:
        log(f'ERREUR : {e}\n')
        live.update(error=str(e))
    finally:
        live.update(busy=False, step='', link='', linktext='')
    if restart:  # nouvelle version de cet assistant : systemd le relance
        os._exit(0)


def start_work():
    with lock:
        if live['busy']:
            return
        live.update(busy=True, error='', step='Démarrage', link='', linktext='')
    threading.Thread(target=work, daemon=True).start()


def rescue_password():
    """Mot de passe du compte « partajoie » de la machine, pour un dépannage avec écran et clavier."""
    pw = load().get('secours')
    if not pw:
        pw = '-'.join(''.join(secrets.choice('abcdefghjkmnpqrstuvwxyz23456789') for _ in range(4)) for _ in range(3))
        r = subprocess.run(['chpasswd'], input=f'partajoie:{pw}\n', text=True, env=ENV)
        if r.returncode:
            return
        save(secours=pw)


# ---------- La page ----------

CSS = """*{box-sizing:border-box}body{margin:0;background:#fdf6e8;color:#24302a;font:18px/1.5 ui-rounded,system-ui,sans-serif}
main{max-width:520px;margin:0 auto;padding:28px 20px}h1{color:#225c43;margin:0}.s{color:#6a6a5c;margin:0 0 24px}
.c{background:#fffdf8;border-radius:20px;padding:20px;margin:16px 0;box-shadow:0 4px 20px #5e461412}
h2{margin:0 0 8px;font-size:1.25rem}.b{display:block;width:100%;text-align:center;background:#ffc93c;color:#3a2c00;font:inherit;font-weight:700;border:0;border-radius:99px;padding:14px;text-decoration:none;margin-top:14px;cursor:pointer}
.b.l{background:#eee3cd}input{font:inherit;width:100%;padding:13px;border-radius:12px;border:1px solid #dccfb4;margin-top:6px}small{color:#6a6a5c}
pre{white-space:pre-wrap;word-break:break-word;font-size:12px}code{background:#eee3cd;padding:2px 8px;border-radius:6px}.e{border-left:6px solid #b3382c}"""

e = html.escape


def card(body, cls=''):
    return f'<div class="c {cls}">{body}</div>'


def post(action, label, cls='', extra=''):
    return f'<form method="post" action="/{action}">{extra}<button class="b {cls}">{label}</button></form>'


def render():
    st, refresh, body = load(), 0, ''
    if live['busy']:
        refresh = 5
        body = card(f"<h2>{'👉' if live['link'] else '⏳'} {e(live['step'])}</h2>"
                    + (f"<p>Touche le bouton : une page s'ouvre. Suis ses indications, puis reviens ici.</p><a class=\"b\" target=\"_blank\" rel=\"noopener\" href=\"{e(live['link'])}\">{e(live['linktext'])}</a>"
                       if live['link'] else '<p>Tu peux fermer cette page et revenir plus tard. Ne débranche pas le boîtier.</p>'))
        if 'connecte-toi' in live['step']:
            body += card("<small>Tailscale donne gratuitement une adresse Internet à ton appli. Connecte-toi avec un compte Google, Microsoft, Apple ou GitHub.</small>")
    elif live['error']:
        try:
            with open(LOG, encoding='utf-8', errors='replace') as f:
                tail = ''.join(f.readlines()[-25:])
        except OSError:
            tail = ''
        body = card(f"<h2>Ça n'a pas marché</h2><p>{e(live['error'])}</p>{post('reprendre', 'Réessayer')}<details><summary><small>Détails</small></summary><pre>{e(tail)}</pre></details>", 'e')
    elif not st.get('prenom'):
        body = card("<h2>Bienvenue !</h2><p>Ce boîtier va héberger ton Partajoie. L'installation prend une demi-heure environ, presque tout se fait tout seul.</p>"
                    + post('demarrer', "C'est parti", extra='<label>Ton prénom<input name="prenom" maxlength="30" required autocomplete="given-name"></label>')
                    + '<p><small>L\'appli sera accessible depuis Internet, pour tes voisins, à une adresse créée par Tailscale. Tes données restent dans ce boîtier.</small></p>')
    elif not st.get('installe'):
        body = card(f"<h2>Installation interrompue</h2>{post('reprendre', 'Reprendre')}")
    else:
        port = (env_value('WEB_PORT') or '8190').split(':')[-1]
        local, url = reachable(f'http://127.0.0.1:{port}'), env_value('PUBLIC_URL')
        ts = tailscale_state().get('BackendState')
        if not local:
            refresh = 10
            body = card(f"<h2>⏳ Partajoie démarre…</h2><p>Si rien ne change après cinq minutes :</p>{post('reprendre', 'Réparer')}")
        elif ts != 'Running':
            body = card(f"<h2>Tailscale est déconnecté</h2><p>L'appli n'est plus accessible de l'extérieur.</p>{post('reprendre', 'Reconnecter')}", 'e')
        elif not reachable(url):
            refresh = 15
            body = card(f"<h2>⏳ L'adresse n'est pas encore prête</h2><p>La première fois, il faut parfois dix minutes.</p><p><code>{e(url)}</code></p>{post('reprendre', 'Réessayer', 'l')}")
        elif local.get('setupNeeded'):
            body = card(f"<h2>🎉 C'est prêt !</h2><p>Dernière étape : crée ton compte. Fais-le depuis ton téléphone.</p><a class=\"b\" href=\"{e(url)}/#/signup/{e(env_value('SETUP_CODE'))}\">Créer mon compte</a>")
            body += card('<h2>À faire une fois</h2><p><strong>1. Empêcher l\'expiration.</strong> Sinon l\'appli devient inaccessible dans six mois. Dans la <a target="_blank" rel="noopener" href="https://login.tailscale.com/admin/machines">liste des machines Tailscale</a>, menu ⋯ de « partajoie », puis « Disable key expiry ».</p>'
                         + (f"<p><strong>2. Noter ce mot de passe de secours.</strong> Il servira seulement en cas de panne, et disparaîtra d'ici une fois ton compte créé :<br>identifiant <code>partajoie</code>, mot de passe <code>{e(st['secours'])}</code></p>" if st.get('secours') else ''))
        else:
            body = card(f"<h2>✅ Partajoie fonctionne</h2><p>Ton adresse :<br><code>{e(url)}</code></p><a class=\"b\" href=\"{e(url)}\">Ouvrir Partajoie</a>{post('reprendre', 'Mettre à jour', 'l')}")
    meta = f'<meta http-equiv="refresh" content="{refresh}">' if refresh else ''
    return (f'<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">{meta}<title>Partajoie</title><style>{CSS}</style></head>'
            f'<body><main><h1>Partajoie</h1><p class="s">Partage et réjouis-toi… ça fera ça de moins à acheter</p>{body}</main></body></html>')


def is_ip(host):
    try:
        ipaddress.IPv4Address(host)
        return True
    except ValueError:
        return False


class Handler(BaseHTTPRequestHandler):
    timeout = 30
    server_version, sys_version = 'Partajoie', ''

    def log_message(self, *a):
        pass

    def reply(self, code, body='', headers=()):
        data = body.encode()
        self.send_response(code)
        for k, v in (('Content-Type', 'text/html; charset=utf-8'), ('Content-Length', str(len(data))), ('Cache-Control', 'no-store'),
                     ('X-Frame-Options', 'DENY'), ('Referrer-Policy', 'same-origin'),
                     ('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"), *headers):
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def allowed(self):
        ip = ipaddress.ip_address(self.client_address[0])
        host = (self.headers.get('Host') or '').lower().rsplit(':', 1)[0]
        # Le nom demandé doit être celui du boîtier : un site malveillant ne peut pas se faire passer pour lui.
        ok = (ip.is_private or ip.is_loopback) and (is_ip(host) or re.fullmatch(r'(partajoie(-\d+)?(\.local)?|localhost)', host))
        if not ok:
            self.reply(403, 'Cette page est réservée au réseau de la maison : http://partajoie.local')
        return ok

    def do_GET(self):
        if self.allowed():
            if urllib.parse.urlsplit(self.path).path != '/':
                return self.reply(303, headers=[('Location', '/')])
            self.reply(200, render())

    do_HEAD = do_GET

    def do_POST(self):
        if not self.allowed():
            return
        origin = urllib.parse.urlsplit(self.headers.get('Origin') or '')
        if origin.netloc.lower() != (self.headers.get('Host') or '').lower():
            return self.reply(403, 'Demande refusée.')
        try:
            size = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            size = -1
        if not 0 <= size <= 2000:
            return self.reply(400, 'Demande invalide.')
        form = urllib.parse.parse_qs(self.rfile.read(size).decode('utf-8', 'replace'))
        if self.path == '/demarrer' and not load().get('prenom'):
            prenom = re.sub(r"[^\w '\-]", '', form.get('prenom', [''])[0]).strip(" -'")[:30]
            if prenom:
                save(prenom=prenom)
                start_work()
        elif self.path == '/reprendre' and load().get('prenom'):
            start_work()
        self.reply(303, headers=[('Location', '/')])


if __name__ == '__main__':
    os.makedirs(VAR, mode=0o700, exist_ok=True)
    rescue_password()
    if load().get('prenom') and not load().get('installe'):
        start_work()  # coupure de courant pendant l'installation
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
