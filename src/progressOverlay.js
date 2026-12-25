import { getProgressDuration, getVideoEl } from './player.js'
import { domCache, state } from './state.js'
import { escapeHtml, fmtDuration, fmtSegRangeLabel, segFullDurationSec, segGameColor, segGameName } from './utils.js'

// =========================================================================
// 进度条渲染（主交互条 + 底部 2px 迷你条 GPU 位移 + 悬停防抖胶囊 + 原生控制栏徽章）
// =========================================================================
const boundProgressHosts = new WeakSet()
let progressHoverRaf = 0
let progressHoverEvent = null
let progressHoverHost = null
let onTogglePanelCb = () => {}

export function initProgressOverlayListeners(onTogglePanel) {
  onTogglePanelCb = onTogglePanel
  window.addEventListener(
    'resize',
    () => {
      domCache.hoverRect = null
    },
    { passive: true }
  )
}

function bindPassiveProgressHover(hostEl) {
  if (!hostEl || boundProgressHosts.has(hostEl)) return
  boundProgressHosts.add(hostEl)

  const refreshHoverRect = () => {
    const scheduleEl =
      (domCache.schedule && domCache.schedule.isConnected && domCache.schedule) ||
      hostEl.querySelector('.bpx-player-progress-schedule')
    domCache.hoverRect = scheduleEl ? scheduleEl.getBoundingClientRect() : null
  }

  const updateHoverTip = () => {
    progressHoverRaf = 0
    const e = progressHoverEvent
    const host = progressHoverHost
    if (!e || !host || !host.isConnected) return

    const layer = domCache.layer
    const tip = domCache.tip
    if (!layer || !layer.isConnected || !tip || !tip.isConnected) return

    const dur = getProgressDuration()
    if (!dur || state.pageSegments.length === 0) {
      if (domCache.lastHoverIdx !== -1) {
        domCache.lastHoverIdx = -1
        tip.classList.remove('visible')
      }
      return
    }

    let rect = domCache.hoverRect
    if (!rect || rect.width <= 0) {
      refreshHoverRect()
      rect = domCache.hoverRect
    }
    if (!rect || rect.width <= 0) return

    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const hoverSec = pct * dur

    let matchedIdx = -1
    for (let i = 0; i < state.pageSegments.length; i++) {
      const s = state.pageSegments[i]
      if (hoverSec >= s.local_start && hoverSec <= s.local_end) {
        matchedIdx = i
        break
      }
    }

    const popup =
      (domCache.popup && domCache.popup.isConnected && domCache.popup) ||
      (domCache.popup = host.querySelector('.bpx-player-progress-popup'))
    const popupH = popup ? popup.offsetHeight : 0

    if (matchedIdx !== domCache.lastHoverIdx) {
      const segEls = domCache.segEls
      if (domCache.lastHoverIdx >= 0 && segEls[domCache.lastHoverIdx]) {
        segEls[domCache.lastHoverIdx].classList.remove('is-hover')
      }
      if (matchedIdx >= 0 && segEls[matchedIdx]) {
        segEls[matchedIdx].classList.add('is-hover')
      }
      domCache.lastHoverIdx = matchedIdx

      if (matchedIdx < 0) {
        tip.classList.remove('visible')
        return
      }

      const seg = state.pageSegments[matchedIdx]
      const gName = escapeHtml(segGameName(seg))
      const gColor = escapeHtml(segGameColor(seg))
      const subTag = seg.sub_tag ? `<span style="color:#7dd3fc;">#${escapeHtml(seg.sub_tag)}</span>` : ''
      const fullDur = segFullDurationSec(seg)
      const rangeStr = fmtSegRangeLabel(seg, state.totalPages)
      const durTag = fullDur > 0 ? ` · ${fmtDuration(fullDur)}` : ''
      const timeRange = `<span style="color:#94a3b8;font-family:ui-monospace,monospace;font-size:10px;">${escapeHtml(rangeStr + durTag)}</span>`
      tip.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${gColor};flex-shrink:0;"></span><strong>${gName}</strong>${subTag}${timeRange}`
      tip.classList.add('visible')
    } else if (matchedIdx < 0) {
      return
    }

    const bottomOffset = popupH > 0 ? popupH + 20 : 14
    const halfPad = Math.min(110, Math.max(56, rect.width * 0.14))
    const clampedPx = Math.max(halfPad, Math.min(rect.width - halfPad, pct * rect.width))
    tip.style.transform = `translate3d(calc(${clampedPx.toFixed(1)}px - 50%), -${bottomOffset}px, 0)`
  }

  hostEl.addEventListener('mouseenter', refreshHoverRect, { passive: true })
  hostEl.addEventListener(
    'mousemove',
    (e) => {
      progressHoverEvent = e
      progressHoverHost = hostEl
      if (!progressHoverRaf) {
        progressHoverRaf = window.requestAnimationFrame(updateHoverTip)
      }
    },
    { passive: true }
  )
  hostEl.addEventListener(
    'mouseleave',
    () => {
      progressHoverEvent = null
      domCache.hoverRect = null
      if (progressHoverRaf) {
        cancelAnimationFrame(progressHoverRaf)
        progressHoverRaf = 0
      }
      if (domCache.lastHoverIdx >= 0 && domCache.segEls[domCache.lastHoverIdx]) {
        domCache.segEls[domCache.lastHoverIdx].classList.remove('is-hover')
      }
      domCache.lastHoverIdx = -1
      if (domCache.tip) domCache.tip.classList.remove('visible')
    },
    { passive: true }
  )
}

