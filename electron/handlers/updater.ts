import { app, ipcMain, BrowserWindow } from 'electron'
import { exec } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import logger from 'electron-log/main'

const GH_OWNER = 'Interactive-Games-and-Servers'
const GH_REPO = 'Zephira-v1'
const GH_API_COMMIT = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/commits/main`
const CIRCLECI_API = 'https://circleci.com/api/v2'
const CIRCLECI_PROJECT_SLUG = `gh/${GH_OWNER}/${GH_REPO}`
const CONTINUOUS_TAG = 'continuous'
const COMMIT_ASSET = 'commit-sha.txt'
const CHECKSUMS_ASSET = 'sha256sums.txt'

interface CircleCIPipelineItem {
  id: string
  vcs?: { revision?: string }
}

interface CircleCIWorkflowItem {
  id: string
  name: string
  status: string
}

interface CircleCIJobItem {
  id: string
  name: string
  status: string
  job_number?: number
}

interface CircleCIArtifactItem {
  path: string
  url: string
}

interface ResolvedArtifact {
  source: 'circleci' | 'github-continuous'
  url: string
  fileName: string
}

function getCircleCIJobName(): string {
  if (process.platform === 'win32') return 'build-windows'
  if (process.platform === 'darwin') return 'build-macos'
  return 'build-linux'
}

function matchesCurrentPlatformArtifact(artifactPath: string): boolean {
  const lower = artifactPath.toLowerCase()
  if (process.platform === 'win32') {
    return lower.endsWith('.exe')
  }
  if (process.platform === 'darwin') {
    if (!lower.endsWith('.dmg')) return false
    return process.arch === 'arm64' ? lower.includes('arm64') : !lower.includes('arm64')
  }
  if (!lower.endsWith('.appimage')) return false
  return process.arch === 'arm64' ? lower.includes('arm64') : !lower.includes('arm64')
}

/** Stable installer asset per platform, as published by the continuous release (fallback). */
function getStableAssetName(): string {
  if (process.platform === 'win32') return 'ZephiraLauncher-Setup-win-x64.exe'
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'ZephiraLauncher-mac-arm64.dmg' : 'ZephiraLauncher-mac-x64.dmg'
  }
  return 'ZephiraLauncher-linux-x86_64.AppImage'
}

export type UpdaterMode = 'dev' | 'prod'

export interface UpdaterCheckResult {
  updateAvailable: boolean
  current: string
  latest: string | null
  mode: UpdaterMode
  reason?: string
  commitMessage?: string | null
}

export interface UpdaterInfo extends UpdaterCheckResult {
  version: string
}

export interface UpdaterProgress {
  transferred: number
  total: number
  percent: number
  speed: number
  mode: UpdaterMode
}

let pendingUpdate: { latest: string; installerPath?: string } | null = null

const API_TIMEOUT_MS = 20_000
const DOWNLOAD_STALL_TIMEOUT_MS = 45_000

async function fetchWithTimeout(url: string, ms: number, init?: RequestInit): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

// ---------- Helpers ----------

function findProjectRoot(): string | null {
  const candidates = [process.cwd(), app.getAppPath(), path.resolve(__dirname, '..'), path.resolve(__dirname, '../..')]
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, '.git')) && fs.existsSync(path.join(c, 'package.json'))) return c
    } catch {
      // ignore
    }
  }
  return null
}

function execAsync(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(command, { cwd, maxBuffer: 1024 * 1024 * 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message))
      else resolve(stdout || stderr)
    })
  })
}

/** Commit SHA baked into the build (dist/commit-sha.txt via public/). */
function getBakedSha(): string | null {
  const candidates = [
    path.join(__dirname, '../dist/commit-sha.txt'),
    path.join(app.getAppPath(), 'dist/commit-sha.txt'),
    path.join(process.cwd(), 'public/commit-sha.txt'),
    path.join(process.cwd(), 'dist/commit-sha.txt')
  ]
  for (const f of candidates) {
    try {
      if (fs.existsSync(f)) {
        const sha = fs.readFileSync(f, 'utf-8').trim()
        if (/^[0-9a-f]{40}$/i.test(sha)) return sha
      }
    } catch {
      // ignore
    }
  }
  return null
}

async function getGitHeadSha(projectRoot: string): Promise<string | null> {
  try {
    return (await execAsync('git rev-parse HEAD', projectRoot)).trim() || null
  } catch {
    return null
  }
}

function getLastCommitPath(): string {
  return path.join(app.getPath('userData'), 'last-commit.txt')
}

function getPendingChangelogFlagPath(): string {
  return path.join(app.getPath('userData'), 'show-changelog-after-update.flag')
}

async function markChangelogPending(): Promise<void> {
  try {
    const flagPath = getPendingChangelogFlagPath()
    await fs.promises.mkdir(path.dirname(flagPath), { recursive: true })
    await fs.promises.writeFile(flagPath, new Date().toISOString(), 'utf-8')
  } catch (err) {
    logger.warn('[updater] Unable to write pending changelog flag:', err)
  }
}

async function consumePendingChangelogFlag(): Promise<boolean> {
  const flagPath = getPendingChangelogFlagPath()
  try {
    if (!fs.existsSync(flagPath)) return false
    await fs.promises.unlink(flagPath)
    return true
  } catch (err) {
    logger.warn('[updater] Unable to consume pending changelog flag:', err)
    return false
  }
}

async function readLastCommit(): Promise<string | null> {
  try {
    const sha = (await fs.promises.readFile(getLastCommitPath(), 'utf-8')).trim()
    return /^[0-9a-f]{40}$/i.test(sha) ? sha : null
  } catch {
    return null
  }
}

async function writeLastCommit(sha: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(getLastCommitPath()), { recursive: true })
  await fs.promises.writeFile(getLastCommitPath(), sha, 'utf-8')
}

/** Current commit of the running launcher (baked > git HEAD > last applied). */
async function getCurrentSha(projectRoot: string | null): Promise<string> {
  return getBakedSha() ?? (projectRoot ? await getGitHeadSha(projectRoot) : null) ?? (await readLastCommit()) ?? 'unknown'
}

/** Latest commit SHA of main on GitHub. Null when offline / rate-limited. */
async function getCommitMessage(sha: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout('https://api.github.com/repos/' + GH_OWNER + '/' + GH_REPO + '/commits/' + sha, API_TIMEOUT_MS, {
      headers: { 'User-Agent': 'Zephira-Games-Launcher', Accept: 'application/vnd.github.v3+json' }
    })
    if (!res.ok) return null
    const data = (await res.json()) as { commit?: { message?: string } }
    const msg = data.commit?.message?.trim()
    if (!msg) return null
    return msg.split('\n')[0].trim()
  } catch {
    return null
  }
}

async function getLatestSha(): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(GH_API_COMMIT, API_TIMEOUT_MS, {
      headers: { 'User-Agent': 'Zephira-Games-Launcher', Accept: 'application/vnd.github.v3+json' }
    })
    if (!res.ok) {
      logger.warn(`GitHub API returned HTTP ${res.status} for latest commit`)
      return null
    }
    const data = (await res.json()) as { sha?: string }
    return data.sha ?? null
  } catch (err) {
    logger.warn('Cannot reach GitHub API:', err)
    return null
  }
}

/** Resolves the CircleCI native build artifact URL for a specific main commit SHA. */
async function getCircleCIArtifactForCommit(commitSha: string): Promise<ResolvedArtifact | null> {
  try {
    const headers = { Accept: 'application/json', 'User-Agent': 'Zephira-Games-Launcher' }
    const pipelinesRes = await fetchWithTimeout(
      `${CIRCLECI_API}/project/${CIRCLECI_PROJECT_SLUG}/pipeline?branch=main`,
      API_TIMEOUT_MS,
      { headers }
    )
    if (!pipelinesRes.ok) {
      logger.warn(`[updater] CircleCI pipelines API returned HTTP ${pipelinesRes.status}`)
      return null
    }
    const pipelinesData = (await pipelinesRes.json()) as { items?: CircleCIPipelineItem[] }
    const pipeline = (pipelinesData.items ?? []).find(
      (p) => p.vcs?.revision?.toLowerCase() === commitSha.toLowerCase()
    )
    if (!pipeline) return null

    const wfRes = await fetchWithTimeout(`${CIRCLECI_API}/pipeline/${pipeline.id}/workflow`, API_TIMEOUT_MS, { headers })
    if (!wfRes.ok) {
      logger.warn(`[updater] CircleCI workflow API returned HTTP ${wfRes.status}`)
      return null
    }
    const wfData = (await wfRes.json()) as { items?: CircleCIWorkflowItem[] }
    const workflow = (wfData.items ?? []).find((w) => w.name === 'build-branches') ?? wfData.items?.[0]
    if (!workflow) return null

    const jobsRes = await fetchWithTimeout(`${CIRCLECI_API}/workflow/${workflow.id}/job`, API_TIMEOUT_MS, { headers })
    if (!jobsRes.ok) {
      logger.warn(`[updater] CircleCI jobs API returned HTTP ${jobsRes.status}`)
      return null
    }
    const jobsData = (await jobsRes.json()) as { items?: CircleCIJobItem[] }
    const targetJobName = getCircleCIJobName()
    const job = (jobsData.items ?? []).find(
      (j) => j.name === targetJobName && j.status === 'success' && typeof j.job_number === 'number'
    )
    if (!job || typeof job.job_number !== 'number') return null

    const artRes = await fetchWithTimeout(
      `${CIRCLECI_API}/project/${CIRCLECI_PROJECT_SLUG}/${job.job_number}/artifacts`,
      API_TIMEOUT_MS,
      { headers }
    )
    if (!artRes.ok) {
      logger.warn(`[updater] CircleCI artifacts API returned HTTP ${artRes.status}`)
      return null
    }
    const artData = (await artRes.json()) as { items?: CircleCIArtifactItem[] }
    const match = (artData.items ?? []).find((a) => matchesCurrentPlatformArtifact(a.path))
    if (!match) return null

    return {
      source: 'circleci',
      url: match.url,
      fileName: path.basename(match.path)
    }
  } catch (err) {
    logger.warn('[updater] Cannot resolve CircleCI artifact:', err)
    return null
  }
}

/** SHA the CI embedded in the continuous installer (fallback). Null when not published yet. */
async function getContinuousSha(): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `https://github.com/${GH_OWNER}/${GH_REPO}/releases/download/${CONTINUOUS_TAG}/${COMMIT_ASSET}`,
      API_TIMEOUT_MS
    )
    if (!res.ok) return null
    const sha = (await res.text()).trim()
    return /^[0-9a-f]{40}$/i.test(sha) ? sha : null
  } catch {
    return null
  }
}

