import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  KEY_LEGACY_API_BASE,
  KEY_PRIVATE_ID,
  KEY_SEG_CACHE,
  KEY_SITES,
  SEG_CACHE_MAX_ENTRIES,
  SEG_CACHE_NEG_TTL_MS,
  SEG_CACHE_POS_TTL_MS,
} from '../src/constants.js'
import { matchSiteForVideo, parseUrlBvidAndPage } from '../src/matcher.js'
import { USERSCRIPT_HEADER, USERSCRIPT_VERSION } from '../src/meta.js'
import { biliGetJson, handshakeSite, siteRequest, steamGetJson } from '../src/network.js'
import {
  getCachedVideoSegments,
  getDefaultSite,
  getOrCreatePrivateId,
  invalidateCachedVideo,
  loadSites,
  projectPageSegmentsLocally,
  resetSegCacheForTest,
  saveSites,
  setCachedVideoSegments,
  setPrivateId,
  upsertSite,
} from '../src/storage.js'
import {
  computePartStartOffset,
  escapeHtml,
  fmtDuration,
  fmtRelativeTime,
  fmtSegRangeLabel,
  fmtTime,
  normalizeOrigin,
  segFullDurationSec,
  segGameColor,
  segGameName,
} from '../src/utils.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

// =========================================================================
// GM_* minimal test harness
// =========================================================================
const gmStore = new Map()
let mockHttpHandler = null

globalThis.GM_getValue = (key, defVal) => (gmStore.has(key) ? gmStore.get(key) : defVal)
globalThis.GM_setValue = (key, val) => {
  gmStore.set(key, val)
}
globalThis.GM_xmlhttpRequest = (opts) => {
  if (!mockHttpHandler) {
    throw new Error('Unexpected GM_xmlhttpRequest call without mock handler')
  }
  mockHttpHandler(opts)
}

function resetHarness() {
  gmStore.clear()
  resetSegCacheForTest()
  mockHttpHandler = null
}

// =========================================================================
// 1. utils.js
// =========================================================================
describe('utils', () => {
  it('normalizeOrigin normalizes valid http/https URLs and rejects invalid ones', () => {
    assert.equal(normalizeOrigin('https://clip.example.com/workbench/BV1xx?t=10'), 'https://clip.example.com')
    assert.equal(normalizeOrigin('http://localhost:31629/'), 'http://localhost:31629')
    assert.equal(normalizeOrigin('clip.example.com'), 'https://clip.example.com')
    assert.equal(normalizeOrigin('javascript:alert(1)'), '')
    assert.equal(normalizeOrigin('ftp://example.com'), '')
    assert.equal(normalizeOrigin('   '), '')
  })

  it('fmtTime and fmtDuration format timestamps and human durations cleanly', () => {
    assert.equal(fmtTime(0), '00:00')
    assert.equal(fmtTime(65), '01:05')
    assert.equal(fmtTime(3661), '01:01:01')
    assert.equal(fmtTime(-10), '00:00')

    assert.equal(fmtDuration(45), '45秒')
    assert.equal(fmtDuration(120), '2分')
    assert.equal(fmtDuration(125), '2分5秒')
    assert.equal(fmtDuration(3600), '1小时')
    assert.equal(fmtDuration(3720), '1小时2分')
  })

  it('fmtRelativeTime and escapeHtml behave safely', () => {
    const now = 1_700_000_000_000
    assert.equal(fmtRelativeTime(0, now), '未同步')
    assert.equal(fmtRelativeTime(now - 30_000, now), '刚刚')
    assert.equal(fmtRelativeTime(now - 5 * 60_000, now), '5分钟前')
    assert.equal(fmtRelativeTime(now - 2 * 3600_000, now), '2小时前')
    assert.equal(fmtRelativeTime(now - 3 * 86400_000, now), '3天前')

    assert.equal(escapeHtml(`<script>"'&`), '&lt;script&gt;&quot;&#39;&amp;')
  })

  it('computePartStartOffset sums prior page durations', () => {
    const vd = {
      pages: [
        { page: 1, duration: 1800 },
        { page: 2, duration: 2400 },
        { page: 3, duration: 900 },
      ],
    }
    assert.equal(computePartStartOffset(vd, 1), 0)
    assert.equal(computePartStartOffset(vd, 2), 1800)
    assert.equal(computePartStartOffset(vd, 3), 4200)
    assert.equal(computePartStartOffset(vd, 99), 0)
    assert.equal(computePartStartOffset(null, 2), 0)
  })

  it('segment formatting helpers handle single-P, multi-P, and cross-P segments', () => {
    assert.equal(segGameName({ game_name: 'Hades' }), 'Hades')
    assert.equal(segGameName({ game: { name: 'Balatro' } }), 'Balatro')
    assert.equal(segGameName({}), '未知环节')

    assert.equal(segGameColor({ game_color: '#ff0000' }), '#ff0000')
    assert.equal(segGameColor({ game: { color: '#00ff00' } }), '#00ff00')
    assert.equal(segGameColor({}), '#38bdf8')

    assert.equal(segFullDurationSec({ duration_sec: 500 }), 500)
    assert.equal(segFullDurationSec({ start_time: 100, end_time: 400 }), 300)
    assert.equal(segFullDurationSec({ local_start: 10, local_end: 70 }), 60)

    assert.equal(
      fmtSegRangeLabel({ start_page: 1, end_page: 2, start_local: 3500, end_local: 600 }, 3),
      'P1 58:20 → P2 10:00'
    )
    assert.equal(
      fmtSegRangeLabel({ start_page: 2, end_page: 2, start_local: 60, end_local: 180 }, 3),
      'P2 01:00 - 03:00'
    )
    assert.equal(fmtSegRangeLabel({ local_start: 60, local_end: 180 }, 1), '01:00 - 03:00')
  })
})

