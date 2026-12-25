import { REPLAY_TITLE_RE } from './constants.js'
import { biliGetJson } from './network.js'
import { state } from './state.js'
import { loadSites } from './storage.js'

export function parseUrlBvidAndPage(pathname = location.pathname, search = location.search) {
  const m = String(pathname || '').match(/\/video\/(BV[0-9A-Za-z]{10})/)
  const sp = new URLSearchParams(search || '')
  const p = Math.max(1, parseInt(sp.get('p') || '1', 10) || 1)
  return { bvid: m ? m[1] : '', page: p }
}

export function readInitialVideoData(bvid) {
  try {
    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window
    const vd = win.__INITIAL_STATE__ && win.__INITIAL_STATE__.videoData
    if (vd && vd.bvid === bvid) {
      return vd
    }
  } catch {
    // ignore
  }
  return null
}

// 纯本地读取当前视频的 UP UID、标题、时长、合集 ID 与分 P 数（0 网络请求）
export function extractCurrentVideoMeta(bvid, getVideoElFn) {
  const vd = readInitialVideoData(bvid)
  if (vd) {
    const pages = Array.isArray(vd.pages) ? vd.pages : []
    return {
      source: 'initial_state',
      bvid,
      ownerMid: Number(vd.owner && vd.owner.mid) || 0,
      ownerName: String((vd.owner && vd.owner.name) || ''),
      title: String(vd.title || ''),
      duration: Number(vd.duration) || 0,
      seasonId: Number(vd.ugc_season && vd.ugc_season.id) || 0,
      seriesId: Number(vd.series_id) || 0,
      pageCount: pages.length || 1,
    }
  }

  // SPA 切到新视频时 __INITIAL_STATE__ 可能滞后，改为纯本地读取已渲染 DOM
  let ownerMid = 0
  const upLinks = document.querySelectorAll(
    '.up-info-container a[href*="space.bilibili.com/"], .up-detail-top a[href*="space.bilibili.com/"], .membersinfo-upcard a[href*="space.bilibili.com/"]'
  )
  for (const a of upLinks) {
    const m = String(a.getAttribute('href') || '').match(/space\.bilibili\.com\/(\d+)/)
    if (m) {
      ownerMid = Number(m[1]) || 0
      break
    }
  }

  const titleEl = document.querySelector('h1.video-title, .video-title')
  const title = ((titleEl && titleEl.textContent) || document.title || '').trim()
  const video = typeof getVideoElFn === 'function' ? getVideoElFn() : null
  const duration = video && video.duration && !Number.isNaN(video.duration) ? Math.floor(video.duration) : 0
  const podItems = document.querySelectorAll('.video-pod__list .simple-base-item')
  const pageCount = podItems.length || 1

  let seasonId = 0
  const podLink = document.querySelector('.video-pod a[href*="season_id="], .video-pod a[href*="sid="]')
  if (podLink) {
    const m = String(podLink.getAttribute('href') || '').match(/(?:season_id|sid)=(\d+)/)
    if (m) seasonId = Number(m[1]) || 0
  }

  return {
    source: 'dom',
    bvid,
    ownerMid,
    ownerName: '',
    title,
    duration,
    seasonId,
    seriesId: 0,
    pageCount,
  }
}

// 根据各站点已同步的规则，在浏览器本地判断当前视频是否应请求某站点（不命中则严格 0 请求）
export function matchSiteForVideo(bvid, meta, sites) {
  const enabledSites = (sites || loadSites()).filter((s) => s.enabled)
  if (enabledSites.length === 0) {
    return { site: null, reason: 'no_sites' }
  }

  for (const site of enabledSites) {
    // L3 极致省流模式：仅在已同步的收录 BV 白名单内才自动发请求
    if (site.onlyIndexedBvids && Array.isArray(site.indexedBvids) && site.indexedBvids.length > 0) {
      if (site.indexedBvids.includes(bvid)) {
        return { site, reason: 'bvid_index' }
      }
      continue
    }

    // 尚未完成首次握手的站点不盲目对无关视频发请求
    if (!site.syncedAt && !site.targetUpMid && (!site.backupSources || site.backupSources.length === 0)) {
      continue
    }

    if (!meta || !meta.ownerMid) continue

    // 1. 匹配官方主播 UID
    if (site.targetUpMid > 0 && meta.ownerMid === site.targetUpMid) {
      if (
        site.officialSeriesId > 0 &&
        (meta.seasonId === site.officialSeriesId || meta.seriesId === site.officialSeriesId)
      ) {
        return { site, reason: 'official_series' }
      }
      // 排除同主播的日常短视频/切片，仅放行具备直播回放特征或长视频/多分P录播
      if (REPLAY_TITLE_RE.test(meta.title) || meta.pageCount >= 2 || meta.duration >= 1800) {
        return { site, reason: 'official_replay' }
      }
    }

    // 2. 匹配第三方录播源（完全复用服务端过滤条件）
    for (const bs of site.backupSources || []) {
      if (Number(bs.mid) !== meta.ownerMid) continue
      if (bs.titleInclude && !meta.title.includes(bs.titleInclude)) continue
      if (Array.isArray(bs.titleExclude) && bs.titleExclude.some((kw) => kw && meta.title.includes(kw))) {
        continue
      }
      if (Array.isArray(bs.excludeSeriesIds) && meta.seasonId > 0 && bs.excludeSeriesIds.includes(meta.seasonId)) {
        continue
      }
      if (bs.minDurationSec > 0 && meta.duration > 0 && meta.duration < bs.minDurationSec) {
        continue
      }
      return { site, reason: 'backup_source' }
    }
  }

  return { site: null, reason: 'none' }
}

export async function ensureVideoViewMeta(bvid) {
  if (state.videoViewCache && state.videoViewCache.bvid === bvid) {
    return state.videoViewCache
  }
  const vd = readInitialVideoData(bvid)
  if (vd && Array.isArray(vd.pages) && vd.pages.length > 0) {
    state.videoViewCache = vd
    return vd
  }
  const resp = await biliGetJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`)
  if (resp && resp.code === 0 && resp.data) {
    state.videoViewCache = resp.data
    return resp.data
  }
  return null
}
