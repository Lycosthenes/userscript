import { VERSION } from './constants.js'
import {
  bindCommonTabEvents,
  bindSettingsTabEvents,
  bindTagTabEvents,
  renderChaptersTabHtml,
  renderSettingsTabHtml,
  renderTagTabHtml,
} from './hudTabs.js'
import { findActiveSegment, getCurrentLocalSec } from './player.js'
import { updateCtrlBadge, updateShadowPlayhead } from './progressOverlay.js'
import { state } from './state.js'
import { loadSites } from './storage.js'
import { syncTagDraftContext } from './tagDraft.js'
import { escapeHtml, fmtTime, segGameColor, segGameName } from './utils.js'

// =========================================================================
// HUD 容器与轻量 Toast（支持全屏迁移 & 失焦自动收回）
// =========================================================================
let hud = null
let toastEl = null
let panelEl = null
let pillEl = null
let toastTimer = 0
let actionsRef = null

export function initHud(actions) {
  actionsRef = actions
  if (hud) return

  hud = document.createElement('div')
  hud.id = 'bclip-hud'
  hud.innerHTML = `<div id="bclip-toast"></div><div id="bclip-panel"></div><div id="bclip-pill"></div>`
  toastEl = hud.querySelector('#bclip-toast')
  panelEl = hud.querySelector('#bclip-panel')
  pillEl = hud.querySelector('#bclip-pill')

  document.addEventListener('fullscreenchange', mountHud)

  pillEl.addEventListener('click', () => {
    state.panelOpen = !state.panelOpen
    if (state.panelOpen && loadSites().length === 0) {
      state.activeTab = 'settings'
    }
    renderHud()
  })

  const handleOutsideDismiss = (e) => {
    if (!state.panelOpen) return
    const t = e.target
    if (!(t instanceof Node)) return
    if (hud.contains(t)) return
    if (t instanceof Element && t.closest('.bclip-ctrl-badge')) return
    closePanel()
  }
  document.addEventListener('pointerdown', handleOutsideDismiss, { capture: true, passive: true })
  document.addEventListener('focusin', handleOutsideDismiss, { capture: true, passive: true })
}

export function mountHud() {
  if (!hud) return
  const targetParent = document.fullscreenElement || document.body
  if (!targetParent) return
  if (hud.parentNode !== targetParent) {
    targetParent.appendChild(hud)
  }
}

export function showToast(message, kind = 'info', duration = 2600) {
  if (!toastEl) return
  mountHud()
  toastEl.textContent = String(message || '')
  toastEl.className = `show${kind === 'error' ? ' is-err' : kind === 'ok' ? ' is-ok' : ''}`
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show')
  }, duration)
}

export function closePanel() {
  if (!state.panelOpen) return
  state.panelOpen = false
  renderHud()
}

export function updateActivePlaybackUI(force = false) {
  if (!hud || !pillEl || !panelEl) return
  const totalCount = state.sessionSegments.length
  if (!force && state.pageSegments.length === 0 && totalCount === 0) return

  if (!hud.isConnected) mountHud()
  const curSec = getCurrentLocalSec()
  const activeSeg = state.pageSegments.length > 0 ? findActiveSegment(curSec) : null
  const activeKey = `${state.bvid}#${state.page}#${state.pageSegments.length}#${totalCount}#${state.panelOpen ? 1 : 0}#${activeSeg ? activeSeg.uuid : 'none'}`

  updateShadowPlayhead(force)

  if (!force && activeKey === state.lastActiveSegKey) return
  state.lastActiveSegKey = activeKey

  updateCtrlBadge(activeSeg)

  const isIdle = totalCount === 0 && !state.panelOpen
  pillEl.classList.toggle('is-idle', isIdle)
  if (activeSeg) {
    const color = escapeHtml(segGameColor(activeSeg))
    const name = escapeHtml(segGameName(activeSeg))
    const subTagHtml = activeSeg.sub_tag
      ? `<span style="color:#7dd3fc;">#${escapeHtml(activeSeg.sub_tag)}</span>`
      : ''
    pillEl.innerHTML = `<span style="width:9px;height:9px;border-radius:50%;background:${color};display:inline-block;flex-shrink:0;"></span>
      <strong style="color:#f8fafc;">${name}</strong>
      ${subTagHtml}
      <span style="color:#94a3b8;">(共${totalCount}段)</span>`
  } else if (totalCount > 0) {
    pillEl.innerHTML = `<span style="color:#38bdf8;">🎮</span>
      <span class="bclip-pill-label">游戏时间轴 (共${totalCount}段)</span>`
  } else {
    pillEl.innerHTML = `<span style="color:#38bdf8;">🎮</span>
      <span class="bclip-pill-label">Lycosthenes</span>`
  }

  if (state.panelOpen && state.activeTab === 'chapters') {
    const curUuid = activeSeg ? String(activeSeg.uuid || '') : ''
    panelEl.querySelectorAll('.bclip-seg-item[data-seg-uuid]').forEach((el) => {
      el.classList.toggle('current', Boolean(curUuid) && el.getAttribute('data-seg-uuid') === curUuid)
    })
  }
}