// =========================================================================
// 2. storage.js (sites, private ID, L2 cache, local page projection)
// =========================================================================
describe('storage', () => {
  beforeEach(resetHarness)

  it('fresh install returns empty site list (0 background requests)', () => {
    assert.deepEqual(loadSites(), [])
    assert.equal(getDefaultSite(), null)
  })

  it('migrates legacy KEY_LEGACY_API_BASE on first load', () => {
    gmStore.set(KEY_LEGACY_API_BASE, 'https://legacy.example.com/foo')
    const sites = loadSites()
    assert.equal(sites.length, 1)
    assert.equal(sites[0].origin, 'https://legacy.example.com')
    assert.equal(sites[0].isDefault, true)
    assert.equal(sites[0].syncedAt, 0)
  })

  it('upsertSite deduplicates by normalized origin and maintains default site', () => {
    upsertSite({ origin: 'https://a.example.com/', name: 'Site A', targetUpMid: 100 })
    upsertSite({ origin: 'https://b.example.com', name: 'Site B', targetUpMid: 200 })
    upsertSite({ origin: 'https://a.example.com', targetUpMid: 101 })

    const sites = loadSites()
    assert.equal(sites.length, 2)
    assert.equal(sites[0].name, 'Site A')
    assert.equal(sites[0].targetUpMid, 101)
    assert.equal(sites[0].isDefault, true)
    assert.equal(sites[1].isDefault, false)
    assert.equal(getDefaultSite().origin, 'https://a.example.com')

    // Disabling default falls back to next enabled site
    sites[0].enabled = false
    saveSites(sites)
    assert.equal(getDefaultSite().origin, 'https://b.example.com')
  })

  it('getOrCreatePrivateId generates persistent hex ID and setPrivateId validates length', () => {
    const id1 = getOrCreatePrivateId()
    assert.match(id1, /^[0-9a-f]{40}$/)
    assert.equal(getOrCreatePrivateId(), id1)

    setPrivateId('short')
    assert.equal(gmStore.get(KEY_PRIVATE_ID), id1)

    setPrivateId('my-custom-private-key-1234')
    assert.equal(getOrCreatePrivateId(), 'my-custom-private-key-1234')
  })

  it('L2 cache enforces positive/negative TTLs, LRU cap, and scoped invalidation', () => {
    const originA = 'https://a.example.com'
    const originB = 'https://b.example.com'

    setCachedVideoSegments(originA, 'BV1pos123456', { hasSegments: true, sessionSegments: [{ uuid: 'u1' }] })
    setCachedVideoSegments(originA, 'BV1neg123456', { hasSegments: false, sessionSegments: [] })
    setCachedVideoSegments(originB, 'BV1oth123456', { hasSegments: true, sessionSegments: [{ uuid: 'u2' }] })

    assert.equal(getCachedVideoSegments(originA, 'BV1pos123456').hasSegments, true)
    assert.equal(getCachedVideoSegments(originA, 'BV1neg123456').hasSegments, false)

    // Simulate expired negative entry on disk reload
    const disk = JSON.parse(gmStore.get(KEY_SEG_CACHE))
    disk[`${originA}::BV1neg123456`].ts = Date.now() - SEG_CACHE_NEG_TTL_MS - 1000
    disk[`${originA}::BV1pos123456`].ts = Date.now() - SEG_CACHE_POS_TTL_MS + 60_000
    gmStore.set(KEY_SEG_CACHE, JSON.stringify(disk))
    resetSegCacheForTest()

    assert.equal(getCachedVideoSegments(originA, 'BV1neg123456'), null)
    assert.notEqual(getCachedVideoSegments(originA, 'BV1pos123456'), null)

    // Scoped invalidation
    invalidateCachedVideo(originA, 'BV1pos123456')
    assert.equal(getCachedVideoSegments(originA, 'BV1pos123456'), null)
    assert.notEqual(getCachedVideoSegments(originB, 'BV1oth123456'), null)

    // LRU cap enforcement
    resetHarness()
    const baseTs = Date.now()
    for (let i = 0; i < SEG_CACHE_MAX_ENTRIES + 5; i++) {
      setCachedVideoSegments(originA, `BV1000000${String(i).padStart(3, '0')}`, {
        ts: baseTs + i * 10,
        hasSegments: true,
        sessionSegments: [],
      })
    }
    const persisted = JSON.parse(gmStore.get(KEY_SEG_CACHE))
    assert.equal(Object.keys(persisted).length, SEG_CACHE_MAX_ENTRIES)
    assert.equal(getCachedVideoSegments(originA, 'BV1000000000'), null)
    assert.notEqual(getCachedVideoSegments(originA, `BV1000000${String(SEG_CACHE_MAX_ENTRIES + 4).padStart(3, '0')}`), null)
  })

  it('projectPageSegmentsLocally projects cross-P segments with offsetSec accurately', () => {
    const cached = {
      offsetSec: 100,
      parts: [
        { page: 1, start_offset: 0, duration: 1000 },
        { page: 2, start_offset: 1000, duration: 1000 },
      ],
      sessionSegments: [
        // Stream 150..1300 -> video 50..1200 -> P1: 50..1000, P2: 0..200
        { uuid: 'cross', start_time: 150, end_time: 1300, game_name: 'Elden Ring' },
        // Stream 1400..1600 -> video 1300..1500 -> P2 only: 300..500
        { uuid: 'p2only', start_time: 1400, end_time: 1600, game_name: 'Balatro' },
      ],
      fallbackPageMap: {
        3: { partStartOffset: 2000, partDuration: 500, pageSegments: [{ uuid: 'fb' }] },
      },
    }

    const p1 = projectPageSegmentsLocally(cached, 1)
    assert.equal(p1.partStartOffset, 0)
    assert.equal(p1.partDuration, 1000)
    assert.equal(p1.pageSegments.length, 1)
    assert.equal(p1.pageSegments[0].local_start, 50)
    assert.equal(p1.pageSegments[0].local_end, 1000)

    const p2 = projectPageSegmentsLocally(cached, 2)
    assert.equal(p2.partStartOffset, 1000)
    assert.equal(p2.pageSegments.length, 2)
    assert.equal(p2.pageSegments[0].local_start, 0)
    assert.equal(p2.pageSegments[0].local_end, 200)
    assert.equal(p2.pageSegments[1].local_start, 300)
    assert.equal(p2.pageSegments[1].local_end, 500)

    // Missing part falls back to fallbackPageMap
    const p3 = projectPageSegmentsLocally(cached, 3)
    assert.equal(p3.pageSegments[0].uuid, 'fb')
    assert.equal(projectPageSegmentsLocally(cached, 4), null)
  })
})

