import { contextBridge, ipcRenderer, webUtils, IpcRendererEvent } from 'electron'

import type { IGameSettings, ISystemInfo, DiskPartitionInfo, ScreenshotItem, PackItem, PackKind } from './handlers/settings'
import type { MoveGameProgress, MoveGameResult } from './handlers/game-dir'
import type { PlaytimeStats } from './handlers/playtime'
import type { CrashDiagnosis } from './handlers/crash-reports'
import type { IAuthResponse } from './handlers/auth'
import type { RssNewsItem } from './handlers/news'
import type { UpdaterCheckResult, UpdaterInfo, UpdaterProgress } from './handlers/updater'
import type { BootstrapsCheckResult, BootstrapsProgress } from './handlers/bootstraps'

import type {
  Account,
  CleanerEvents,
  DownloaderEvents,
  FileManagerEvents,
  IBackground,
  IMaintenance,
  INews,
  IServerStatus,
  ISkin,
  ICape,
  IAvatar,
  JavaEvents,
  LauncherEvents,
  PatcherEvents
} from 'eml-lib'

type ProgressCallback<T> = (value: T) => void
type VoidCallback = () => void
type EventUnbinder = () => void

function bindEvent<TPayload>(channel: string, callback: ProgressCallback<TPayload>): EventUnbinder {
  const listener = (_event: IpcRendererEvent, value: TPayload) => callback(value)

  ipcRenderer.on(channel, listener)

  return () => ipcRenderer.removeListener(channel, listener)
}

function bindVoidEvent(channel: string, callback: VoidCallback): EventUnbinder {
  const listener = () => callback()

  ipcRenderer.on(channel, listener)

  return () => ipcRenderer.removeListener(channel, listener)
}