function buildSegmentsFragment(dur, collectArr) {
  const frag = document.createDocumentFragment()
  for (let i = 0; i < state.pageSegments.length; i++) {
    const seg = state.pageSegments[i]
    const gColor = segGameColor(seg)
    const leftPct = Math.max(0, Math.min(100, (seg.local_start / dur) * 100))
    const widthPct = Math.max(0.5, Math.min(100 - leftPct, ((seg.local_end - seg.local_start) / dur) * 100))
    const bar = document.createElement('div')
    bar.className = leftPct > 0.4 ? 'bclip-progress-seg has-seam' : 'bclip-progress-seg'
    bar.style.left = `${leftPct}%`
    bar.style.width = `${widthPct}%`
    bar.style.background = gColor
    frag.appendChild(bar)
    if (collectArr) collectArr.push(bar)
  }
  return frag
}

export function updateShadowPlayhead(force = false) {
  if (state.pageSegments.length === 0) return
  const head = domCache.shadowHead
  if (!head || !head.isConnected) return
  const video = getVideoEl()
  const dur = getProgressDuration()
  if (!dur || !video || Number.isNaN(video.currentTime)) return
  const pct = Math.max(0, Math.min(100, (video.currentTime / dur) * 100))
  if (!force && Math.abs(pct - domCache.lastShadowPct) < 0.08) return
  domCache.lastShadowPct = pct
  head.style.transform = `translate3d(${pct.toFixed(2)}%, 0, 0)`
}

function ensureCtrlBadge() {
  if (domCache.ctrlBadge && domCache.ctrlBadge.isConnected) return domCache.ctrlBadge
  const timeWrap = document.querySelector('.bpx-player-ctrl-time')
  if (!timeWrap || !timeWrap.parentNode) return null
  let badge = timeWrap.parentNode.querySelector('.bclip-ctrl-badge')
  if (!badge) {
    badge = document.createElement('div')
    badge.className = 'bclip-ctrl-badge'
    badge.title = '点击展开/收起游戏时间轴面板（Alt+[ / Alt+] 切换章节）'
    badge.addEventListener('click', (e) => {
      e.stopPropagation()
      onTogglePanelCb()
    })
    timeWrap.insertAdjacentElement('afterend', badge)
  }
  domCache.ctrlBadge = badge
  return badge
}

export function updateCtrlBadge(activeSeg) {
  const badge = ensureCtrlBadge()
  if (!badge) return
  if (state.pageSegments.length === 0 || !activeSeg) {
    badge.classList.remove('visible')
    return
  }
  const key = `${activeSeg.uuid || ''}:${segGameName(activeSeg)}:${activeSeg.sub_tag || ''}`
  if (badge.dataset.key !== key) {
    badge.dataset.key = key
    const dotColor = escapeHtml(segGameColor(activeSeg))
    const nameHtml = escapeHtml(segGameName(activeSeg))
    const subHtml = activeSeg.sub_tag ? ` · ${escapeHtml(activeSeg.sub_tag)}` : ''
    badge.innerHTML = `<span class="bclip-ctrl-badge-dot" style="background:${dotColor};"></span><span class="bclip-ctrl-badge-name">${nameHtml}${subHtml}</span>`
  }
  badge.classList.add('visible')
}

