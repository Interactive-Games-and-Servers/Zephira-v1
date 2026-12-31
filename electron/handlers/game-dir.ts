import { app, BrowserWindow } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import logger from 'electron-log/main'

export interface MoveGameProgress {
  phase: 'scanning' | 'copying' | 'verifying' | 'cleaning' | 'done'
  copiedBytes: number
  totalBytes: number
  copiedFiles: number
  totalFiles: number
  percent: number
  currentFile: string
  source: string
  target: string
}

export interface MoveGameResult {
  success: boolean
  newPath?: string
  oldPath?: string
  movedBytes?: number
  movedFiles?: number
  error?: string
  cleanupWarning?: string
}

export function getDefaultGameRoot(): string {
  return path.join(process.env.APPDATA || app.getPath('appData'), '.zephira', 'zephira')
}

/**
 * Normalizes any user-picked folder or partition root into a cleanly organized
 * game directory so game files never scatter directly at the root of a drive.
 */
export function normalizeGameRoot(selectedPath: string): string {
  const resolved = path.resolve(selectedPath.trim())
  const base = path.basename(resolved).toLowerCase()
  const parentBase = path.basename(path.dirname(resolved)).toLowerCase()

  if (base === 'zephira' && (parentBase === '.zephira' || parentBase === 'zephiragames')) {
    return resolved
  }
  if (base === '.zephira' || base === 'zephiragames') {
    return path.join(resolved, 'zephira')
  }
  return path.join(resolved, 'ZephiraGames', 'zephira')
}

interface ScannedFile {
  relPath: string
  srcPath: string
  size: number
}

async function scanDirectory(rootDir: string): Promise<{ files: ScannedFile[]; dirs: string[]; totalBytes: number }> {
  const files: ScannedFile[] = []
  const dirs: string[] = []
  let totalBytes = 0

  async function walk(currentDir: string) {
    const entries = await fs.promises.readdir(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const relPath = path.relative(rootDir, fullPath)
      if (entry.isDirectory()) {
        dirs.push(relPath)
        await walk(fullPath)
      } else if (entry.isFile()) {
        const st = await fs.promises.stat(fullPath)
        files.push({ relPath, srcPath: fullPath, size: st.size })
        totalBytes += st.size
      }
    }
  }

  await walk(rootDir)
  return { files, dirs, totalBytes }
}

function copyFileWithProgress(src: string, dest: string, onChunk: (bytes: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const readStream = fs.createReadStream(src)
    const writeStream = fs.createWriteStream(dest)

    readStream.on('data', (chunk) => {
      onChunk(typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length)
    })
    readStream.on('error', (err) => {
      writeStream.destroy()
      reject(err)
    })
    writeStream.on('error', (err) => {
      readStream.destroy()
      reject(err)
    })
    writeStream.on('finish', () => resolve())
    readStream.pipe(writeStream)
  })
}

function tryRemoveEmptyWrapper(dirPath: string): void {
  try {
    if (!fs.existsSync(dirPath)) return
    const base = path.basename(dirPath).toLowerCase()
    if (base !== '.zephira' && base !== 'zephiragames') return
    const entries = fs.readdirSync(dirPath)
    if (entries.length === 0) {
      fs.rmdirSync(dirPath)
      logger.log(`[game-dir] Removed empty wrapper folder: ${dirPath}`)
    }
  } catch {
    // Non-fatal
  }
}

