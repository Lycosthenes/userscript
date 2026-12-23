// ==UserScript==
// @name         Lycosthenes 直播游戏时间轴助手 (Companion)
// @namespace    https://github.com/Lycosthenes/userscript
// @version      1.3.3
// @description  双栖伴侣脚本：① 在 B站看直播回放时将进度条渲染为彩色游戏章节+原生指示器、底部迷你条同步、当前游戏标签与快捷打标；② 在自建 Lycosthenes 档案库网页端提供浏览器本地直连 B站与 Steam 游戏检索通道。
// @author       Lycosthenes
// @license      AGPL-3.0-or-later
// @homepageURL  https://github.com/Lycosthenes/userscript
// @supportURL   https://github.com/Lycosthenes/userscript/issues
// @match        https://www.bilibili.com/video/*
// @match        http://localhost:31629/*
// @match        http://127.0.0.1:31629/*
// @match        http://localhost:5174/*
// @match        http://127.0.0.1:5174/*
// @match        http://localhost:8080/*
// @match        http://127.0.0.1:8080/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        unsafeWindow
// @connect      api.bilibili.com
// @connect      store.steampowered.com
// @connect      api.steamcmd.net
// @connect      www.cheapshark.com
// @connect      api.bgm.tv
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// @run-at       document-start
// ==/UserScript==

