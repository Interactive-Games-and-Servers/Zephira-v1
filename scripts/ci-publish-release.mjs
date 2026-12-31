// Publie une GitHub Release complète à partir des artefacts produits par CircleCI
// pour les trois plateformes natives (Windows, Linux, macOS).
//
// Modes :
//   - Par défaut (tags v*) : crée/met à jour la release versionnée CIRCLE_TAG avec les
//     noms de fichiers d'origine (.exe, .AppImage, .deb, .dmg, .zip, .blockmap, latest*.yml).
//   - --continuous (push sur main) : met à jour la pré-release "continuous" avec les
//     noms fixes attendus par electron/handlers/updater.ts + commit-sha.txt.
//
// Variables d'environnement :
//   - GH_TOKEN     : (obligatoire) Personal Access Token GitHub avec accès écriture sur les Releases
//   - CIRCLE_TAG   : (obligatoire hors --continuous) tag de version déclencheur (ex: v1.0.5)
//   - CIRCLE_SHA1  : (utilisé en --continuous) SHA du commit compilé (fallback: git rev-parse HEAD)
//
// Options :
//   - --continuous : publie vers la pré-release "continuous"
//   - --dry-run    : vérifie les artefacts et les notes de version sans appeler l'API GitHub

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'))

const OWNER = pkg.build?.publish?.owner || 'Interactive-Games-and-Servers'
const REPO = pkg.build?.publish?.repo || 'Zephira-v1'
const API = `https://api.github.com/repos/${OWNER}/${REPO}`
const UPLOADS = `https://uploads.github.com/repos/${OWNER}/${REPO}`

const dryRun = process.argv.includes('--dry-run')
const isContinuous = process.argv.includes('--continuous')
const tag = isContinuous ? 'continuous' : (process.env.CIRCLE_TAG || '').trim()
const token = (process.env.GH_TOKEN || '').trim()

if (!isContinuous) {
  if (!tag) {
    console.error('ERREUR : CIRCLE_TAG est manquant. Ce script doit être exécuté sur un tag v* (ou avec --continuous).')
    process.exit(1)
  }
  if (!/^v/.test(tag)) {
    console.error(`ERREUR : tag invalide (${tag}). Un tag de version commençant par "v" est requis.`)
    process.exit(1)
  }
}

if (!dryRun && !token) {
  console.error("ERREUR : GH_TOKEN est manquant dans les variables d'environnement CircleCI.")
  process.exit(1)
}

const ARTIFACTS_ROOT = join(ROOT, 'artifacts')
const MIN_INSTALLER_BYTES = 1024 * 1024 // 1 MB — bloque tout binaire tronqué / métadonnée AppleDouble
const INSTALLER_EXTS = ['.exe', '.msi', '.dmg', '.zip', '.appimage', '.deb']

function assertInstallerSizes(assets) {
  const invalid = []
  for (const a of assets) {
    if (a.buffer) continue
    const lower = a.name.toLowerCase()
    if (!INSTALLER_EXTS.some((ext) => lower.endsWith(ext))) continue
    const size = statSync(a.path).size
    if (size < MIN_INSTALLER_BYTES) {
      invalid.push(`${a.name} (${size} octets)`)
    }
  }
  if (invalid.length > 0) {
    console.error('ERREUR : installateur(s) anormalement petit(s) / corrompu(s), publication annulée :')
    for (const item of invalid) console.error(`  - ${item}`)
    process.exit(1)
  }
}

function listPlatformFiles(subdir) {
  const dir = join(ARTIFACTS_ROOT, subdir)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => !name.startsWith('._'))
    .map((name) => ({ name, path: join(dir, name) }))
    .filter((entry) => statSync(entry.path).isFile())
    .sort((a, b) => a.name.localeCompare(b.name))
}

function getCommitSha() {
  const envSha = (process.env.CIRCLE_SHA1 || '').trim()
  if (envSha) return envSha
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf-8' }).trim()
}

