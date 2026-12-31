import { system } from '../ipc'
import type { DiskPartitionInfo } from '../../electron/handlers/settings'
import type { MoveGameProgress, MoveGameResult } from '../../electron/handlers/game-dir'

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} Go`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} Ko`
  return `${Math.max(0, Math.round(bytes))} o`
}

function buildOverlayBase(id: string): { overlay: HTMLDivElement; card: HTMLDivElement } {
  document.getElementById(id)?.remove()

  const overlay = document.createElement('div')
  overlay.id = id
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:10000',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:24px',
    'background:radial-gradient(circle at 50% 35%, rgba(79,211,230,0.12), transparent 55%), rgba(7,11,22,0.88)',
    'backdrop-filter:blur(10px)'
  ].join(';')

  const card = document.createElement('div')
  card.style.cssText = [
    'width:min(540px, 100%)',
    'max-height:85vh',
    'overflow-y:auto',
    'display:flex',
    'flex-direction:column',
    'gap:14px',
    'padding:24px 26px',
    'background:linear-gradient(180deg, rgba(26,37,64,0.96), rgba(17,26,46,0.98))',
    'border:1px solid var(--line-strong)',
    'border-radius:var(--radius-lg)',
    'clip-path:var(--notch-clip)',
    'box-shadow:var(--shadow-lg)',
    'color:var(--text-main)'
  ].join(';')

  overlay.appendChild(card)
  document.body.appendChild(overlay)
  return { overlay, card }
}

function suggestCleanTarget(mount: string): string {
  const sep = mount.includes('\\') ? '\\' : '/'
  const cleaned = mount.endsWith(sep) ? mount : `${mount}${sep}`
  return `${cleaned}ZephiraGames${sep}zephira`
}

export type LowDiskChoice =
  | { action: 'move'; target: string }
  | { action: 'continue' }
  | { action: 'cancel' }

export function showLowDiskModal(partitions: DiskPartitionInfo[]): Promise<LowDiskChoice> {
  return new Promise((resolve) => {
    const gamePartition = partitions.find((p) => p.isGameDrive) ?? partitions[0]
    const alternatives = partitions
      .filter((p) => !p.isGameDrive)
      .sort((a, b) => b.freeBytes - a.freeBytes)

    let selectedMount = alternatives.find((p) => p.freeGb >= 3)?.mount ?? alternatives[0]?.mount ?? ''

    const { overlay, card } = buildOverlayBase('low-disk-modal-overlay')

    const header = document.createElement('div')
    header.style.cssText = 'display:flex;align-items:center;gap:12px;'
    header.innerHTML = `
      <div style="width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,107,120,0.14);border:1px solid rgba(255,107,120,0.4);color:var(--danger);flex-shrink:0;">
        <i class="fa-solid fa-hard-drive" style="font-size:1.2rem;"></i>
      </div>
      <div>
        <h3 style="margin:0;font-size:1.1rem;text-shadow:var(--text-shadow);">Espace disque faible</h3>
        <p style="margin:2px 0 0;font-size:13px;color:var(--text-muted);">
          ${gamePartition ? `La partition <strong>${gamePartition.mount}</strong> n'a plus que <strong>${gamePartition.freeGb} Go</strong> libres.` : 'La partition du jeu manque d\'espace libre.'}
        </p>
      </div>
    `
    card.appendChild(header)

    if (alternatives.length > 0) {
      const hint = document.createElement('p')
      hint.style.cssText = 'margin:0;font-size:13px;color:var(--text-muted);line-height:1.45;'
      hint.textContent = 'Choisissez une autre partition pour y déplacer les fichiers du jeu (rangés dans ZephiraGames/zephira) :'
      card.appendChild(hint)

      const list = document.createElement('div')
      list.style.cssText = 'display:flex;flex-direction:column;gap:8px;'

      const optionEls: HTMLButtonElement[] = []
      const refreshSelection = () => {
        optionEls.forEach((btn) => {
          const active = btn.dataset.mount === selectedMount
          btn.style.borderColor = active ? 'var(--primary)' : 'var(--line-strong)'
          btn.style.background = active ? 'var(--primary-soft)' : 'var(--surface-sunken)'
        })
      }

      for (const p of alternatives) {
        const usedPct = p.totalBytes > 0 ? Math.min(100, Math.round(((p.totalBytes - p.freeBytes) / p.totalBytes) * 100)) : 0
        const barColor = p.freeGb >= 5 ? 'var(--ok)' : p.freeGb >= 2.5 ? 'var(--warn)' : 'var(--danger)'
        const targetPreview = suggestCleanTarget(p.mount)

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.dataset.mount = p.mount
        btn.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:var(--radius);border:1px solid var(--line-strong);background:var(--surface-sunken);color:var(--text-main);cursor:pointer;text-align:left;transition:border-color 0.15s,background-color 0.15s;'
        btn.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;">
            <strong style="font-size:14px;">${p.mount}</strong>
            <span style="font-size:12px;color:${barColor};font-weight:700;">${p.freeGb} Go libre / ${p.totalGb} Go</span>
          </div>
          <div style="width:100%;height:6px;background:rgba(200,225,255,0.1);border-radius:3px;overflow:hidden;">
            <div style="height:100%;width:${usedPct}%;background:${barColor};"></div>
          </div>
          <span style="font-size:11px;color:var(--text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">→ ${targetPreview}</span>
        `
        btn.addEventListener('click', () => {
          selectedMount = p.mount
          refreshSelection()
        })
        optionEls.push(btn)
        list.appendChild(btn)
      }

      refreshSelection()
      card.appendChild(list)
    } else {
      const noAlt = document.createElement('p')
      noAlt.style.cssText = 'margin:0;font-size:13px;color:var(--text-muted);'
      noAlt.textContent = 'Aucune autre partition détectée sur cet ordinateur.'
      card.appendChild(noAlt)
    }

    const footer = document.createElement('div')
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:6px;'

    const finish = (choice: LowDiskChoice) => {
      overlay.remove()
      resolve(choice)
    }

    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'btn btn-secondary'
    cancelBtn.textContent = 'Annuler'
    cancelBtn.addEventListener('click', () => finish({ action: 'cancel' }))
    footer.appendChild(cancelBtn)

    const contBtn = document.createElement('button')
    contBtn.type = 'button'
    contBtn.className = 'btn btn-danger'
    contBtn.textContent = 'Continuer quand même'
    contBtn.addEventListener('click', () => finish({ action: 'continue' }))
    footer.appendChild(contBtn)

    if (alternatives.length > 0 && selectedMount) {
      const moveBtn = document.createElement('button')
      moveBtn.type = 'button'
      moveBtn.className = 'btn btn-primary'
      moveBtn.innerHTML = '<i class="fa-solid fa-folder-arrow-right"></i>&nbsp;Déplacer et lancer'
      moveBtn.addEventListener('click', () => {
        finish({ action: 'move', target: selectedMount })
      })
      footer.appendChild(moveBtn)
    }

    card.appendChild(footer)
  })
}

