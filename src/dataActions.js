import { KEY_NICKNAME } from './constants.js'
import { renderHud, showToast, updateActivePlaybackUI, updateSearchResultsDom } from './hud.js'
import { ensureVideoViewMeta, extractCurrentVideoMeta, matchSiteForVideo, parseUrlBvidAndPage } from './matcher.js'
import { handshakeSite, siteRequest } from './network.js'
import { getVideoEl, tryApplyPendingSeek } from './player.js'
import { renderProgressOverlay } from './progressOverlay.js'
import { state } from './state.js'
import {
  getCachedVideoSegments,
  getDefaultSite,
  invalidateCachedVideo,
  loadSites,
  projectPageSegmentsLocally,
  setCachedVideoSegments,
  upsertSite,
} from './storage.js'
import { getTagSite, syncTagDraftContext } from './tagDraft.js'
import { computePartStartOffset, localToStreamSec } from './utils.js'

// =========================================================================
// 数据加载（L1 严格拦截无关视频 + L2 整视频缓存切P零请求 + 负缓存）
// =========================================================================
let domMetaRetryTimer = 0
let legacyMigrationTried = false
let searchSeq = 0
const submittingDrafts = new WeakSet()

function optionalNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? Number(value)
    : null
}

function makeSegmentsPayload(segRes, page, previous) {
  const pageSegments = Array.isArray(segRes.page_segments) ? segRes.page_segments : []
  const sessionSegments =
    Array.isArray(segRes.session_segments) && segRes.session_segments.length > 0
      ? segRes.session_segments
      : pageSegments
  return {
    registered: segRes.registered,
    hasSegments: sessionSegments.length > 0,
    sessionId: Number(segRes.session_id) || 0,
    offsetSec: optionalNumber(segRes.offset_sec),
    totalPages: Number(segRes.total_pages) || 1,
    totalDuration: Number(segRes.total_duration) || Number(segRes.part_duration) || 0,
    parts: Array.isArray(segRes.parts) ? segRes.parts : [],
    sessionSegments,
    fallbackPageMap: {
      ...previous?.fallbackPageMap,
      [page]: {
        partStartOffset: optionalNumber(segRes.part_start_offset),
        partDuration: Number(segRes.part_duration) || 0,
        pageSegments,
      },
    },
  }
}

function getRegisteredPageClock(payload, page) {
  if (payload.registered !== true && !(payload.sessionId > 0)) return null
  const part = payload.parts?.find((item) => Number(item.page) === page)
  const fallback = payload.fallbackPageMap?.[page]
  const partStartOffset =
    optionalNumber(part?.start_offset) ??
    (fallback?.partDuration > 0 ? optionalNumber(fallback.partStartOffset) : null)
  const offsetSec = optionalNumber(payload.offsetSec)
  if (partStartOffset === null || offsetSec === null) return null
  return { sessionId: payload.sessionId, offsetSec, partStartOffset }
}

function requestSegments(origin, bvid, page) {
  return siteRequest(origin, 'GET', `/api/v1/segments?bvid=${encodeURIComponent(bvid)}&page=${page}`)
}

export function applyLoadedPayload(site, cached, page, { fromCache }) {
  const projected = projectPageSegmentsLocally(cached, page)
  state.activeSite = site
  syncTagDraftContext()
  state.fromCache = Boolean(fromCache)
  state.sessionId = Number(cached.sessionId) || 0
  state.offsetSec = Number(cached.offsetSec) || 0
  state.totalPages = Number(cached.totalPages) || 1
  state.totalDuration = Number(cached.totalDuration) || 0
  state.parts = Array.isArray(cached.parts) ? cached.parts : []
  state.sessionSegments = Array.isArray(cached.sessionSegments) ? cached.sessionSegments : []
  const clock = getRegisteredPageClock(cached, page)
  state.segmentClock = clock ? { ...clock, origin: site.origin, bvid: state.bvid, page } : null

  if (projected) {
    state.partStartOffset = Number(projected.partStartOffset) || 0
    state.partDuration = Number(projected.partDuration) || 0
    state.pageSegments = Array.isArray(projected.pageSegments) ? projected.pageSegments : []
  } else {
    state.partStartOffset = 0
    state.partDuration = 0
    state.pageSegments = []
  }
  state.lastActiveSegKey = '__loaded__'

  renderProgressOverlay()
  updateActivePlaybackUI(true)
  tryApplyPendingSeek()
  if (state.panelOpen) renderHud()
}

