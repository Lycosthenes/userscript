import {
  getActiveOriginForWrite,
  loadSegmentsForCurrentVideo,
  searchGames,
  selectGameCandidate,
  submitInlineSegment,
  voteSegment,
} from './dataActions.js'
import {
  closePanel,
  initHud,
  mountHud,
  renderHud,
  showToast,
  updateActivePlaybackUI,
  updateMarkTimeButtonsDom,
} from './hud.js'
import { parseUrlBvidAndPage } from './matcher.js'
import {
  getCurrentLocalSec,
  getCurrentStreamSec,
  getVideoEl,
  jumpToSegmentStart,
  registerPlayerToast,
  tryApplyPendingSeek,
} from './player.js'
import { initProgressOverlayListeners, renderProgressOverlay, resolveProgressDom } from './progressOverlay.js'
import { domCache, state } from './state.js'
import { WATCH_PAGE_STYLES } from './styles.js'
import { syncTagDraftContext } from './tagDraft.js'
import { fmtTime, isEditableTarget } from './utils.js'

// =========================================================================
// 模式 2：B站视频播放页 — 多站点 L1 本地零请求预筛 + L2 整视频切P零请求缓存
// =========================================================================
export function bootWatchMode() {
  GM_addStyle(WATCH_PAGE_STYLES)

  registerPlayerToast(showToast)
  initProgressOverlayListeners(() => {
    state.panelOpen = !state.panelOpen
    renderHud()
  })
  initHud({
    getActiveOriginForWrite,
    loadSegmentsForCurrentVideo,
    voteSegment,
    searchGames,
    selectGameCandidate,
    submitInlineSegment,
  })

  // 全局快捷键：Esc 收回面板，Alt+I 设起点，Alt+O 设终点，Alt+[ / Alt+] 切换上/下一章节
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.panelOpen) {
      closePanel()
      return
    }
    if (!e.altKey || e.ctrlKey || e.metaKey) return
    if (isEditableTarget(e.target)) return
    const key = e.key.toLowerCase()
    if (key === 'i') {
      e.preventDefault()
      const previousDraft = state.tagDraftContext
      const draft = syncTagDraftContext()
      state.markStart = getCurrentLocalSec()
      if (state.panelOpen && state.activeTab === 'tag' && previousDraft === draft) {
        updateMarkTimeButtonsDom()
      } else {
        state.panelOpen = true
        state.activeTab = 'tag'
        renderHud()
      }
      showToast(`已设起点 ${fmtTime(state.markStart)}`, 'info', 1500)
    } else if (key === 'o') {
      e.preventDefault()
      const previousDraft = state.tagDraftContext
      const draft = syncTagDraftContext()
      state.markEnd = getCurrentLocalSec()
      if (state.panelOpen && state.activeTab === 'tag' && previousDraft === draft) {
        updateMarkTimeButtonsDom()
      } else {
        state.panelOpen = true
        state.activeTab = 'tag'
        renderHud()
      }
      showToast(`已设终点 ${fmtTime(state.markEnd)}`, 'info', 1500)
    } else if ((key === '[' || key === ']') && state.sessionSegments.length > 0) {
      e.preventDefault()
      const curStream = getCurrentStreamSec()
      const playable = state.sessionSegments
        .filter((s) => s.in_video !== false)
        .sort((a, b) => (Number(a.start_time) || 0) - (Number(b.start_time) || 0))
      if (key === ']') {
        const next = playable.find((s) => (Number(s.start_time) || 0) > curStream + 2)
        if (next) jumpToSegmentStart(next)
      } else {
        const prev = [...playable].reverse().find((s) => (Number(s.start_time) || 0) < curStream - 3)
        if (prev) jumpToSegmentStart(prev)
      }
    }
  })

  // 事件驱动生命周期：SPA 路由劫持 + Video 事件监听 + 定向一次性播放器挂载观测
  const boundVideos = new WeakSet()
  function bindVideoListeners() {
    const v = getVideoEl()
    if (!v || boundVideos.has(v)) return
    boundVideos.add(v)
    const onDurationReady = () => {
      tryApplyPendingSeek()
      renderProgressOverlay()
      updateActivePlaybackUI(true)
    }
    const onPlayable = () => {
      tryApplyPendingSeek()
    }
    const onTimeUpdate = () => {
      updateActivePlaybackUI(false)
    }
    v.addEventListener('loadedmetadata', onDurationReady, { passive: true })
    v.addEventListener('durationchange', onDurationReady, { passive: true })
    v.addEventListener('canplay', onPlayable, { passive: true })
    v.addEventListener('playing', onPlayable, { passive: true })
    v.addEventListener('seeked', onTimeUpdate, { passive: true })
    v.addEventListener('timeupdate', onTimeUpdate, { passive: true })
  }

  let lastUrlKey = ''
  function checkUrlChange() {
    const { bvid, page } = parseUrlBvidAndPage()
    const key = `${bvid}#${page}`
    if (key !== lastUrlKey) {
      const prevBvid = state.bvid
      lastUrlKey = key
      if (!bvid) {
        syncTagDraftContext()
        return
      }
      if (prevBvid !== bvid) {
        state.videoViewCache = null
      }
      ensurePlayerMountObserver()
      loadSegmentsForCurrentVideo()
    }
  }

  function installHistoryHooks() {
    try {
      const win = unsafeWindow || window
      const hist = win.history
      if (!hist || hist.__bclipHooked) return
      hist.__bclipHooked = true
      for (const method of ['pushState', 'replaceState']) {
        const orig = hist[method]
        if (typeof orig === 'function') {
          hist[method] = function (...args) {
            const ret = orig.apply(this, args)
            queueMicrotask(checkUrlChange)
            return ret
          }
        }
      }
      win.addEventListener('popstate', checkUrlChange, { passive: true })
    } catch {
      // ignore sandbox restriction
    }
  }

  let mountObserver = null
  let mountCheckRaf = 0

  function stopMountObserver() {
    if (mountObserver) {
      mountObserver.disconnect()
      mountObserver = null
    }
    if (mountCheckRaf) {
      cancelAnimationFrame(mountCheckRaf)
      mountCheckRaf = 0
    }
  }

  function tryAttachPlayerDom() {
    bindVideoListeners()
    resolveProgressDom()
    const ready = Boolean(
      domCache.video && domCache.video.isConnected && domCache.schedule && domCache.schedule.isConnected
    )
    if (ready) {
      stopMountObserver()
      if (state.pageSegments.length > 0) {
        renderProgressOverlay()
        updateActivePlaybackUI(true)
      }
    }
    return ready
  }

  function ensurePlayerMountObserver() {
    if (tryAttachPlayerDom() || mountObserver) return
    const root = document.getElementById('bilibili-player') || document.body
    if (!root) return
    mountObserver = new MutationObserver(() => {
      if (mountCheckRaf) return
      mountCheckRaf = window.requestAnimationFrame(() => {
        mountCheckRaf = 0
        tryAttachPlayerDom()
      })
    })
    mountObserver.observe(root, { childList: true, subtree: true })
  }

  function startWatchLifecycle() {
    mountHud()
    installHistoryHooks()
    ensurePlayerMountObserver()
    checkUrlChange()

    window.setInterval(() => {
      checkUrlChange()
      const videoAlive = Boolean(domCache.video && domCache.video.isConnected)
      const overlayAlive =
        state.pageSegments.length === 0 ||
        Boolean(domCache.layer && domCache.layer.isConnected && domCache.tip && domCache.tip.isConnected)
      if (!videoAlive || !overlayAlive) {
        ensurePlayerMountObserver()
        if (state.pageSegments.length > 0) {
          renderProgressOverlay()
          updateActivePlaybackUI(true)
        }
      }
    }, 4000)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startWatchLifecycle, { once: true })
  } else {
    startWatchLifecycle()
  }
}
