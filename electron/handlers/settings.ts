import { ipcMain, app, screen, dialog, shell, nativeImage, clipboard, ClipboardItem, BrowserWindow } from 'electron'
import logger from 'electron-log/main'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { getPlaytimeStats } from './playtime'
import { getDefaultGameRoot, normalizeGameRoot, moveGameDirectory } from './game-dir'
import { resolvePatchedJava, installPatchedJava17 } from './java-resolver'

const settingsPath = path.join(app.getPath('userData'), 'settings.json')

export interface ISystemInfo {
  totalMem: number // in GB
  resolution: {
    width: number
    height: number
  }
  version: string
  locale: string
}

export interface ITelemetrySettings {
  statsEnabled: boolean
  crashReportsEnabled: boolean
}

export type PerfProfile = 'light' | 'balanced' | 'ultra' | 'custom'

export interface IGameSettings {
  java: string
  perfProfile: PerfProfile
  gameDir: string | null
  pendingGameDir: string | null
  memory: {
    min: number
    max: number
  }
  resolution: {
    width: number
    height: number
    fullscreen: boolean
  }
  launcherAction: 'keep' | 'hide'
  telemetry: ITelemetrySettings
}

export interface DiskPartitionInfo {
  mount: string
  freeBytes: number
  totalBytes: number
  freeGb: number
  totalGb: number
  isGameDrive: boolean
}

export interface ScreenshotItem {
  name: string
  path: string
  size: number
  mtimeMs: number
  thumbnail: string | null
}

export interface PackItem {
  name: string
  displayName: string
  icon: string | null
  path: string
  size: number
}

interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function readZipCentralDirectory(buf: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = []
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const maxScan = Math.min(buf.length, 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= buf.length - maxScan; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) return entries

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  let offset = buf.readUInt32LE(eocdOffset + 16)

  for (let i = 0; i < totalEntries && offset + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break
    const method = buf.readUInt16LE(offset + 10)
    const compressedSize = buf.readUInt32LE(offset + 20)
    const uncompressedSize = buf.readUInt32LE(offset + 24)
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localHeaderOffset = buf.readUInt32LE(offset + 42)
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf-8').replace(/\\/g, '/')
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset })
    offset += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function extractZipEntry(buf: Buffer, entry: ZipEntry): Buffer | null {
  try {
    const lh = entry.localHeaderOffset
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) return null
    const nameLen = buf.readUInt16LE(lh + 26)
    const extraLen = buf.readUInt16LE(lh + 28)
    const dataStart = lh + 30 + nameLen + extraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > buf.length) return null
    const slice = buf.subarray(dataStart, dataEnd)
    if (entry.method === 0) return slice
    if (entry.method === 8) return zlib.inflateRawSync(slice)
    return null
  } catch {
    return null
  }
}

function stripMcFormatting(text: string): string {
  return text.replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim()
}

function flattenMcText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(flattenMcText).join('')
  if (value && typeof value === 'object') {
    const obj = value as { text?: unknown; extra?: unknown }
    return `${flattenMcText(obj.text)}${flattenMcText(obj.extra)}`
  }
  return ''
}

