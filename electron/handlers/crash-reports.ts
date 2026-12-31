import { ipcMain } from 'electron'
import { CrashReport } from 'eml-lib'
import type { Launcher } from 'eml-lib'
import logger from 'electron-log/main'
import { ADMINTOOL_URL, AUTO_START_MINECRAFT, ZEPHIRA_MAIN_PROFILE_SLUG } from '../const'
import { readSettings } from './settings'

type CrashData = Parameters<CrashReport['send']>[1]

export interface CrashReportResult {
  sent: boolean
  enabled: boolean
  error?: string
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
  const enabled = isCrashReportEnabled()
  if (!enabled) {
    pendingCrash = { launcher, crashData }
    logger.log('[crash-reports] user opt-in disabled, holding crash report pending consent')
    return { sent: false, enabled: false }
  }

  try {
    await transmitCrash(launcher, crashData)
    pendingCrash = null
    return { sent: true, enabled: true }
  } catch (err) {
    // Keep the report pending so the user can retry if desired.
    pendingCrash = { launcher, crashData }
    const message = err instanceof Error ? err.message : String(err)
    logger.error('[crash-reports] failed to send crash report:', message)
    return { sent: false, enabled: true, error: message }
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

  // [TEMPORAIRE] Envoie un rapport de crash de test à l'AdminTool pour vérification end-to-end.
  ipcMain.handle('crash:send-test', async () => {
    try {
      const settings = readSettings()
      const fakeLauncher = {
        launcherLogs: [
          '[TEST] Zephira Launcher end-to-end crash report verification',
          `[TEST] Triggered at ${new Date().toISOString()}`
        ],
        launchArgs: ['-Xmx4G', '--testCrashReport'],
        config: {
          profile: { slug: ZEPHIRA_MAIN_PROFILE_SLUG },
          minecraft: {
            version: AUTO_START_MINECRAFT.version,
            loader: AUTO_START_MINECRAFT.loader
          },
          account: {
            name: 'CrashTestBot',
            uuid: '00000000-0000-0000-0000-000000000000',
            meta: { type: 'crack' }
          },
          memory: {
            min: settings.memory.min * 1024,
            max: settings.memory.max * 1024
          }
        }
      } as unknown as Launcher

      const fakeCrashData: CrashData = {
        code: -42,
        date: new Date().toISOString(),
        javaPath: 'java',
        logsPath: '__test_latest_log_missing__.log',
        crashReportsDir: '__test_crash_reports_missing__'
      }

      logger.log('[crash-reports] [TEST] sending synthetic crash report to AdminTool...')
      await transmitCrash(fakeLauncher, fakeCrashData)
      logger.log('[crash-reports] [TEST] synthetic crash report accepted by AdminTool')
      return { success: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error('[crash-reports] [TEST] failed to send synthetic crash report:', message)
      return { success: false, error: message }
    }
  })
}
