import { ALLOWED_GAME_API_PREFIXES } from './constants.js'
import { getOrCreatePrivateId } from './storage.js'
import { normalizeOrigin } from './utils.js'

export function gmRequestJsonOnce(method, url, body, extraHeaders, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, extraHeaders || {})
    let data
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json'
      data = JSON.stringify(body)
    }
    GM_xmlhttpRequest({
      method,
      url,
      data,
      headers,
      withCredentials: url.startsWith('https://api.bilibili.com/'),
      onload(resp) {
        let parsed = {}
        try {
          parsed = JSON.parse(resp.responseText || '{}')
        } catch {
          // ignore non-json
        }
        if (resp.status >= 200 && resp.status < 300) {
          resolve(parsed)
        } else {
          const err = new Error(parsed.error || parsed.message || `HTTP ${resp.status}`)
          err.httpStatus = resp.status
          reject(err)
        }
      },
      onerror(err) {
        const detail = (err && (err.error || err.statusText || err.status)) || ''
        console.warn('[Lycosthenes Helper] GM_xmlhttpRequest onerror:', url, err)
        reject(new Error(`网络请求失败${detail ? ` (${detail})` : ''}`))
      },
      ontimeout() {
        reject(new Error('请求超时'))
      },
      timeout: timeoutMs,
    })
  })
}

export async function gmRequestJson(method, url, body, extraHeaders, opts = {}) {
  const maxAttempts = opts.noRetry ? 1 : method === 'GET' ? 2 : 1
  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await gmRequestJsonOnce(method, url, body, extraHeaders, opts.timeoutMs || 15000)
    } catch (err) {
      lastErr = err
      if (err && typeof err.httpStatus === 'number') throw err
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt))
      }
    }
  }
  throw lastErr
}

export function biliGetJson(url) {
  if (!String(url).startsWith('https://api.bilibili.com/')) {
    return Promise.reject(new Error('仅允许向 https://api.bilibili.com/ 发起本地直连请求'))
  }
  return gmRequestJson('GET', url, null, {
    Referer: 'https://www.bilibili.com/',
    Origin: 'https://www.bilibili.com',
  })
}

export function steamGetJson(url) {
  const s = String(url || '')
  if (!ALLOWED_GAME_API_PREFIXES.some((p) => s.startsWith(p))) {
    return Promise.reject(new Error('仅允许向白名单游戏元数据接口发起本地直连请求'))
  }
  return gmRequestJsonOnce('GET', s, null, {
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  })
}

export function siteRequest(origin, method, path, body, opts) {
  const base = normalizeOrigin(origin)
  if (!base) return Promise.reject(new Error('未配置有效的站点地址'))
  return gmRequestJson(
    method,
    `${base}${path}`,
    body,
    { 'X-Private-User-ID': getOrCreatePrivateId() },
    opts
  )
}

// 与目标服务器握手：拉取 1 次 /api/v1/site/info（及可选的 /api/v1/sessions/tagged-index），提取本地过滤规则
export async function handshakeSite(rawOrigin, { onlyIndexedBvids = false } = {}) {
  const origin = normalizeOrigin(rawOrigin)
  if (!origin) {
    throw new Error('请输入有效的站点地址（例如 https://clip.example.com 或 http://localhost:31629）')
  }
  const t0 = performance.now()
  const info = await siteRequest(origin, 'GET', '/api/v1/site/info', null, {
    noRetry: true,
    timeoutMs: 10000,
  })
  const latencyMs = Math.max(1, Math.round(performance.now() - t0))

  if (
    !info ||
    typeof info !== 'object' ||
    (info.target_up_mid === undefined &&
      info.site_title === undefined &&
      info.backup_sources === undefined &&
      info.gallery_title === undefined)
  ) {
    throw new Error('该地址响应格式不符合 Lycosthenes 实例规范（缺少 /api/v1/site/info 字段）')
  }

  const rawBackups = Array.isArray(info.backup_sources) ? info.backup_sources : []
  const backupSources = rawBackups
    .filter((b) => b && Number(b.mid) > 0)
    .map((b) => ({
      mid: Number(b.mid),
      name: String(b.short_name || b.name || ''),
      titleInclude: String(b.title_include || ''),
      titleExclude: Array.isArray(b.title_exclude) ? b.title_exclude.map(String) : [],
      excludeSeriesIds: Array.isArray(b.exclude_series_ids)
        ? b.exclude_series_ids.map((n) => Number(n)).filter((n) => n > 0)
        : [],
      minDurationSec: Number(b.min_duration_sec) || 0,
    }))

  // 兼容旧版仅配置单 backup_up_mid 的后端
  if (backupSources.length === 0 && Number(info.backup_up_mid) > 0) {
    backupSources.push({
      mid: Number(info.backup_up_mid),
      name: String(info.backup_up_name || ''),
      titleInclude: String(info.backup_title_filter || ''),
      titleExclude: ['合集', '切片'],
      excludeSeriesIds: [],
      minDurationSec: 60,
    })
  }

  let indexedBvids = []
  let indexSyncedAt = 0
  if (onlyIndexedBvids) {
    try {
      const idxRes = await siteRequest(origin, 'GET', '/api/v1/sessions/tagged-index', null, {
        noRetry: true,
        timeoutMs: 12000,
      })
      if (idxRes && idxRes.by_bvid && typeof idxRes.by_bvid === 'object') {
        indexedBvids = Object.keys(idxRes.by_bvid)
        indexSyncedAt = Date.now()
      }
    } catch (e) {
      console.warn('[Lycosthenes Helper] 拉取已收录 BV 索引失败，降级为按主播/规则匹配:', e)
    }
  }

  const siteRecord = {
    origin,
    name: String(info.site_title || info.gallery_title || info.target_up_name || origin.replace(/^https?:\/\//, '')),
    enabled: true,
    targetUpMid: Number(info.target_up_mid) || 0,
    targetUpName: String(info.target_up_name || ''),
    officialSeriesId: Number(info.official_series_id) || 0,
    backupSources,
    onlyIndexedBvids: Boolean(onlyIndexedBvids),
    indexedBvids,
    syncedAt: Date.now(),
    indexSyncedAt,
  }

  return {
    site: siteRecord,
    latencyMs,
    stats: {
      sessions: Number(info.session_count) || 0,
      segments: Number(info.segment_count) || 0,
      indexedBvids: indexedBvids.length,
    },
  }
}