function collectVersionedAssets() {
  const windowsFiles = listPlatformFiles('windows')
  const linuxFiles = listPlatformFiles('linux')
  const macosFiles = listPlatformFiles('macos')

  const checks = [
    { label: 'Windows (.exe)', ok: windowsFiles.some((f) => f.name.toLowerCase().endsWith('.exe')) },
    { label: 'Linux (.AppImage)', ok: linuxFiles.some((f) => f.name.toLowerCase().endsWith('.appimage')) },
    { label: 'Linux (.deb)', ok: linuxFiles.some((f) => f.name.toLowerCase().endsWith('.deb')) },
    { label: 'macOS (.dmg)', ok: macosFiles.some((f) => f.name.toLowerCase().endsWith('.dmg')) },
    { label: 'macOS (.zip)', ok: macosFiles.some((f) => f.name.toLowerCase().endsWith('.zip')) }
  ]

  const missing = checks.filter((c) => !c.ok)
  if (missing.length > 0) {
    console.error('ERREUR : artefacts incomplets, publication annulée :')
    for (const m of missing) console.error(`  - manquant : ${m.label}`)
    process.exit(1)
  }

  return [...windowsFiles, ...linuxFiles, ...macosFiles].map((f) => ({
    name: f.name,
    path: f.path
  }))
}

function collectContinuousAssets() {
  const windowsFiles = listPlatformFiles('windows')
  const linuxFiles = listPlatformFiles('linux')
  const macosFiles = listPlatformFiles('macos')

  const winExe = windowsFiles.find((f) => f.name.toLowerCase().endsWith('.exe'))
  const macArm64Dmg = macosFiles.find(
    (f) => f.name.toLowerCase().endsWith('.dmg') && f.name.toLowerCase().includes('arm64')
  )
  const macX64Dmg = macosFiles.find(
    (f) => f.name.toLowerCase().endsWith('.dmg') && !f.name.toLowerCase().includes('arm64')
  )
  const linuxAppImage = linuxFiles.find(
    (f) => f.name.toLowerCase().endsWith('.appimage') && !f.name.toLowerCase().includes('arm64')
  ) || linuxFiles.find((f) => f.name.toLowerCase().endsWith('.appimage'))

  const checks = [
    { label: 'Windows (ZephiraLauncher-Setup-win-x64.exe)', file: winExe },
    { label: 'macOS arm64 (ZephiraLauncher-mac-arm64.dmg)', file: macArm64Dmg },
    { label: 'macOS x64 (ZephiraLauncher-mac-x64.dmg)', file: macX64Dmg },
    { label: 'Linux (ZephiraLauncher-linux-x86_64.AppImage)', file: linuxAppImage }
  ]

  const missing = checks.filter((c) => !c.file)
  if (missing.length > 0) {
    console.error('ERREUR : artefacts incomplets pour la release continuous, publication annulée :')
    for (const m of missing) console.error(`  - manquant : ${m.label}`)
    process.exit(1)
  }

  const sha = getCommitSha()
  const installerAssets = [
    { name: 'ZephiraLauncher-Setup-win-x64.exe', path: winExe.path },
    { name: 'ZephiraLauncher-mac-arm64.dmg', path: macArm64Dmg.path },
    { name: 'ZephiraLauncher-mac-x64.dmg', path: macX64Dmg.path },
    { name: 'ZephiraLauncher-linux-x86_64.AppImage', path: linuxAppImage.path }
  ]
  const checksumLines = installerAssets.map((asset) => {
    const hash = createHash('sha256').update(readFileSync(asset.path)).digest('hex')
    return `${hash}  ${asset.name}`
  })
  return [
    ...installerAssets,
    { name: 'sha256sums.txt', buffer: Buffer.from(`${checksumLines.join('\n')}\n`, 'utf-8') },
    { name: 'commit-sha.txt', buffer: Buffer.from(`${sha}\n`, 'utf-8') }
  ]
}

function extractChangelogNotes(tagName) {
  const changelogPath = join(ROOT, 'CHANGELOG.md')
  if (!existsSync(changelogPath)) return null

  const version = tagName.replace(/^v/, '')
  const content = readFileSync(changelogPath, 'utf-8')
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingRegex = new RegExp(`^##\\s+\\[?v?${escaped}\\]?.*$`, 'm')
  const match = headingRegex.exec(content)
  if (!match) return null

  const rest = content.slice(match.index + match[0].length)
  const nextHeading = /^##\s+/m.exec(rest)
  const section = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim()
  return section || null
}

function extractTagMessage(tagName) {
  try {
    const message = execFileSync('git', ['tag', '-l', '--format=%(contents)', tagName], {
      cwd: ROOT,
      encoding: 'utf-8'
    }).trim()
    return message || null
  } catch {
    return null
  }
}

