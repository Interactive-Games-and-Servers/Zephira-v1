import { marked } from 'marked'
import DOMPurify from 'dompurify'
import changelogMarkdown from '../../CHANGELOG.md?raw'
import { t } from '../i18n'

const LAST_SEEN_VERSION_KEY = 'zephira.lastSeenVersion'

function extractVersionSection(markdown: string, version: string): string | null {
  const normalized = version.replace(/^v/i, '')
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingRegex = new RegExp(`^##\\s+\\[?v?${escaped}\\]?.*$`, 'm')
  const match = headingRegex.exec(markdown)
  if (!match) return null

  const rest = markdown.slice(match.index + match[0].length)
  const nextHeading = /^##\s+/m.exec(rest)
  const section = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim()
  return section ? `${match[0]}\n\n${section}` : null
}

function renderMarkdownSafe(markdown: string): string {
  const rawHtml = marked.parse(markdown, { async: false }) as string
  return DOMPurify.sanitize(rawHtml)
}

function showMarkdownModal(title: string, markdown: string, showFullButton = false): void {
  const existing = document.getElementById('changelog-modal-overlay')
  existing?.remove()

  const overlay = document.createElement('div')
  overlay.id = 'changelog-modal-overlay'
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:9999',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:24px',
    'background:rgba(0,0,0,0.68)',
    'backdrop-filter:blur(6px)'
  ].join(';')

  const card = document.createElement('div')
  card.style.cssText = [
    'width:min(680px, 100%)',
    'max-height:80vh',
    'display:flex',
    'flex-direction:column',
    'background:var(--surface, #1b1d24)',
    'border:1px solid var(--line-strong, rgba(255,255,255,0.14))',
    'border-radius:10px',
    'overflow:hidden',
    'box-shadow:0 24px 60px rgba(0,0,0,0.45)',
    'color:var(--text-main, #f2f4f8)'
  ].join(';')

  const header = document.createElement('div')
  header.style.cssText = [
    'display:flex',
    'align-items:center',
    'justify-content:space-between',
    'padding:14px 18px',
    'border-bottom:1px solid var(--line-strong, rgba(255,255,255,0.12))'
  ].join(';')

  const heading = document.createElement('h3')
  heading.textContent = title
  heading.style.cssText = 'margin:0;font-size:1.05rem;font-weight:700;'

  const closeIconBtn = document.createElement('button')
  closeIconBtn.type = 'button'
  closeIconBtn.className = 'btn btn-secondary'
  closeIconBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>'
  closeIconBtn.style.cssText = 'padding:6px 10px;min-width:auto;'

  header.appendChild(heading)
  header.appendChild(closeIconBtn)

  const body = document.createElement('div')
  body.className = 'changelog-content'
  body.style.cssText = [
    'padding:16px 20px',
    'overflow-y:auto',
    'font-size:0.92rem',
    'line-height:1.55'
  ].join(';')
  body.innerHTML = renderMarkdownSafe(markdown)

  body.querySelectorAll('h1, h2, h3').forEach((el) => {
    const h = el as HTMLElement
    h.style.margin = h.tagName === 'H1' ? '0 0 12px' : '14px 0 8px'
  })
  body.querySelectorAll('ul').forEach((el) => {
    const ul = el as HTMLElement
    ul.style.paddingLeft = '20px'
    ul.style.margin = '6px 0 12px'
  })
  body.querySelectorAll('li').forEach((el) => {
    ;(el as HTMLElement).style.marginBottom = '4px'
  })
  body.querySelectorAll('code').forEach((el) => {
    const code = el as HTMLElement
    code.style.background = 'rgba(255,255,255,0.08)'
    code.style.padding = '1px 5px'
    code.style.borderRadius = '4px'
    code.style.fontSize = '0.86em'
  })

  const footer = document.createElement('div')
  footer.style.cssText = [
    'display:flex',
    'justify-content:flex-end',
    'gap:8px',
    'padding:12px 18px',
    'border-top:1px solid var(--line-strong, rgba(255,255,255,0.12))'
  ].join(';')

  const close = () => {
    document.removeEventListener('keydown', onKeyDown)
    overlay.remove()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
  }

  if (showFullButton) {
    const fullBtn = document.createElement('button')
    fullBtn.type = 'button'
    fullBtn.className = 'btn btn-secondary'
    fullBtn.textContent = t('changelog.view_all')
    fullBtn.addEventListener('click', () => {
      close()
      openChangelogModal()
    })
    footer.appendChild(fullBtn)
  }

  const okBtn = document.createElement('button')
  okBtn.type = 'button'
  okBtn.className = 'btn btn-primary'
  okBtn.textContent = t('changelog.close')
  okBtn.addEventListener('click', close)
  closeIconBtn.addEventListener('click', close)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })
  document.addEventListener('keydown', onKeyDown)

  footer.appendChild(okBtn)
  card.appendChild(header)
  card.appendChild(body)
  card.appendChild(footer)
  overlay.appendChild(card)
  document.body.appendChild(overlay)
}

export function openChangelogModal(): void {
  showMarkdownModal(t('changelog.title'), changelogMarkdown, false)
}

export function maybeShowWhatsNew(currentVersion: string, justUpdated = false): void {
  try {
    const normalized = currentVersion.trim()
    if (!normalized) return
    const lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY)
    const versionChanged = Boolean(lastSeen && lastSeen !== normalized)
    localStorage.setItem(LAST_SEEN_VERSION_KEY, normalized)

    if (!justUpdated && !versionChanged) return

    const section = extractVersionSection(changelogMarkdown, normalized)
    if (section) {
      showMarkdownModal(t('changelog.whats_new', { version: normalized }), section, true)
    } else if (justUpdated) {
      openChangelogModal()
    }
  } catch {
    // Ignore storage errors so startup is never blocked
  }
}
