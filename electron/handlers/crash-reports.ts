import { ipcMain } from 'electron'
import { CrashReport } from 'eml-lib'
import type { Launcher } from 'eml-lib'
import * as fs from 'node:fs'
import * as path from 'node:path'
import logger from 'electron-log/main'
import { ADMINTOOL_URL } from '../const'
import { readSettings } from './settings'

type CrashData = Parameters<CrashReport['send']>[1]

export interface CrashDiagnosis {
  title: string
  advice: string
}

export interface CrashReportResult {
  sent: boolean
  enabled: boolean
  error?: string
  diagnosis?: CrashDiagnosis | null
}

function diagnoseCrash(launcher: Launcher, crashData: CrashData): CrashDiagnosis | null {
  const chunks: string[] = [launcher.launcherLogs.join('\n')]
  try {
    if (crashData.logsPath && fs.existsSync(crashData.logsPath)) {
      chunks.push(fs.readFileSync(crashData.logsPath, 'utf-8').slice(-40_000))
    }
  } catch {}
  try {
    if (crashData.crashReportsDir && fs.existsSync(crashData.crashReportsDir)) {
      const files = fs
        .readdirSync(crashData.crashReportsDir)
        .filter((f) => f.endsWith('.txt'))
        .sort()
        .reverse()
      if (files.length > 0) {
        chunks.push(fs.readFileSync(path.join(crashData.crashReportsDir, files[0]), 'utf-8').slice(0, 40_000))
      }
    }
  } catch {}

  const haystack = chunks.join('\n')

  if (/OutOfMemoryError|Java heap space|GC overhead limit exceeded/i.test(haystack) || crashData.code === 137 || crashData.code === -805306369) {
    return {
      title: 'Mémoire insuffisante (RAM)',
      advice: 'Augmentez la RAM allouée dans Paramètres → Jeu (ex. 6 Go ou profil Équilibré/Ultra).'
    }
  }
  if (/Could not reserve enough space|Error occurred during initialization of VM|Invalid maximum heap size/i.test(haystack)) {
    return {
      title: 'RAM trop élevée pour le système',
      advice: 'Réduisez la RAM maximale dans Paramètres → Jeu (ex. 3 ou 4 Go) puis relancez.'
    }
  }
  if (/UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/i.test(haystack)) {
    return {
      title: 'Version de Java incompatible',
      advice: 'Sélectionnez « Utiliser le Java intégré (recommandé) » dans Paramètres → Jeu.'
    }
  }
  if (/EXCEPTION_ACCESS_VIOLATION|nvoglv|atio6axx|igxelpicd|GLFW error|OpenGL|Pixel format not accelerated|WGL:/i.test(haystack)) {
    return {
      title: 'Erreur pilote graphique / OpenGL',
      advice: 'Mettez à jour le pilote de votre carte graphique (NVIDIA / AMD / Intel) puis relancez le jeu.'
    }
  }
  if (/ModLoadingException|Missing or unsupported mandatory dependencies|MixinApplyError|Incompatible mod/i.test(haystack)) {
    return {
      title: 'Conflit ou fichier de mod corrompu',
      advice: 'Essayez « Réparer les fichiers du jeu » dans Paramètres → Compte.'
    }
  }
  return null
}

let crashReport: CrashReport | null = null

/** Initialize CrashReport once for the whole launcher lifecycle (as required by eml-lib). */
export function initCrashReports(): CrashReport {
  if (!crashReport) {
    crashReport = new CrashReport(ADMINTOOL_URL)
    logger.log(`[crash-reports] initialized for ${ADMINTOOL_URL}`)
  }
  return crashReport
}

type PendingCrash = { launcher: Launcher; crashData: CrashData }
let pendingCrash: PendingCrash | null = null

export function isCrashReportEnabled(): boolean {
  try {
    return readSettings().telemetry.crashReportsEnabled
  } catch {
    return false
  }
}

async function transmitCrash(launcher: Launcher, crashData: CrashData): Promise<void> {
  const reporter = initCrashReports()
  logger.log(
    `[crash-reports] sending report (code=${crashData.code}, profile=${launcher.config.profile?.slug ?? '?'}, version=${launcher.config.minecraft?.version ?? '?'})`
  )
  await reporter.send(launcher, crashData)
  logger.log('[crash-reports] report sent successfully')
}

/** Send a crash report if the user opted in. Never throws. */
export async function maybeSendCrashReport(launcher: Launcher, crashData: CrashData): Promise<CrashReportResult> {
  const diagnosis = diagnoseCrash(launcher, crashData)
  if (diagnosis) {
    logger.warn(`[crash-reports] diagnosis: ${diagnosis.title} — ${diagnosis.advice}`)
  }

  const enabled = isCrashReportEnabled()
  if (!enabled) {
    pendingCrash = { launcher, crashData }
    logger.log('[crash-reports] user opt-in disabled, holding crash report pending consent')
    return { sent: false, enabled: false, diagnosis }
  }

  try {
    await transmitCrash(launcher, crashData)
    pendingCrash = null
    return { sent: true, enabled: true, diagnosis }
  } catch (err) {
    // Keep the report pending so the user can retry if desired.
    pendingCrash = { launcher, crashData }
    const message = err instanceof Error ? err.message : String(err)
    logger.error('[crash-reports] failed to send crash report:', message)
    return { sent: false, enabled: true, error: message, diagnosis }
  }
}

export function registerCrashReportHandlers() {
  initCrashReports()

  // One-shot send after the user consents from the crash dialog (opt-in kept off).
  ipcMain.handle('crash:send-pending', async () => {
    const pending = pendingCrash
    if (!pending) return { success: false, error: 'No pending crash report' }
    try {
      await transmitCrash(pending.launcher, pending.crashData)
      pendingCrash = null
      return { success: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error('[crash-reports] failed to send pending crash report:', message)
      return { success: false, error: message }
    }
  })

  ipcMain.handle('crash:discard-pending', async () => {
    pendingCrash = null
    return { success: true }
  })
}
