# Changelog — Zephira Launcher

## [1.0.23] - 2026-12-31
### Retiré
- Suppression du système de déplacement des fichiers du jeu : retour à l'emplacement par défaut dans `AppData/.zephira/zephira`.

## [1.0.22] - 2026-12-31
### Corrigé
- Barre de progression du modpack dans la sidebar : suppression de la hauteur fixe (`40px` → `height: auto; min-height: 40px`) et ajustement du texte (`13px`) pour qu'elle ne dépasse plus de la carte lorsque le texte passe sur deux lignes.

## [1.0.21] - 2026-12-31
### Ajouté
- **Déplacement réel des fichiers du jeu** vers une autre partition ou un dossier personnalisé, rangé proprement dans `ZephiraGames/zephira`.
- Nouvelle popup **« Espace disque faible »** avec barres d'espace libre par partition et bouton **« Déplacer et lancer »**.
- **Barre de progression en temps réel** lors du déplacement (analyse, copie en streaming, vérification d'intégrité, mise à jour du hook, suppression de l'ancien dossier).
- Nouveau réglage **Paramètres → Jeu → Emplacement des fichiers du jeu** (changer de dossier / réinitialiser par défaut) avec déplacement automatique au prochain lancement.
- Hook complet d'`eml-lib` (`launcher.config.root` et `java.absolutePath` auto) sur le nouvel emplacement.

