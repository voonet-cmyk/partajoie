"""Écrit la configuration de premier démarrage (cloud-init) de la carte."""
import base64, os
here = os.path.dirname(os.path.abspath(__file__))
UNIT = """[Unit]
Description=Assistant Partajoie (http://partajoie.local)
After=network.target

[Service]
ExecStart=/usr/bin/python3 -I /usr/local/lib/partajoie/assistant.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
"""
ISSUE = "Partajoie : ouvrez http://partajoie.local (ou http://\\4) sur un telephone ou un ordinateur de la maison.\n\n"
files = [
    ('/usr/local/lib/partajoie/assistant.py', open(f'{here}/assistant.py').read()),
    ('/etc/systemd/system/partajoie-assistant.service', UNIT),
    ('/etc/issue.d/partajoie.issue', ISSUE),
    ('/etc/apt/apt.conf.d/99attente', 'DPkg::Lock::Timeout "600";\n'),
]
print("""#cloud-config
# Carte Partajoie. Généré par carte/fabriquer.sh.
hostname: partajoie
manage_etc_hosts: true
timezone: Europe/Paris
keyboard:
  layout: fr
ssh_pwauth: false
users:
- name: partajoie
  groups: [sudo]
  shell: /bin/bash
  lock_passwd: true
# Pas de question au clavier au premier démarrage.
bootcmd:
- [sh, -c, "systemctl mask --now userconfig.service 2>/dev/null || true"]
write_files:""")
for path, text in files:
    print(f"- path: {path}\n  permissions: '0644'\n  encoding: b64\n  content: {base64.b64encode(text.encode()).decode()}")
print("""runcmd:
- [systemctl, daemon-reload]
- [sh, -c, "systemctl restart avahi-daemon 2>/dev/null || true"]
- [systemctl, enable, --now, partajoie-assistant.service]""")
