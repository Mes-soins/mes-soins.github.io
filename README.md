# Mes soins

Petite application web (PWA) pour suivre les médicaments et les rendez-vous médicaux. Français, arabe, anglais, italien et allemand.

- Prises du jour (1 à 3 fois par jour par médicament), avec le bouton « Je l'ai pris ✓ » et le statut pris / pas encore pris / en retard.
- Rappels 10 et 5 minutes avant chaque prise et chaque rendez-vous.
- Scan du nom du médicament avec l'appareil photo (lecture de texte avec Tesseract.js).
- Rendez-vous : médecin, spécialité, adresse (itinéraire), téléphone (appel direct), date et heure.
- Export vers le Calendrier de l'iPhone (alertes 10 et 5 minutes avant) pour des rappels fiables même téléphone verrouillé.
- Dossiers par médecin : coordonnées, rendez-vous de suivi, ordonnances et analyses scannées (photos gardées sur le téléphone), lecture des médicaments de l'ordonnance pour les ajouter avec leurs horaires.
- Sauvegarde / restauration dans un fichier (documents scannés inclus).

Toutes les données restent sur le téléphone (stockage local du navigateur). Rien n'est envoyé sur internet,
sauf le téléchargement du module de lecture de texte la première fois qu'on scanne une boîte.

## Installation sur iPhone

1. Ouvrir le lien de l'application dans **Safari**.
2. Toucher le bouton Partager, puis **« Sur l'écran d'accueil »**.
3. Ouvrir l'application depuis la nouvelle icône, aller dans **Réglages** et toucher **« Activer les notifications »**.
4. Toujours dans Réglages, toucher **« Ajouter les médicaments au Calendrier »** et **« Ajouter les rendez-vous au Calendrier »**.

## Limite des notifications

Une application web sur iPhone ne peut pas programmer seule une notification à l'avance : les rappels de l'application
s'affichent quand elle est ouverte. Le Calendrier de l'iPhone, lui, sonne toujours. C'est pourquoi les prises et les
rendez-vous peuvent y être ajoutés en un geste (à refaire après chaque changement).

## Technique

HTML, CSS et JavaScript sans dépendance ni étape de compilation. Publiée avec GitHub Pages depuis la branche `main`.