const rendererApi = {
  auth: {
    loginAz: (payload: { username: string; password: string; twoFACode?: string }): Promise<IAuthResponse> =>
      ipcRenderer.invoke('auth:login-az', payload),
    refresh: (): Promise<IAuthResponse> => ipcRenderer.invoke('auth:refresh'),
    logout: (account?: Account): Promise<{ success: boolean }> => ipcRenderer.invoke('auth:logout', account),
    accounts: (): Promise<{ name: string; uuid: string; role?: string; active: boolean }[]> => ipcRenderer.invoke('auth:accounts'),
    switch: (index: number): Promise<IAuthResponse | { success: false; error: string }> => ipcRenderer.invoke('auth:switch', index),
    remove: (index: number): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('auth:remove', index)
  },

  profiles: {
    get: (): Promise<Account[]> => ipcRenderer.invoke('profiles:get')
  },

  game: {
    launch: (payload: { account: Account; settings: IGameSettings; profileSlug: string }) => ipcRenderer.invoke('game:launch', payload),

    launchComputeDownload: (callback: VoidCallback) => bindVoidEvent('game:launch_compute_download', callback),
    launchDownload: (callback: ProgressCallback<LauncherEvents['launch_download'][0]>) => bindEvent('game:launch_download', callback),
    downloadProgress: (callback: ProgressCallback<DownloaderEvents['download_progress'][0]>) => bindEvent('game:download_progress', callback),
    downloadError: (callback: ProgressCallback<DownloaderEvents['download_error'][0]>) => bindEvent('game:download_error', callback),
    downloadEnd: (callback: ProgressCallback<DownloaderEvents['download_end'][0]>) => bindEvent('game:download_end', callback),
    launchInstallLoader: (callback: ProgressCallback<LauncherEvents['launch_install_loader'][0]>) =>
      bindEvent('game:launch_install_loader', callback),
    launchExtractNatives: (callback: VoidCallback) => bindVoidEvent('game:launch_extract_natives', callback),
    extractProgress: (callback: ProgressCallback<FileManagerEvents['extract_progress'][0]>) => bindEvent('game:extract_progress', callback),
    extractEnd: (callback: ProgressCallback<FileManagerEvents['extract_end'][0]>) => bindEvent('game:extract_end', callback),
    launchCopyAssets: (callback: VoidCallback) => bindVoidEvent('game:launch_copy_assets', callback),
    copyProgress: (callback: ProgressCallback<FileManagerEvents['copy_progress'][0]>) => bindEvent('game:copy_progress', callback),
    copyEnd: (callback: ProgressCallback<FileManagerEvents['copy_end'][0]>) => bindEvent('game:copy_end', callback),
    launchPatchLoader: (callback: VoidCallback) => bindVoidEvent('game:launch_patch_loader', callback),
    patchProgress: (callback: ProgressCallback<PatcherEvents['patch_progress'][0]>) => bindEvent('game:patch_progress', callback),
    patchError: (callback: ProgressCallback<PatcherEvents['patch_error'][0]>) => bindEvent('game:patch_error', callback),
    patchEnd: (callback: ProgressCallback<PatcherEvents['patch_end'][0]>) => bindEvent('game:patch_end', callback),
    launchCheckJava: (callback: VoidCallback) => bindVoidEvent('game:launch_check_java', callback),
    javaInfo: (callback: ProgressCallback<JavaEvents['java_info'][0]>) => bindEvent('game:java_info', callback),
    launchClean: (callback: VoidCallback) => bindVoidEvent('game:launch_clean', callback),
    cleanProgress: (callback: ProgressCallback<CleanerEvents['clean_progress'][0]>) => bindEvent('game:clean_progress', callback),
    cleanEnd: (callback: ProgressCallback<CleanerEvents['clean_end'][0]>) => bindEvent('game:clean_end', callback),
    launchLaunch: (callback: ProgressCallback<LauncherEvents['launch_launch'][0]>) => bindEvent('game:launch_launch', callback),
    launched: (callback: VoidCallback) => bindVoidEvent('game:launched', callback),
    launchData: (callback: ProgressCallback<LauncherEvents['launch_data'][0]>) => bindEvent('game:launch_data', callback),
    launchClose: (callback: ProgressCallback<unknown>) => bindEvent('game:launch_close', callback),
    launchCrash: (callback: ProgressCallback<{ code: number; date: string }>) => bindEvent('game:launch_crash', callback),
    crashReportResult: (callback: ProgressCallback<{ sent: boolean; enabled?: boolean; error?: string; diagnosis?: CrashDiagnosis | null }>) => bindEvent('game:crash_report_result', callback),
    launchDebug: (callback: ProgressCallback<LauncherEvents['launch_debug'][0]>) => bindEvent('game:launch_debug', callback),
    patchDebug: (callback: ProgressCallback<PatcherEvents['patch_debug'][0]>) => bindEvent('game:patch_debug', callback)
  },

  skin: {
    reload: (account: Account): Promise<ISkin> => ipcRenderer.invoke('skin:reload', account),
    getSkin: (account?: Account): Promise<ISkin | null> => ipcRenderer.invoke('skin:get_skin', account),
    getCape: (account?: Account): Promise<ICape | null> => ipcRenderer.invoke('skin:get_cape', account),
    getAvatar: (account?: Account): Promise<IAvatar | null> => ipcRenderer.invoke('skin:get_avatar', account),
    updateSkin: (source: string | Blob, model?: 'classic' | 'slim'): Promise<void> => ipcRenderer.invoke('skin:update_skin', source, model),
    switchCape: (id: string): Promise<void> => ipcRenderer.invoke('skin:switch_cape', id),
    deleteSkin: (id: string): Promise<void> => ipcRenderer.invoke('skin:delete_skin', id),
    hideCape: (): Promise<void> => ipcRenderer.invoke('skin:hide_cape')
  },

  server: {
    getStatus: (ip: string, port?: number): Promise<IServerStatus> => ipcRenderer.invoke('server:status', ip, port)
  },

  news: {
    getNews: (): Promise<RssNewsItem[]> => ipcRenderer.invoke('news:get_news'),
    getCategories: (): Promise<string[]> => ipcRenderer.invoke('news:get_categories')
  },

  background: {
    get: (): Promise<IBackground | null> => ipcRenderer.invoke('background:get')
  },

  maintenance: {
    get: (account?: Account): Promise<IMaintenance | null> => ipcRenderer.invoke('maintenance:get', account)
  },

  bootstraps: {
    check: (): Promise<BootstrapsCheckResult> => ipcRenderer.invoke('bootstraps:check'),
    download: (): Promise<string | null> => ipcRenderer.invoke('bootstraps:download'),
    install: (installerPath?: string): Promise<void> => ipcRenderer.invoke('bootstraps:install', installerPath),
    downloadProgress: (callback: ProgressCallback<BootstrapsProgress>) => bindEvent('bootstraps:download_progress', callback),
    downloadEnd: (callback: ProgressCallback<{ downloaded: { amount: number; size: number } }>) =>
      bindEvent('bootstraps:download_end', callback),
    error: (callback: ProgressCallback<{ message: string }>) => bindEvent('bootstraps:error', callback)
  },

  settings: {
    get: (): Promise<IGameSettings> => ipcRenderer.invoke('settings:get'),
    set: (settings: IGameSettings): Promise<void> => ipcRenderer.invoke('settings:set', settings),
    pickJava: (): Promise<string | null> => ipcRenderer.invoke('settings:pick_java'),
    resolveJava: (): Promise<{ path: string; version: string; arch: string } | null> => ipcRenderer.invoke('java:resolve'),
    installPatchedJava17: (): Promise<string | null> => ipcRenderer.invoke('java:install_patched_17')
  },

  system: {
    getInfo: (): Promise<ISystemInfo> => ipcRenderer.invoke('system:info'),
    openLogs: (): Promise<boolean> => ipcRenderer.invoke('system:open_logs'),
    repairGame: (): Promise<{ success: boolean; deleted?: number; root?: string; error?: string }> => ipcRenderer.invoke('system:repair_game'),
    getDiskSpace: (): Promise<DiskPartitionInfo[]> => ipcRenderer.invoke('system:disk_space'),
    getPlaytime: (): Promise<PlaytimeStats> => ipcRenderer.invoke('system:get_playtime'),
    getScreenshots: (): Promise<ScreenshotItem[]> => ipcRenderer.invoke('system:get_screenshots'),
    openScreenshots: (): Promise<boolean> => ipcRenderer.invoke('system:open_screenshots'),
    openScreenshotFile: (filePath: string): Promise<boolean> => ipcRenderer.invoke('system:open_screenshot_file', filePath),
    readScreenshotDataUrl: (filePath: string): Promise<string | null> => ipcRenderer.invoke('system:read_screenshot_data_url', filePath),
    copyScreenshot: (filePath: string): Promise<boolean> => ipcRenderer.invoke('system:copy_screenshot', filePath),
    deleteScreenshot: (filePath: string): Promise<boolean> => ipcRenderer.invoke('system:delete_screenshot', filePath),
    listPacks: (kind: PackKind): Promise<PackItem[]> => ipcRenderer.invoke('system:list_packs', kind),
    openPacksFolder: (kind: PackKind): Promise<boolean> => ipcRenderer.invoke('system:open_packs_folder', kind),
    addPackFile: (kind: PackKind, sourcePath: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('system:add_pack_file', kind, sourcePath),
    deletePackFile: (kind: PackKind, filePath: string): Promise<boolean> => ipcRenderer.invoke('system:delete_pack_file', kind, filePath),
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    getGameDir: (): Promise<{ current: string; defaultRoot: string; pending: string | null }> => ipcRenderer.invoke('system:get_game_dir'),
    pickGameDir: (): Promise<string | null> => ipcRenderer.invoke('system:pick_game_dir'),
    setPendingGameDir: (targetPath: string | null): Promise<{ success: boolean; current: string; pending: string | null; error?: string }> => ipcRenderer.invoke('system:set_pending_game_dir', targetPath),
    moveGameDir: (targetPath: string): Promise<MoveGameResult> => ipcRenderer.invoke('system:move_game_dir', targetPath),
    onMoveGameProgress: (callback: ProgressCallback<MoveGameProgress>) => bindEvent('system:move_game_progress', callback)
  },

  crash: {
    sendPending: (): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('crash:send-pending'),
    discardPending: (): Promise<{ success: boolean }> => ipcRenderer.invoke('crash:discard-pending')
  },

  updater: {
    check: (): Promise<UpdaterCheckResult> => ipcRenderer.invoke('updater:check'),
    download: (): Promise<string | null> => ipcRenderer.invoke('updater:download'),
    install: (installerPath?: string): Promise<void> => ipcRenderer.invoke('updater:install', installerPath),
    getInfo: (): Promise<UpdaterInfo> => ipcRenderer.invoke('updater:get-info'),
    consumeChangelogFlag: (): Promise<boolean> => ipcRenderer.invoke('updater:consume-changelog-flag'),
    onProgress: (callback: ProgressCallback<UpdaterProgress>) => bindEvent('updater:progress', callback),
    onDownloadEnd: (callback: ProgressCallback<{ mode: string }>) => bindEvent('updater:download_end', callback)
  }
}

export type RendererApi = typeof rendererApi

contextBridge.exposeInMainWorld('api', rendererApi)
