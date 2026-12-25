export function normalizeOrigin(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  try {
    const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:(?:\/\/|[^\d/])/i.test(s)
    const withProto = hasExplicitScheme ? s : `https://${s}`
    const u = new URL(withProto)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.origin
  } catch {
    return ''
  }
}

export function fmtTime(sec) {
  const total = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const p = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`
}

export function fmtDuration(sec) {
  const total = Math.max(0, Math.round(sec || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return m > 0 ? `${h}小时${m}分` : `${h}小时`
  if (m > 0) return s > 0 ? `${m}分${s}秒` : `${m}分`
  return `${s}秒`
}

export function fmtRelativeTime(ts, nowMs = Date.now()) {
  if (!ts) return '未同步'
  const diff = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`
  return `${Math.floor(diff / 86400)}天前`
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function computePartStartOffset(videoData, pageNum) {
  if (!videoData || !Array.isArray(videoData.pages)) return 0
  let acc = 0
  for (const p of videoData.pages) {
    if ((Number(p.page) || 1) === pageNum) return acc
    acc += Number(p.duration) || 0
  }
  return 0
}

export function localToStreamSec(localSec, { offsetSec, partStartOffset }) {
  return localSec + (Number(offsetSec) || 0) + (Number(partStartOffset) || 0)
}

export function segGameName(seg) {
  return (seg && (seg.game_name || (seg.game && seg.game.name))) || '未知环节'
}

export function segGameColor(seg) {
  return (seg && (seg.game_color || (seg.game && seg.game.color))) || '#38bdf8'
}

export function segFullDurationSec(seg) {
  if (!seg) return 0
  if (seg.duration_sec !== undefined && seg.duration_sec !== null && Number(seg.duration_sec) > 0) {
    return Number(seg.duration_sec)
  }
  if (seg.end_time > seg.start_time) return Math.round(seg.end_time - seg.start_time)
  if (seg.local_end > seg.local_start) return Math.round(seg.local_end - seg.local_start)
  return 0
}

export function fmtSegRangeLabel(seg, totalPages = 1) {
  const hasMulti = totalPages > 1 && Number(seg.start_page) > 0
  if (hasMulti) {
    const sp = Number(seg.start_page)
    const ep = Number(seg.end_page) || sp
    const sl = fmtTime(seg.start_local)
    const el = fmtTime(seg.end_local)
    if (ep !== sp) return `P${sp} ${sl} → P${ep} ${el}`
    return `P${sp} ${sl} - ${el}`
  }
  const startSec = seg.start_local !== undefined ? seg.start_local : seg.local_start ?? seg.start_time ?? 0
  const endSec = seg.end_local !== undefined ? seg.end_local : seg.local_end ?? seg.end_time ?? 0
  return `${fmtTime(startSec)} - ${fmtTime(endSec)}`
}

export function isEditableTarget(target) {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return false
}
