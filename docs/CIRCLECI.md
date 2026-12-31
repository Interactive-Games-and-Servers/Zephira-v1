# Compilation et distribution via CircleCI

Le projet compile et distribue **Zephira Launcher** exclusivement via **CircleCI** (`.circleci/config.yml`), sans GitHub Actions.

## Architecture des pipelines

### Workflows
1. **`build-branches`** : déclenché à chaque push sur `main` ou `master` (ignore les tags).
   - Lance en parallèle : `build-linux`, `build-windows`, `build-macos`.
   - Conserve les binaires en **artefacts téléchargeables** dans CircleCI.
   - Exécute **`publish-continuous`** uniquement si les **3 compilations réussissent** : met à jour la pré-release GitHub **`continuous`** utilisée par `electron/handlers/updater.ts` (`ZephiraLauncher-Setup-win-x64.exe`, `ZephiraLauncher-mac-x64.dmg`, `ZephiraLauncher-mac-arm64.dmg`, `ZephiraLauncher-linux-x86_64.AppImage`, `commit-sha.txt`).
2. **`release`** : déclenché uniquement lors du push d'un tag `v*` (ex. `v1.0.6`).
   - Lance en parallèle : `build-linux`, `build-windows`, `build-macos`.
   - Exécute **`publish-release`** uniquement si les **3 compilations réussissent** (aucune release incomplète n'est publiée).
   - Publie la GitHub Release versionnée avec `scripts/ci-publish-release.mjs`.

### Environnements natifs & formats générés
| Job | Environnement CircleCI | Commande | Artefacts conservés |
| --- | --- | --- | --- |
| `build-linux` | Docker `cimg/node:22.14.0` (`medium`) | `npm run release:lin` | `.AppImage` (`x64`, `arm64`), `.deb` (`x64`), `latest-linux*.yml` |
| `build-windows` | `circleci/windows@5.0` (`win/default`, `medium`) + Node `22.14.0` | `npm run release:win` | `.exe` NSIS (`x64`), `.blockmap`, `latest.yml` |
| `build-macos` | macOS Xcode `16.4.0` (classe gratuite par défaut `m4pro.medium`) + Node `22.14.0` | `npm run release:mac` | `.dmg` (`x64`, `arm64`), `.zip` (`x64`, `arm64`), `.blockmap`, `latest-mac*.yml` |

> **Note Node.js** : `electron` (`^45.5.0`) exige `node >= 22.12.0` et `vite` (`^8.0.10`) exige `^20.19.0 || >= 22.12.0`. Les anciens workflows GitHub Actions utilisaient Node 20 ; CircleCI utilise Node `22.14.0`.

> **Note signature & notarisation macOS / Windows** :
> - Sans certificat Apple configuré, les builds macOS sont **non signés et non notarisés** (`CSC_IDENTITY_AUTO_DISCOVERY=false`, `SKIP_NOTARIZE=true`).
> - Sans certificat Windows configuré, les builds Windows sont **non signés**.
> - Le hook existant `build/afterSignHook.js` et `build/entitlements.mac.plist` sont préservés et s'activent automatiquement si les variables ci-dessous sont renseignées.

## Variables d'environnement CircleCI

À configurer dans **CircleCI → Project Settings → Environment Variables** (ne jamais commiter de token dans le dépôt) :

### Obligatoire (pour la publication des tags `v*`)
| Variable | Description |
| --- | --- |
| `GH_TOKEN` | Personal Access Token GitHub autorisant l'écriture sur les Releases (`repo` en classic, ou `Contents: Read and write` en fine-grained sur `Interactive-Games-and-Servers/Zephira-v1`). |

### Optionnelles — signature Windows
| Variable | Description |
| --- | --- |
| `WINDOWS_CODE_SIGN_PFX_BASE64` (ou `CSC_LINK`) | Certificat `.pfx` encodé en base64. |
| `WINDOWS_CODE_SIGN_PASSWORD` (ou `CSC_KEY_PASSWORD`) | Mot de passe du certificat Windows. |

### Optionnelles — signature & notarisation macOS
| Variable | Description |
| --- | --- |
| `MACOS_CERTIFICATE_BASE64` | Certificat Developer ID Application `.p12` encodé en base64. |
| `MACOS_CERTIFICATE_PASSWORD` | Mot de passe du fichier `.p12`. |
| `MACOS_KEYCHAIN_PASSWORD` | Mot de passe temporaire pour le trousseau CI (`build.keychain`). |
| `APPLE_ID` | Identifiant Apple (notarisation `notarytool`). |
| `APPLE_APP_SPECIFIC_PASSWORD` | Mot de passe spécifique d'application Apple. |
| `APPLE_TEAM_ID` | Team ID Apple. |

## Notes de version

Sur un tag `v*`, `scripts/ci-publish-release.mjs` résout les notes dans cet ordre :
1. Section correspondante dans `CHANGELOG.md` (si le fichier existe).
2. Message du tag git annoté (`git tag -a v1.0.6 -m "Notes..."`).
3. Génération automatique des notes par GitHub (`generate_release_notes: true`).

## Connecter le repository à CircleCI

1. Aller sur https://circleci.com/ et se connecter avec **GitHub** (plan **Free** — 30 000 crédits/mois).
2. Autoriser l'accès à l'organisation / dépôt `Interactive-Games-and-Servers/Zephira-v1`.
3. Dans **Projects**, trouver `Zephira-v1` et cliquer sur **Set Up Project**.
4. Sélectionner **Fastest** / **Use existing config** (le fichier `.circleci/config.yml` est déjà présent).
5. Ouvrir **Project Settings → Environment Variables** et ajouter `GH_TOKEN`.
6. Dans **Project Settings → Security**, vérifier que les secrets ne sont pas exposés aux forks si non souhaité.
7. Pousser sur `main` pour vérifier les 3 builds natifs et leurs artefacts.
8. Créer et pousser un tag pour tester une release complète :
   ```bash
   git tag -a v1.0.6 -m "Description de la version"
   git push origin v1.0.6
   ```

## Validation locale

- Syntaxe du script de publication : `node --check scripts/ci-publish-release.mjs`
- Vérification à blanc des garde-fous d'artefacts : `CIRCLE_TAG=v1.0.5 node scripts/ci-publish-release.mjs --dry-run`
- Validation complète avec la CLI CircleCI (si installée) : `circleci config validate .circleci/config.yml`

## Remarques sur l'offre gratuite (0 €)

- Les jobs Linux et Windows consomment peu de crédits ; le runner macOS (`m4pro.medium`, 200 crédits/min) consomme le plus vite le quota mensuel de 30 000 crédits.
- Le cache `npm` + `electron` + `electron-builder` est activé sur les 3 plateformes pour réduire la durée (et donc le coût en crédits) de chaque build.
- Pensez à éviter les pushs inutiles en rafale sur `main` si vous voulez préserver votre quota mensuel macOS.
