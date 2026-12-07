// Aide en ligne (#/help). Texte fixe, sans donnée utilisateur.
const sections = [
  ['🌱', "Partajoie, c'est quoi ?", `
    <p>Une appli pour <strong>prêter, donner, vendre ou rendre service</strong> entre voisins, amis et famille.</p>
    <p>On n'y voit que les objets des gens de ses cercles. L'argent d'une vente se règle de la main à la main : l'appli ne gère aucun paiement.</p>`],
  ['🚀', 'Premiers pas', `
    <ol>
      <li><strong>Créez un cercle</strong> (famille, rue, immeuble…) ou rejoignez-en un avec un code, dans <a href="#/circles">Mes cercles</a>.</li>
      <li><strong>Ajoutez un objet</strong> avec le bouton ＋.</li>
      <li><strong>Invitez vos proches</strong> : ouvrez le cercle, puis « Inviter quelqu'un ».</li>
    </ol>`],
  ['👥', 'Les cercles (Emprunteurs Agréés)', `
    <p>Un cercle est un groupe de confiance. Ses membres, les <strong>Réutiles</strong>, voient les objets que vous y publiez, et personne d'autre. Dans certains écrans, un cercle s'appelle aussi « groupe ».</p>
    <p>Vous pouvez avoir plusieurs cercles. Pour chaque objet, vous choisissez dans lesquels il est visible.</p>
    <p>À la création d'un cercle, l'appli vous propose d'y ajouter vos objets déjà enregistrés. Plus tard, ouvrez le cercle et touchez « Ajouter mes objets ».</p>
    <p>L'administrateur d'un cercle peut retirer un membre, nommer un autre administrateur et décider qui a le droit d'inviter.</p>`],
  ['📦', 'Ajouter un objet', `
    <p>Touchez <strong>＋</strong>, choisissez « à donner », « à prêter », « à vendre » ou « service », puis remplissez la fiche. Une photo aide beaucoup !</p>
    <p><strong>Un livre ?</strong> Scannez le code-barres au dos : le titre, l'auteur et la couverture se remplissent souvent tout seuls.</p>
    <p>Pour retrouver vos objets, touchez ☰ sur la page d'accueil et cochez « Mes objets seulement ».</p>
    <p>Sur l'accueil, vous pouvez aussi choisir une catégorie, et afficher les objets en galerie ou en liste.</p>`],
  ['🙋', "Demander l'objet de quelqu'un", `
    <ol>
      <li>Ouvrez sa fiche et envoyez une demande avec un petit message.</li>
      <li>Le propriétaire accepte ou refuse. Sa réponse s'affiche dans <a href="#/loans">Prêts</a>.</li>
      <li>Mettez-vous d'accord pour vous retrouver.</li>
    </ol>
    <p>Accepter une demande n'enregistre pas le prêt : le propriétaire le fait quand il remet l'objet.</p>`],
  ['🙏', "Chercher un objet que personne n'a publié", `
    <ol>
      <li>Sur l'accueil, touchez « Demander un objet », décrivez-le et cochez les cercles qui recevront la demande.</li>
      <li>Les membres de ces cercles la voient sur leur accueil. Celui qui a l'objet touche « J'ai ça » et enregistre sa fiche.</li>
      <li>Sa réponse apparaît sur votre accueil. Il peut vous prêter l'objet directement.</li>
    </ol>
    <p>La demande disparaît toute seule quand vous avez reçu l'objet. Vous pouvez aussi la retirer.</p>`],
  ['🔁', 'Prêter un objet et le récupérer', `
    <ol>
      <li><strong>Vous le prêtez :</strong> sur sa fiche, « Prêter à quelqu'un ». Indiquez la personne et, si vous voulez, une date de retour.</li>
      <li><strong>L'autre confirme</strong> qu'il l'a bien reçu. Le prêt commence.</li>
      <li><strong>Au retour,</strong> l'un de vous déclare l'objet rendu, et l'autre confirme.</li>
    </ol>
    <p>La personne n'a pas l'appli ? Choisissez « Autre personne » : rien à confirmer.</p>`],
  ['⚡', 'Les cercles sans confirmation', `
    <p>L'administrateur d'un cercle de confiance peut activer « Prêts sans confirmation », dans les réglages du cercle.</p>
    <ul>
      <li><strong>Emprunter :</strong> sur la fiche d'un objet à prêter, touchez « J'emprunte cet objet ». C'est enregistré, sans attendre le prêteur.</li>
      <li><strong>Prêter :</strong> si c'est le prêteur qui l'enregistre, l'emprunteur n'a rien à confirmer.</li>
      <li><strong>Rendre :</strong> l'un ou l'autre indique que l'objet est rendu, et c'est fini.</li>
    </ul>
    <p>Les dons et les ventes se confirment toujours.</p>`],
  ['🎁', 'Donner ou vendre', `
    <p>Sur la fiche, touchez « Donner à quelqu'un » ou « Vendre à quelqu'un ». La personne confirme qu'elle a bien reçu l'objet, qui disparaît alors de la liste.</p>`],
  ['🏆', 'Les compteurs', `
    <p>Dans <a href="#/circles">Mes cercles</a>, chaque cercle affiche ses transactions (prêts, dons et ventes) et, pour chaque membre, ses prêts et ses emprunts. Tous les membres du cercle les voient.</p>
    <p>Une transaction compte dès que l'autre personne l'a confirmée, ou tout de suite dans un cercle sans confirmation. Les prêts en attente, refusés ou annulés ne comptent pas, ni ceux faits à quelqu'un qui n'a pas l'appli.</p>
    <p>La fiche d'un objet montre aussi les compteurs de son propriétaire, tous vos cercles communs réunis.</p>`],
  ['🏷️', 'Les étiquettes QR', `
    <p>Chaque objet a son QR code. Collé dessus, il suffit de le <a href="#/scan">scanner</a> pour ouvrir sa fiche et enregistrer un prêt ou un retour.</p>
    <p>Sur iPhone, le menu Partager s'ouvre : choisissez « Imprimer », ou envoyez-vous le PDF.</p>
    <ul>
      <li><strong>Une étiquette :</strong> en bas de la fiche de l'objet, « Imprimer l'étiquette ».</li>
      <li><strong>Une planche d'avance :</strong> <a href="#/labels">imprimez des étiquettes vierges</a>, collez-les, puis scannez-les en ajoutant vos objets.</li>
      <li><strong>Perdue, abîmée ou intervertie ?</strong> Sur la fiche, « Changer le QR code ».</li>
    </ul>`],
  ['🔴', 'Les pastilles de couleur', `
    <p><strong>Le chiffre rouge sur « Prêts »</strong> compte ce qui vous attend : demandes reçues, prêts et retours à confirmer, retards.</p>
    <p><strong>Le point en haut de l'écran :</strong> vert, tout est à jour ; orange, synchronisation en cours ; rouge, pas de réseau.</p>
    <p>Sans réseau, vous pouvez continuer : vos changements partiront dès qu'il reviendra.</p>`],
  ['📱', "Installer l'appli sur son téléphone", `
    <p>Touchez « Installer » dans le bandeau en haut de l'écran, ou le bouton dans <a href="#/me">Mon compte</a>. Sinon :</p>
    <ul>
      <li><strong>Android ou PC :</strong> menu du navigateur, puis « Installer l'application ».</li>
      <li><strong>iPhone :</strong> dans Safari, bouton Partager, puis « Sur l'écran d'accueil ».</li>
    </ul>
    <p>Il faut que l'adresse commence par <strong>https</strong>. C'est aussi nécessaire pour le scanner.</p>`],
  ['🏠', 'Partager un cercle entre plusieurs maisons', `
    <p>Un voisin peut avoir sa propre installation de Partajoie et héberger un cercle avec vous. Si l'une s'arrête, l'autre continue.</p>
    <ol>
      <li>Un administrateur ouvre le cercle, touche « Partager avec une autre installation » et envoie le code en privé.</li>
      <li>L'autre le colle chez lui : « Mes cercles », puis « Héberger le groupe d'une autre installation ».</li>
    </ol>
    <p>Pour équiper un voisin sans rien y connaître, il y a <a href="#/carte">la carte mémoire prête à l'emploi</a>.</p>
    <p>Celui qui héberge un cercle peut en lire tout le contenu : choisissez quelqu'un de confiance.</p>`],
  ['🔒', 'Qui voit quoi ?', `
    <p>Les membres d'un cercle voient ses objets, ses membres et ses prêts. La personne qui héberge l'appli peut techniquement tout lire.</p>
    <p>Un membre retiré perd l'accès, mais ce qu'il a déjà sur son téléphone peut y rester.</p>`],
  ['🛟', 'Un souci ?', `
    <ul>
      <li><strong>Mot de passe oublié :</strong> sur l'écran de connexion, touchez « Mot de passe oublié ? ». Donnez le code affiché à la personne qui héberge l'appli : une fois qu'elle l'a validé, vous choisissez un nouveau mot de passe.</li>
      <li><strong>Le scanner ne démarre pas :</strong> autorisez l'appareil photo, et vérifiez que l'adresse commence par https.</li>
      <li><strong>Un objet n'apparaît pas :</strong> regardez le point de couleur en haut et les filtres de recherche.</li>
      <li><strong>L'appli semble ancienne :</strong> fermez-la complètement, puis rouvrez-la.</li>
    </ul>`],
];

export function helpHtml(loggedIn) {
  return `<div class="page help">
    <a class="back" href="${loggedIn ? '#/' : '#/login'}">← Retour</a>
    <h1>Aide</h1>
    <p class="muted">Touchez une question pour lire la réponse.</p>
    ${sections.map(([icon, title, body], i) => `<details class="panel"${i === 0 ? ' open' : ''}><summary><span aria-hidden="true">${icon}</span> ${title}</summary>${body}</details>`).join('')}
    <p class="muted center">Partajoie est un logiciel libre (licence AGPL-3.0). <a href="https://github.com/voonet-cmyk/partajoie" target="_blank" rel="noopener">Code source</a></p>
  </div>`;
}