export function resolveProgressDom() {
  if (!domCache.progressWrap || !domCache.progressWrap.isConnected) {
    domCache.progressWrap = document.querySelector('.bpx-player-progress-wrap')
    domCache.progressEl = null
    domCache.schedule = null
    domCache.popup = null
  }
  const progressWrap = domCache.progressWrap
  if (!domCache.progressEl || !domCache.progressEl.isConnected) {
    domCache.progressEl =
      (progressWrap && progressWrap.querySelector('.bpx-player-progress')) ||
      document.querySelector('.bpx-player-progress')
  }
  if (!domCache.schedule || !domCache.schedule.isConnected) {
    domCache.schedule =
      (progressWrap && progressWrap.querySelector('.bpx-player-progress-schedule')) ||
      document.querySelector('.bpx-player-progress-schedule')
  }
  if (!domCache.shadowArea || !domCache.shadowArea.isConnected) {
    domCache.shadowArea = document.querySelector('.bpx-player-shadow-progress-area')
    domCache.shadowSchedule = null
  }
  if (domCache.shadowArea && (!domCache.shadowSchedule || !domCache.shadowSchedule.isConnected)) {
    domCache.shadowSchedule = domCache.shadowArea.querySelector('.bpx-player-progress-schedule')
  }
}

export function renderProgressOverlay() {
  resolveProgressDom()
  const { progressWrap, progressEl, schedule, shadowArea, shadowSchedule } = domCache
  const hoverHost = progressWrap || progressEl || schedule
  const dur = getProgressDuration()

  if (!schedule) return

  let layer =
    (domCache.layer && domCache.layer.isConnected && domCache.layer) || schedule.querySelector('.bclip-progress-layer')
  let tip =
    (domCache.tip && domCache.tip.isConnected && domCache.tip) ||
    (progressEl && progressEl.querySelector('.bclip-progress-tip'))
  let shadowLayer =
    (domCache.shadowLayer && domCache.shadowLayer.isConnected && domCache.shadowLayer) ||
    (shadowSchedule && shadowSchedule.querySelector('.bclip-progress-layer'))
  let shadowHead =
    (domCache.shadowHead && domCache.shadowHead.isConnected && domCache.shadowHead) ||
    (shadowSchedule && shadowSchedule.querySelector('.bclip-shadow-playhead'))

  if (state.pageSegments.length === 0 || !dur) {
    if (progressWrap) progressWrap.classList.remove('bclip-has-chapters')
    if (shadowArea) shadowArea.classList.remove('bclip-has-chapters')
    if (layer) layer.remove()
    if (tip) tip.remove()
    if (shadowLayer) shadowLayer.remove()
    if (shadowHead) shadowHead.remove()
    domCache.layer = null
    domCache.tip = null
    domCache.segEls = []
    domCache.shadowLayer = null
    domCache.shadowHead = null
    domCache.lastShadowPct = -1
    domCache.lastHoverIdx = -1
    updateCtrlBadge(null)
    return
  }

  bindPassiveProgressHover(hoverHost)
  if (progressWrap) progressWrap.classList.add('bclip-has-chapters')
  if (shadowArea) shadowArea.classList.add('bclip-has-chapters')

  const renderKey = `${state.bvid}#${state.page}#${Math.round(dur)}#${state.pageSegments
    .map((s) => `${s.uuid || ''}:${s.local_start}:${s.local_end}:${segGameName(s)}:${segGameColor(s)}:${s.sub_tag || ''}`)
    .join('|')}`

  if (!(layer && layer.isConnected && tip && tip.isConnected && layer.dataset.renderKey === renderKey)) {
    if (!layer) {
      layer = document.createElement('div')
      layer.className = 'bclip-progress-layer'
      schedule.appendChild(layer)
    }
    layer.dataset.renderKey = renderKey
    layer.innerHTML = ''
    const nextSegEls = []
    layer.appendChild(buildSegmentsFragment(dur, nextSegEls))
    domCache.segEls = nextSegEls
    domCache.lastHoverIdx = -1

    if (progressEl && !tip) {
      tip = document.createElement('div')
      tip.className = 'bclip-progress-tip'
      progressEl.appendChild(tip)
    }
  }
  domCache.layer = layer
  domCache.tip = tip

  if (shadowSchedule) {
    if (!(shadowLayer && shadowLayer.isConnected && shadowLayer.dataset.renderKey === renderKey)) {
      if (!shadowLayer) {
        shadowLayer = document.createElement('div')
        shadowLayer.className = 'bclip-progress-layer'
        shadowSchedule.appendChild(shadowLayer)
      }
      shadowLayer.dataset.renderKey = renderKey
      shadowLayer.innerHTML = ''
      shadowLayer.appendChild(buildSegmentsFragment(dur))
    }
    if (!shadowHead) {
      shadowHead = document.createElement('div')
      shadowHead.className = 'bclip-shadow-playhead'
      shadowSchedule.appendChild(shadowHead)
    }
    domCache.shadowLayer = shadowLayer
    domCache.shadowHead = shadowHead
    updateShadowPlayhead(true)
  }
}