function resolveReleaseNotes(tagName) {
  if (isContinuous) {
    const sha = getCommitSha()
    return {
      body: `Build continu généré automatiquement par CircleCI depuis le commit \`${sha.slice(0, 12)}\`.`,
      generateReleaseNotes: false,
      source: `commit ${sha.slice(0, 12)}`
    }
  }
  const fromChangelog = extractChangelogNotes(tagName)
  if (fromChangelog) {
    return { body: fromChangelog, generateReleaseNotes: false, source: 'CHANGELOG.md' }
  }
  const fromTag = extractTagMessage(tagName)
  if (fromTag) {
    return { body: fromTag, generateReleaseNotes: false, source: `tag git ${tagName}` }
  }
  return { body: '', generateReleaseNotes: true, source: 'notes générées automatiquement par GitHub' }
}

async function ghFetch(url, init = {}) {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'zephira-circleci-release',
      ...(init.headers || {})
    }
  })
}

async function ensureRelease(tagName, notes) {
  const existing = await ghFetch(`${API}/releases/tags/${encodeURIComponent(tagName)}`)
  if (existing.ok) {
    const rel = await existing.json()
    console.log(`→ Release existante détectée pour ${tagName} (id: ${rel.id}), mise à jour...`)
    if (notes.body) {
      const patched = await ghFetch(`${API}/releases/${rel.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: notes.body,
          draft: false,
          prerelease: isContinuous ? true : rel.prerelease
        })
      })
      if (patched.ok) return patched.json()
    }
    return rel
  }

  if (existing.status !== 404) {
    throw new Error(`Impossible de vérifier la release ${tagName} : HTTP ${existing.status} ${await existing.text()}`)
  }

  const payload = {
    tag_name: tagName,
    name: isContinuous ? 'Continuous build' : `${pkg.productName || pkg.name} ${tagName}`,
    draft: false,
    prerelease: isContinuous ? true : /-(alpha|beta|rc)/i.test(tagName),
    generate_release_notes: notes.generateReleaseNotes
  }
  if (notes.body) payload.body = notes.body

  const created = await ghFetch(`${API}/releases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  if (!created.ok) {
    throw new Error(`Création de la release ${tagName} échouée : HTTP ${created.status} ${await created.text()}`)
  }
  const rel = await created.json()
  console.log(`✓ Release ${tagName} créée`)
  return rel
}

async function uploadAsset(release, asset) {
  const existing = (release.assets || []).find((a) => a.name === asset.name)
  if (existing) {
    const del = await ghFetch(`${API}/releases/assets/${existing.id}`, { method: 'DELETE' })
    if (!del.ok) {
      throw new Error(`Suppression de l'ancien asset ${asset.name} échouée : HTTP ${del.status}`)
    }
    release.assets = release.assets.filter((a) => a.id !== existing.id)
  }

  const data = asset.buffer ? asset.buffer : readFileSync(asset.path)
  const sizeMb = (data.length / 1024 / 1024).toFixed(1)
  console.log(`→ Envoi de ${asset.name} (${sizeMb} MB)...`)
  const res = await ghFetch(
    `${UPLOADS}/releases/${release.id}/assets?name=${encodeURIComponent(asset.name)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: data
    }
  )
  if (!res.ok) {
    throw new Error(`Envoi de ${asset.name} échoué : HTTP ${res.status} ${await res.text()}`)
  }
  console.log(`✓ ${asset.name} envoyé`)
}

async function main() {
  const assets = isContinuous ? collectContinuousAssets() : collectVersionedAssets()
  assertInstallerSizes(assets)
  const notes = resolveReleaseNotes(tag)

  console.log(`Publication de ${OWNER}/${REPO} — ${isContinuous ? 'continuous (pré-release)' : `tag ${tag}`}`)
  console.log(`Source des notes de version : ${notes.source}`)
  console.log(`Artefacts à publier (${assets.length}) :`)
  for (const a of assets) {
    const size = a.buffer ? a.buffer.length : statSync(a.path).size
    const sizeMb = (size / 1024 / 1024).toFixed(1)
    console.log(`  - ${a.name} (${sizeMb} MB)`)
  }

  if (dryRun) {
    console.log('✓ Mode dry-run réussi (aucun appel réseau effectué).')
    return
  }

  const release = await ensureRelease(tag, notes)
  for (const a of assets) {
    await uploadAsset(release, a)
  }

  console.log(`\n✓ Publication terminée : https://github.com/${OWNER}/${REPO}/releases/tag/${tag}`)
}

main().catch((err) => {
  console.error('Échec de la publication GitHub Release :', err.message || err)
  process.exit(1)
})
