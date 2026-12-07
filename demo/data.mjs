// Jeu de données de la simulation : deux installations, quatre groupes. « j(n) » = il y a n jours (négatif : à venir).
export const PASSWORD = 'partajoie';
export const people = {
  camille: { home: 'A', name: 'Camille', owner: true }, lucas: { home: 'A', name: 'Lucas' }, ines: { home: 'A', name: 'Inès' },
  karim: { home: 'B', name: 'Karim', owner: true }, sofia: { home: 'B', name: 'Sofia' },
};
export const circles = {
  rue: { home: 'A', name: 'Voisins de la rue des Lilas', desc: 'Partagé entre les deux maisons', members: ['lucas', 'ines'], shared: true, later: ['sofia'] },
  famille: { home: 'A', name: 'Famille', desc: 'Chez Camille seulement', members: ['ines'] },
  lecture: { home: 'A', name: 'Club de lecture', desc: 'Nos livres', members: ['lucas', 'ines'] },
  jardin: { home: 'B', name: 'Jardin partagé', desc: 'Chez Karim seulement', members: ['sofia'] },
};
// clé: [propriétaire, groupes, genre, titre, catégorie, emoji, couleur, détails]
export const items = {
  perceuse: ['camille', ['rue', 'famille'], 'lend', 'Perceuse à percussion', 'Outils et bricolage', '🛠️', '#f6d8ae', { condition: 'Très bon état', description: 'Avec un coffret de mèches bois et béton.' }],
  echelle: ['camille', ['rue'], 'lend', 'Échelle 3 mètres', 'Outils et bricolage', '🪜', '#e3e7d3', { condition: 'Bon état', description: 'Pliante, tient dans une voiture.' }],
  raclette: ['camille', ['rue', 'famille'], 'lend', 'Appareil à raclette 8 personnes', 'Maison et cuisine', '🧀', '#ffe9a8', { condition: 'Bon état' }],
  velo: ['camille', ['rue'], 'sell', 'Vélo enfant 16 pouces', 'Enfants et jeux', '🚲', '#cfe8ef', { condition: 'Bon état', price: 35, description: 'Freins refaits cet été.' }],
  prince: ['camille', ['lecture', 'famille'], 'lend', 'Le Petit Prince', 'Livres', '📘', '#d7e3fc', { author: 'Antoine de Saint-Exupéry', isbn: '9782070612758' }],
  etranger: ['camille', ['lecture'], 'lend', "L'Étranger", 'Livres', '📕', '#fcd5ce', { author: 'Albert Camus' }],
  tente: ['lucas', ['rue'], 'lend', 'Tente 4 places', 'Sport et loisirs', '⛺', '#d8f3dc', { condition: 'Très bon état', description: 'Montage en dix minutes.' }],
  visseuse: ['lucas', ['rue'], 'lend', 'Visseuse sans fil', 'Outils et bricolage', '🔩', '#e2e2e2', { condition: 'Bon état', description: 'Deux batteries.' }],
  maths: ['lucas', ['rue'], 'service', 'Aide aux devoirs (maths, collège)', 'Services et coups de main', '📐', '#e0d7f7', { description: 'Le mercredi après-midi.' }],
  dune: ['lucas', ['lecture'], 'lend', 'Dune, tome 1', 'Livres', '📙', '#f9dcc4', { author: 'Frank Herbert' }],
  console: ['lucas', ['rue'], 'sell', 'Console de jeux et deux manettes', 'Électronique', '🎮', '#d0d1ff', { condition: 'Bon état', price: 80 }],
  poussette: ['ines', ['rue', 'famille'], 'give', 'Poussette pliante', 'Enfants et jeux', '👶', '#ffe5ec', { condition: 'Bon état' }],
  couture: ['ines', ['rue'], 'lend', 'Machine à coudre', 'Maison et cuisine', '🧵', '#f1c0e8', { condition: 'Très bon état', description: 'Je peux montrer comment enfiler la canette.' }],
  manteau: ['ines', ['rue'], 'give', "Manteau d'hiver 8 ans", 'Vêtements', '🧥', '#cdeac0', { condition: 'Bon état' }],
  catan: ['ines', ['rue', 'famille'], 'lend', 'Jeu de société : Catan', 'Enfants et jeux', '🎲', '#fde2e4', { condition: 'Bon état' }],
  tondeuse: ['karim', ['rue', 'jardin'], 'lend', 'Tondeuse électrique', 'Jardin', '🌱', '#b7e4c7', { condition: 'Bon état', description: 'Rallonge de 20 mètres fournie.' }],
  remorque: ['karim', ['rue'], 'lend', 'Remorque de voiture', 'Outils et bricolage', '🚚', '#dee2ff', { condition: 'Bon état', description: 'Attelage standard, 500 kg.' }],
  tables: ['karim', ['rue'], 'lend', 'Deux tables et quatre bancs', 'Maison et cuisine', '🍽️', '#faedcd', { description: 'Parfait pour la fête des voisins.' }],
  broyeur: ['karim', ['jardin'], 'lend', 'Broyeur de végétaux', 'Jardin', '🍂', '#e9c46a', { condition: 'Bon état' }],
  graines: ['sofia', ['rue', 'jardin'], 'give', 'Graines de tomates anciennes', 'Jardin', '🍅', '#ffccd5', { description: 'Cœur de bœuf et noire de Crimée.' }],
  guitare: ['sofia', ['rue'], 'lend', 'Guitare classique', 'Sport et loisirs', '🎸', '#ffddd2', { condition: 'Très bon état' }],
  plomberie: ['sofia', ['rue'], 'service', 'Petits travaux de plomberie', 'Services et coups de main', '🔧', '#caf0f8', { description: 'Joints, robinets, siphons.' }],
};
// objet, emprunteur (ou nom libre), départ, retour prévu, état : pending | active | overdue | returning | returned | declined
export const loans = [
  { item: 'perceuse', to: 'karim', circle: 'rue', out: 20, due: 6, state: 'active', note: 'Avec le coffret de mèches' }, // en retard
  { item: 'raclette', to: 'ines', circle: 'rue', out: 3, due: -4, state: 'active' },
  { item: 'echelle', to: 'lucas', circle: 'rue', out: 8, due: 1, state: 'returning', by: 'lucas' }, // Camille doit confirmer
  { item: 'tondeuse', to: 'camille', circle: 'rue', out: 0, due: -7, state: 'pending' }, // Camille doit valider
  { item: 'tente', to: 'sofia', circle: 'rue', out: 5, due: -10, state: 'active' },
  { item: 'couture', to: 'camille', circle: 'rue', out: 30, due: 2, state: 'active' }, // Camille est en retard
  { item: 'visseuse', to: null, name: 'Monsieur Morel', circle: 'rue', out: 12, due: -3, state: 'active' }, // sans compte
  { item: 'guitare', to: 'lucas', circle: 'rue', out: 0, due: -30, state: 'pending' },
  { item: 'dune', to: 'camille', circle: 'lecture', out: 14, due: -7, state: 'active' },
  { item: 'broyeur', to: 'sofia', circle: 'jardin', out: 2, due: -2, state: 'active' },
  { item: 'poussette', to: 'karim', circle: 'rue', out: 0, state: 'pending', gift: 'given' }, // Karim doit valider le don
  { item: 'perceuse', to: 'lucas', circle: 'rue', out: 60, due: 50, state: 'returned', back: 52 },
  { item: 'perceuse', to: null, name: 'Mamie', circle: 'rue', out: 90, due: 80, state: 'returned', back: 85 },
  { item: 'etranger', to: 'ines', circle: 'lecture', out: 45, due: 20, state: 'returned', back: 18 },
  { item: 'remorque', to: 'camille', circle: 'rue', out: 40, due: 39, state: 'returned', back: 39 },
];
export const gone = [{ item: 'manteau', to: 'Sofia', toId: 'sofia', at: 9 }];
export const requests = [
  { item: 'velo', from: 'karim', circle: 'rue', at: 1, msg: "Bonjour, est-il encore disponible ? Ce serait pour mon neveu." },
  { item: 'prince', from: 'ines', circle: 'lecture', at: 0, msg: 'Je peux te l’emprunter pour les vacances ?' },
  { item: 'tables', from: 'camille', circle: 'rue', at: 4, msg: 'Pour un anniversaire samedi en huit ?', status: 'accepted', reply: 'Avec plaisir, passe vendredi après 18 h.' },
  { item: 'console', from: 'camille', circle: 'rue', at: 6, msg: '60 € ?', status: 'declined', reply: 'Désolé, je préfère attendre un peu.' },
  { item: 'graines', from: 'camille', circle: 'rue', at: 0, msg: 'Je veux bien un sachet de chaque !' },
];