// =========================================================================
// 3. matcher.js (URL parsing + L1 / L3 matching rules)
// =========================================================================
describe('matcher', () => {
  beforeEach(resetHarness)

  it('parseUrlBvidAndPage extracts bvid and 1-based page number', () => {
    assert.deepEqual(parseUrlBvidAndPage('/video/BV1AbCdEf123/', '?p=3&t=42'), {
      bvid: 'BV1AbCdEf123',
      page: 3,
    })
    assert.deepEqual(parseUrlBvidAndPage('/video/BV1AbCdEf123', '?p=-2'), {
      bvid: 'BV1AbCdEf123',
      page: 1,
    })
    assert.deepEqual(parseUrlBvidAndPage('/bangumi/play/ep123', ''), {
      bvid: '',
      page: 1,
    })
  })

  it('matchSiteForVideo enforces L1 official/backup filters and L3 bvid whitelist', () => {
    const baseSite = {
      origin: 'https://clip.example.com',
      name: 'Demo',
      enabled: true,
      isDefault: true,
      targetUpMid: 7026006,
      officialSeriesId: 9988,
      backupSources: [
        {
          mid: 123456,
          name: '录播组',
          titleInclude: '录播',
          titleExclude: ['切片', '合集'],
          excludeSeriesIds: [555],
          minDurationSec: 600,
        },
      ],
      onlyIndexedBvids: false,
      indexedBvids: [],
      syncedAt: Date.now(),
    }

    // No sites
    assert.deepEqual(matchSiteForVideo('BV1AbCdEf1234', { ownerMid: 7026006 }, []), {
      site: null,
      reason: 'no_sites',
    })

    // Official series match even for short video
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 7026006, title: '杂谈', seasonId: 9988, seriesId: 0, pageCount: 1, duration: 120 },
        [baseSite]
      ).reason,
      'official_series'
    )

    // Official replay match by title / multi-page / duration
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 7026006, title: '2026年5月1日直播回放', seasonId: 0, seriesId: 0, pageCount: 1, duration: 500 },
        [baseSite]
      ).reason,
      'official_replay'
    )
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 7026006, title: '日常短切片', seasonId: 0, seriesId: 0, pageCount: 1, duration: 300 },
        [baseSite]
      ).site,
      null
    )

    // Backup source filter: include / exclude / series / minDuration
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 123456, title: '某某录播完整版', seasonId: 0, pageCount: 1, duration: 3600 },
        [baseSite]
      ).reason,
      'backup_source'
    )
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 123456, title: '某某录播切片', seasonId: 0, pageCount: 1, duration: 3600 },
        [baseSite]
      ).site,
      null
    )
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 123456, title: '某某录播完整版', seasonId: 555, pageCount: 1, duration: 3600 },
        [baseSite]
      ).site,
      null
    )
    assert.equal(
      matchSiteForVideo(
        'BV1AbCdEf1234',
        { ownerMid: 123456, title: '某某录播完整版', seasonId: 0, pageCount: 1, duration: 120 },
        [baseSite]
      ).site,
      null
    )

    // L3 indexed whitelist mode
    const l3Site = Object.assign({}, baseSite, {
      onlyIndexedBvids: true,
      indexedBvids: ['BV1Indexed123'],
    })
    assert.equal(
      matchSiteForVideo('BV1Indexed123', { ownerMid: 999999, title: '' }, [l3Site]).reason,
      'bvid_index'
    )
    assert.equal(
      matchSiteForVideo('BV1NotInList1', { ownerMid: 7026006, title: '直播回放', duration: 7200 }, [l3Site]).site,
      null
    )
  })
})