## [1.0.20] - 2026-12-31
### Corrigé
- Glisser-déposer des fichiers `.zip` dans **Paramètres → Packs** : utilisation de `webUtils.getPathForFile(file)` (obligatoire sur Electron 32+/45 où `file.path` n'est plus exposé).

## [1.0.19] - 2026-12-31
### Ajouté
- Extraction automatique du **logo** (`pack.png` / `logo.png` / `icon.png`) et du **nom** (`pack.mcmeta` / `shaders.properties`) directement depuis les fichiers `.zip` des packs de ressources et shaders, sans dépendance externe.

## [1.0.18] - 2026-12-31
### Ajouté
- **Navigation clavier et flèches** (`←` / `→` / `Échap`) dans le lecteur intégré des captures d'écran.
- Boutons **Copier l'image** et **Supprimer** (avec confirmation) directement dans le lecteur intégré.
- Nouvel onglet **Paramètres → Packs** : mini-listes des **packs de ressources** et **shaders** avec ajout de `.zip` par **glisser-déposer** et suppression.
- **Historique de la dernière session** ajouté à l'affichage du temps de jeu (*ex. « Dernière session : 42 min »*).
- Traduction complète **FR / EN** (`public/locales/fr.json` & `en.json`) pour Captures, Packs, Profils de performances, Temps de jeu et Diagnostic de crash.

## [1.0.17] - 2026-12-31
### Retiré
- Suppression des filtres de tri, tags de catégorie et badge « Nouveau » sur les actualités.

## [1.0.16] - 2026-12-31
### Retiré
- Suppression du bouton « Vérifier la connexion » et du handler associé.

## [1.0.15] - 2026-12-31
### Ajouté
- **Lecteur de captures intégré** au thème *Cristal et ciel de Zephira* : clic simple pour afficher la capture en plein format avec flèche de retour en haut à gauche, double-clic pour ouvrir le fichier avec l'application par défaut du système.

## [1.0.14] - 2026-12-31
### Ajouté
- Mini-galerie des **captures d'écran** récentes dans **Paramètres → Captures** avec ouverture directe du fichier ou du dossier.
- **Profils de performances en 1 clic** (**Léger / Équilibré / Ultra**) ajustant automatiquement la RAM et des arguments JVM optimisés (**G1GC / Aikar**).
- Vérification de l'**espace disque libre sur toutes les partitions** avant le téléchargement/lancement du jeu avec avertissement clair si `< 2,5 Go`.
- Bouton **« Vérifier la connexion »** affichant la latence **AdminTool** et **Serveur** en `ms` sans exposer l'IP.
- **Temps de jeu** (session en cours + total cumulé localement) affiché dans la carte du profil.
- **Actualités enrichies** avec filtres par catégorie (**Toutes / Mises à jour / Events / Maintenances**) et badge **Nouveau** pour les articles non lus.
- **Notification système native** lorsque le téléchargement du modpack est terminé (si la fenêtre est en arrière-plan).
- **Diagnostic automatique des crashs** (`OutOfMemoryError`, RAM trop élevée, Java incompatible, erreur pilote GPU/OpenGL, conflit de mod) avec conseil actionnable dans la popup.

## [1.0.13] - 2026-12-31
### Modifié
- Suppression du bouton temporaire de test des rapports de crash (le signalement automatique lors d'un vrai crash reste actif).
- CircleCI réutilise désormais la version de Node.js préinstallée sur les runners Windows et macOS si elle est `>= 22.12.0` (builds plus rapides).

## [1.0.12] - 2026-12-31
### Ajouté
- Job CircleCI `check-build` (`resource_class: small`) qui bloque les builds Windows/Linux/macOS si la compilation TypeScript/Vite échoue.
- Auto-remplacement atomique de l'AppImage sous Linux lors d'une mise à jour (avec fallback propre si `APPIMAGE` n'est pas modifiable).
- Progression détaillée pendant le téléchargement du modpack / Java (Mo téléchargés / total, vitesse en temps réel et temps restant estimé).
- Traductions i18n (`fr.json` / `en.json`) pour la modale du changelog.
- *[Temporaire]* Bouton de test **« Tester Crash Report (temp) »** dans les paramètres pour valider la réception des rapports de crash côté AdminTool.

### Modifié
- Suppression de la configuration serveur codée en dur (`AUTO_START_SERVER` sur le port `25566`) : le ping utilise uniquement l'IP/port de l'AdminTool avec détection automatique de la version de protocole (`pvn: -1`).

## [1.0.11] - 2026-12-31
### Ajouté
- Marqueur persistant (`show-changelog-after-update.flag`) écrit automatiquement lors de l'installation d'une mise à jour afin d'afficher le changelog (`CHANGELOG.md`) **une seule fois** au lancement suivant (même si l'ancienne version ne suivait pas encore `lastSeenVersion`).

## [1.0.10] - 2026-12-31
### Modifié
- Refonte complète de l'écran de mise à jour (`#view-update`) : carte centrée au thème *Cristal et ciel de Zephira*, icône animée, barre de progression corrigée sans débordement, affichage de la taille téléchargée / vitesse en temps réel, animation indéterminée pendant l'installation et encadré propre pour le message de commit.

## [1.0.9] - 2026-12-31
### Corrigé
- Rapports de crash (`CrashReport` `eml-lib`) : initialisation unique dès le démarrage des handlers IPC, conservation du rapport en cas d'échec d'envoi, logs détaillés et retour utilisateur clair (toast succès/erreur) lors de l'envoi automatique ou manuel.

## [1.0.8] - 2026-12-31
### Ajouté
- Vérification d'intégrité **SHA-256** automatique lors du téléchargement d'une mise à jour (fichier `sha256sums.txt` généré par CircleCI).
- Indicateur de version cliquable dans les paramètres affichant ce changelog (`CHANGELOG.md`).
- Popup automatique **« Quoi de neuf ? »** affichée après une mise à jour du launcher.
- Configuration Linux `desktopName` + `linux.syncDesktopName: true` pour une meilleure association fenêtre/icône sous GNOME et KDE.

### Modifié
- Suppression du sélecteur de serveur Admintool : le launcher reste désormais sur **Zephira** avec l'indicateur en ligne / hors ligne.
- Migration de `vite.config.ts` vers `vite.config.mts` et ajout du code-splitting Vite/Rolldown pour alléger le bundle renderer.

## [1.0.7] - 2026-12-31
### Corrigé
- Suppression des attributs étendus macOS (`xattr` / fichiers `._*` AppleDouble) lors de la collecte des artefacts `.dmg` dans CircleCI.
- Vérification de taille minimale des installateurs avant publication sur GitHub Releases.

## [1.0.6] - 2026-12-31
### Ajouté
- Auto-updater branché sur les artefacts natifs CircleCI avec fallback vers la pré-release GitHub `continuous`.

### Corrigé
- Ajout du champ `homepage` dans `package.json` requis par `electron-builder` pour la génération des paquets `.deb`.

## [1.0.5] - 2026-12-30
### Ajouté
- Migration complète de la compilation et de la distribution vers CircleCI (Windows, Linux, macOS).