/** Fetches the expected SHA-256 hex digest for the current platform from continuous sha256sums.txt. */
async function getExpectedSha256(commitSha: string): Promise<string | null> {
  try {
    const continuousSha = await getContinuousSha()
    if (!continuousSha || continuousSha.toLowerCase() !== commitSha.toLowerCase()) {
      return null
    }
    const res = await fetchWithTimeout(
      `https://github.com/${GH_OWNER}/${GH_REPO}/releases/download/${CONTINUOUS_TAG}/${CHECKSUMS_ASSET}`,
      API_TIMEOUT_MS
    )
    if (!res.ok) return null
    const targetName = getStableAssetName()
    const text = await res.text()
    for (const line of text.split(/\r?\n/)) {
      const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
      if (match && match[2].trim() === targetName) {
        return match[1].toLowerCase()
      }
    }
    return null
  } catch {
    return null
  }
}

async function resolveInstallerArtifact(commitSha: string): Promise<ResolvedArtifact | null> {
  const fromCircleCI = await getCircleCIArtifactForCommit(commitSha)
  if (fromCircleCI) return fromCircleCI

  const continuousSha = await getContinuousSha()
  if (continuousSha && continuousSha === commitSha) {
    const assetName = getStableAssetName()
    return {
      source: 'github-continuous',
      url: `https://github.com/${GH_OWNER}/${GH_REPO}/releases/download/${CONTINUOUS_TAG}/${assetName}`,
      fileName: assetName
    }
  }

  return null
}