function readPackMetadataFromZip(filePath: string, fallbackFileName: string, kind: PackKind): { displayName: string; icon: string | null } {
  const defaultName = fallbackFileName.replace(/\.zip$/i, '')
  let displayName = defaultName
  let icon: string | null = null

  try {
    const buf = fs.readFileSync(filePath)
    const entries = readZipCentralDirectory(buf)

    // Allow either root-level files ("pack.png") or one wrapper folder ("MyPack/pack.png").
    const findEntry = (candidates: string[]): ZipEntry | undefined => {
      for (const target of candidates) {
        const lowerTarget = target.toLowerCase()
        const exact = entries.find((e) => e.name.toLowerCase() === lowerTarget)
        if (exact) return exact
        const wrapped = entries.find((e) => {
          const parts = e.name.toLowerCase().split('/')
          return parts.length === 2 && parts[1] === lowerTarget
        })
        if (wrapped) return wrapped
      }
      return undefined
    }

    const iconCandidates = kind === 'resourcepacks'
      ? ['pack.png', 'icon.png', 'logo.png']
      : ['logo.png', 'icon.png', 'pack.png', 'shaders/logo.png', 'shaders/icon.png']

    const iconEntry = findEntry(iconCandidates)
    if (iconEntry && iconEntry.uncompressedSize <= 5 * 1024 * 1024) {
      const iconBuf = extractZipEntry(buf, iconEntry)
      if (iconBuf) {
        const img = nativeImage.createFromBuffer(iconBuf)
        if (!img.isEmpty()) {
          const resized = img.resize({ width: 64, height: 64, quality: 'good' })
          icon = `data:image/png;base64,${resized.toPNG().toString('base64')}`
        }
      }
    }

    if (kind === 'shaderpacks') {
      const propsEntry = entries.find((e) => /(^|\/)shaders\/shaders\.properties$/i.test(e.name))
      if (propsEntry && propsEntry.uncompressedSize <= 512 * 1024) {
        const propsBuf = extractZipEntry(buf, propsEntry)
        if (propsBuf) {
          const content = propsBuf.toString('utf-8')
          const nameMatch = content.match(/^(?:name|shaderpack\.name)\s*=\s*(.+)$/im)
          if (nameMatch?.[1]) {
            const cleaned = stripMcFormatting(nameMatch[1])
            if (cleaned) displayName = cleaned
          }
        }
      }
    }

    const mcmetaEntry = findEntry(['pack.mcmeta'])
    if (mcmetaEntry && mcmetaEntry.uncompressedSize <= 256 * 1024) {
      const mcmetaBuf = extractZipEntry(buf, mcmetaEntry)
      if (mcmetaBuf) {
        const parsed = JSON.parse(mcmetaBuf.toString('utf-8')) as { pack?: { description?: unknown } }
        const desc = stripMcFormatting(flattenMcText(parsed.pack?.description))
        if (desc && displayName === defaultName) {
          displayName = desc.length > 72 ? `${desc.slice(0, 69)}...` : desc
        }
      }
    }
  } catch {
    // Gracefully fall back to zip filename without icon
  }

  return { displayName, icon }
}

export type PackKind = 'resourcepacks' | 'shaderpacks'

export const DEFAULT_SETTINGS: IGameSettings = {
  java: 'bundled',
  perfProfile: 'balanced',
  gameDir: null,
  pendingGameDir: null,
  memory: {
    min: 1,
    max: 4
  },
  resolution: {
    width: 1280,
    height: 720,
    fullscreen: false
  },
  launcherAction: 'keep',
  telemetry: {
    statsEnabled: true,
    crashReportsEnabled: false
  }
}

export function getGameRoot(): string {
  try {
    const settings = readSettings()
    if (settings.gameDir && typeof settings.gameDir === 'string' && settings.gameDir.trim()) {
      return path.resolve(settings.gameDir.trim())
    }
  } catch {
    // Fallback to default
  }
  return getDefaultGameRoot()
}

function execFilePromise(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 8000, windowsHide: true }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })
}

