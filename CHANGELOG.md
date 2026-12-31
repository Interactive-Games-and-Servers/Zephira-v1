# Changelog — Zephira Launcher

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