// =========================================================================
// 4. network.js (host whitelist guards & handshakeSite)
// =========================================================================
describe('network', () => {
  beforeEach(resetHarness)

  it('enforces strict URL whitelists on biliGetJson and steamGetJson', async () => {
    await assert.rejects(() => biliGetJson('https://evil.example.com/x/web-interface/view'), /仅允许向 https:\/\/api\.bilibili\.com\//)
    await assert.rejects(() => steamGetJson('https://evil.example.com/api/storesearch'), /仅允许向白名单游戏元数据接口/)
    await assert.rejects(() => siteRequest('javascript:void(0)', 'GET', '/api/v1/site/info'), /未配置有效的站点地址/)

    let requestedUrl = ''
    mockHttpHandler = (opts) => {
      requestedUrl = opts.url
      opts.onload({ status: 200, responseText: JSON.stringify({ items: [] }) })
    }
    const res = await steamGetJson('https://store.steampowered.com/api/storesearch/?term=hades')
    assert.deepEqual(res, { items: [] })
    assert.equal(requestedUrl, 'https://store.steampowered.com/api/storesearch/?term=hades')
  })

  it('handshakeSite parses site info, backup sources, and optional indexed BV whitelist', async () => {
    mockHttpHandler = (opts) => {
      if (opts.url.endsWith('/api/v1/site/info')) {
        assert.ok(opts.headers['X-Private-User-ID'])
        opts.onload({
          status: 200,
          responseText: JSON.stringify({
            site_title: 'Test Archive',
            target_up_mid: 7026006,
            target_up_name: 'Tester',
            official_series_id: 42,
            backup_sources: [
              {
                mid: 999,
                short_name: '录播组A',
                title_include: '录播',
                title_exclude: ['切片'],
                exclude_series_ids: [10],
                min_duration_sec: 300,
              },
            ],
            session_count: 12,
            segment_count: 88,
          }),
        })
      } else if (opts.url.endsWith('/api/v1/sessions/tagged-index')) {
        opts.onload({
          status: 200,
          responseText: JSON.stringify({
            by_bvid: { BV1A111111111: 1, BV1B222222222: 2 },
          }),
        })
      } else {
        opts.onload({ status: 404, responseText: '{}' })
      }
    }

    const { site, stats } = await handshakeSite('clip.example.com', { onlyIndexedBvids: true })
    assert.equal(site.origin, 'https://clip.example.com')
    assert.equal(site.name, 'Test Archive')
    assert.equal(site.targetUpMid, 7026006)
    assert.equal(site.officialSeriesId, 42)
    assert.equal(site.backupSources.length, 1)
    assert.deepEqual(site.indexedBvids, ['BV1A111111111', 'BV1B222222222'])
    assert.equal(stats.sessions, 12)
    assert.equal(stats.segments, 88)
    assert.equal(stats.indexedBvids, 2)
  })
})

// =========================================================================
// 5. Built bundle GreasyFork & side-effect isolation checks
// =========================================================================
describe('built bundle integrity', () => {
  it('lycosthenes-helper.user.js preserves GreasyFork header, version sync, and Mode-1 isolation', () => {
    const bundle = readFileSync(resolve(ROOT, 'lycosthenes-helper.user.js'), 'utf8')
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))

    assert.equal(pkg.version, USERSCRIPT_VERSION)
    assert.ok(bundle.startsWith(`${USERSCRIPT_HEADER}\n`), 'Bundle must start with exact USERSCRIPT_HEADER')
    assert.ok(bundle.includes("'__BILIUP_ORIGIN__'") || bundle.includes('"__BILIUP_ORIGIN__"'))
    assert.ok(bundle.includes('biliup:bridge-ready'))
    assert.ok(bundle.includes('__BILI_CLIP_BRIDGE__'))

    // Unminified (GreasyFork requires human-readable code)
    assert.ok(bundle.split('\n').length > 1000, 'Bundle must remain unminified and human-readable')

    // Mode-1 isolation: GM_addStyle must only appear after function bootWatchMode
    const styleIdx = bundle.indexOf('GM_addStyle(')
    const watchIdx = bundle.indexOf('function bootWatchMode')
    assert.ok(styleIdx > watchIdx && watchIdx > 0, 'GM_addStyle must be scoped inside bootWatchMode')
  })
})
