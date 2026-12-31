import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import logger from 'electron-log/main'

export interface PlaytimeStats {
  totalSeconds: number
  lastSessionSeconds: number
  sessionStartedAt: number | null
  sessionSeconds: number
}

interface StoredPlaytime {
  totalSeconds: number
  lastSessionSeconds: number
}

let sessionStartMs: number | null = null

function getPlaytimePath(): string {
  return path.join(app.getPath('userData'), 'playtime.json')
}

function readStoredPlaytime(): StoredPlaytime {
  try {
    const filePath = getPlaytimePath()
    if (!fs.existsSync(filePath)) return { totalSeconds: 0, lastSessionSeconds: 0 }
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<StoredPlaytime>
    const total = typeof data.totalSeconds === 'number' && Number.isFinite(data.totalSeconds) ? Math.max(0, data.totalSeconds) : 0
    const last = typeof data.lastSessionSeconds === 'number' && Number.isFinite(data.lastSessionSeconds) ? Math.max(0, data.lastSessionSeconds) : 0
    return { totalSeconds: Math.floor(total), lastSessionSeconds: Math.floor(last) }
  } catch (err) {
    logger.warn('[playtime] Failed to read playtime.json:', err)
    return { totalSeconds: 0, lastSessionSeconds: 0 }
  }
}

function writeStoredPlaytime(data: StoredPlaytime): void {
  try {
    const filePath = getPlaytimePath()
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(
      filePath,
      JSON.stringify(
        {
          totalSeconds: Math.max(0, Math.floor(data.totalSeconds)),
          lastSessionSeconds: Math.max(0, Math.floor(data.lastSessionSeconds))
        },
        null,
        2
      ),
      'utf-8'
    )
  } catch (err) {
    logger.warn('[playtime] Failed to write playtime.json:', err)
  }
}

export function startPlaytimeSession(): void {
  sessionStartMs = Date.now()
}

export function endPlaytimeSession(): void {
  if (sessionStartMs === null) return
  const elapsedSec = Math.max(0, Math.floor((Date.now() - sessionStartMs) / 1000))
  sessionStartMs = null
  if (elapsedSec <= 0) return
  const stored = readStoredPlaytime()
  writeStoredPlaytime({
    totalSeconds: stored.totalSeconds + elapsedSec,
    lastSessionSeconds: elapsedSec
  })
}

export function getPlaytimeStats(): PlaytimeStats {
  const stored = readStoredPlaytime()
  const sessionSeconds = sessionStartMs !== null ? Math.max(0, Math.floor((Date.now() - sessionStartMs) / 1000)) : 0
  return {
    totalSeconds: stored.totalSeconds + sessionSeconds,
    lastSessionSeconds: stored.lastSessionSeconds,
    sessionStartedAt: sessionStartMs,
    sessionSeconds
  }
}