export async function loadSegmentsForCurrentVideo(opts = {}) {
  const { bvid, page } = parseUrlBvidAndPage()
  if (!bvid) return

  if (domMetaRetryTimer) {
    clearTimeout(domMetaRetryTimer)
    domMetaRetryTimer = 0
  }

  const reqSeq = ++state.loadSeq
  const isCurrentLoad = () => {
    const current = parseUrlBvidAndPage()
    return reqSeq === state.loadSeq && current.bvid === bvid && current.page === page
  }
  let sites = loadSites()
  const isSameVideoPartSwitch =
    bvid === state.bvid && page !== state.page && !opts.bypassCache && !opts.force && !opts.forceSite &&
    sites.some((site) => site.enabled && site.origin === state.activeSite?.origin)
  if (bvid !== state.bvid) state.activeSite = null
  state.bvid = bvid
  state.page = page
  state.lastErrorText = ''
  syncTagDraftContext(sites)

  // 切分 P 时优先走 L2 本地缓存投影（0 服务器请求）
  if (isSameVideoPartSwitch) {
    const cached = getCachedVideoSegments(state.activeSite.origin, bvid)
    if (cached) {
      const projected = projectPageSegmentsLocally(cached, page)
      if (projected || !cached.hasSegments) {
        applyLoadedPayload(state.activeSite, cached, page, { fromCache: true })
        return
      }
    }
  }

  // 清理上一视频残留覆盖
  state.pageSegments = []
  state.sessionSegments = []
  state.partDuration = 0
  state.partStartOffset = 0
  state.sessionId = 0
  state.offsetSec = 0
  state.segmentClock = null
  state.totalDuration = 0
  state.totalPages = 1
  state.parts = []
  state.fromCache = false
  state.lastActiveSegKey = '__reset__'
  renderProgressOverlay()
  updateActivePlaybackUI(true)
  if (state.panelOpen) renderHud()

  // 兼容从 v1.3.x 迁移的旧站点：仅执行一次静默握手以拿回过滤规则，之后彻底零冗余请求
  if (!legacyMigrationTried && sites.some((s) => s.enabled && !s.syncedAt)) {
    legacyMigrationTried = true
    const unsynced = sites.find((s) => s.enabled && !s.syncedAt)
    if (unsynced) {
      try {
        const { site } = await handshakeSite(unsynced.origin, { onlyIndexedBvids: unsynced.onlyIndexedBvids })
        sites = upsertSite(site)
      } catch {
        // 离线或地址失效时静默跳过，避免影响看视频
      }
    }
    if (!isCurrentLoad()) return
  }

  let targetSite = opts.forceSite || null
  let matchReason = opts.force ? 'manual' : 'none'

  if (!targetSite) {
    if (opts.force) {
      targetSite = getDefaultSite(sites)
      matchReason = targetSite ? 'manual' : 'no_sites'
    } else {
      const meta = extractCurrentVideoMeta(bvid, getVideoEl)
      // SPA 软导航刚完成时 DOM 里的 UP 信息可能还未更新，纯本地延迟重试 1~3 次（0 网络请求）
      const retryCount = Number(opts._domRetry) || 0
      if (!meta.ownerMid && sites.some((s) => s.enabled) && retryCount < 3) {
        domMetaRetryTimer = window.setTimeout(() => {
          domMetaRetryTimer = 0
          loadSegmentsForCurrentVideo({ _domRetry: retryCount + 1 })
        }, 420)
        return
      }
      const matched = matchSiteForVideo(bvid, meta, sites)
      targetSite = matched.site
      matchReason = matched.reason
    }
  }

  state.activeSite = targetSite
  state.matchReason = matchReason
  syncTagDraftContext(sites)
  if (state.panelOpen) renderHud()

  if (!targetSite) {
    // L1 拦截命中：严格 0 请求发送到服务器！
    updateActivePlaybackUI(true)
    return
  }

  // L2 缓存命中检查（含正缓存与负缓存）
  if (!opts.bypassCache) {
    const cached = getCachedVideoSegments(targetSite.origin, bvid)
    if (cached) {
      const projected = projectPageSegmentsLocally(cached, page)
      if (projected || !cached.hasSegments) {
        applyLoadedPayload(targetSite, cached, page, { fromCache: true })
        return
      }
    }
  }

  try {
    const segRes = await requestSegments(targetSite.origin, bvid, page)
    if (!isCurrentLoad()) return

    const existingCached = getCachedVideoSegments(targetSite.origin, bvid)
    const entry = makeSegmentsPayload(segRes, page, existingCached)
    setCachedVideoSegments(targetSite.origin, bvid, entry)
    applyLoadedPayload(targetSite, entry, page, { fromCache: false })
  } catch (err) {
    if (!isCurrentLoad()) return
    console.warn('[Lycosthenes Helper] 加载打标切片失败:', err)
    state.lastErrorText = `连接站点失败 (${targetSite.name}: ${err.message})`
    updateActivePlaybackUI(true)
    if (state.panelOpen) renderHud()
  }
}

