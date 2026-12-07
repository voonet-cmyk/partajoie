// Passage à la version « plusieurs installations » : les identifiants deviennent « nom@serveur », et la liste
// des membres passe dans la base de chaque cercle. Peut être relancé sans risque après une interruption.
const FIELDS = ['ownerId', 'lenderId', 'borrowerId', 'fromUser', 'toUser', 'goneToId', 'returnBy'];

export async function migrate({ couch, couchOk, upsert, listDocs, deleteDoc, enc, APP_DB, serverId, ensureMeta }) {
  const full = (n) => (n && !n.includes('@') ? `${n}@${serverId}` : n || null);
  const users = (await listDocs('_users', 'org.couchdb.user:')).filter((u) => u.type === 'user');
  const legacy = users.filter((u) => !u.name.includes('@'));
  const regs = (await listDocs(APP_DB, 'circle:')).filter((c) => c.members);
  if (!legacy.length && !regs.length) return;
  console.log(`Migration : ${legacy.length} compte(s), ${regs.length} groupe(s)`);

  // 1. Comptes : copiés avec leur mot de passe chiffré, sous le nouveau nom.
  for (const u of legacy) {
    const { _id, _rev, ...rest } = u;
    const name = full(u.name);
    const r = await couch('PUT', `/_users/${enc('org.couchdb.user:' + name)}`, {
      ...rest, name, ...(legacy.length === 1 && users.length === 1 ? { serverAdmin: true } : {}),
    });
    if (!r.ok && r.status !== 409) throw new Error(`migration du compte ${u.name} -> ${r.status}`);
  }

  // 2. Cercles.
  for (const c of regs) {
    for (const prefix of ['item:', 'loan:', 'req:']) {
      for (const d of await listDocs(c.db, prefix)) {
        if (!FIELDS.some((f) => d[f] && full(d[f]) !== d[f])) continue;
        await upsert(c.db, d._id, (x) => {
          for (const f of FIELDS) if (x[f]) x[f] = full(x[f]);
          return x;
        });
      }
    }
    for (const [n, m] of Object.entries(c.members)) {
      const name = full(n);
      await upsert(c.db, 'member:' + name, (d) => (d ? null : {
        type: 'member', name, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt, invitedBy: full(m.invitedBy), removed: false,
      }));
    }
    for (const d of await listDocs(c.db, 'member:')) if (!d.name.includes('@')) await deleteDoc(c.db, d._id);
    await ensureMeta(c);
    await couchOk('PUT', `/${APP_DB}/${enc(c._id)}`, { _rev: c._rev, type: 'circle', db: c.db, createdAt: c.createdAt, createdBy: full(c.createdBy) });
  }
  for (const i of await listDocs(APP_DB, 'inv:')) {
    if (full(i.createdBy) !== i.createdBy) await upsert(APP_DB, i._id, (x) => ({ ...x, createdBy: full(x.createdBy) }));
  }

  // 3. Les anciens comptes ne sont supprimés qu'à la toute fin.
  for (const u of legacy) await deleteDoc('_users', u._id);
  console.log('Migration terminée');
}