function sendProgress(mainWindow: BrowserWindow, mode: UpdaterMode, transferred: number, total: number, speed: number) {
  if (mainWindow.isDestroyed()) return
  const percent = total > 0 ? Math.min(100, (transferred / total) * 100) : 0
  const payload: UpdaterProgress = { transferred, total, percent, speed, mode }
  mainWindow.webContents.send('updater:progress', payload)
}

// ---------- Registration ----------

export function registerUpdaterHandlers(mainWindow: BrowserWindow) {
  const projectRoot = findProjectRoot()
  const mode: UpdaterMode = !app.isPackaged && projectRoot ? 'dev' : 'prod'

  ipcMain.handle('updater:get-info', async (): Promise<UpdaterInfo> => {
    const current = await getCurrentSha(projectRoot)
    return { updateAvailable: false, current, latest: null, mode, version: app.getVersion() }
  })

  ipcMain.handle('updater:consume-changelog-flag', async (): Promise<boolean> => {
    return consumePendingChangelogFlag()
  })

  ipcMain.handle('updater:check', async (): Promise<UpdaterCheckResult> => {
    const current = await getCurrentSha(projectRoot)
    const latest = await getLatestSha()

    if (!latest) {
      return { updateAvailable: false, current, latest: null, mode, reason: 'offline' }
    }
    if (latest === current) {
      pendingUpdate = null
      return { updateAvailable: false, current, latest, mode }
    }

    // Anti-loop guard: this commit was already downloaded+installed, but the
    // running binary still reports an older SHA (e.g. installed elsewhere).
    // Don't re-download in a loop; tell the UI instead.
    const applied = await readLastCommit()
    if (applied === latest) {
      logger.warn(`Update ${latest.slice(0, 7)} was already installed, but this binary is still ${current.slice(0, 7)}. Skipping re-download.`)
      pendingUpdate = null
      return { updateAvailable: false, current, latest, mode, reason: 'install-pending' }
    }

    if (mode === 'prod') {
      // Only offer the update when CircleCI (or continuous release fallback) has built this commit.
      const artifact = await resolveInstallerArtifact(latest)
      if (!artifact) {
        return { updateAvailable: false, current, latest, mode, reason: 'build-pending' }
      }
    }

    const commitMessage = await getCommitMessage(latest)
    pendingUpdate = { latest }
    return { updateAvailable: true, current, latest, mode, commitMessage }
  })

  ipcMain.handle('updater:download', async (): Promise<string | null> => {
    const current = await getCurrentSha(projectRoot)
    const latest = pendingUpdate?.latest ?? (await getLatestSha())
    if (!latest || latest === current) return null

    if (mode === 'dev' && projectRoot) {
      const steps = ['git pull', 'npm install', 'npm run build'] as const
      for (let i = 0; i < steps.length; i++) {
        sendProgress(mainWindow, mode, i, steps.length, 0)
        logger.log(`[updater] ${steps[i]}...`)
        await execAsync(steps[i], projectRoot)
      }
      sendProgress(mainWindow, mode, steps.length, steps.length, 0)
      await writeLastCommit(latest)
      pendingUpdate = { latest }
      if (!mainWindow.isDestroyed()) mainWindow.webContents.send('updater:download_end', { mode })
      return null
    }

    // Production: download the CircleCI-built installer (or GitHub continuous fallback) for this exact commit.
    const artifact = await resolveInstallerArtifact(latest)
    if (!artifact) {
      throw new Error('Installer not built yet for the latest commit, try again later')
    }
    const dest = path.join(app.getPath('temp'), artifact.fileName)
    logger.log(`[updater] downloading ${artifact.fileName} from ${artifact.source}...`)

    const headCtrl = new AbortController()
    const headTimer = setTimeout(() => headCtrl.abort(), API_TIMEOUT_MS)
    let res: Response
    try {
      res = await fetch(artifact.url, { signal: headCtrl.signal, cache: 'no-store' })
    } finally {
      clearTimeout(headTimer)
    }
    if (!res.ok) throw new Error(`Installer download failed: HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length') || 0)
    logger.log(`[updater] installer size: ${(total / 1024 / 1024).toFixed(1)} MB`)

    const file = fs.createWriteStream(dest)
    const hash = crypto.createHash('sha256')
    const reader = res.body!.getReader()
    let transferred = 0
    let lastTime = Date.now()
    let lastTransferred = 0
    let lastActivity = Date.now()

    try {
      while (true) {
        if (Date.now() - lastActivity > DOWNLOAD_STALL_TIMEOUT_MS) {
          throw new Error('Download stalled (no data for 45s), check your connection')
        }
        const { done, value } = await reader.read()
        lastActivity = Date.now()
        if (done) break
        const chunk = Buffer.from(value)
        hash.update(chunk)
        file.write(chunk)
        transferred += chunk.length
        const now = Date.now()
        const dt = (now - lastTime) / 1000
        let speed = 0
        if (dt >= 0.25) {
          speed = (transferred - lastTransferred) / dt
          lastTime = now
          lastTransferred = transferred
        }
        sendProgress(mainWindow, mode, transferred, total || transferred, speed)
      }
    } catch (err) {
      try {
        file.close()
      } catch {
        // ignore
      }
      throw err
    }

    file.end()
    await new Promise<void>((resolve, reject) => {
      file.on('finish', () => resolve())
      file.on('error', (e) => reject(e))
    })

    if (transferred === 0) throw new Error('Downloaded installer is empty')

    const actualSha256 = hash.digest('hex').toLowerCase()
    const expectedSha256 = await getExpectedSha256(latest)
    if (expectedSha256) {
      if (actualSha256 !== expectedSha256) {
        await fs.promises.unlink(dest).catch(() => {})
        throw new Error(`SHA-256 verification failed for ${artifact.fileName} (expected ${expectedSha256.slice(0, 12)}, got ${actualSha256.slice(0, 12)})`)
      }
      logger.log(`[updater] SHA-256 verified: ${actualSha256.slice(0, 12)}`)
    } else {
      logger.warn(`[updater] SHA-256 checksum unavailable for ${latest.slice(0, 7)}, continuing without verification (file sha256: ${actualSha256.slice(0, 12)})`)
    }

    logger.log(`[updater] downloaded ${(transferred / 1024 / 1024).toFixed(1)} MB -> ${dest}`)
    pendingUpdate = { latest, installerPath: dest }
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('updater:download_end', { mode })
    return dest
  })

  ipcMain.handle('updater:install', async (_event, installerPath?: string): Promise<void> => {
    if (mode === 'dev') {
      const latest = pendingUpdate?.latest
      if (latest) await writeLastCommit(latest)
      await markChangelogPending()
      setTimeout(() => {
        try {
          app.relaunch({ execPath: process.execPath, args: process.argv.slice(1) })
        } catch {
          app.relaunch()
        }
        app.quit()
      }, 400)
      return
    }

    const target = installerPath || pendingUpdate?.installerPath
    if (!target || !fs.existsSync(target)) throw new Error(`Installer not found: ${target ?? '(none)'}`)
    if (pendingUpdate?.latest) await writeLastCommit(pendingUpdate.latest)
    await markChangelogPending()

    if (process.platform === 'darwin') {
      // A .dmg cannot install itself: open it and let the user drag the app to /Applications.
      const child = spawn('open', [target], { detached: true, stdio: 'ignore' })
      child.unref()
      setTimeout(() => app.quit(), 500)
      return
    }

    if (process.platform === 'linux') {
      await fs.promises.chmod(target, 0o755)
      const currentAppImage = process.env.APPIMAGE
      let launchPath = target

      if (currentAppImage && currentAppImage.toLowerCase().endsWith('.appimage') && fs.existsSync(currentAppImage)) {
        const tmpReplace = `${currentAppImage}.new-${process.pid}`
        try {
          await fs.promises.copyFile(target, tmpReplace)
          await fs.promises.chmod(tmpReplace, 0o755)
          await fs.promises.rename(tmpReplace, currentAppImage)
          await fs.promises.unlink(target).catch(() => {})
          launchPath = currentAppImage
          logger.log(`[updater] Replaced AppImage in place: ${currentAppImage}`)
        } catch (err) {
          await fs.promises.unlink(tmpReplace).catch(() => {})
          logger.warn(`[updater] Could not replace AppImage in place, launching downloaded file instead:`, err)
        }
      }

      const child = spawn(launchPath, [], { detached: true, stdio: 'ignore' })
      child.unref()
      setTimeout(() => app.quit(), 500)
      return
    }

    const child = spawn(target, [], { detached: true, stdio: 'ignore' })
    child.unref()
    setTimeout(() => app.quit(), 500)
  })
}
