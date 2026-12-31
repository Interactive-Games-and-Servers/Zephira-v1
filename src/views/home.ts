import { setView, getUser } from '../state'
import { crash, game, news, server, settings, profiles, system } from '../ipc'
import { Dialog } from './dialog'
import { initNotificationsBell, pushNotification } from './notifications'
import { showToast } from './toast'
import { showLowDiskModal, moveGameDirWithProgress } from './game-dir-modal'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import logger from 'electron-log/renderer'
import { t } from '../i18n'

marked.use({
  renderer: {
    link(link) {
      const href = link.href ?? '#'
      const titleAttr = link.title ? ` title="${link.title}"` : ''
      return `<a href="${href}" target="_blank" rel="noopener noreferrer"${titleAttr}>${link.text}</a>`
    }
  }
})

const formatDate = (dateString: string) => {
  const date = new Date(dateString)
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const parseRssContent = (rawHtml: string) =>
  DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['target']
  })

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function initHome() {
  const playBtn = document.getElementById('btn-play')
  if (playBtn) playBtn.textContent = t('home.play')
  const settingsBtn = document.getElementById('btn-settings')
  if (settingsBtn) settingsBtn.setAttribute('title', t('settings.title'))
  const progressContainer = document.getElementById('launch-progress-container')
  const progressBar = document.getElementById('launch-progress-bar')
  const progressLabel = document.getElementById('launch-progress-label')
  const progressPercent = document.getElementById('launch-progress-percent')
  const statusDot = document.getElementById('server-status-dot')
  const statusText = document.getElementById('server-status-text')
  const playerCount = document.getElementById('player-count')
  const newsList = document.getElementById('news-list')
  const newsTitle = document.getElementById('news-title')
  if (newsTitle) newsTitle.textContent = t('home.news')

  let selectedProfile: any = null
  let totalToDownload = 0
  let totalDownloadedByType: { type: string; size: number }[] = []
  let lastSpeedSampleTime = 0
  let lastSpeedSampleBytes = 0
  let currentSpeedBytesPerSec = 0

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
    return `${Math.max(0, Math.round(bytes))} B`
  }

  const formatEta = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return ''
    const total = Math.ceil(seconds)
    if (total < 60) return `~${total}s`
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `~${mins}m${secs.toString().padStart(2, '0')}s`
  }

  const loadProfiles = async () => {
    let loadedProfiles: any[] = []
    try {
      loadedProfiles = (await profiles.get()) ?? []
      logger.log(`Profiles loaded: ${loadedProfiles.length}`)
    } catch (err) {
      logger.error('Failed to load profiles:', err)
      return
    }
    const zephiraProfile = loadedProfiles.find((profile) => profile.slug === 'zephira')
    if (zephiraProfile) {
      selectedProfile = zephiraProfile
      updateServerStatus()
    } else {
      selectedProfile = null
      logger.warn('Target profile "zephira" not found')
    }
  }

  const updateServerStatus = async () => {
    if (statusDot) {
      statusDot.classList.remove('online', 'offline')
      statusDot.classList.add('pinging')
    }
    if (statusText) statusText.innerHTML = t('home.pinging')
    if (playerCount) playerCount.innerHTML = ''

    let status = null
    try {
      status = selectedProfile ? await server.getStatus(selectedProfile.ip, selectedProfile.port || 25565) : null
      logger.log(`Server status for ${selectedProfile?.name ?? 'none'}:`, status ? 'online' : 'offline')
    } catch (err) {
      logger.error('Failed to get server status:', err)
    }

    if (status) {
      if (statusDot) {
        statusDot.classList.remove('pinging', 'offline')
        statusDot.classList.add('online')
      }
      if (statusText) statusText.innerHTML = t('home.online')

      if (playerCount) {
        playerCount.innerHTML = `<i class="fa-fw fa-solid fa-users"></i>&nbsp;&nbsp;${status.players.online.toLocaleString()} / ${status.players.max.toLocaleString()}`
      }
    } else {
      if (statusDot) {
        statusDot.classList.remove('pinging', 'online')
        statusDot.classList.add('offline')
      }
      if (statusText) statusText.innerHTML = t('home.offline')
      if (playerCount) playerCount.innerHTML = ''
    }
  }

  const loadNews = async () => {
    if (!newsList) return
    newsList.innerHTML = '<div style="text-align:center; padding: 20px; color: #888;">' + t('home.loading_news') + '</div>'
    let feed
    try {
      feed = await news.getNews()
      logger.log(`News loaded: ${feed?.length ?? 0} items`)
    } catch (err) {
      logger.error('Failed to load news:', err)
      newsList.innerHTML = '<div style="text-align:center; color: #888;">' + t('home.no_news') + '</div>'
      return
    }

    newsList.innerHTML = ''

    if (!feed || feed.length === 0) {
      newsList.innerHTML = '<div style="text-align:center; color: #888;">' + t('home.no_news') + '</div>'
      return
    }

    feed.forEach((item) => {
      const author = item.author?.trim() || 'Zephira'
      const body = item.content?.trim() || item.description?.trim() || ''
      const articleHTML = `
        <article class="news-article">
          <div class="article-meta">
            <div class="author">
            <span class="date">Publié par</span>
              <img src="https://minotar.net/helm/${encodeURIComponent(author)}/24" alt="Author" />
              <span>${escapeHtml(author)}</span>
            </div>
            <span class="date">le ${formatDate(item.createdAt)}</span>
          </div>

          <h3>${item.link ? `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>` : escapeHtml(item.title)}</h3>
          
          ${item.image ? `<img src="${escapeHtml(item.image)}" alt="News Image" onerror="this.style.display='none'"/>` : ''}

          <div class="article-content">
            ${parseRssContent(body)}
          </div>
        </article>
      `

      newsList.insertAdjacentHTML('beforeend', articleHTML)
    })
  }

  const formatDuration = (totalSeconds: number) => {
    const secs = Math.max(0, Math.floor(totalSeconds))
    const hours = Math.floor(secs / 3600)
    const mins = Math.floor((secs % 3600) / 60)
    if (hours > 0) return `${hours}h ${mins}m`
    return `${mins} min`
  }

  const updatePlaytimeUI = async () => {
    const playtimeEl = document.getElementById('user-playtime')
    if (!playtimeEl) return
    try {
      const stats = await system.getPlaytime()
      if (stats.sessionStartedAt !== null) {
        playtimeEl.textContent = t('playtime.active', {
          session: formatDuration(stats.sessionSeconds),
          total: formatDuration(stats.totalSeconds)
        })
      } else if (stats.totalSeconds > 0) {
        const totalTxt = t('playtime.total', { total: formatDuration(stats.totalSeconds) })
        const lastTxt = stats.lastSessionSeconds > 0 ? ` · ${t('playtime.last_session', { last: formatDuration(stats.lastSessionSeconds) })}` : ''
        playtimeEl.textContent = `${totalTxt}${lastTxt}`
      } else {
        playtimeEl.textContent = ''
      }
    } catch {}
  }

  initNotificationsBell()

  loadProfiles()
  updateServerStatus()
  loadNews()
  updatePlaytimeUI()
  setInterval(updatePlaytimeUI, 30_000)

  const setIndeterminate = (active: boolean) => {
    if (!progressBar || !progressPercent) return

    if (active) {
      progressBar.classList.add('indeterminate')
      progressPercent.style.display = 'none'
    } else {
      progressBar.classList.remove('indeterminate')
      progressPercent.style.display = 'block'
    }
  }

  settingsBtn?.addEventListener('click', () => {
    setView('settings')
  })

  playBtn?.addEventListener('click', async () => {
    if (!selectedProfile) {
      await loadProfiles()
    }

    if (!selectedProfile) {
      logger.error(t('home.no_profile'))
      return
    }

    // 1. Si un nouvel emplacement du jeu a été configuré dans les paramètres, déplacer automatiquement au lancement.
    try {
      const gameDirInfo = await system.getGameDir()
      if (gameDirInfo.pending) {
        const moveRes = await moveGameDirWithProgress(gameDirInfo.pending)
        if (!moveRes.success) {
          await Dialog.show(
            moveRes.error ?? 'Échec du déplacement des fichiers du jeu.',
            [{ text: t('common.ok'), type: 'ok' }],
            'Déplacement échoué'
          )
          return
        }
        showToast(`Fichiers du jeu déplacés vers ${moveRes.newPath}`, 'success')
      }
    } catch (err) {
      logger.error('Pending game dir move failed:', err)
    }

    // 2. Vérification de l'espace disque libre sur toutes les partitions avant de lancer/télécharger.
    try {
      const partitions = await system.getDiskSpace()
      const gamePartition = partitions.find((p) => p.isGameDrive) ?? partitions[0]
      if (gamePartition && gamePartition.freeGb < 2.5) {
        const choice = await showLowDiskModal(partitions)
        if (choice.action === 'cancel') return
        if (choice.action === 'move') {
          const moveRes = await moveGameDirWithProgress(choice.target)
          if (!moveRes.success) {
            await Dialog.show(
              moveRes.error ?? 'Échec du déplacement des fichiers du jeu.',
              [{ text: t('common.ok'), type: 'ok' }],
              'Déplacement échoué'
            )
            return
          }
          showToast(`Fichiers du jeu déplacés vers ${moveRes.newPath}`, 'success')
        }
      }
    } catch (err) {
      logger.warn('Disk space check failed (non-blocking):', err)
    }

    setIndeterminate(true)
    if (playBtn) playBtn.style.display = 'none'
    if (progressContainer) progressContainer.classList.remove('hidden')
    if (progressBar) progressBar.style.width = '0%'
    if (progressPercent) progressPercent.innerText = '0%'

    const user = getUser()
    if (!user) return

    const config = await settings.get()

    const message = `
Ready to launch the game with the following settings:
      
👤 Account: ${user.name}
🧠 RAM: ${config.memory.min} - ${config.memory.max}
☕️ Java: ${config.java}
🖥️ Resolution: ${config.resolution.width}x${config.resolution.height}
🚀 Action on launch: ${config.launcherAction}
    `

    logger.log(message)
    game.launch({ account: user, settings: config, profileSlug: 'zephira' })
  })

  game.launchComputeDownload(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.preparing_download')
    if (progressPercent) progressPercent.innerText = ''
  })
  game.launchDownload((download) => {
    setIndeterminate(false)
    totalToDownload = download.total.size
    totalDownloadedByType = []
    lastSpeedSampleTime = Date.now()
    lastSpeedSampleBytes = 0
    currentSpeedBytesPerSec = 0
    if (progressLabel) progressLabel.innerText = t('home.downloading_files')
  })
  game.downloadProgress((progress) => {
    const existingIdx = totalDownloadedByType.findIndex((item) => item.type === progress.type)
    if (existingIdx === -1) {
      totalDownloadedByType.push({ type: progress.type, size: progress.downloaded.size })
    } else {
      totalDownloadedByType[existingIdx].size = progress.downloaded.size
    }
    if (progressBar && progressLabel && progressPercent) {
      const downloadedSum = totalDownloadedByType.reduce((acc, curr) => acc + curr.size, 0)
      const now = Date.now()
      const dt = (now - lastSpeedSampleTime) / 1000
      if (dt >= 0.4) {
        const instantSpeed = (downloadedSum - lastSpeedSampleBytes) / dt
        currentSpeedBytesPerSec = currentSpeedBytesPerSec > 0
          ? currentSpeedBytesPerSec * 0.65 + instantSpeed * 0.35
          : Math.max(0, instantSpeed)
        lastSpeedSampleTime = now
        lastSpeedSampleBytes = downloadedSum
      }
      const pct = totalToDownload > 0 ? Math.min((downloadedSum / totalToDownload) * 100, 100) : 0
      const remainingBytes = Math.max(0, totalToDownload - downloadedSum)
      const eta = currentSpeedBytesPerSec > 0 ? formatEta(remainingBytes / currentSpeedBytesPerSec) : ''
      const speedText = currentSpeedBytesPerSec > 0 ? ` · ${formatBytes(currentSpeedBytesPerSec)}/s` : ''
      const etaText = eta ? ` · ${eta}` : ''
      const typeLabel = progress.type === 'JAVA' ? 'Java' : 'modpack'
      progressBar.style.width = `${pct}%`
      progressLabel.innerText = `${typeLabel} · ${formatBytes(downloadedSum)} / ${formatBytes(totalToDownload)}${speedText}${etaText}`
      progressPercent.innerText = `${Math.round(pct)}%`
    }
  })
  game.launchInstallLoader(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.extracting')
    if (progressPercent) progressPercent.innerText = ''
  })
  game.launchExtractNatives(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.extracting')
  })
  game.launchCopyAssets(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.extracting')
  })
  game.launchPatchLoader(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.finalizing')
  })
  game.launchLaunch(() => {
    setIndeterminate(true)
    if (progressLabel) progressLabel.innerText = t('home.launching')
  })
  game.launched(() => {
    setTimeout(() => {
      if (playBtn) playBtn.style.display = 'block'
      if (progressContainer) progressContainer.classList.add('hidden')
      if (progressBar) progressBar.style.width = '0%'
      if (progressPercent) progressPercent.innerText = ''
    }, 10000)
  })
  game.launchCrash(() => {
    setIndeterminate(false)
    if (playBtn) playBtn.style.display = 'block'
    if (progressContainer) progressContainer.classList.add('hidden')
    if (progressLabel) progressLabel.innerText = ''
    if (progressPercent) progressPercent.innerText = ''
  })
  game.crashReportResult(async ({ sent, enabled, error, diagnosis }) => {
    const diagText = diagnosis ? `\n\n${t('crash.diagnosis', { title: diagnosis.title, advice: diagnosis.advice })}` : ''
    if (sent) {
      pushNotification({ id: 'crash-sent', title: t('dialog.crash_title'), message: `${t('dialog.crash_sent')}${diagText}` })
      showToast(diagnosis ? `${t('dialog.crash_sent')} — ${diagnosis.title}` : t('dialog.crash_sent'), 'success')
      if (diagnosis) {
        await Dialog.show(`${t('dialog.crash_sent')}${diagText}`, [{ text: t('common.ok'), type: 'ok' }], t('dialog.crash_title'))
      }
      return
    }
    if (enabled) {
      const msg = error ? `Échec de l'envoi du rapport de crash : ${error}` : "Échec de l'envoi du rapport de crash."
      logger.error(msg)
      showToast(msg, 'error')
      if (diagnosis) {
        await Dialog.show(`${msg}${diagText}`, [{ text: t('common.ok'), type: 'ok' }], t('dialog.crash_title'))
      }
      return
    }
    const choice = await Dialog.show<string>(
      `${t('dialog.crash_prompt')}${diagText}`,
      [
        { text: t('dialog.dont_send'), type: 'cancel' },
        { text: t('dialog.always_send'), type: 'other', action: async () => 'always' },
        { text: t('dialog.send_once'), type: 'ok', action: async () => 'once' }
      ],
      t('dialog.crash_title')
    )
    if (choice === 'always') {
      const config = await settings.get()
      await settings.set({ ...config, telemetry: { ...config.telemetry, crashReportsEnabled: true } })
      const res = await crash.sendPending()
      if (res.success) {
        pushNotification({ id: 'crash-sent', title: t('dialog.crash_title'), message: t('dialog.crash_sent') })
        showToast(t('dialog.crash_sent'), 'success')
      } else {
        logger.error('Failed to send pending crash report:', res.error)
        showToast(`Échec de l'envoi du rapport : ${res.error ?? 'erreur inconnue'}`, 'error')
      }
    } else if (choice === 'once') {
      const res = await crash.sendPending()
      if (res.success) {
        pushNotification({ id: 'crash-sent', title: t('dialog.crash_title'), message: t('dialog.crash_sent') })
        showToast(t('dialog.crash_sent'), 'success')
      } else {
        logger.error('Failed to send pending crash report:', res.error)
        showToast(`Échec de l'envoi du rapport : ${res.error ?? 'erreur inconnue'}`, 'error')
      }
    } else {
      await crash.discardPending()
    }
  })
}