const PHASE_LABELS: Record<MoveGameProgress['phase'], string> = {
  scanning: 'Analyse des fichiers du jeu...',
  copying: 'Déplacement des fichiers en cours...',
  verifying: 'Vérification de l\'intégrité...',
  cleaning: 'Suppression de l\'ancien dossier...',
  done: 'Déplacement terminé !'
}

export async function moveGameDirWithProgress(targetPath: string): Promise<MoveGameResult> {
  const { overlay, card } = buildOverlayBase('move-game-modal-overlay')

  card.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;">
      <div style="width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--primary-soft);border:1px solid rgba(79,211,230,0.35);color:var(--primary);flex-shrink:0;">
        <i class="fa-solid fa-folder-open" style="font-size:1.15rem;"></i>
      </div>
      <div>
        <h3 style="margin:0;font-size:1.1rem;text-shadow:var(--text-shadow);">Déplacement des fichiers du jeu</h3>
        <p id="move-game-phase" style="margin:2px 0 0;font-size:13px;color:var(--text-muted);">Préparation...</p>
      </div>
    </div>
    <div style="margin-top:4px;">
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px;font-variant-numeric:tabular-nums;">
        <span id="move-game-stats" style="color:var(--text-main);">0 / 0</span>
        <span id="move-game-percent" style="color:var(--primary);font-weight:700;">0%</span>
      </div>
      <div style="height:10px;overflow:hidden;border-radius:2px;background:repeating-linear-gradient(90deg, rgba(200,225,255,0.1) 0 8px, transparent 8px 11px);">
        <div id="move-game-bar" style="height:100%;width:0%;transition:width 0.12s linear;background:repeating-linear-gradient(90deg, var(--primary) 0 8px, transparent 8px 11px);"></div>
      </div>
      <p id="move-game-file" style="margin:8px 0 0;font-size:11px;color:var(--text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></p>
    </div>
  `

  const phaseEl = card.querySelector('#move-game-phase') as HTMLElement
  const statsEl = card.querySelector('#move-game-stats') as HTMLElement
  const percentEl = card.querySelector('#move-game-percent') as HTMLElement
  const barEl = card.querySelector('#move-game-bar') as HTMLElement
  const fileEl = card.querySelector('#move-game-file') as HTMLElement

  const off = system.onMoveGameProgress((p) => {
    phaseEl.textContent = PHASE_LABELS[p.phase] ?? p.phase
    const pct = Math.min(100, Math.max(0, Math.round(p.percent)))
    barEl.style.width = `${pct}%`
    percentEl.textContent = `${pct}%`
    if (p.totalBytes > 0) {
      statsEl.textContent = `${formatBytes(p.copiedBytes)} / ${formatBytes(p.totalBytes)} · ${p.copiedFiles}/${p.totalFiles} fichiers`
    } else {
      statsEl.textContent = `${p.copiedFiles} / ${p.totalFiles} fichiers`
    }
    fileEl.textContent = p.currentFile || p.target
  })

  try {
    const result = await system.moveGameDir(targetPath)
    return result
  } finally {
    off()
    setTimeout(() => overlay.remove(), 300)
  }
}