async function listDiskPartitions(gameRoot: string): Promise<DiskPartitionInfo[]> {
  const normalizedGame = path.resolve(gameRoot).toLowerCase()
  const partitions: DiskPartitionInfo[] = []

  try {
    if (process.platform === 'win32') {
      const stdout = await execFilePromise('powershell.exe', [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,FreeSpace,Size | ConvertTo-Json -Compress'
      ])
      const raw = stdout.trim()
      if (raw) {
        const parsed = JSON.parse(raw)
        const list = Array.isArray(parsed) ? parsed : [parsed]
        for (const item of list) {
          const mount = String(item.DeviceID || '').trim()
          const freeBytes = Number(item.FreeSpace)
          const totalBytes = Number(item.Size)
          if (!mount || !Number.isFinite(freeBytes) || !Number.isFinite(totalBytes) || totalBytes <= 0) continue
          partitions.push({
            mount,
            freeBytes,
            totalBytes,
            freeGb: Math.round((freeBytes / 1024 ** 3) * 10) / 10,
            totalGb: Math.round((totalBytes / 1024 ** 3) * 10) / 10,
            isGameDrive: normalizedGame.startsWith(mount.toLowerCase())
          })
        }
      }
    } else {
      const stdout = await execFilePromise('df', ['-kP'])
      const seenMounts = new Set<string>()
      const lines = stdout.trim().split(/\r?\n/).slice(1)
      let bestMatch = ''
      for (const line of lines) {
        const parts = line.trim().split(/\s+/)
        if (parts.length < 6) continue
        const totalBytes = Number(parts[1]) * 1024
        const freeBytes = Number(parts[3]) * 1024
        const mount = parts.slice(5).join(' ')
        if (!mount.startsWith('/') || seenMounts.has(mount) || !Number.isFinite(totalBytes) || totalBytes <= 0) continue
        seenMounts.add(mount)
        partitions.push({
          mount,
          freeBytes,
          totalBytes,
          freeGb: Math.round((freeBytes / 1024 ** 3) * 10) / 10,
          totalGb: Math.round((totalBytes / 1024 ** 3) * 10) / 10,
          isGameDrive: false
        })
        if (normalizedGame.startsWith(mount.toLowerCase()) && mount.length >= bestMatch.length) {
          bestMatch = mount
        }
      }
      for (const p of partitions) {
        p.isGameDrive = bestMatch ? p.mount === bestMatch : p.mount === '/'
      }
    }
  } catch (err) {
    logger.warn('[disk] Failed to enumerate all partitions, falling back to statfs:', err)
  }

  if (partitions.length === 0) {
    try {
      const target = fs.existsSync(gameRoot) ? gameRoot : app.getPath('userData')
      const stat = fs.statfsSync(target)
      const freeBytes = stat.bavail * stat.bsize
      const totalBytes = stat.blocks * stat.bsize
      partitions.push({
        mount: path.parse(path.resolve(target)).root || '/',
        freeBytes,
        totalBytes,
        freeGb: Math.round((freeBytes / 1024 ** 3) * 10) / 10,
        totalGb: Math.round((totalBytes / 1024 ** 3) * 10) / 10,
        isGameDrive: true
      })
    } catch (err) {
      logger.warn('[disk] statfs fallback failed:', err)
    }
  }

  return partitions
}

export function readSettings(): IGameSettings {
  try {
    if (!fs.existsSync(settingsPath)) {
      return structuredClone(DEFAULT_SETTINGS)
    }
    const data = fs.readFileSync(settingsPath, 'utf-8')
    const parsed = JSON.parse(data)
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...parsed,
      launcherAction: parsed.launcherAction === 'hide' ? 'hide' : 'keep',
      memory: { ...DEFAULT_SETTINGS.memory, ...parsed.memory },
      resolution: { ...DEFAULT_SETTINGS.resolution, ...parsed.resolution },
      telemetry: { ...DEFAULT_SETTINGS.telemetry, ...parsed.telemetry }
    }
  } catch (err) {
    logger.error('Error reading settings:', err)
    return structuredClone(DEFAULT_SETTINGS)
  }
}