export async function moveGameDirectory(
  sourceRoot: string,
  targetInput: string,
  mainWindow: BrowserWindow | null,
  onBeforeCleanup?: (finalTargetRoot: string) => void
): Promise<MoveGameResult> {
  const source = path.resolve(sourceRoot)
  const target = normalizeGameRoot(targetInput)

  const emitProgress = (payload: MoveGameProgress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('system:move_game_progress', payload)
    }
  }

  if (source.toLowerCase() === target.toLowerCase()) {
    onBeforeCleanup?.(target)
    return { success: true, newPath: target, oldPath: source, movedBytes: 0, movedFiles: 0 }
  }

  if (target.toLowerCase().startsWith(`${source.toLowerCase()}${path.sep}`)) {
    return {
      success: false,
      error: 'Impossible de déplacer le dossier du jeu à l\'intérieur de lui-même.'
    }
  }

  // Ensure parent target can be created and check if source exists.
  try {
    await fs.promises.mkdir(target, { recursive: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `Impossible de créer le dossier cible (${target}) : ${msg}` }
  }

  if (!fs.existsSync(source)) {
    onBeforeCleanup?.(target)
    emitProgress({
      phase: 'done',
      copiedBytes: 0,
      totalBytes: 0,
      copiedFiles: 0,
      totalFiles: 0,
      percent: 100,
      currentFile: '',
      source,
      target
    })
    return { success: true, newPath: target, oldPath: source, movedBytes: 0, movedFiles: 0 }
  }

  logger.log(`[game-dir] Moving game files: ${source} -> ${target}`)
  emitProgress({
    phase: 'scanning',
    copiedBytes: 0,
    totalBytes: 0,
    copiedFiles: 0,
    totalFiles: 0,
    percent: 0,
    currentFile: '',
    source,
    target
  })

  let scan: { files: ScannedFile[]; dirs: string[]; totalBytes: number }
  try {
    scan = await scanDirectory(source)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.error('[game-dir] Scan failed:', msg)
    return { success: false, error: `Impossible de lire les fichiers du jeu : ${msg}` }
  }

  // Verify free space on the target partition.
  try {
    const stat = fs.statfsSync(target)
    const freeBytes = stat.bavail * stat.bsize
    const safetyBuffer = 256 * 1024 * 1024 // 256 MB
    if (freeBytes < scan.totalBytes + safetyBuffer) {
      const needGb = ((scan.totalBytes + safetyBuffer) / 1024 ** 3).toFixed(2)
      const freeGb = (freeBytes / 1024 ** 3).toFixed(2)
      return {
        success: false,
        error: `Espace insuffisant sur la destination (${freeGb} Go libre, ~${needGb} Go requis).`
      }
    }
  } catch (err) {
    logger.warn('[game-dir] Could not verify target free space:', err)
  }

  // Create target subdirectories first.
  for (const relDir of scan.dirs) {
    await fs.promises.mkdir(path.join(target, relDir), { recursive: true })
  }

  let copiedBytes = 0
  let copiedFiles = 0
  let lastEmit = 0

  try {
    for (const file of scan.files) {
      const destPath = path.join(target, file.relPath)
      await fs.promises.mkdir(path.dirname(destPath), { recursive: true })
      await copyFileWithProgress(file.srcPath, destPath, (chunkLen) => {
        copiedBytes += chunkLen
        const now = Date.now()
        if (now - lastEmit >= 100) {
          lastEmit = now
          const pct = scan.totalBytes > 0 ? Math.min(99, (copiedBytes / scan.totalBytes) * 100) : 99
          emitProgress({
            phase: 'copying',
            copiedBytes,
            totalBytes: scan.totalBytes,
            copiedFiles,
            totalFiles: scan.files.length,
            percent: pct,
            currentFile: file.relPath,
            source,
            target
          })
        }
      })
      copiedFiles++
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.error('[game-dir] Copy failed:', msg)
    return {
      success: false,
      error: `Échec de la copie des fichiers : ${msg}. Les fichiers d'origine ont été conservés.`
    }
  }

  emitProgress({
    phase: 'verifying',
    copiedBytes,
    totalBytes: scan.totalBytes,
    copiedFiles,
    totalFiles: scan.files.length,
    percent: 99,
    currentFile: '',
    source,
    target
  })

  if (copiedFiles !== scan.files.length || copiedBytes !== scan.totalBytes) {
    return {
      success: false,
      error: 'La vérification après copie a échoué (fichiers incomplets). Les fichiers d\'origine ont été conservés.'
    }
  }

  // Persist the new location BEFORE deleting source so the app is safely hooked.
  onBeforeCleanup?.(target)

  emitProgress({
    phase: 'cleaning',
    copiedBytes,
    totalBytes: scan.totalBytes,
    copiedFiles,
    totalFiles: scan.files.length,
    percent: 99,
    currentFile: '',
    source,
    target
  })

  let cleanupWarning: string | undefined
  try {
    await fs.promises.rm(source, { recursive: true, force: true })
    tryRemoveEmptyWrapper(path.dirname(source))
  } catch (err) {
    cleanupWarning = err instanceof Error ? err.message : String(err)
    logger.warn('[game-dir] Old folder cleanup incomplete:', cleanupWarning)
  }

  emitProgress({
    phase: 'done',
    copiedBytes: scan.totalBytes,
    totalBytes: scan.totalBytes,
    copiedFiles: scan.files.length,
    totalFiles: scan.files.length,
    percent: 100,
    currentFile: '',
    source,
    target
  })

  logger.log(`[game-dir] Move complete (${scan.files.length} files, ${(scan.totalBytes / 1024 ** 2).toFixed(1)} MB)`)
  return {
    success: true,
    newPath: target,
    oldPath: source,
    movedBytes: scan.totalBytes,
    movedFiles: scan.files.length,
    cleanupWarning
  }
}