export function updateSearchResultsDom() {
  if (!panelEl) return
  const box = panelEl.querySelector('#bclip-search-results')
  if (!box) return
  if (state.searching) {
    box.innerHTML = `<div style="color:#94a3b8;font-size:11px;padding:4px 2px;">正在检索本地库与 Steam…</div>`
    return
  }
  if (state.searchResults.length === 0) {
    box.innerHTML = state.searchQuery
      ? `<div style="color:#94a3b8;font-size:11px;padding:4px 2px;">未找到匹配游戏，可换个关键词重试</div>`
      : ''
    return
  }
  box.innerHTML = state.searchResults
    .map(
      (r, idx) =>
        `<div class="bclip-seg-item" style="cursor:pointer;" data-pick-game="${idx}">
          <strong>${escapeHtml(r.name)}</strong>
          <span style="color:#94a3b8;font-size:11px;">(${escapeHtml(r.sub)})</span>
        </div>`
    )
    .join('')
  box.querySelectorAll('[data-pick-game]').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.getAttribute('data-pick-game'))
      if (state.searchResults[idx] && actionsRef) {
        actionsRef.selectGameCandidate(state.searchResults[idx])
      }
    })
  })
}

export function updateMarkTimeButtonsDom() {
  if (!panelEl) return
  const btnStart = panelEl.querySelector('#bclip-set-start')
  const btnEnd = panelEl.querySelector('#bclip-set-end')
  if (btnStart) {
    btnStart.textContent = `起点 (Alt+I): ${state.markStart !== null ? fmtTime(state.markStart) : '--:--'}`
  }
  if (btnEnd) {
    btnEnd.textContent = `终点 (Alt+O): ${state.markEnd !== null ? fmtTime(state.markEnd) : '--:--'}`
  }
}

export function renderHud() {
  if (!panelEl || !actionsRef) return
  updateActivePlaybackUI(true)
  panelEl.className = state.panelOpen ? 'open' : ''
  if (!state.panelOpen) return

  const sites = loadSites()
  syncTagDraftContext(sites)
  const curSec = getCurrentLocalSec()
  const activeSeg = findActiveSegment(curSec)
  const activeOrigin = actionsRef.getActiveOriginForWrite()
  const workbenchUrl = activeOrigin
    ? `${activeOrigin}/workbench/${encodeURIComponent(state.bvid)}?t=${curSec}`
    : ''

  let bodyHtml = ''
  if (state.activeTab === 'chapters') {
    bodyHtml = renderChaptersTabHtml({ sites, activeSeg, workbenchUrl })
  } else if (state.activeTab === 'tag') {
    bodyHtml = renderTagTabHtml(sites)
  } else {
    bodyHtml = renderSettingsTabHtml(sites)
  }

  panelEl.innerHTML = `
    <div class="bclip-row" style="margin-bottom:10px;border-bottom:1px solid #334155;padding-bottom:8px;">
      <strong style="color:#38bdf8;">🎮 Lycosthenes v${escapeHtml(VERSION)}</strong>
      <div style="display:flex;gap:4px;">
        <button class="bclip-btn ${state.activeTab === 'chapters' ? 'primary' : ''}" data-tab="chapters">章节</button>
        <button class="bclip-btn ${state.activeTab === 'tag' ? 'primary' : ''}" data-tab="tag">打标</button>
        <button class="bclip-btn ${state.activeTab === 'settings' ? 'primary' : ''}" data-tab="settings">站点</button>
      </div>
    </div>
    ${bodyHtml}
  `

  bindCommonTabEvents(panelEl, { renderHud, actions: actionsRef })
  if (state.activeTab === 'tag') {
    bindTagTabEvents(panelEl, { renderHud, updateSearchResultsDom, updateMarkTimeButtonsDom, actions: actionsRef })
  } else if (state.activeTab === 'settings') {
    bindSettingsTabEvents(panelEl, { renderHud, showToast, actions: actionsRef })
  }
}