export function registerSettingsHandlers(mainWindow?: BrowserWindow) {
  ipcMain.handle('settings:get', async () => {
    const settings = readSettings()
    try {
      if (!fs.existsSync(settingsPath)) {
        fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
      }
    } catch (err) {
      logger.error('Error writing settings:', err)
    }
    return settings
  })

  ipcMain.handle('settings:set', async (_event, newSettings: IGameSettings) => {
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(newSettings, null, 2))
      return true
    } catch (err) {
      logger.error('Error writing settings:', err)
      return false
    }
  })

  ipcMain.handle('system:info', async () => {
    const totalMemBytes = os.totalmem()
    const totalMemGB = Math.round(totalMemBytes / 1024 / 1024 / 1024)

    const primaryDisplay = screen.getPrimaryDisplay()
    const { width, height } = primaryDisplay.workAreaSize

    return {
      totalMem: totalMemGB,
      resolution: { width, height },
      version: app.getVersion(),
      locale: app.getLocale()
    }
  })

  ipcMain.handle('system:open_logs', async () => {
    try {
      const logsPath = app.getPath('logs')
      await shell.openPath(logsPath)
      return true
    } catch (err) {
      logger.error('Failed to open logs folder:', err)
      return false
    }
  })

  ipcMain.handle('system:repair_game', async () => {
    const root = getGameRoot()
    const targets = ['versions', 'libraries']
    let deleted = 0
    for (const t of targets) {
      const p = path.join(root, t)
      try {
        if (fs.existsSync(p)) {
          fs.rmSync(p, { recursive: true, force: true })
          deleted++
          logger.log(`Repaired (deleted): ${p}`)
        }
      } catch (err) {
        logger.error(`Failed to delete ${p}:`, err)
        return { success: false, error: String(err), deleted }
      }
    }
    return { success: true, deleted, root }
  })

  ipcMain.handle('system:disk_space', async (): Promise<DiskPartitionInfo[]> => {
    return listDiskPartitions(getGameRoot())
  })

  ipcMain.handle('system:get_game_dir', async () => {
    const settings = readSettings()
    const current = getGameRoot()
    const defaultRoot = getDefaultGameRoot()
    const pending = settings.pendingGameDir ? normalizeGameRoot(settings.pendingGameDir) : null
    return {
      current,
      defaultRoot,
      pending: pending && pending.toLowerCase() !== current.toLowerCase() ? pending : null
    }
  })

  ipcMain.handle('system:pick_game_dir', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choisir le dossier des fichiers du jeu'
    })
    if (result.canceled || !result.filePaths[0]) return null
    return normalizeGameRoot(result.filePaths[0])
  })

  ipcMain.handle('system:set_pending_game_dir', async (_event, targetPath: string | null) => {
    const settings = readSettings()
    const current = getGameRoot()
    const normalized = targetPath ? normalizeGameRoot(targetPath) : getDefaultGameRoot()
    settings.pendingGameDir = normalized.toLowerCase() === current.toLowerCase() ? null : normalized
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
      return { success: true, current, pending: settings.pendingGameDir }
    } catch (err) {
      logger.error('[game-dir] Failed to save pending game dir:', err)
      return { success: false, current, pending: settings.pendingGameDir, error: String(err) }
    }
  })

  ipcMain.handle('system:move_game_dir', async (_event, targetPath: string) => {
    const current = getGameRoot()
    const normalizedTarget = normalizeGameRoot(targetPath)
    return moveGameDirectory(current, normalizedTarget, mainWindow ?? null, (finalTarget) => {
      const settings = readSettings()
      settings.gameDir = finalTarget
      settings.pendingGameDir = null
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
      logger.log(`[game-dir] Updated settings.gameDir -> ${finalTarget}`)
    })
  })

  ipcMain.handle('system:get_playtime', async () => {
    return getPlaytimeStats()
  })

  ipcMain.handle('system:get_screenshots', async (): Promise<ScreenshotItem[]> => {
    const dir = path.join(getGameRoot(), 'screenshots')
    try {
      if (!fs.existsSync(dir)) return []
      const entries = fs
        .readdirSync(dir)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
        .map((name) => {
          const fullPath = path.join(dir, name)
          const st = fs.statSync(fullPath)
          return { name, path: fullPath, size: st.size, mtimeMs: st.mtimeMs }
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 12)

      return entries.map((entry) => {
        let thumbnail: string | null = null
        try {
          const img = nativeImage.createFromPath(entry.path)
          if (!img.isEmpty()) {
            const resized = img.resize({ width: 320, quality: 'good' })
            thumbnail = `data:image/jpeg;base64,${resized.toJPEG(75).toString('base64')}`
          }
        } catch {
          thumbnail = null
        }
        return { ...entry, thumbnail }
      })
    } catch (err) {
      logger.warn('[screenshots] Failed to list screenshots:', err)
      return []
    }
  })

  ipcMain.handle('system:open_screenshots', async (): Promise<boolean> => {
    const dir = path.join(getGameRoot(), 'screenshots')
    try {
      fs.mkdirSync(dir, { recursive: true })
      await shell.openPath(dir)
      return true
    } catch (err) {
      logger.error('[screenshots] Failed to open screenshots folder:', err)
      return false
    }
  })

  ipcMain.handle('system:open_screenshot_file', async (_event, filePath: string): Promise<boolean> => {
    try {
      const screenshotsDir = path.resolve(getGameRoot(), 'screenshots')
      const resolved = path.resolve(filePath)
      if (!resolved.startsWith(screenshotsDir)) return false
      if (!fs.existsSync(resolved)) return false
      await shell.openPath(resolved)
      return true
    } catch (err) {
      logger.error('[screenshots] Failed to open screenshot:', err)
      return false
    }
  })

  ipcMain.handle('system:read_screenshot_data_url', async (_event, filePath: string): Promise<string | null> => {
    try {
      const screenshotsDir = path.resolve(getGameRoot(), 'screenshots')
      const resolved = path.resolve(filePath)
      if (!resolved.startsWith(screenshotsDir)) return null
      if (!fs.existsSync(resolved)) return null
      const ext = path.extname(resolved).toLowerCase()
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
      const data = fs.readFileSync(resolved)
      return `data:${mime};base64,${data.toString('base64')}`
    } catch (err) {
      logger.error('[screenshots] Failed to read screenshot data URL:', err)
      return null
    }
  })

  ipcMain.handle('system:copy_screenshot', async (_event, filePath: string): Promise<boolean> => {
    try {
      const screenshotsDir = path.resolve(getGameRoot(), 'screenshots')
      const resolved = path.resolve(filePath)
      if (!resolved.startsWith(screenshotsDir)) return false
      if (!fs.existsSync(resolved)) return false
      const img = nativeImage.createFromPath(resolved)
      if (img.isEmpty()) return false
      const pngBuffer = img.toPNG()
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' })
        })
      ])
      return true
    } catch (err) {
      logger.error('[screenshots] Failed to copy screenshot to clipboard:', err)
      return false
    }
  })

  ipcMain.handle('system:delete_screenshot', async (_event, filePath: string): Promise<boolean> => {
    try {
      const screenshotsDir = path.resolve(getGameRoot(), 'screenshots')
      const resolved = path.resolve(filePath)
      if (!resolved.startsWith(screenshotsDir)) return false
      if (!fs.existsSync(resolved)) return false
      fs.unlinkSync(resolved)
      return true
    } catch (err) {
      logger.error('[screenshots] Failed to delete screenshot:', err)
      return false
    }
  })

  ipcMain.handle('system:list_packs', async (_event, kind: PackKind): Promise<PackItem[]> => {
    if (kind !== 'resourcepacks' && kind !== 'shaderpacks') return []
    const dir = path.join(getGameRoot(), kind)
    try {
      if (!fs.existsSync(dir)) return []
      return fs
        .readdirSync(dir)
        .filter((f) => /\.zip$/i.test(f))
        .map((name) => {
          const fullPath = path.join(dir, name)
          const st = fs.statSync(fullPath)
          const meta = readPackMetadataFromZip(fullPath, name, kind)
          return { name, displayName: meta.displayName, icon: meta.icon, path: fullPath, size: st.size }
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    } catch (err) {
      logger.warn(`[packs] Failed to list ${kind}:`, err)
      return []
    }
  })

  ipcMain.handle('system:open_packs_folder', async (_event, kind: PackKind): Promise<boolean> => {
    if (kind !== 'resourcepacks' && kind !== 'shaderpacks') return false
    const dir = path.join(getGameRoot(), kind)
    try {
      fs.mkdirSync(dir, { recursive: true })
      await shell.openPath(dir)
      return true
    } catch (err) {
      logger.error(`[packs] Failed to open ${kind} folder:`, err)
      return false
    }
  })

  ipcMain.handle('system:add_pack_file', async (_event, kind: PackKind, sourcePath: string): Promise<{ success: boolean; error?: string }> => {
    if (kind !== 'resourcepacks' && kind !== 'shaderpacks') return { success: false, error: 'Invalid pack type' }
    try {
      if (!sourcePath || !/\.zip$/i.test(sourcePath)) {
        return { success: false, error: 'Only .zip files are supported' }
      }
      if (!fs.existsSync(sourcePath)) {
        return { success: false, error: 'File not found' }
      }
      const dir = path.join(getGameRoot(), kind)
      fs.mkdirSync(dir, { recursive: true })
      const dest = path.join(dir, path.basename(sourcePath))
      fs.copyFileSync(sourcePath, dest)
      return { success: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`[packs] Failed to add pack to ${kind}:`, msg)
      return { success: false, error: msg }
    }
  })

  ipcMain.handle('system:delete_pack_file', async (_event, kind: PackKind, filePath: string): Promise<boolean> => {
    if (kind !== 'resourcepacks' && kind !== 'shaderpacks') return false
    try {
      const packsDir = path.resolve(getGameRoot(), kind)
      const resolved = path.resolve(filePath)
      if (!resolved.startsWith(packsDir)) return false
      if (!fs.existsSync(resolved)) return false
      fs.unlinkSync(resolved)
      return true
    } catch (err) {
      logger.error(`[packs] Failed to delete pack from ${kind}:`, err)
      return false
    }
  })

  ipcMain.handle('settings:pick_java', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Java Executable', extensions: ['exe', 'bin', ''] }]
    })
    return result.filePaths[0] ?? null
  })

  ipcMain.handle('java:resolve', async () => {
    return await resolvePatchedJava()
  })
  ipcMain.handle('java:install_patched_17', async () => {
    return await installPatchedJava17()
  })
}

