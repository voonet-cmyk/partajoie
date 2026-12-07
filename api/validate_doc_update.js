// Règles d'écriture appliquées par CouchDB dans chaque base de cercle.
// Cette fonction est envoyée telle quelle à CouchDB : elle doit rester en JavaScript "ancien"
// (pas de flèches, pas de let/const, pas de startsWith).
//
// Qui peut écrire quoi (hors administrateur du serveur, c'est-à-dire l'API) :
//  - item    : seul son propriétaire (ownerId) peut le créer, le modifier, le supprimer
//  - loan    : le prêteur (lenderId) ; le destinataire (borrowerId) valide le prêt ou le don, et chaque partie confirme le retour déclaré par l'autre
//              Cercle « sans confirmation » (sansConfirmation dans _security) : le prêt est actif tout de suite, le futur
//              emprunteur peut l'enregistrer lui-même, et chaque partie peut clore le retour. Les dons se confirment toujours.
//  - request : le demandeur (fromUser) ou le propriétaire de l'objet (toUser)
//  - wanted  : objet recherché dans un cercle ; seul le demandeur (fromUser) l'écrit. Y répondre = publier un objet (wantIds)
//  - tout le reste (membres, métadonnées du cercle, design docs) : réservé à l'API
export default function (newDoc, oldDoc, userCtx, secObj) {
  if (userCtx.roles.indexOf('_admin') !== -1) {
    return;
  }
  var user = userCtx.name;
  if (!user) {
    throw { unauthorized: 'Connexion requise' };
  }
  if (newDoc._id.indexOf('_design/') === 0) {
    throw { forbidden: 'Réservé' };
  }
  var doc = newDoc._deleted ? oldDoc : newDoc;
  if (!doc) {
    return;
  }
  var type = doc.type;
  if (oldDoc && oldDoc.type !== type) {
    throw { forbidden: 'Le type ne peut pas changer' };
  }

  if (type === 'loan') {
    if (doc._id.indexOf('loan:') !== 0) {
      throw { forbidden: 'Identifiant invalide' };
    }
    var isGift = doc.kind === 'gift';
    var free = !!(secObj && secObj.sansConfirmation === true) && !isGift;
    var isMember = function (name) {
      return !!(name && secObj && secObj.members && secObj.members.names && secObj.members.names.indexOf(name) !== -1);
    };
    // true si un champ hors de la liste autorisée a changé
    // (_revisions : historique ajouté par CouchDB lui-même, différent à chaque écriture)
    var changedOutside = function (a, b, allowed) {
      var k;
      for (k in a) {
        if (k !== '_revisions' && !allowed[k] && a[k] !== b[k]) {
          return true;
        }
      }
      for (k in b) {
        if (k !== '_revisions' && !allowed[k] && a[k] !== b[k]) {
          return true;
        }
      }
      return false;
    };

    // ---- Cercle sans confirmation : l'emprunteur se sert ----
    if (!oldDoc && !newDoc._deleted && newDoc.borrowerId === user && newDoc.lenderId !== user) {
      if (!free || newDoc.status !== 'active' || newDoc.returnedAt || newDoc.returnStatus || !isMember(newDoc.lenderId)) {
        throw { forbidden: 'Dans ce groupe, c\'est au prêteur d\'enregistrer le prêt' };
      }
      return;
    }

    // ---- Emprunteur (ou bénéficiaire d'un don) ----
    if (oldDoc && oldDoc.lenderId !== user && oldDoc.borrowerId === user) {
      if (newDoc._deleted) {
        throw { forbidden: 'Seul le prêteur peut supprimer un prêt' };
      }
      if (oldDoc.status === 'pending') {
        if (newDoc.status !== 'active' && newDoc.status !== 'declined') {
          throw { forbidden: 'Vous pouvez seulement accepter ou refuser' };
        }
        if (changedOutside(oldDoc, newDoc, { _id: 1, _rev: 1, status: 1, respondedAt: 1, updatedAt: 1 })) {
          throw { forbidden: 'Seul le statut peut être modifié' };
        }
        return;
      }
      if (oldDoc.status === 'active' && !oldDoc.returnedAt && !isGift) {
        if (changedOutside(oldDoc, newDoc, { _id: 1, _rev: 1, returnStatus: 1, returnBy: 1, returnRequestedAt: 1, returnedAt: 1, updatedAt: 1 })) {
          throw { forbidden: 'Seul le retour peut être modifié' };
        }
        if (newDoc.returnedAt) {
          // L'emprunteur confirme un retour déclaré par le prêteur.
          if (!(free && newDoc.returnStatus === 'done') && (oldDoc.returnStatus !== 'pending' || oldDoc.returnBy !== oldDoc.lenderId || newDoc.returnStatus !== 'done')) {
            throw { forbidden: 'Aucun retour à confirmer' };
          }
        } else if (newDoc.returnStatus === 'pending') {
          if (oldDoc.returnStatus === 'pending' || newDoc.returnBy !== user) {
            throw { forbidden: 'Déclaration de retour invalide' };
          }
        } else if (!newDoc.returnStatus) {
          if (oldDoc.returnStatus !== 'pending') {
            throw { forbidden: 'Aucun retour en attente' };
          }
        } else {
          throw { forbidden: 'Déclaration de retour invalide' };
        }
        return;
      }
      throw { forbidden: 'Modification non autorisée' };
    }

    // ---- Prêteur / donateur ----
    if (doc.lenderId !== user || (oldDoc && oldDoc.lenderId !== user)) {
      throw { forbidden: 'Seul le prêteur peut modifier ceci' };
    }
    if (!oldDoc) {
      // Un prêt ou un don à un Réutile démarre « en attente » : il ne devient actif que par la validation du destinataire.
      if (newDoc.borrowerId && newDoc.status !== 'pending' && !(free && newDoc.status === 'active' && isMember(newDoc.borrowerId))) {
        throw { forbidden: 'Le destinataire doit valider' };
      }
      return;
    }
    if (newDoc._deleted) {
      return;
    }
    if (newDoc.borrowerId !== oldDoc.borrowerId) {
      throw { forbidden: 'Le destinataire ne peut pas changer' };
    }
    if (oldDoc.borrowerId && newDoc.status !== oldDoc.status) {
      throw { forbidden: 'Le statut dépend du destinataire' };
    }
    if (oldDoc.borrowerId && !isGift && oldDoc.status === 'active') {
      if (newDoc.returnedAt && !oldDoc.returnedAt) {
        // Le prêteur confirme un retour déclaré par l'emprunteur.
        if (!(free && newDoc.returnStatus === 'done') && (oldDoc.returnStatus !== 'pending' || oldDoc.returnBy !== oldDoc.borrowerId || newDoc.returnStatus !== 'done')) {
          throw { forbidden: "L'emprunteur doit d'abord déclarer le retour" };
        }
      }
      if (newDoc.returnStatus === 'pending') {
        if (oldDoc.returnStatus === 'pending') {
          if (newDoc.returnBy !== oldDoc.returnBy) {
            throw { forbidden: 'Déclaration de retour invalide' };
          }
        } else if (newDoc.returnBy !== user || newDoc.returnedAt) {
          throw { forbidden: 'Déclaration de retour invalide' };
        }
      }
    }
    return;
  }

  if (type === 'item') {
    if (doc._id.indexOf('item:') !== 0) {
      throw { forbidden: 'Identifiant invalide' };
    }
    if (doc.ownerId !== user || (oldDoc && oldDoc.ownerId !== user)) {
      throw { forbidden: 'Seul le propriétaire peut modifier ceci' };
    }
    return;
  }

  if (type === 'request') {
    if (doc._id.indexOf('req:') !== 0) {
      throw { forbidden: 'Identifiant invalide' };
    }
    if (!oldDoc) {
      if (newDoc.fromUser !== user) {
        throw { forbidden: 'Demande au nom d\'un autre membre' };
      }
      return;
    }
    if (user !== oldDoc.fromUser && user !== oldDoc.toUser) {
      throw { forbidden: 'Demande d\'un autre membre' };
    }
    if (!newDoc._deleted) {
      if (newDoc.fromUser !== oldDoc.fromUser || newDoc.toUser !== oldDoc.toUser || newDoc.itemId !== oldDoc.itemId) {
        throw { forbidden: 'Ces champs ne peuvent pas changer' };
      }
    }
    return;
  }

  if (type === 'wanted') {
    if (doc._id.indexOf('want:') !== 0) {
      throw { forbidden: 'Identifiant invalide' };
    }
    if (newDoc._attachments) {
      throw { forbidden: 'Pas de pièce jointe' };
    }
    if (doc.fromUser !== user || (oldDoc && oldDoc.fromUser !== user)) {
      throw { forbidden: 'Demande d\'un autre membre' };
    }
    return;
  }

  throw { forbidden: 'Type de document non autorisé' };
}