;(function () {
  'use strict'

  const VERSION =
    (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.version) || '1.3.3'
  const KEY_API_BASE = 'biliup_clip_api_base'
  const KEY_PRIVATE_ID = 'biliup_clip_private_user_id'
  const KEY_NICKNAME = 'biliup_clip_nickname'
  const KEY_ONLY_WATCHED_UP = 'biliup_clip_only_watched_up'
  const SERVER_WATCHED_MIDS_RAW = '__BILIUP_WATCHED_MIDS__'
  const DEFAULT_WATCHED_MIDS = new Set(
    SERVER_WATCHED_MIDS_RAW.split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isFinite(n) && n > 0)
  )
  const SERVER_DEFAULT_ORIGIN = '__BILIUP_ORIGIN__'

  function getApiBase() {
    const saved = (GM_getValue(KEY_API_BASE, '') || '').trim()
    if (saved) return saved.replace(/\/+$/, '')
    if (SERVER_DEFAULT_ORIGIN && !SERVER_DEFAULT_ORIGIN.includes('__BILIUP_')) {
      return SERVER_DEFAULT_ORIGIN.replace(/\/+$/, '')
    }
    return 'http://localhost:8080'
  }

  function setApiBase(url) {
    GM_setValue(KEY_API_BASE, String(url || '').trim().replace(/\/+$/, ''))
  }

  function getOnlyWatchedUp() {
    return Boolean(GM_getValue(KEY_ONLY_WATCHED_UP, false))
  }

  function setOnlyWatchedUp(flag) {
    GM_setValue(KEY_ONLY_WATCHED_UP, Boolean(flag))
  }

  function getOrCreatePrivateId() {
    let id = (GM_getValue(KEY_PRIVATE_ID, '') || '').trim()
    if (id.length < 16) {
      const arr = new Uint8Array(20)
      crypto.getRandomValues(arr)
      id = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
      GM_setValue(KEY_PRIVATE_ID, id)
    }
    return id
  }

  function setPrivateId(id) {
    const clean = String(id || '').trim()
    if (clean.length >= 8) {
      GM_setValue(KEY_PRIVATE_ID, clean)
    }
  }

  function gmRequestJsonOnce(method, url, body, extraHeaders) {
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
          console.warn('[BiliUP Clip Helper] GM_xmlhttpRequest onerror:', url, err)
          reject(new Error(`网络请求失败${detail ? ` (${detail})` : ''}: ${url}`))
        },
        ontimeout() {
          reject(new Error(`请求超时: ${url}`))
        },
        timeout: 20000,
      })
    })
  }

  async function gmRequestJson(method, url, body, extraHeaders) {
    const maxAttempts = method === 'GET' ? 3 : 1
    let lastErr
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await gmRequestJsonOnce(method, url, body, extraHeaders)
      } catch (err) {
        lastErr = err
        // 4xx/5xx 服务端明确响应不重试，仅对网络断开/超时自动重试
        if (err && typeof err.httpStatus === 'number') throw err
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 700 * attempt))
        }
      }
    }
    throw lastErr
  }

  function biliGetJson(url) {
    if (!String(url).startsWith('https://api.bilibili.com/')) {
      return Promise.reject(new Error('仅允许向 https://api.bilibili.com/ 发起本地直连请求'))
    }
    return gmRequestJson('GET', url, null, {
      Referer: 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
    })
  }

  const ALLOWED_GAME_API_PREFIXES = [
    'https://store.steampowered.com/',
    'https://api.steamcmd.net/',
    'https://www.cheapshark.com/',
    'https://api.bgm.tv/',
  ]

  function steamGetJson(url) {
    const s = String(url || '')
    if (!ALLOWED_GAME_API_PREFIXES.some((p) => s.startsWith(p))) {
      return Promise.reject(new Error('仅允许向白名单游戏元数据接口发起本地直连请求'))
    }
    return gmRequestJsonOnce('GET', s, null, {
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    })
  }

  function serverRequest(method, path, body) {
    const base = getApiBase()
    return gmRequestJson(method, `${base}${path}`, body, {
      'X-Private-User-ID': getOrCreatePrivateId(),
    })
  }

  function fmtTime(sec) {
    const total = Math.max(0, Math.floor(sec || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    const p = (n) => String(n).padStart(2, '0')
    return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`
  }

  function fmtDuration(sec) {
    const total = Math.max(0, Math.round(sec || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    if (h > 0) return m > 0 ? `${h}小时${m}分` : `${h}小时`
    if (m > 0) return s > 0 ? `${m}分${s}秒` : `${m}分`
    return `${s}秒`
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  // =========================================================================
  // 模式 1：在档案库网页端挂载 window.__BILI_CLIP_BRIDGE__ 本地拉流通道
  // =========================================================================
  const host = location.hostname
  const isBilibiliWatch = host === 'www.bilibili.com' && location.pathname.startsWith('/video/')

  if (!isBilibiliWatch) {
    // 若用户访问自托管档案库，自动将当前站点源站同步为油猴默认 API 地址（排除本地 Vite 5174 开发端口）
    if (!location.origin.includes(':5174')) {
      setApiBase(location.origin)
    }

    const bridge = {
      version: VERSION,
      biliGetJson,
      steamGetJson,
      async getSyncedConfig() {
        return {
          privateUserId: getOrCreatePrivateId(),
          apiBase: getApiBase(),
        }
      },
      async syncConfig(cfg) {
        if (cfg && cfg.privateUserId) {
          setPrivateId(cfg.privateUserId)
        }
        if (cfg && cfg.apiBase) {
          const base = String(cfg.apiBase)
          if (!base.includes(':5174')) {
            setApiBase(base)
          }
        }
        return true
      },
    }

    try {
      unsafeWindow.__BILI_CLIP_BRIDGE__ = bridge
    } catch {
      window.__BILI_CLIP_BRIDGE__ = bridge
    }
    window.dispatchEvent(new CustomEvent('biliup:bridge-ready', { detail: { version: VERSION } }))
    console.log(`[BiliUP Clip Helper v${VERSION}] 本地 B站直连通道已就绪`)
    return
  }

  // =========================================================================
  // 模式 2：在 B站视频播放页 (bilibili.com/video/BV*) 渲染原生级章节条 + 控制栏标识 + 实时打标
  // =========================================================================
  GM_addStyle(`
    #bclip-hud {
      position: fixed;
      right: 18px;
      bottom: 22px;
      z-index: 99999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #e2e8f0;
      font-size: 12px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      pointer-events: none;
    }
    #bclip-hud > * { pointer-events: auto; }
    #bclip-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 12px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(56, 189, 248, 0.45);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
      cursor: pointer;
      user-select: none;
      transition: opacity 0.18s ease, transform 0.18s ease, border-color 0.18s ease, padding 0.18s ease;
    }
    #bclip-pill:hover { border-color: rgba(56, 189, 248, 0.85); }
    /* 0 分段静默折叠态：半透明小圆点，鼠标靠近才微展，不打扰日常看 B站 */
    #bclip-pill.is-idle {
      padding: 6px 8px;
      opacity: 0.42;
      border-color: rgba(148, 163, 184, 0.28);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
    }
    #bclip-pill.is-idle:hover {
      opacity: 0.96;
      border-color: rgba(56, 189, 248, 0.7);
    }
    #bclip-pill.is-idle .bclip-pill-label {
      display: none;
    }
    #bclip-pill.is-idle:hover .bclip-pill-label {
      display: inline;
    }
    #bclip-panel {
      width: 368px;
      max-height: 76vh;
      overflow-y: auto;
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.97);
      border: 1px solid rgba(71, 85, 105, 0.78);
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.68);
      padding: 14px;
      margin-bottom: 10px;
      display: none;
    }
    #bclip-panel.open { display: block; }
    #bclip-toast {
      margin-bottom: 8px;
      padding: 7px 12px;
      border-radius: 10px;
      background: rgba(15, 23, 42, 0.96);
      border: 1px solid rgba(56, 189, 248, 0.55);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      color: #f8fafc;
      font-size: 12px;
      max-width: 320px;
      line-height: 1.4;
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 0.18s ease, transform 0.18s ease;
      pointer-events: none;
      display: none;
    }
    #bclip-toast.show {
      display: block;
      opacity: 1;
      transform: translateY(0);
    }
    #bclip-toast.is-err {
      border-color: rgba(244, 63, 94, 0.75);
      color: #fecdd3;
    }
    #bclip-toast.is-ok {
      border-color: rgba(16, 185, 129, 0.75);
      color: #a7f3d0;
    }
    .bclip-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .bclip-btn {
      border: 1px solid rgba(71, 85, 105, 0.8);
      background: #1e293b;
      color: #e2e8f0;
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }
    .bclip-btn:hover { background: #334155; }
    .bclip-btn.xs { padding: 3px 6px; font-size: 10px; border-radius: 6px; }
    .bclip-btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
    .bclip-btn.primary:hover { background: #0369a1; }
    .bclip-btn.up.active { background: rgba(16, 185, 129, 0.25); border-color: #10b981; color: #6ee7b7; }
    .bclip-btn.down.active { background: rgba(244, 63, 94, 0.25); border-color: #f43f5e; color: #fda4af; }
    .bclip-link {
      color: #7dd3fc;
      text-decoration: none;
      font-size: 11px;
      white-space: nowrap;
    }
    .bclip-link:hover { text-decoration: underline; color: #bae6fd; }
    .bclip-input {
      width: 100%;
      box-sizing: border-box;
      padding: 6px 9px;
      border-radius: 8px;
      background: #020617;
      border: 1px solid #334155;
      color: #f1f5f9;
      font-size: 12px;
      outline: none;
    }
    .bclip-input:focus { border-color: #38bdf8; }
    .bclip-seg-item {
      padding: 7px 9px;
      border-radius: 10px;
      background: rgba(2, 6, 23, 0.72);
      border: 1px solid rgba(51, 65, 85, 0.65);
      margin-bottom: 6px;
      transition: border-color 0.14s ease, background 0.14s ease;
    }
    .bclip-seg-item.current {
      border-color: #38bdf8;
      background: rgba(14, 165, 233, 0.16);
    }

    /* ============ 主交互进度条改造（仅当分 P 存在游戏分段时激活） ============ */
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-schedule-current {
      background: transparent !important;
      background-color: transparent !important;
    }
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-schedule-buffer {
      background-color: rgba(255, 255, 255, 0.14) !important;
    }
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-thumb {
      position: relative;
      z-index: 6;
    }
    .bpx-player-progress-wrap.bclip-has-chapters:not(.bpx-state-pulling) .bpx-player-progress-thumb-icon {
      transform: scale(0.95) !important;
      filter: drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9));
    }
    .bpx-player-progress-wrap.bclip-has-chapters.bpx-state-active:not(.bpx-state-pulling) .bpx-player-progress-thumb-icon {
      transform: scale(1.12) !important;
    }

    /* ============ 控制栏收起后的 2px 底部迷你进度条同步改造 ============ */
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule {
      overflow: visible !important;
    }
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule-buffer {
      background-color: rgba(255, 255, 255, 0.12) !important;
    }
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule-current {
      background: transparent !important;
      background-color: transparent !important;
    }
    /* 全宽位移轨 + ::before 3px 竖线：transform translate3d 纯 GPU 合成，0 Layout / 0 Paint */
    .bclip-shadow-playhead {
      position: absolute;
      inset: 0;
      pointer-events: none !important;
      z-index: 5;
      transform: translate3d(0%, 0, 0);
      will-change: transform;
    }
    .bclip-shadow-playhead::before {
      content: '';
      position: absolute;
      left: -1.5px;
      top: -1px;
      bottom: -1px;
      width: 3px;
      border-radius: 1.5px;
      background: #ffffff;
      box-shadow: 0 0 4px rgba(0, 0, 0, 0.95), 0 0 2px rgba(255, 255, 255, 0.9);
    }

    .bclip-progress-layer {
      position: absolute;
      inset: 0;
      pointer-events: none !important;
      z-index: 1;
    }
    .bclip-progress-seg {
      position: absolute;
      top: 0;
      bottom: 0;
      opacity: 0.86;
      pointer-events: none !important;
      transition: opacity 0.12s ease, filter 0.12s ease;
    }
    .bclip-progress-seg.has-seam {
      box-shadow: inset 1.5px 0 0 rgba(15, 23, 42, 0.9);
    }
    .bclip-progress-seg.is-hover {
      opacity: 1;
      filter: brightness(1.18);
    }
    .bclip-progress-tip {
      position: absolute;
      left: 0;
      bottom: 100%;
      transform: translate3d(0, -14px, 0);
      will-change: transform;
      pointer-events: none !important;
      z-index: 30;
      display: none;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(148, 163, 184, 0.35);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55);
      color: #f8fafc;
      font-size: 11px;
      line-height: 1.3;
      white-space: nowrap;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .bclip-progress-tip.visible {
      display: inline-flex;
    }

    /* ============ 原生控制栏时间旁「当前游戏」胶囊 ============ */
    .bclip-ctrl-badge {
      display: none;
      align-items: center;
      gap: 5px;
      height: 22px;
      margin-left: 8px;
      padding: 0 8px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.32);
      color: #f1f5f9;
      font-size: 12px;
      line-height: 1;
      max-width: 210px;
      cursor: pointer;
      user-select: none;
      vertical-align: middle;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .bclip-ctrl-badge.visible {
      display: inline-flex;
    }
    .bclip-ctrl-badge:hover {
      background: rgba(15, 23, 42, 0.95);
      border-color: rgba(56, 189, 248, 0.75);
    }
    .bclip-ctrl-badge-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .bclip-ctrl-badge-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
  `)

  const state = {
    bvid: '',
    page: 1,
    sessionId: 0,
    offsetSec: 0,
    totalPages: 1,
    totalDuration: 0,
    partDuration: 0,
    partStartOffset: 0,
    sessionSegments: [],
    pageSegments: [],
    panelOpen: false,
    activeTab: 'chapters', // chapters | tag | settings
    markStart: null,
    markEnd: null,
    selectedGame: null,
    searchQuery: '',
    searchResults: [],
    draftSubTag: '',
    draftNote: '',
    videoViewCache: null,
    lastErrorText: '',
    lastActiveSegKey: '__init__',
    loadSeq: 0,
    searching: false,
    skippedByUpFilter: false,
  }

  const domCache = {
    video: null,
    progressWrap: null,
    progressEl: null,
    schedule: null,
    layer: null,
    tip: null,
    popup: null,
    segEls: [],
    shadowArea: null,
    shadowSchedule: null,
    shadowLayer: null,
    shadowHead: null,
    ctrlBadge: null,
    lastShadowPct: -1,
    lastHoverIdx: -1,
    hoverRect: null,
  }

  function parseUrlBvidAndPage() {
    const m = location.pathname.match(/\/video\/(BV[0-9A-Za-z]{10})/)
    const sp = new URLSearchParams(location.search)
    const p = Math.max(1, parseInt(sp.get('p') || '1', 10) || 1)
    return { bvid: m ? m[1] : '', page: p }
  }

  function getVideoEl() {
    if (domCache.video && domCache.video.isConnected) return domCache.video
    domCache.video = document.querySelector('bwp-video') || document.querySelector('video')
    return domCache.video
  }

  function getCurrentLocalSec() {
    const v = getVideoEl()
    return v && !Number.isNaN(v.currentTime) ? Math.floor(v.currentTime) : 0
  }

  function getCurrentStreamSec() {
    return (Number(state.offsetSec) || 0) + (Number(state.partStartOffset) || 0) + getCurrentLocalSec()
  }

  function seekToLocalSec(sec) {
    const v = getVideoEl()
    if (v) v.currentTime = Math.max(0, sec)
  }

  const PENDING_SEEK_STORAGE_KEY = 'bclip_pending_seek_v1'
  let pendingSeek = null
  let pendingSeekRecheckTimer = 0

  function loadPendingSeekFromStorage() {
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
      // ignore storage errors
    }
    return null
  }

  function setPendingSeek(info) {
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

  function tryApplyPendingSeek() {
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

    // 防止 B站自身的「已为您定位至上次观看位置」在 200ms 后覆盖跳转点，做一次轻量复核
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

  function findBiliPartItem(targetPage, targetCid) {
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

  function jumpToSegmentStart(seg) {
    if (!seg) return
    if (seg.in_video === false) {
      showToast('该游戏片段不在当前视频分P范围内', 'error')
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
      showToast(`已跳至 ${name} 开头 (${fmtTime(targetLocal)})`, 'info', 1800)
      return
    }

    // 跨分P跳转到该游戏真正的开头：优先触发 B站原生 SPA 切P，兜底直跳 ?p=X&t=Y
    setPendingSeek({
      bvid: state.bvid,
      page: targetPage,
      sec: targetLocal,
      gameName: name,
      ts: Date.now(),
    })
    const partItem = findBiliPartItem(targetPage, targetCid)
    if (partItem) {
      showToast(`切至 P${targetPage} · ${name} 开头 (${fmtTime(targetLocal)})`, 'info', 2200)
      partItem.click()
      return
    }
    location.href = `https://www.bilibili.com/video/${encodeURIComponent(state.bvid)}/?p=${targetPage}&t=${targetLocal}`
  }

  function segFullDurationSec(seg) {
    if (!seg) return 0
    if (seg.duration_sec !== undefined && seg.duration_sec !== null && Number(seg.duration_sec) > 0) {
      return Number(seg.duration_sec)
    }
    if (seg.end_time > seg.start_time) return Math.round(seg.end_time - seg.start_time)
    if (seg.local_end > seg.local_start) return Math.round(seg.local_end - seg.local_start)
    return 0
  }

  function fmtSegRangeLabel(seg) {
    const hasMulti = state.totalPages > 1 && Number(seg.start_page) > 0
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

  function getProgressDuration() {
    const video = getVideoEl()
    return (
      (video && video.duration && !Number.isNaN(video.duration) && video.duration) ||
      state.partDuration ||
      0
    )
  }

  function readInitialVideoData(bvid) {
    try {
      const vd = unsafeWindow.__INITIAL_STATE__ && unsafeWindow.__INITIAL_STATE__.videoData
      if (vd && vd.bvid === bvid && Array.isArray(vd.pages) && vd.pages.length > 0) {
        return vd
      }
    } catch {
      // ignore
    }
    return null
  }

  function detectCurrentOwnerMid(bvid) {
    const vd = readInitialVideoData(bvid)
    if (vd && vd.owner && vd.owner.mid) {
      return Number(vd.owner.mid) || 0
    }
    const upLink = document.querySelector('.up-info-container a[href*="space.bilibili.com/"], .up-detail-top a[href*="space.bilibili.com/"]')
    if (upLink) {
      const m = String(upLink.getAttribute('href') || '').match(/space\.bilibili\.com\/(\d+)/)
      if (m) return Number(m[1]) || 0
    }
    return 0
  }

  async function ensureVideoViewMeta(bvid) {
    if (state.videoViewCache && state.videoViewCache.bvid === bvid) {
      return state.videoViewCache
    }
    const vd = readInitialVideoData(bvid)
    if (vd) {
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

  function computePartStartOffset(videoData, pageNum) {
    if (!videoData || !Array.isArray(videoData.pages)) return 0
    let acc = 0
    for (const p of videoData.pages) {
      if ((p.page || 1) === pageNum) return acc
      acc += Number(p.duration) || 0
    }
    return 0
  }

  function segGameName(seg) {
    return (seg && (seg.game_name || (seg.game && seg.game.name))) || '未知环节'
  }

  function segGameColor(seg) {
    return (seg && (seg.game_color || (seg.game && seg.game.color))) || '#38bdf8'
  }

  function findActiveSegment(curSec) {
    return state.pageSegments.find((s) => curSec >= s.local_start && curSec <= s.local_end) || null
  }

  function isEditableTarget(target) {
    if (!target || !(target instanceof Element)) return false
    const tag = target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
    if (target.isContentEditable) return true
    return false
  }

  // =========================================================================
  // HUD 容器与轻量 Toast（支持全屏迁移，彻底替代阻塞式 alert()）
  // =========================================================================
  const hud = document.createElement('div')
  hud.id = 'bclip-hud'
  hud.innerHTML = `<div id="bclip-toast"></div><div id="bclip-panel"></div><div id="bclip-pill"></div>`
  const toastEl = hud.querySelector('#bclip-toast')
  const panelEl = hud.querySelector('#bclip-panel')
  const pillEl = hud.querySelector('#bclip-pill')

  let toastTimer = 0
  function showToast(message, kind = 'info', duration = 2600) {
    mountHud()
    toastEl.textContent = String(message || '')
    toastEl.className = `show${kind === 'error' ? ' is-err' : kind === 'ok' ? ' is-ok' : ''}`
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove('show')
    }, duration)
  }

  function mountHud() {
    const targetParent = document.fullscreenElement || document.body
    if (!targetParent) return
    if (hud.parentNode !== targetParent) {
      targetParent.appendChild(hud)
    }
  }

  document.addEventListener('fullscreenchange', mountHud)

  function closePanel() {
    if (!state.panelOpen) return
    state.panelOpen = false
    renderHud()
  }

  pillEl.addEventListener('click', () => {
    state.panelOpen = !state.panelOpen
    if (state.panelOpen && state.skippedByUpFilter) {
      // 用户主动点开面板时，即便开启了「仅关注UP自动加载」，也立即拉取一次
      loadSegmentsForCurrentVideo({ force: true })
      return
    }
    renderHud()
  })

  // 点击弹出框外部（捕获阶段，兼容 B站播放器拦截冒泡）或焦点移出时自动收回
  function handleOutsideDismiss(e) {
    if (!state.panelOpen) return
    const t = e.target
    if (!(t instanceof Node)) return
    if (hud.contains(t)) return
    if (t instanceof Element && t.closest('.bclip-ctrl-badge')) return
    closePanel()
  }
  document.addEventListener('pointerdown', handleOutsideDismiss, { capture: true, passive: true })
  document.addEventListener('focusin', handleOutsideDismiss, { capture: true, passive: true })

  // =========================================================================
  // 进度条渲染（主交互条 + 底部 2px 迷你条 + 悬停防裁切胶囊 + 原生控制栏徽章）
  // =========================================================================
  const boundProgressHosts = new WeakSet()
  let progressHoverRaf = 0
  let progressHoverEvent = null
  let progressHoverHost = null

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

      // 阶段 1：纯读取几何信息（避免先写后读触发布局抖动）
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

      // 阶段 2：批量写入样式与最小化 DOM 变更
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
        const rangeStr = fmtSegRangeLabel(seg)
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

    // 纯 passive 监听，绝不 preventDefault / stopPropagation，100% 透传 B站原生点击与拖拽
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

  window.addEventListener(
    'resize',
    () => {
      domCache.hoverRect = null
    },
    { passive: true }
  )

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

  function updateShadowPlayhead(force = false) {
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
        state.panelOpen = !state.panelOpen
        renderHud()
      })
      timeWrap.insertAdjacentElement('afterend', badge)
    }
    domCache.ctrlBadge = badge
    return badge
  }

  function updateCtrlBadge(activeSeg) {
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

  function resolveProgressDom() {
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

  function renderProgressOverlay() {
    resolveProgressDom()
    const { progressWrap, progressEl, schedule, shadowArea, shadowSchedule } = domCache
    const hoverHost = progressWrap || progressEl || schedule
    const dur = getProgressDuration()

    if (!schedule) return

    let layer = (domCache.layer && domCache.layer.isConnected && domCache.layer) || schedule.querySelector('.bclip-progress-layer')
    let tip = (domCache.tip && domCache.tip.isConnected && domCache.tip) || (progressEl && progressEl.querySelector('.bclip-progress-tip'))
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

    // 主进度条渲染（指纹去重，避免重复重建 DOM）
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

    // 底部 2px 迷你进度条同步渲染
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

  // =========================================================================
  // 数据加载与业务请求
  // =========================================================================
  async function loadSegmentsForCurrentVideo(opts = {}) {
    const { bvid, page } = parseUrlBvidAndPage()
    if (!bvid) return

    const reqSeq = ++state.loadSeq
    state.bvid = bvid
    state.page = page
    state.lastErrorText = ''
    state.skippedByUpFilter = false

    // 立即清理上一个视频/分P的残留覆盖，避免短暂错位显示
    state.pageSegments = []
    state.sessionSegments = []
    state.partDuration = 0
    state.partStartOffset = 0
    state.totalDuration = 0
    state.totalPages = 1
    state.lastActiveSegKey = '__reset__'
    renderProgressOverlay()
    updateActivePlaybackUI(true)

    // 可选：仅对关注录播 UP 自动拉取，减少日常刷普通视频时的多余请求
    if (!opts.force && getOnlyWatchedUp()) {
      const mid = detectCurrentOwnerMid(bvid)
      if (mid > 0 && !DEFAULT_WATCHED_MIDS.has(mid)) {
        state.skippedByUpFilter = true
        renderHud()
        return
      }
    }

    try {
      // 普通看视频只请求自己的后端（0 额外请求 B站 API）；仅在提交打标时按需读取 videoData
      const segRes = await serverRequest(
        'GET',
        `/api/v1/segments?bvid=${encodeURIComponent(bvid)}&page=${page}`
      )
      if (reqSeq !== state.loadSeq) return // 丢弃已被新导航取代的过期响应

      state.sessionId = segRes.session_id || 0
      state.offsetSec = Number(segRes.offset_sec) || 0
      state.partStartOffset = Number(segRes.part_start_offset) || 0
      state.partDuration = Number(segRes.part_duration) || 0
      state.totalPages = Number(segRes.total_pages) || 1
      state.totalDuration = Number(segRes.total_duration) || state.partDuration || 0
      state.pageSegments = Array.isArray(segRes.page_segments) ? segRes.page_segments : []
      state.sessionSegments =
        Array.isArray(segRes.session_segments) && segRes.session_segments.length > 0
          ? segRes.session_segments
          : state.pageSegments
      state.lastActiveSegKey = '__loaded__'

      renderProgressOverlay()
      updateActivePlaybackUI(true)
      tryApplyPendingSeek()
      if (state.panelOpen) renderHud()
    } catch (err) {
      if (reqSeq !== state.loadSeq) return
      console.warn('[BiliUP Clip Helper] 加载打标切片失败:', err)
      state.lastErrorText = `连接打标服务器失败 (${err.message})`
      updateActivePlaybackUI(true)
      if (state.panelOpen) renderHud()
    }
  }

  async function voteSegment(uuid, dir) {
    try {
      await serverRequest('POST', `/api/v1/segments/${encodeURIComponent(uuid)}/vote`, { direction: dir })
      showToast(dir === 1 ? '已点赞该分段 👍' : '已反馈该分段 👎', 'ok', 1800)
      await loadSegmentsForCurrentVideo({ force: true })
    } catch (e) {
      showToast(`投票失败: ${e.message}`, 'error')
    }
  }

  let searchSeq = 0
  let searchDebounceTimer = 0
  async function searchGames(q, { silentEmpty = false } = {}) {
    const clean = String(q || '').trim()
    state.searchQuery = clean
    if (!clean) {
      state.searchResults = []
      state.searching = false
      if (!silentEmpty) updateSearchResultsDom()
      return
    }
    const mySeq = ++searchSeq
    state.searching = true
    updateSearchResultsDom()
    try {
      const res = await serverRequest(
        'GET',
        `/api/v1/games/search?q=${encodeURIComponent(clean)}&steam=true&external=true`
      )
      if (mySeq !== searchSeq) return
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
      if (mySeq !== searchSeq) return
      state.searching = false
      updateSearchResultsDom()
      showToast(`搜索游戏失败: ${e.message}`, 'error')
    }
  }

  async function selectGameCandidate(item) {
    try {
      if (item.source === 'local') {
        state.selectedGame = { id: item.id, name: item.name }
      } else if (item.source === 'steam') {
        showToast(`正在绑定 Steam 游戏 ${item.name}…`, 'info', 2000)
        const ensured = await serverRequest('POST', '/api/v1/games/steam', {
          appid: item.appid,
          fallback_name: item.name,
        })
        state.selectedGame = { id: ensured.id, name: ensured.name }
      }
      state.searchResults = []
      renderHud()
    } catch (e) {
      showToast(`绑定游戏失败: ${e.message}`, 'error')
    }
  }

  async function submitInlineSegment(subTag, note) {
    if (state.markStart === null || state.markEnd === null || state.markEnd <= state.markStart) {
      showToast('请先设置有效的起点和终点（终点需大于起点）', 'error')
      return
    }
    if (!state.selectedGame) {
      showToast('请先搜索并选择对应的游戏', 'error')
      return
    }
    try {
      const vd = await ensureVideoViewMeta(state.bvid)
      const partOffset = computePartStartOffset(vd, state.page)
      const startStream = partOffset + state.markStart
      const endStream = partOffset + state.markEnd
      let videoMeta
      if (vd) {
        videoMeta = {
          bvid: vd.bvid || state.bvid,
          aid: vd.aid || 0,
          title: vd.title || document.title,
          cover: vd.pic || '',
          duration: vd.duration || 0,
          pub_date: vd.pubdate || 0,
          owner_mid: vd.owner ? vd.owner.mid : 0,
          owner_name: vd.owner ? vd.owner.name : '',
          parts: (vd.pages || []).map((p) => ({
            cid: p.cid,
            page: p.page,
            part_title: p.part || `P${p.page}`,
            duration: p.duration || 0,
          })),
        }
      }
      await serverRequest('POST', '/api/v1/segments', {
        session_id: state.sessionId || undefined,
        bvid: state.bvid,
        start_time: startStream,
        end_time: endStream,
        game_id: state.selectedGame.id,
        sub_tag: (subTag || '').trim() || undefined,
        note: (note || '').trim(),
        nickname: GM_getValue(KEY_NICKNAME, '') || '',
        video_meta: videoMeta,
      })
      state.markStart = state.markEnd
      state.markEnd = null
      state.draftSubTag = ''
      state.draftNote = ''
      state.activeTab = 'chapters'
      showToast('✓ 打标提交成功！进度条与章节列表已实时更新', 'ok', 3000)
      await loadSegmentsForCurrentVideo({ force: true })
    } catch (e) {
      showToast(`提交失败: ${e.message}`, 'error')
    }
  }

  // =========================================================================
  // HUD 渲染（仅当状态变化时最小化更新 DOM + 全量 XSS 转义 + 表单草稿保留）
  // =========================================================================
  function updateActivePlaybackUI(force = false) {
    const totalCount = state.sessionSegments.length
    // 无分段普通视频在非强制刷新时 O(1) 早退，timeupdate 期间 0 DOM 读取与写入
    if (!force && state.pageSegments.length === 0 && totalCount === 0) return

    if (!hud.isConnected) mountHud()
    const curSec = getCurrentLocalSec()
    const activeSeg = state.pageSegments.length > 0 ? findActiveSegment(curSec) : null
    const activeKey = `${state.bvid}#${state.page}#${state.pageSegments.length}#${totalCount}#${state.panelOpen ? 1 : 0}#${activeSeg ? activeSeg.uuid : 'none'}`

    updateShadowPlayhead(force)

    if (!force && activeKey === state.lastActiveSegKey) {
      return
    }
    state.lastActiveSegKey = activeKey

    // 1. 更新 B站原生控制栏时间旁的当前游戏徽章
    updateCtrlBadge(activeSeg)

    // 2. 更新右下角悬浮胶囊（整场 0 分段时静默折叠为半透明小圆点）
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
        <span class="bclip-pill-label">游戏时间轴 (0段)</span>`
    }

    // 3. 若章节面板正打开，原位同步 `.current` 高亮（不整块重写面板）
    if (state.panelOpen && state.activeTab === 'chapters') {
      const curUuid = activeSeg ? String(activeSeg.uuid || '') : ''
      panelEl.querySelectorAll('.bclip-seg-item[data-seg-uuid]').forEach((el) => {
        el.classList.toggle('current', Boolean(curUuid) && el.getAttribute('data-seg-uuid') === curUuid)
      })
    }
  }

  function updateSearchResultsDom() {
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
        if (state.searchResults[idx]) selectGameCandidate(state.searchResults[idx])
      })
    })
  }

  function updateMarkTimeButtonsDom() {
    const btnStart = panelEl.querySelector('#bclip-set-start')
    const btnEnd = panelEl.querySelector('#bclip-set-end')
    if (btnStart) {
      btnStart.textContent = `起点 (Alt+I): ${state.markStart !== null ? fmtTime(state.markStart) : '--:--'}`
    }
    if (btnEnd) {
      btnEnd.textContent = `终点 (Alt+O): ${state.markEnd !== null ? fmtTime(state.markEnd) : '--:--'}`
    }
  }

  function renderHud() {
    updateActivePlaybackUI(true)
    panelEl.className = state.panelOpen ? 'open' : ''
    if (!state.panelOpen) return

    const curSec = getCurrentLocalSec()
    const activeSeg = findActiveSegment(curSec)
    const workbenchUrl = `${getApiBase()}/workbench/${encodeURIComponent(state.bvid)}?t=${curSec}`

    let bodyHtml = ''
    if (state.lastErrorText) {
      bodyHtml = `<div style="color:#fda4af;padding:8px 0;display:flex;flex-direction:column;gap:8px;">
        <div>${escapeHtml(state.lastErrorText)}</div>
        <button class="bclip-btn primary" id="bclip-retry-load" style="align-self:flex-start;">重新加载时间轴</button>
      </div>`
    } else if (state.activeTab === 'chapters') {
      const list = state.sessionSegments
      if (list.length === 0) {
        bodyHtml = `<div style="color:#94a3b8;padding:12px 0;text-align:center;line-height:1.6;">
          本场直播暂无打标切片。<br/>
          点上方「打标」或按 <b>Alt+I / Alt+O</b> 快速提交！
        </div>`
      } else {
        const totalDurText = state.totalDuration > 0 ? fmtDuration(state.totalDuration) : ''
        const pageBadge = state.totalPages > 1 ? ` · 当前 P${state.page}/${state.totalPages}` : ''
        const summaryHtml = `<div class="bclip-row" style="margin-bottom:8px;padding:5px 8px;border-radius:8px;background:rgba(30,41,59,0.6);color:#94a3b8;font-size:11px;">
          <span>${totalDurText ? `整场时长 <strong style="color:#e2e8f0;">${escapeHtml(totalDurText)}</strong>` : '整场直播游戏列表'}</span>
          <span>共 ${list.length} 段${escapeHtml(pageBadge)}</span>
        </div>`

        bodyHtml =
          summaryHtml +
          list
            .map((s, idx) => {
              const isCur = activeSeg && activeSeg.uuid === s.uuid
              const gName = escapeHtml(segGameName(s))
              const gColor = escapeHtml(segGameColor(s))
              const subTagHtml = s.sub_tag
                ? `<span style="color:#7dd3fc;margin-left:4px;">[${escapeHtml(s.sub_tag)}]</span>`
                : ''
              const fullDur = segFullDurationSec(s)
              const durLabel = fullDur > 0 ? fmtDuration(fullDur) : '--'
              const rangeLabel = fmtSegRangeLabel(s)
              const isCrossP = Number(s.start_page) > 0 && Number(s.end_page) > 0 && Number(s.end_page) !== Number(s.start_page)
              const isOtherStartP = Number(s.start_page) > 0 && Number(s.start_page) !== state.page
              const startTip =
                s.in_video === false
                  ? '该段不在当前视频分P范围内'
                  : `点击跳至真实开头：${state.totalPages > 1 && s.start_page ? `P${s.start_page} ` : ''}${fmtTime(s.start_local ?? s.local_start ?? 0)}`
              const crossBadge = isCrossP
                ? `<span style="color:#38bdf8;font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(56,189,248,0.14);margin-left:4px;">跨P</span>`
                : isOtherStartP
                  ? `<span style="color:#94a3b8;font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(148,163,184,0.14);margin-left:4px;">P${Number(s.start_page)}</span>`
                  : ''
              const voteHtml = s.is_ai_draft
                ? `<span style="color:#a78bfa;font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(139,92,246,0.18);">视觉分段</span>`
                : `<div style="display:flex;gap:4px;flex-shrink:0;">
                    <button class="bclip-btn up ${s.my_vote === 1 ? 'active' : ''}" data-vote="${escapeHtml(s.uuid)}:1">👍 ${s.upvotes || 0}</button>
                    <button class="bclip-btn down ${s.my_vote === -1 ? 'active' : ''}" data-vote="${escapeHtml(s.uuid)}:-1">👎 ${s.downvotes || 0}</button>
                  </div>`
              const noteExtra =
                s.note && s.note !== '视觉自动分段'
                  ? `<div style="margin-top:4px;color:#64748b;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(s.note)}">${escapeHtml(s.note)}</div>`
                  : ''
              return `<div class="bclip-seg-item ${isCur ? 'current' : ''}" data-seg-uuid="${escapeHtml(s.uuid || '')}" style="${s.in_video === false ? 'opacity:0.55;' : ''}">
                <div class="bclip-row" style="cursor:${s.in_video === false ? 'default' : 'pointer'};" data-jump-idx="${idx}" title="${escapeHtml(startTip)}">
                  <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${gColor};margin-right:5px;"></span>
                    <strong style="color:#f8fafc;">${gName}</strong>
                    ${subTagHtml}
                    ${s.locked ? '<span style="color:#fbbf24;margin-left:4px;">🔒</span>' : ''}
                  </div>
                  <span style="color:#e2e8f0;font-weight:600;font-size:11px;flex-shrink:0;padding:1px 6px;border-radius:6px;background:rgba(51,65,85,0.65);">${escapeHtml(durLabel)}</span>
                </div>
                <div class="bclip-row" style="margin-top:6px;">
                  <div style="cursor:${s.in_video === false ? 'default' : 'pointer'};min-width:0;flex:1;display:flex;align-items:center;overflow:hidden;" data-jump-idx="${idx}" title="${escapeHtml(startTip)}">
                    <span style="font-family:ui-monospace,monospace;color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(rangeLabel)}</span>
                    ${crossBadge}
                  </div>
                  ${voteHtml}
                </div>
                ${noteExtra}
              </div>`
            })
            .join('')
      }
      bodyHtml += `
        <div class="bclip-row" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(51,65,85,0.6);color:#94a3b8;font-size:11px;">
          <span>快捷键: <b>Alt+[</b> / <b>Alt+]</b> 切段</span>
          <a class="bclip-link" href="${escapeHtml(workbenchUrl)}" target="_blank" rel="noopener noreferrer">去工作台精修 ↗</a>
        </div>`
    } else if (state.activeTab === 'tag') {
      bodyHtml = `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;flex-direction:column;gap:6px;">
            <div class="bclip-row">
              <button class="bclip-btn" id="bclip-set-start" style="flex:1;text-align:left;">起点 (Alt+I): ${state.markStart !== null ? fmtTime(state.markStart) : '--:--'}</button>
              <button class="bclip-btn xs" data-nudge="start:-5">-5s</button>
              <button class="bclip-btn xs" data-nudge="start:5">+5s</button>
            </div>
            <div class="bclip-row">
              <button class="bclip-btn" id="bclip-set-end" style="flex:1;text-align:left;">终点 (Alt+O): ${state.markEnd !== null ? fmtTime(state.markEnd) : '--:--'}</button>
              <button class="bclip-btn xs" data-nudge="end:-5">-5s</button>
              <button class="bclip-btn xs" data-nudge="end:5">+5s</button>
            </div>
          </div>
          <div style="display:flex;gap:6px;">
            <input id="bclip-game-q" class="bclip-input" value="${escapeHtml(state.searchQuery)}" placeholder="输入游戏名自动检索 (本地库 + Steam)..." />
            <button class="bclip-btn primary" id="bclip-game-search" style="flex-shrink:0;">搜游戏</button>
          </div>
          ${state.selectedGame ? `<div style="color:#6ee7b7;font-size:11px;">✓ 已选游戏：<strong>${escapeHtml(state.selectedGame.name)}</strong> (#${Number(state.selectedGame.id)})</div>` : ''}
          <div id="bclip-search-results"></div>
          <input id="bclip-subtag" class="bclip-input" value="${escapeHtml(state.draftSubTag)}" placeholder="子标签/模式 (可选，如 大乱斗 / 整合包)" />
          <input id="bclip-note" class="bclip-input" value="${escapeHtml(state.draftNote)}" placeholder="备注说明 (可选)" />
          <button class="bclip-btn primary" id="bclip-submit-seg" style="padding:8px;">提交打标切片 (支持未入库视频自动登记)</button>
        </div>
      `
    } else {
      bodyHtml = `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;flex-direction:column;gap:4px;">
            <label style="color:#94a3b8;font-size:11px;">纯数据中心后端地址 (API Base)</label>
            <input id="bclip-cfg-api" class="bclip-input" value="${escapeHtml(getApiBase())}" />
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;">
            <label style="color:#94a3b8;font-size:11px;">贡献者私有密钥 (与网页端保持一致可共享等级)</label>
            <input id="bclip-cfg-pid" class="bclip-input" value="${escapeHtml(getOrCreatePrivateId())}" style="font-family:monospace;font-size:11px;" />
          </div>
          <label style="display:flex;align-items:center;gap:8px;color:#cbd5e1;font-size:11px;cursor:pointer;user-select:none;">
            <input id="bclip-cfg-only-up" type="checkbox" ${getOnlyWatchedUp() ? 'checked' : ''} />
            <span>仅对已收录录播 UP 自动请求时间轴（其他视频点开面板时按需加载）</span>
          </label>
          <button class="bclip-btn primary" id="bclip-cfg-save">保存配置并重新加载</button>
        </div>
      `
    }

    panelEl.innerHTML = `
      <div class="bclip-row" style="margin-bottom:10px;border-bottom:1px solid #334155;padding-bottom:8px;">
        <strong style="color:#38bdf8;">🎮 BiliUP 游戏时间轴 v${escapeHtml(VERSION)}</strong>
        <div style="display:flex;gap:4px;">
          <button class="bclip-btn ${state.activeTab === 'chapters' ? 'primary' : ''}" data-tab="chapters">章节</button>
          <button class="bclip-btn ${state.activeTab === 'tag' ? 'primary' : ''}" data-tab="tag">打标</button>
          <button class="bclip-btn ${state.activeTab === 'settings' ? 'primary' : ''}" data-tab="settings">设置</button>
        </div>
      </div>
      ${bodyHtml}
    `

    // 绑定事件
    panelEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-tab')
        renderHud()
      })
    })
    panelEl.querySelectorAll('[data-jump-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.getAttribute('data-jump-idx'))
        const targetSeg = state.sessionSegments[idx]
        if (targetSeg) jumpToSegmentStart(targetSeg)
      })
    })
    panelEl.querySelectorAll('[data-vote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [uuid, dirStr] = btn.getAttribute('data-vote').split(':')
        voteSegment(uuid, Number(dirStr))
      })
    })

    if (state.activeTab === 'tag') {
      updateSearchResultsDom()
      const btnStart = panelEl.querySelector('#bclip-set-start')
      const btnEnd = panelEl.querySelector('#bclip-set-end')
      if (btnStart) {
        btnStart.addEventListener('click', () => {
          state.markStart = getCurrentLocalSec()
          updateMarkTimeButtonsDom()
        })
      }
      if (btnEnd) {
        btnEnd.addEventListener('click', () => {
          state.markEnd = getCurrentLocalSec()
          updateMarkTimeButtonsDom()
        })
      }
      panelEl.querySelectorAll('[data-nudge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [which, deltaStr] = btn.getAttribute('data-nudge').split(':')
          const delta = Number(deltaStr) || 0
          if (which === 'start') {
            const base = state.markStart !== null ? state.markStart : getCurrentLocalSec()
            state.markStart = Math.max(0, base + delta)
          } else {
            const base = state.markEnd !== null ? state.markEnd : getCurrentLocalSec()
            state.markEnd = Math.max(0, base + delta)
          }
          updateMarkTimeButtonsDom()
        })
      })

      const btnSearch = panelEl.querySelector('#bclip-game-search')
      const inputSearch = panelEl.querySelector('#bclip-game-q')
      if (btnSearch && inputSearch) {
        btnSearch.addEventListener('click', () => searchGames(inputSearch.value))
        inputSearch.addEventListener('input', () => {
          state.searchQuery = inputSearch.value
          if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
          searchDebounceTimer = window.setTimeout(() => {
            searchGames(inputSearch.value, { silentEmpty: false })
          }, 260)
        })
        inputSearch.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
            searchGames(inputSearch.value)
          }
        })
      }

      const inputSub = panelEl.querySelector('#bclip-subtag')
      const inputNote = panelEl.querySelector('#bclip-note')
      if (inputSub) inputSub.addEventListener('input', () => { state.draftSubTag = inputSub.value })
      if (inputNote) inputNote.addEventListener('input', () => { state.draftNote = inputNote.value })

      const btnSubmit = panelEl.querySelector('#bclip-submit-seg')
      if (btnSubmit) {
        btnSubmit.addEventListener('click', () => {
          submitInlineSegment(state.draftSubTag, state.draftNote)
        })
      }
    }

    const btnRetryLoad = panelEl.querySelector('#bclip-retry-load')
    if (btnRetryLoad) {
      btnRetryLoad.addEventListener('click', () => {
        loadSegmentsForCurrentVideo({ force: true })
      })
    }
    const btnSaveCfg = panelEl.querySelector('#bclip-cfg-save')
    if (btnSaveCfg) {
      btnSaveCfg.addEventListener('click', () => {
        const apiVal = panelEl.querySelector('#bclip-cfg-api')?.value || ''
        const pidVal = panelEl.querySelector('#bclip-cfg-pid')?.value || ''
        const onlyUpVal = Boolean(panelEl.querySelector('#bclip-cfg-only-up')?.checked)
        if (apiVal) setApiBase(apiVal)
        if (pidVal) setPrivateId(pidVal)
        setOnlyWatchedUp(onlyUpVal)
        state.activeTab = 'chapters'
        showToast('配置已保存', 'ok', 1800)
        loadSegmentsForCurrentVideo({ force: true })
      })
    }
  }

  // =========================================================================
  // 全局快捷键：Esc 收回面板，Alt+I 设起点，Alt+O 设终点，Alt+[ / Alt+] 切换上/下一章节
  // =========================================================================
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
      state.markStart = getCurrentLocalSec()
      if (state.panelOpen && state.activeTab === 'tag') {
        updateMarkTimeButtonsDom()
      } else {
        state.panelOpen = true
        state.activeTab = 'tag'
        renderHud()
      }
      showToast(`已设起点 ${fmtTime(state.markStart)}`, 'info', 1500)
    } else if (key === 'o') {
      e.preventDefault()
      state.markEnd = getCurrentLocalSec()
      if (state.panelOpen && state.activeTab === 'tag') {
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

  // =========================================================================
  // 事件驱动生命周期：SPA 路由劫持 + Video 事件监听 + 播放器重建监听
  // =========================================================================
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
    if (bvid && key !== lastUrlKey) {
      lastUrlKey = key
      state.videoViewCache = null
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
    const ready = Boolean(domCache.video && domCache.video.isConnected && domCache.schedule && domCache.schedule.isConnected)
    if (ready) {
      // 找到播放器与 <video> 后立即断开 MutationObserver，彻底避免弹幕滚动引发高频回调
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

  function bootBilibiliWatch() {
    mountHud()
    installHistoryHooks()
    ensurePlayerMountObserver()
    checkUrlChange()

    // 极轻量兜底（每 4 秒 O(1) 检查缓存节点连接状态；播放器稳定时 0 次 querySelector / 0 字符串分配）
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

  // B站播放页等待 DOMContentLoaded 再启动，确保 __INITIAL_STATE__ 与播放器结构已就绪
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootBilibiliWatch, { once: true })
  } else {
    bootBilibiliWatch()
  }
})()