export function getActiveOriginForWrite() {
  return getTagSite()?.origin || ''
}

export async function voteSegment(uuid, dir) {
  const site = getTagSite()
  const origin = site?.origin
  const { bvid, page } = parseUrlBvidAndPage()
  if (!bvid || bvid !== state.bvid || page !== state.page) return
  if (!origin) {
    showToast('请先在「设置」中添加并测试站点', 'error')
    return
  }
  try {
    await siteRequest(origin, 'POST', `/api/v1/segments/${encodeURIComponent(uuid)}/vote`, { direction: dir })
    invalidateCachedVideo(origin, bvid)
    showToast(dir === 1 ? '已点赞该分段 👍' : '已反馈该分段 👎', 'ok', 1800)
    const current = parseUrlBvidAndPage()
    if (current.bvid !== bvid || current.page !== page || getTagSite()?.origin !== origin) return
    await loadSegmentsForCurrentVideo({
      force: true,
      forceSite: site,
      bypassCache: true,
    })
  } catch (e) {
    showToast(`投票失败: ${e.message}`, 'error')
  }
}

export async function searchGames(q, { silentEmpty = false } = {}) {
  const draft = syncTagDraftContext()
  const { origin } = draft
  const mySeq = ++searchSeq
  if (!origin) {
    showToast('请先在「设置」中添加并测试站点', 'error')
    return
  }
  const clean = String(q || '').trim()
  state.searchQuery = clean
  if (!clean) {
    state.searchResults = []
    state.searching = false
    if (!silentEmpty) updateSearchResultsDom()
    return
  }
  state.searching = true
  updateSearchResultsDom()
  try {
    const res = await siteRequest(
      origin,
      'GET',
      `/api/v1/games/search?q=${encodeURIComponent(clean)}&steam=true&external=true`
    )
    if (mySeq !== searchSeq || syncTagDraftContext() !== draft) return
    const list = []
    for (const g of res.local || []) {
      list.push({ source: 'local', id: g.id, name: g.name, sub: g.platforms || '已收录' })
    }
    for (const s of res.steam || []) {
      list.push({ source: 'steam', appid: s.appid, name: s.name, sub: `Steam #${s.appid}` })
    }
    state.searchResults = list.slice(0, 8)
    state.searching = false
    updateSearchResultsDom()
  } catch (e) {
    if (mySeq !== searchSeq || syncTagDraftContext() !== draft) return
    state.searching = false
    updateSearchResultsDom()
    showToast(`搜索游戏失败: ${e.message}`, 'error')
  }
}

export async function selectGameCandidate(item) {
  const draft = syncTagDraftContext()
  const { origin } = draft
  if (!origin || !state.searchResults.includes(item)) return
  try {
    if (item.source === 'local') {
      state.selectedGame = { id: item.id, name: item.name }
    } else if (item.source === 'steam') {
      showToast(`正在绑定 Steam 游戏 ${item.name}…`, 'info', 2000)
      const ensured = await siteRequest(origin, 'POST', '/api/v1/games/steam', {
        appid: item.appid,
        fallback_name: item.name,
      })
      if (syncTagDraftContext() !== draft) return
      state.selectedGame = { id: ensured.id, name: ensured.name }
    }
    state.searchResults = []
    renderHud()
  } catch (e) {
    if (syncTagDraftContext() === draft) showToast(`绑定游戏失败: ${e.message}`, 'error')
  }
}

