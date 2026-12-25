import {
  KEY_LEGACY_API_BASE,
  KEY_PRIVATE_ID,
  KEY_SEG_CACHE,
  KEY_SITES,
  SEG_CACHE_MAX_ENTRIES,
  SEG_CACHE_NEG_TTL_MS,
  SEG_CACHE_POS_TTL_MS,
  SERVER_DEFAULT_ORIGIN,
} from './constants.js'
import { normalizeOrigin } from './utils.js'

export function loadSites() {
  let list = []
  try {
    const raw = GM_getValue(KEY_SITES, null)
    if (Array.isArray(raw)) {
      list = raw
    } else if (typeof raw === 'string' && raw.trim()) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) list = parsed
    }
  } catch {
    list = []
  }

  // 兼容从 v1.3.x 升级的旧配置：自动迁移旧 KEY_LEGACY_API_BASE（全新安装保持空数组，0 后台请求）
  if (list.length === 0) {
    const legacy = normalizeOrigin(GM_getValue(KEY_LEGACY_API_BASE, ''))
    const embedded =
      SERVER_DEFAULT_ORIGIN && !SERVER_DEFAULT_ORIGIN.includes('__BILIUP_')
        ? normalizeOrigin(SERVER_DEFAULT_ORIGIN)
        : ''
    const seedOrigin = legacy || embedded
    if (seedOrigin) {
      list = [
        {
          origin: seedOrigin,
          name: seedOrigin.replace(/^https?:\/\//, ''),
          enabled: true,
          isDefault: true,
          targetUpMid: 0,
          targetUpName: '',
          officialSeriesId: 0,
          backupSources: [],
          onlyIndexedBvids: false,
          indexedBvids: [],
          syncedAt: 0,
          indexSyncedAt: 0,
        },
      ]
      saveSites(list)
    }
  }

  return list
    .filter((s) => s && typeof s.origin === 'string' && normalizeOrigin(s.origin))
    .map((s) => ({
      origin: normalizeOrigin(s.origin),
      name: String(s.name || s.origin.replace(/^https?:\/\//, '')),
      enabled: s.enabled !== false,
      isDefault: Boolean(s.isDefault),
      targetUpMid: Number(s.targetUpMid) || 0,
      targetUpName: String(s.targetUpName || ''),
      officialSeriesId: Number(s.officialSeriesId) || 0,
      backupSources: Array.isArray(s.backupSources) ? s.backupSources : [],
      onlyIndexedBvids: Boolean(s.onlyIndexedBvids),
      indexedBvids: Array.isArray(s.indexedBvids) ? s.indexedBvids : [],
      syncedAt: Number(s.syncedAt) || 0,
      indexSyncedAt: Number(s.indexSyncedAt) || 0,
    }))
}

export function saveSites(sites) {
  const clean = (Array.isArray(sites) ? sites : [])
    .map((s) => ({
      origin: normalizeOrigin(s.origin),
      name: String(s.name || ''),
      enabled: s.enabled !== false,
      isDefault: Boolean(s.isDefault),
      targetUpMid: Number(s.targetUpMid) || 0,
      targetUpName: String(s.targetUpName || ''),
      officialSeriesId: Number(s.officialSeriesId) || 0,
      backupSources: Array.isArray(s.backupSources) ? s.backupSources : [],
      onlyIndexedBvids: Boolean(s.onlyIndexedBvids),
      indexedBvids: Array.isArray(s.indexedBvids) ? s.indexedBvids : [],
      syncedAt: Number(s.syncedAt) || 0,
      indexSyncedAt: Number(s.indexSyncedAt) || 0,
    }))
    .filter((s) => s.origin)

  if (clean.length > 0 && !clean.some((s) => s.isDefault)) {
    clean[0].isDefault = true
  }
  GM_setValue(KEY_SITES, JSON.stringify(clean))
  const defSite = clean.find((s) => s.isDefault) || clean[0]
  if (defSite) {
    GM_setValue(KEY_LEGACY_API_BASE, defSite.origin)
  }
  return clean
}

export function upsertSite(siteData) {
  const origin = normalizeOrigin(siteData && siteData.origin)
  if (!origin) return loadSites()
  const sites = loadSites()
  const idx = sites.findIndex((s) => s.origin === origin)
  if (idx >= 0) {
    sites[idx] = Object.assign({}, sites[idx], siteData, { origin })
  } else {
    sites.push(
      Object.assign(
        {
          origin,
          name: origin.replace(/^https?:\/\//, ''),
          enabled: true,
          isDefault: sites.length === 0,
          targetUpMid: 0,
          targetUpName: '',
          officialSeriesId: 0,
          backupSources: [],
          onlyIndexedBvids: false,
          indexedBvids: [],
          syncedAt: 0,
          indexSyncedAt: 0,
        },
        siteData,
        { origin }
      )
    )
  }
  return saveSites(sites)
}

export function getDefaultSite(sitesOpt) {
  const sites = sitesOpt || loadSites()
  return sites.find((s) => s.enabled && s.isDefault) || sites.find((s) => s.enabled) || sites[0] || null
}

export function getOrCreatePrivateId() {
  let id = (GM_getValue(KEY_PRIVATE_ID, '') || '').trim()
  if (id.length < 16) {
    const arr = new Uint8Array(20)
    crypto.getRandomValues(arr)
    id = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
    GM_setValue(KEY_PRIVATE_ID, id)
  }
  return id
}

export function setPrivateId(id) {
  const clean = String(id || '').trim()
  if (clean.length >= 8) {
    GM_setValue(KEY_PRIVATE_ID, clean)
  }
}

// =========================================================================
// L2 本地整视频缓存（内存 + GM_setValue LRU，支持切 P 零请求 & 负缓存）
// =========================================================================
const segMemCache = new Map()
let segDiskCacheLoaded = false

export function resetSegCacheForTest() {
  segMemCache.clear()
  segDiskCacheLoaded = false
}

export function loadSegDiskCache() {
  if (segDiskCacheLoaded) return
  segDiskCacheLoaded = true
  try {
    const raw = GM_getValue(KEY_SEG_CACHE, '')
    if (!raw) return
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!obj || typeof obj !== 'object') return
    const now = Date.now()
    for (const [k, v] of Object.entries(obj)) {
      if (!v || typeof v !== 'object') continue
      const ttl = v.hasSegments ? SEG_CACHE_POS_TTL_MS : SEG_CACHE_NEG_TTL_MS
      if (now - Number(v.ts || 0) < ttl) {
        segMemCache.set(k, v)
      }
    }
  } catch {
    // ignore corrupted cache
  }
}

export function persistSegDiskCache() {
  try {
    // 按 ts 保留最新 SEG_CACHE_MAX_ENTRIES 条
    const entries = Array.from(segMemCache.entries())
      .sort((a, b) => (Number(b[1].ts) || 0) - (Number(a[1].ts) || 0))
      .slice(0, SEG_CACHE_MAX_ENTRIES)
    segMemCache.clear()
    const obj = {}
    for (const [k, v] of entries) {
      segMemCache.set(k, v)
      obj[k] = v
    }
    GM_setValue(KEY_SEG_CACHE, JSON.stringify(obj))
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedVideoSegments(origin, bvid) {
  loadSegDiskCache()
  const key = `${origin}::${bvid}`
  const item = segMemCache.get(key)
  if (!item) return null
  const ttl = item.hasSegments ? SEG_CACHE_POS_TTL_MS : SEG_CACHE_NEG_TTL_MS
  if (Date.now() - Number(item.ts || 0) > ttl) {
    segMemCache.delete(key)
    return null
  }
  return item
}

export function setCachedVideoSegments(origin, bvid, payload) {
  loadSegDiskCache()
  const key = `${origin}::${bvid}`
  segMemCache.set(key, Object.assign({ ts: Date.now() }, payload))
  persistSegDiskCache()
}

export function invalidateCachedVideo(origin, bvid) {
  loadSegDiskCache()
  if (origin && bvid) {
    segMemCache.delete(`${origin}::${bvid}`)
  } else if (origin) {
    for (const k of Array.from(segMemCache.keys())) {
      if (k.startsWith(`${origin}::`)) segMemCache.delete(k)
    }
  } else {
    segMemCache.clear()
  }
  persistSegDiskCache()
}

// 在浏览器本地把整场 sessionSegments 投影到指定分 P（切 P 时 0 服务器请求）
export function projectPageSegmentsLocally(cached, pageNum) {
  const parts = Array.isArray(cached.parts) ? cached.parts : []
  const part = parts.find((p) => Number(p.page) === Number(pageNum))
  if (!part || !Number(part.duration)) {
    if (cached.fallbackPageMap && cached.fallbackPageMap[pageNum]) {
      return cached.fallbackPageMap[pageNum]
    }
    return null
  }
  const partStart = Number(part.start_offset) || 0
  const partDur = Number(part.duration) || 0
  const partEnd = partStart + partDur
  const offsetSec = Number(cached.offsetSec) || 0
  const projected = []
  for (const sp of cached.sessionSegments || []) {
    const vStart = (Number(sp.start_time) || 0) - offsetSec
    const vEnd = (Number(sp.end_time) || 0) - offsetSec
    const iStart = Math.max(vStart, partStart)
    const iEnd = Math.min(vEnd, partEnd)
    if (iEnd - iStart >= 1) {
      projected.push(
        Object.assign({}, sp, {
          local_start: Math.round(iStart - partStart),
          local_end: Math.round(iEnd - partStart),
        })
      )
    }
  }
  return {
    partStartOffset: partStart,
    partDuration: partDur,
    pageSegments: projected,
  }
}
