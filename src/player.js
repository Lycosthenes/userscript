import { PENDING_SEEK_STORAGE_KEY } from './constants.js'
import { parseUrlBvidAndPage } from './matcher.js'
import { domCache, state } from './state.js'
import { fmtTime, localToStreamSec, segGameName } from './utils.js'

let notifyToast = () => {}

export function registerPlayerToast(fn) {
  notifyToast = fn
}

export function getVideoEl() {
  if (domCache.video && domCache.video.isConnected) return domCache.video
  domCache.video = document.querySelector('bwp-video') || document.querySelector('video')
  return domCache.video
}

export function getCurrentLocalSec() {
  const v = getVideoEl()
  return v && !Number.isNaN(v.currentTime) ? Math.floor(v.currentTime) : 0
}

export function getCurrentStreamSec() {
  return localToStreamSec(getCurrentLocalSec(), state)
}

export function seekToLocalSec(sec) {
  const v = getVideoEl()
  if (v) v.currentTime = Math.max(0, sec)
}

export function getProgressDuration() {
  const video = getVideoEl()
  return (
    (video && video.duration && !Number.isNaN(video.duration) && video.duration) ||
    state.partDuration ||
    0
  )
}

export function findActiveSegment(curSec) {
  return state.pageSegments.find((s) => curSec >= s.local_start && curSec <= s.local_end) || null
}

// =========================================================================
// 跨分 P 精准跳转游戏真实开头
// =========================================================================
let pendingSeek = null
let pendingSeekRecheckTimer = 0

export function loadPendingSeekFromStorage() {
  if (pendingSeek) return pendingSeek
  try {
    const raw = sessionStorage.getItem(PENDING_SEEK_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && parsed.bvid && Date.now() - Number(parsed.ts || 0) < 15000) {
      pendingSeek = parsed
      return pendingSeek
    }
    sessionStorage.removeItem(PENDING_SEEK_STORAGE_KEY)
  } catch {
    // ignore
  }
  return null
}

export function setPendingSeek(info) {
  pendingSeek = info
  if (pendingSeekRecheckTimer) {
    clearTimeout(pendingSeekRecheckTimer)
    pendingSeekRecheckTimer = 0
  }
  try {
    if (info) {
      sessionStorage.setItem(PENDING_SEEK_STORAGE_KEY, JSON.stringify(info))
    } else {
      sessionStorage.removeItem(PENDING_SEEK_STORAGE_KEY)
    }
  } catch {
    // ignore
  }
}

export function tryApplyPendingSeek() {
  const req = loadPendingSeekFromStorage()
  if (!req) return
  if (Date.now() - Number(req.ts || 0) > 15000) {
    setPendingSeek(null)
    return
  }
  const { bvid, page } = parseUrlBvidAndPage()
  if (bvid !== req.bvid || page !== Number(req.page)) return

  const v = getVideoEl()
  if (!v || v.readyState < 1) return

  const targetSec = Math.max(0, Number(req.sec) || 0)
  if (Math.abs(v.currentTime - targetSec) > 1.5) {
    v.currentTime = targetSec
  }

  if (!pendingSeekRecheckTimer) {
    pendingSeekRecheckTimer = window.setTimeout(() => {
      pendingSeekRecheckTimer = 0
      const cur = pendingSeek
      if (!cur) return
      const nowInfo = parseUrlBvidAndPage()
      const curV = getVideoEl()
      if (curV && nowInfo.bvid === cur.bvid && nowInfo.page === Number(cur.page)) {
        if (Math.abs(curV.currentTime - targetSec) > 3) {
          curV.currentTime = targetSec
        }
      }
      setPendingSeek(null)
    }, 380)
  }
}

export function findBiliPartItem(targetPage, targetCid) {
  if (targetCid > 0) {
    const byCid = document.querySelector(`.video-pod__list .simple-base-item[data-key="${targetCid}"]`)
    if (byCid) return byCid
  }
  const podItems = document.querySelectorAll('.video-pod__list .simple-base-item')
  if (podItems.length >= targetPage && targetPage >= 1) {
    return podItems[targetPage - 1]
  }
  const legacyItems = document.querySelectorAll('.multi-page .list-box li, .list-box li')
  if (legacyItems.length >= targetPage && targetPage >= 1) {
    return legacyItems[targetPage - 1]
  }
  return null
}

export function jumpToSegmentStart(seg) {
  if (!seg) return
  if (seg.in_video === false) {
    notifyToast('该游戏片段不在当前视频分P范围内', 'error')
    return
  }
  const targetPage = Number(seg.start_page) || state.page
  const targetLocal = Math.max(
    0,
    Math.floor(
      seg.start_local !== undefined && seg.start_local !== null
        ? Number(seg.start_local)
        : Number(seg.local_start) || 0
    )
  )
  const targetCid = Number(seg.start_cid) || 0
  const name = segGameName(seg)

  if (targetPage === state.page) {
    setPendingSeek(null)
    seekToLocalSec(targetLocal)
    notifyToast(`已跳至 ${name} 开头 (${fmtTime(targetLocal)})`, 'info', 1800)
    return
  }

  setPendingSeek({
    bvid: state.bvid,
    page: targetPage,
    sec: targetLocal,
    gameName: name,
    ts: Date.now(),
  })
  const partItem = findBiliPartItem(targetPage, targetCid)
  if (partItem) {
    notifyToast(`切至 P${targetPage} · ${name} 开头 (${fmtTime(targetLocal)})`, 'info', 2200)
    partItem.click()
    return
  }
  location.href = `https://www.bilibili.com/video/${encodeURIComponent(state.bvid)}/?p=${targetPage}&t=${targetLocal}`
}