async function getSubmitTiming({ origin, bvid, page }, videoTitle) {
  const loaded = state.segmentClock
  if (loaded?.origin === origin && loaded.bvid === bvid && loaded.page === page) return loaded

  // 手动打标可能先于章节加载，也可能未命中自动匹配规则。先确认服务端是否已有权威时轴。
  const payload = makeSegmentsPayload(await requestSegments(origin, bvid, page), page)
  const clock = getRegisteredPageClock(payload, page)
  if (clock) return clock
  if (payload.registered !== false || payload.sessionId > 0) {
    throw new Error('服务器未返回当前分 P 的完整时间轴，请重新加载章节后再提交')
  }

  // 未入库视频保留旧版登记流程。各分 P 暂按 B 站时长累计。
  const vd = await ensureVideoViewMeta(bvid)
  if (!Array.isArray(vd?.pages) || !vd.pages.some((part) => Number(part.page || 1) === page)) {
    throw new Error('无法读取当前分 P 的视频信息，请稍后重试')
  }
  return {
    offsetSec: 0,
    partStartOffset: computePartStartOffset(vd, page),
    videoMeta: {
      bvid: vd.bvid || bvid,
      aid: vd.aid || 0,
      title: vd.title || videoTitle,
      cover: vd.pic || '',
      duration: vd.duration || 0,
      pub_date: vd.pubdate || 0,
      owner_mid: vd.owner?.mid || 0,
      owner_name: vd.owner?.name || '',
      parts: vd.pages.map((part) => ({
        cid: part.cid,
        page: Number(part.page) || 1,
        part_title: part.part || `P${part.page || 1}`,
        duration: part.duration || 0,
      })),
    },
  }
}

export async function submitInlineSegment(subTag, note) {
  const draft = syncTagDraftContext()
  const { origin, bvid } = draft
  if (!origin) {
    showToast('请先在「设置」中添加并测试站点', 'error')
    return
  }
  if (!bvid || submittingDrafts.has(draft)) return
  const { markStart, markEnd, selectedGame, draftSubTag, draftNote } = state
  if (!Number.isFinite(markStart) || !Number.isFinite(markEnd) || markEnd <= markStart) {
    showToast('请先设置有效的起点和终点（终点需大于起点）', 'error')
    return
  }
  if (!selectedGame) {
    showToast('请先搜索并选择对应的游戏', 'error')
    return
  }
  const nickname = GM_getValue(KEY_NICKNAME, '') || ''
  submittingDrafts.add(draft)
  try {
    const timing = await getSubmitTiming(draft, document.title)
    if (syncTagDraftContext() !== draft) return
    await siteRequest(origin, 'POST', '/api/v1/segments', {
      session_id: timing.sessionId || undefined,
      bvid,
      start_time: localToStreamSec(markStart, timing),
      end_time: localToStreamSec(markEnd, timing),
      game_id: selectedGame.id,
      sub_tag: (subTag || '').trim() || undefined,
      note: (note || '').trim(),
      nickname,
      video_meta: timing.videoMeta,
    })
    invalidateCachedVideo(origin, bvid)
    showToast('✓ 打标提交成功', 'ok', 3000)
    if (syncTagDraftContext() !== draft) return
    if (state.markStart === markStart && state.markEnd === markEnd && state.selectedGame === selectedGame &&
        state.draftSubTag === draftSubTag && state.draftNote === draftNote) {
      state.markStart = markEnd
      state.markEnd = null
      state.draftSubTag = ''
      state.draftNote = ''
      if (state.activeTab === 'tag') state.activeTab = 'chapters'
    }
    await loadSegmentsForCurrentVideo({
      force: true,
      forceSite: getTagSite(),
      bypassCache: true,
    })
  } catch (e) {
    if (syncTagDraftContext() === draft) showToast(`提交失败: ${e.message}`, 'error')
  } finally {
    submittingDrafts.delete(draft)
  }
}
