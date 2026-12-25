// ==UserScript==
// @name         Lycosthenes 直播游戏时间轴助手 (Companion)
// @namespace    https://github.com/Lycosthenes/userscript
// @version      1.4.0
// @description  双栖伴侣脚本：① 支持添加并测试多个自建 Lycosthenes 站点，握手同步主播 UID/合集/录播过滤规则，仅在匹配回放页按需请求且切P零请求缓存；② B站进度条彩色游戏分段+原生小电视指示器、底部迷你条同步、整场时长与跨P跳真实开头、快捷打标；③ 自建站工作台本地直连 B站与 Steam 桥接。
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

(() => {
  // src/meta.js
  var USERSCRIPT_VERSION = "1.4.0";
  var USERSCRIPT_HEADER = `// ==UserScript==
// @name         Lycosthenes 直播游戏时间轴助手 (Companion)
// @namespace    https://github.com/Lycosthenes/userscript
// @version      ${USERSCRIPT_VERSION}
// @description  双栖伴侣脚本：① 支持添加并测试多个自建 Lycosthenes 站点，握手同步主播 UID/合集/录播过滤规则，仅在匹配回放页按需请求且切P零请求缓存；② B站进度条彩色游戏分段+原生小电视指示器、底部迷你条同步、整场时长与跨P跳真实开头、快捷打标；③ 自建站工作台本地直连 B站与 Steam 桥接。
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
// ==/UserScript==`;

  // src/constants.js
  var VERSION = typeof GM_info !== "undefined" && GM_info && GM_info.script && GM_info.script.version || USERSCRIPT_VERSION;
  var KEY_SITES = "lycosthenes_sites_v1";
  var KEY_SEG_CACHE = "lycosthenes_seg_cache_v1";
  var KEY_LEGACY_API_BASE = "biliup_clip_api_base";
  var KEY_PRIVATE_ID = "biliup_clip_private_user_id";
  var KEY_NICKNAME = "biliup_clip_nickname";
  var PENDING_SEEK_STORAGE_KEY = "bclip_pending_seek_v1";
  var SEG_CACHE_POS_TTL_MS = 15 * 60 * 1e3;
  var SEG_CACHE_NEG_TTL_MS = 10 * 60 * 1e3;
  var SEG_CACHE_MAX_ENTRIES = 40;
  var SITE_RULE_REFRESH_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1e3;
  var SERVER_DEFAULT_ORIGIN = "__BILIUP_ORIGIN__";
  var ALLOWED_GAME_API_PREFIXES = [
    "https://store.steampowered.com/",
    "https://api.steamcmd.net/",
    "https://www.cheapshark.com/",
    "https://api.bgm.tv/"
  ];
  var REPLAY_TITLE_RE = /直播回放|回放|录播|直播录像|录像|\d{2,4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日.*场/i;

  // src/utils.js
  function normalizeOrigin(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    try {
      const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:(?:\/\/|[^\d/])/i.test(s);
      const withProto = hasExplicitScheme ? s : `https://${s}`;
      const u = new URL(withProto);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      return u.origin;
    } catch {
      return "";
    }
  }
  function fmtTime(sec) {
    const total = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor(total % 3600 / 60);
    const s = total % 60;
    const p = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }
  function fmtDuration(sec) {
    const total = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor(total % 3600 / 60);
    const s = total % 60;
    if (h > 0) return m > 0 ? `${h}小时${m}分` : `${h}小时`;
    if (m > 0) return s > 0 ? `${m}分${s}秒` : `${m}分`;
    return `${s}秒`;
  }
  function fmtRelativeTime(ts, nowMs = Date.now()) {
    if (!ts) return "未同步";
    const diff = Math.max(0, Math.floor((nowMs - ts) / 1e3));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    return `${Math.floor(diff / 86400)}天前`;
  }
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function computePartStartOffset(videoData, pageNum) {
    if (!videoData || !Array.isArray(videoData.pages)) return 0;
    let acc = 0;
    for (const p of videoData.pages) {
      if ((Number(p.page) || 1) === pageNum) return acc;
      acc += Number(p.duration) || 0;
    }
    return 0;
  }
  function localToStreamSec(localSec, { offsetSec, partStartOffset }) {
    return localSec + (Number(offsetSec) || 0) + (Number(partStartOffset) || 0);
  }
  function segGameName(seg) {
    return seg && (seg.game_name || seg.game && seg.game.name) || "未知环节";
  }
  function segGameColor(seg) {
    return seg && (seg.game_color || seg.game && seg.game.color) || "#38bdf8";
  }
  function segFullDurationSec(seg) {
    if (!seg) return 0;
    if (seg.duration_sec !== void 0 && seg.duration_sec !== null && Number(seg.duration_sec) > 0) {
      return Number(seg.duration_sec);
    }
    if (seg.end_time > seg.start_time) return Math.round(seg.end_time - seg.start_time);
    if (seg.local_end > seg.local_start) return Math.round(seg.local_end - seg.local_start);
    return 0;
  }
  function fmtSegRangeLabel(seg, totalPages = 1) {
    const hasMulti = totalPages > 1 && Number(seg.start_page) > 0;
    if (hasMulti) {
      const sp = Number(seg.start_page);
      const ep = Number(seg.end_page) || sp;
      const sl = fmtTime(seg.start_local);
      const el = fmtTime(seg.end_local);
      if (ep !== sp) return `P${sp} ${sl} → P${ep} ${el}`;
      return `P${sp} ${sl} - ${el}`;
    }
    const startSec = seg.start_local !== void 0 ? seg.start_local : seg.local_start ?? seg.start_time ?? 0;
    const endSec = seg.end_local !== void 0 ? seg.end_local : seg.local_end ?? seg.end_time ?? 0;
    return `${fmtTime(startSec)} - ${fmtTime(endSec)}`;
  }
  function isEditableTarget(target) {
    if (!target || typeof Element === "undefined" || !(target instanceof Element)) return false;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (target.isContentEditable) return true;
    return false;
  }

  // src/storage.js
  function loadSites() {
    let list = [];
    try {
      const raw = GM_getValue(KEY_SITES, null);
      if (Array.isArray(raw)) {
        list = raw;
      } else if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch {
      list = [];
    }
    if (list.length === 0) {
      const legacy = normalizeOrigin(GM_getValue(KEY_LEGACY_API_BASE, ""));
      const embedded = SERVER_DEFAULT_ORIGIN && !SERVER_DEFAULT_ORIGIN.includes("__BILIUP_") ? normalizeOrigin(SERVER_DEFAULT_ORIGIN) : "";
      const seedOrigin = legacy || embedded;
      if (seedOrigin) {
        list = [
          {
            origin: seedOrigin,
            name: seedOrigin.replace(/^https?:\/\//, ""),
            enabled: true,
            isDefault: true,
            targetUpMid: 0,
            targetUpName: "",
            officialSeriesId: 0,
            backupSources: [],
            onlyIndexedBvids: false,
            indexedBvids: [],
            syncedAt: 0,
            indexSyncedAt: 0
          }
        ];
        saveSites(list);
      }
    }
    return list.filter((s) => s && typeof s.origin === "string" && normalizeOrigin(s.origin)).map((s) => ({
      origin: normalizeOrigin(s.origin),
      name: String(s.name || s.origin.replace(/^https?:\/\//, "")),
      enabled: s.enabled !== false,
      isDefault: Boolean(s.isDefault),
      targetUpMid: Number(s.targetUpMid) || 0,
      targetUpName: String(s.targetUpName || ""),
      officialSeriesId: Number(s.officialSeriesId) || 0,
      backupSources: Array.isArray(s.backupSources) ? s.backupSources : [],
      onlyIndexedBvids: Boolean(s.onlyIndexedBvids),
      indexedBvids: Array.isArray(s.indexedBvids) ? s.indexedBvids : [],
      syncedAt: Number(s.syncedAt) || 0,
      indexSyncedAt: Number(s.indexSyncedAt) || 0
    }));
  }
  function saveSites(sites) {
    const clean = (Array.isArray(sites) ? sites : []).map((s) => ({
      origin: normalizeOrigin(s.origin),
      name: String(s.name || ""),
      enabled: s.enabled !== false,
      isDefault: Boolean(s.isDefault),
      targetUpMid: Number(s.targetUpMid) || 0,
      targetUpName: String(s.targetUpName || ""),
      officialSeriesId: Number(s.officialSeriesId) || 0,
      backupSources: Array.isArray(s.backupSources) ? s.backupSources : [],
      onlyIndexedBvids: Boolean(s.onlyIndexedBvids),
      indexedBvids: Array.isArray(s.indexedBvids) ? s.indexedBvids : [],
      syncedAt: Number(s.syncedAt) || 0,
      indexSyncedAt: Number(s.indexSyncedAt) || 0
    })).filter((s) => s.origin);
    if (clean.length > 0 && !clean.some((s) => s.isDefault)) {
      clean[0].isDefault = true;
    }
    GM_setValue(KEY_SITES, JSON.stringify(clean));
    const defSite = clean.find((s) => s.isDefault) || clean[0];
    if (defSite) {
      GM_setValue(KEY_LEGACY_API_BASE, defSite.origin);
    }
    return clean;
  }
  function upsertSite(siteData) {
    const origin = normalizeOrigin(siteData && siteData.origin);
    if (!origin) return loadSites();
    const sites = loadSites();
    const idx = sites.findIndex((s) => s.origin === origin);
    if (idx >= 0) {
      sites[idx] = Object.assign({}, sites[idx], siteData, { origin });
    } else {
      sites.push(
        Object.assign(
          {
            origin,
            name: origin.replace(/^https?:\/\//, ""),
            enabled: true,
            isDefault: sites.length === 0,
            targetUpMid: 0,
            targetUpName: "",
            officialSeriesId: 0,
            backupSources: [],
            onlyIndexedBvids: false,
            indexedBvids: [],
            syncedAt: 0,
            indexSyncedAt: 0
          },
          siteData,
          { origin }
        )
      );
    }
    return saveSites(sites);
  }
  function getDefaultSite(sitesOpt) {
    const sites = sitesOpt || loadSites();
    return sites.find((s) => s.enabled && s.isDefault) || sites.find((s) => s.enabled) || sites[0] || null;
  }
  function getOrCreatePrivateId() {
    let id = (GM_getValue(KEY_PRIVATE_ID, "") || "").trim();
    if (id.length < 16) {
      const arr = new Uint8Array(20);
      crypto.getRandomValues(arr);
      id = Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      GM_setValue(KEY_PRIVATE_ID, id);
    }
    return id;
  }
  function setPrivateId(id) {
    const clean = String(id || "").trim();
    if (clean.length >= 8) {
      GM_setValue(KEY_PRIVATE_ID, clean);
    }
  }
  var segMemCache = /* @__PURE__ */ new Map();
  var segDiskCacheLoaded = false;
  function loadSegDiskCache() {
    if (segDiskCacheLoaded) return;
    segDiskCacheLoaded = true;
    try {
      const raw = GM_getValue(KEY_SEG_CACHE, "");
      if (!raw) return;
      const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!obj || typeof obj !== "object") return;
      const now = Date.now();
      for (const [k, v] of Object.entries(obj)) {
        if (!v || typeof v !== "object") continue;
        const ttl = v.hasSegments ? SEG_CACHE_POS_TTL_MS : SEG_CACHE_NEG_TTL_MS;
        if (now - Number(v.ts || 0) < ttl) {
          segMemCache.set(k, v);
        }
      }
    } catch {
    }
  }
  function persistSegDiskCache() {
    try {
      const entries = Array.from(segMemCache.entries()).sort((a, b) => (Number(b[1].ts) || 0) - (Number(a[1].ts) || 0)).slice(0, SEG_CACHE_MAX_ENTRIES);
      segMemCache.clear();
      const obj = {};
      for (const [k, v] of entries) {
        segMemCache.set(k, v);
        obj[k] = v;
      }
      GM_setValue(KEY_SEG_CACHE, JSON.stringify(obj));
    } catch {
    }
  }
  function getCachedVideoSegments(origin, bvid) {
    loadSegDiskCache();
    const key = `${origin}::${bvid}`;
    const item = segMemCache.get(key);
    if (!item) return null;
    const ttl = item.hasSegments ? SEG_CACHE_POS_TTL_MS : SEG_CACHE_NEG_TTL_MS;
    if (Date.now() - Number(item.ts || 0) > ttl) {
      segMemCache.delete(key);
      return null;
    }
    return item;
  }
  function setCachedVideoSegments(origin, bvid, payload) {
    loadSegDiskCache();
    const key = `${origin}::${bvid}`;
    segMemCache.set(key, Object.assign({ ts: Date.now() }, payload));
    persistSegDiskCache();
  }
  function invalidateCachedVideo(origin, bvid) {
    loadSegDiskCache();
    if (origin && bvid) {
      segMemCache.delete(`${origin}::${bvid}`);
    } else if (origin) {
      for (const k of Array.from(segMemCache.keys())) {
        if (k.startsWith(`${origin}::`)) segMemCache.delete(k);
      }
    } else {
      segMemCache.clear();
    }
    persistSegDiskCache();
  }
  function projectPageSegmentsLocally(cached, pageNum) {
    const parts = Array.isArray(cached.parts) ? cached.parts : [];
    const part = parts.find((p) => Number(p.page) === Number(pageNum));
    if (!part || !Number(part.duration)) {
      if (cached.fallbackPageMap && cached.fallbackPageMap[pageNum]) {
        return cached.fallbackPageMap[pageNum];
      }
      return null;
    }
    const partStart = Number(part.start_offset) || 0;
    const partDur = Number(part.duration) || 0;
    const partEnd = partStart + partDur;
    const offsetSec = Number(cached.offsetSec) || 0;
    const projected = [];
    for (const sp of cached.sessionSegments || []) {
      const vStart = (Number(sp.start_time) || 0) - offsetSec;
      const vEnd = (Number(sp.end_time) || 0) - offsetSec;
      const iStart = Math.max(vStart, partStart);
      const iEnd = Math.min(vEnd, partEnd);
      if (iEnd - iStart >= 1) {
        projected.push(
          Object.assign({}, sp, {
            local_start: Math.round(iStart - partStart),
            local_end: Math.round(iEnd - partStart)
          })
        );
      }
    }
    return {
      partStartOffset: partStart,
      partDuration: partDur,
      pageSegments: projected
    };
  }

  // src/network.js
  function gmRequestJsonOnce(method, url, body, extraHeaders, timeoutMs = 15e3) {
    return new Promise((resolve, reject) => {
      const headers = Object.assign({}, extraHeaders || {});
      let data;
      if (body !== void 0 && body !== null) {
        headers["Content-Type"] = "application/json";
        data = JSON.stringify(body);
      }
      GM_xmlhttpRequest({
        method,
        url,
        data,
        headers,
        withCredentials: url.startsWith("https://api.bilibili.com/"),
        onload(resp) {
          let parsed = {};
          try {
            parsed = JSON.parse(resp.responseText || "{}");
          } catch {
          }
          if (resp.status >= 200 && resp.status < 300) {
            resolve(parsed);
          } else {
            const err = new Error(parsed.error || parsed.message || `HTTP ${resp.status}`);
            err.httpStatus = resp.status;
            reject(err);
          }
        },
        onerror(err) {
          const detail = err && (err.error || err.statusText || err.status) || "";
          console.warn("[Lycosthenes Helper] GM_xmlhttpRequest onerror:", url, err);
          reject(new Error(`网络请求失败${detail ? ` (${detail})` : ""}`));
        },
        ontimeout() {
          reject(new Error("请求超时"));
        },
        timeout: timeoutMs
      });
    });
  }
  async function gmRequestJson(method, url, body, extraHeaders, opts = {}) {
    const maxAttempts = opts.noRetry ? 1 : method === "GET" ? 2 : 1;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await gmRequestJsonOnce(method, url, body, extraHeaders, opts.timeoutMs || 15e3);
      } catch (err) {
        lastErr = err;
        if (err && typeof err.httpStatus === "number") throw err;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
        }
      }
    }
    throw lastErr;
  }
  function biliGetJson(url) {
    if (!String(url).startsWith("https://api.bilibili.com/")) {
      return Promise.reject(new Error("仅允许向 https://api.bilibili.com/ 发起本地直连请求"));
    }
    return gmRequestJson("GET", url, null, {
      Referer: "https://www.bilibili.com/",
      Origin: "https://www.bilibili.com"
    });
  }
  function steamGetJson(url) {
    const s = String(url || "");
    if (!ALLOWED_GAME_API_PREFIXES.some((p) => s.startsWith(p))) {
      return Promise.reject(new Error("仅允许向白名单游戏元数据接口发起本地直连请求"));
    }
    return gmRequestJsonOnce("GET", s, null, {
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
    });
  }
  function siteRequest(origin, method, path, body, opts) {
    const base = normalizeOrigin(origin);
    if (!base) return Promise.reject(new Error("未配置有效的站点地址"));
    return gmRequestJson(
      method,
      `${base}${path}`,
      body,
      { "X-Private-User-ID": getOrCreatePrivateId() },
      opts
    );
  }
  async function handshakeSite(rawOrigin, { onlyIndexedBvids = false } = {}) {
    const origin = normalizeOrigin(rawOrigin);
    if (!origin) {
      throw new Error("请输入有效的站点地址（例如 https://clip.example.com 或 http://localhost:31629）");
    }
    const t0 = performance.now();
    const info = await siteRequest(origin, "GET", "/api/v1/site/info", null, {
      noRetry: true,
      timeoutMs: 1e4
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    if (!info || typeof info !== "object" || info.target_up_mid === void 0 && info.site_title === void 0 && info.backup_sources === void 0 && info.gallery_title === void 0) {
      throw new Error("该地址响应格式不符合 Lycosthenes 实例规范（缺少 /api/v1/site/info 字段）");
    }
    const rawBackups = Array.isArray(info.backup_sources) ? info.backup_sources : [];
    const backupSources = rawBackups.filter((b) => b && Number(b.mid) > 0).map((b) => ({
      mid: Number(b.mid),
      name: String(b.short_name || b.name || ""),
      titleInclude: String(b.title_include || ""),
      titleExclude: Array.isArray(b.title_exclude) ? b.title_exclude.map(String) : [],
      excludeSeriesIds: Array.isArray(b.exclude_series_ids) ? b.exclude_series_ids.map((n) => Number(n)).filter((n) => n > 0) : [],
      minDurationSec: Number(b.min_duration_sec) || 0
    }));
    if (backupSources.length === 0 && Number(info.backup_up_mid) > 0) {
      backupSources.push({
        mid: Number(info.backup_up_mid),
        name: String(info.backup_up_name || ""),
        titleInclude: String(info.backup_title_filter || ""),
        titleExclude: ["合集", "切片"],
        excludeSeriesIds: [],
        minDurationSec: 60
      });
    }
    let indexedBvids = [];
    let indexSyncedAt = 0;
    if (onlyIndexedBvids) {
      try {
        const idxRes = await siteRequest(origin, "GET", "/api/v1/sessions/tagged-index", null, {
          noRetry: true,
          timeoutMs: 12e3
        });
        if (idxRes && idxRes.by_bvid && typeof idxRes.by_bvid === "object") {
          indexedBvids = Object.keys(idxRes.by_bvid);
          indexSyncedAt = Date.now();
        }
      } catch (e) {
        console.warn("[Lycosthenes Helper] 拉取已收录 BV 索引失败，降级为按主播/规则匹配:", e);
      }
    }
    const siteRecord = {
      origin,
      name: String(info.site_title || info.gallery_title || info.target_up_name || origin.replace(/^https?:\/\//, "")),
      enabled: true,
      targetUpMid: Number(info.target_up_mid) || 0,
      targetUpName: String(info.target_up_name || ""),
      officialSeriesId: Number(info.official_series_id) || 0,
      backupSources,
      onlyIndexedBvids: Boolean(onlyIndexedBvids),
      indexedBvids,
      syncedAt: Date.now(),
      indexSyncedAt
    };
    return {
      site: siteRecord,
      latencyMs,
      stats: {
        sessions: Number(info.session_count) || 0,
        segments: Number(info.segment_count) || 0,
        indexedBvids: indexedBvids.length
      }
    };
  }

  // src/bridge.js
  function bootBridgeMode() {
    const host = location.hostname;
    const curOrigin = location.origin;
    const isLocalHost = host === "localhost" || host === "127.0.0.1";
    const configuredSites = loadSites();
    const knownSite = configuredSites.find((s) => s.origin === curOrigin);
    function mountBridge(autoRegister) {
      if (autoRegister && !curOrigin.includes(":5174")) {
        const existing = loadSites().find((s) => s.origin === curOrigin);
        if (!existing || !existing.syncedAt || Date.now() - existing.syncedAt > SITE_RULE_REFRESH_COOLDOWN_MS) {
          handshakeSite(curOrigin, { onlyIndexedBvids: Boolean(existing && existing.onlyIndexedBvids) }).then(({ site }) => upsertSite(site)).catch(() => {
            if (!existing) upsertSite({ origin: curOrigin });
          });
        }
      }
      const bridge = {
        version: VERSION,
        biliGetJson,
        steamGetJson,
        async getSyncedConfig() {
          const def = getDefaultSite();
          return {
            privateUserId: getOrCreatePrivateId(),
            apiBase: knownSite && knownSite.origin || def && def.origin || curOrigin
          };
        },
        async syncConfig(cfg) {
          if (cfg && cfg.privateUserId) {
            setPrivateId(cfg.privateUserId);
          }
          if (cfg && cfg.apiBase) {
            const base = normalizeOrigin(cfg.apiBase);
            if (base && !base.includes(":5174")) {
              const existing = loadSites().find((s) => s.origin === base);
              if (!existing) {
                upsertSite({ origin: base });
              }
            }
          }
          return true;
        }
      };
      try {
        unsafeWindow.__BILI_CLIP_BRIDGE__ = bridge;
      } catch {
        window.__BILI_CLIP_BRIDGE__ = bridge;
      }
      window.dispatchEvent(new CustomEvent("biliup:bridge-ready", { detail: { version: VERSION } }));
      console.log(`[Lycosthenes Helper v${VERSION}] 本地 B站/Steam 直连通道已就绪 (${curOrigin})`);
    }
    if (knownSite || isLocalHost) {
      mountBridge(Boolean(knownSite));
    } else {
      const checkFingerprint = () => {
        if (document.querySelector('meta[name="lycosthenes-app"]')) {
          mountBridge(true);
        }
      };
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", checkFingerprint, { once: true });
      } else {
        checkFingerprint();
      }
    }
  }

  // src/state.js
  var state = {
    bvid: "",
    page: 1,
    activeSite: null,
    // 当前命中的站点对象
    matchReason: "",
    // 'bvid_index' | 'official_series' | 'official_replay' | 'backup_source' | 'manual' | 'none' | 'no_sites'
    fromCache: false,
    sessionId: 0,
    offsetSec: 0,
    segmentClock: null,
    totalPages: 1,
    totalDuration: 0,
    partDuration: 0,
    partStartOffset: 0,
    parts: [],
    sessionSegments: [],
    pageSegments: [],
    panelOpen: false,
    activeTab: "chapters",
    // chapters | tag | settings
    tagDraftContext: null,
    markStart: null,
    markEnd: null,
    selectedGame: null,
    searchQuery: "",
    searchResults: [],
    draftSubTag: "",
    draftNote: "",
    videoViewCache: null,
    lastErrorText: "",
    lastActiveSegKey: "__init__",
    loadSeq: 0,
    searching: false,
    // 添加站点表单草稿与测试反馈
    newSiteUrl: "",
    newSiteOnlyIndexed: false,
    testingSite: false,
    testFeedback: null,
    // { ok: boolean, text: string }
    syncingOrigin: ""
  };
  var domCache = {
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
    hoverRect: null
  };

  // src/matcher.js
  function parseUrlBvidAndPage(pathname = location.pathname, search = location.search) {
    const m = String(pathname || "").match(/\/video\/(BV[0-9A-Za-z]{10})/);
    const sp = new URLSearchParams(search || "");
    const p = Math.max(1, parseInt(sp.get("p") || "1", 10) || 1);
    return { bvid: m ? m[1] : "", page: p };
  }
  function readInitialVideoData(bvid) {
    try {
      const win = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      const vd = win.__INITIAL_STATE__ && win.__INITIAL_STATE__.videoData;
      if (vd && vd.bvid === bvid) {
        return vd;
      }
    } catch {
    }
    return null;
  }
  function extractCurrentVideoMeta(bvid, getVideoElFn) {
    const vd = readInitialVideoData(bvid);
    if (vd) {
      const pages = Array.isArray(vd.pages) ? vd.pages : [];
      return {
        source: "initial_state",
        bvid,
        ownerMid: Number(vd.owner && vd.owner.mid) || 0,
        ownerName: String(vd.owner && vd.owner.name || ""),
        title: String(vd.title || ""),
        duration: Number(vd.duration) || 0,
        seasonId: Number(vd.ugc_season && vd.ugc_season.id) || 0,
        seriesId: Number(vd.series_id) || 0,
        pageCount: pages.length || 1
      };
    }
    let ownerMid = 0;
    const upLinks = document.querySelectorAll(
      '.up-info-container a[href*="space.bilibili.com/"], .up-detail-top a[href*="space.bilibili.com/"], .membersinfo-upcard a[href*="space.bilibili.com/"]'
    );
    for (const a of upLinks) {
      const m = String(a.getAttribute("href") || "").match(/space\.bilibili\.com\/(\d+)/);
      if (m) {
        ownerMid = Number(m[1]) || 0;
        break;
      }
    }
    const titleEl = document.querySelector("h1.video-title, .video-title");
    const title = (titleEl && titleEl.textContent || document.title || "").trim();
    const video = typeof getVideoElFn === "function" ? getVideoElFn() : null;
    const duration = video && video.duration && !Number.isNaN(video.duration) ? Math.floor(video.duration) : 0;
    const podItems = document.querySelectorAll(".video-pod__list .simple-base-item");
    const pageCount = podItems.length || 1;
    let seasonId = 0;
    const podLink = document.querySelector('.video-pod a[href*="season_id="], .video-pod a[href*="sid="]');
    if (podLink) {
      const m = String(podLink.getAttribute("href") || "").match(/(?:season_id|sid)=(\d+)/);
      if (m) seasonId = Number(m[1]) || 0;
    }
    return {
      source: "dom",
      bvid,
      ownerMid,
      ownerName: "",
      title,
      duration,
      seasonId,
      seriesId: 0,
      pageCount
    };
  }
  function matchSiteForVideo(bvid, meta, sites) {
    const enabledSites = (sites || loadSites()).filter((s) => s.enabled);
    if (enabledSites.length === 0) {
      return { site: null, reason: "no_sites" };
    }
    for (const site of enabledSites) {
      if (site.onlyIndexedBvids && Array.isArray(site.indexedBvids) && site.indexedBvids.length > 0) {
        if (site.indexedBvids.includes(bvid)) {
          return { site, reason: "bvid_index" };
        }
        continue;
      }
      if (!site.syncedAt && !site.targetUpMid && (!site.backupSources || site.backupSources.length === 0)) {
        continue;
      }
      if (!meta || !meta.ownerMid) continue;
      if (site.targetUpMid > 0 && meta.ownerMid === site.targetUpMid) {
        if (site.officialSeriesId > 0 && (meta.seasonId === site.officialSeriesId || meta.seriesId === site.officialSeriesId)) {
          return { site, reason: "official_series" };
        }
        if (REPLAY_TITLE_RE.test(meta.title) || meta.pageCount >= 2 || meta.duration >= 1800) {
          return { site, reason: "official_replay" };
        }
      }
      for (const bs of site.backupSources || []) {
        if (Number(bs.mid) !== meta.ownerMid) continue;
        if (bs.titleInclude && !meta.title.includes(bs.titleInclude)) continue;
        if (Array.isArray(bs.titleExclude) && bs.titleExclude.some((kw) => kw && meta.title.includes(kw))) {
          continue;
        }
        if (Array.isArray(bs.excludeSeriesIds) && meta.seasonId > 0 && bs.excludeSeriesIds.includes(meta.seasonId)) {
          continue;
        }
        if (bs.minDurationSec > 0 && meta.duration > 0 && meta.duration < bs.minDurationSec) {
          continue;
        }
        return { site, reason: "backup_source" };
      }
    }
    return { site: null, reason: "none" };
  }
  async function ensureVideoViewMeta(bvid) {
    if (state.videoViewCache && state.videoViewCache.bvid === bvid) {
      return state.videoViewCache;
    }
    const vd = readInitialVideoData(bvid);
    if (vd && Array.isArray(vd.pages) && vd.pages.length > 0) {
      state.videoViewCache = vd;
      return vd;
    }
    const resp = await biliGetJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`);
    if (resp && resp.code === 0 && resp.data) {
      state.videoViewCache = resp.data;
      return resp.data;
    }
    return null;
  }

  // src/player.js
  var notifyToast = () => {
  };
  function registerPlayerToast(fn) {
    notifyToast = fn;
  }
  function getVideoEl() {
    if (domCache.video && domCache.video.isConnected) return domCache.video;
    domCache.video = document.querySelector("bwp-video") || document.querySelector("video");
    return domCache.video;
  }
  function getCurrentLocalSec() {
    const v = getVideoEl();
    return v && !Number.isNaN(v.currentTime) ? Math.floor(v.currentTime) : 0;
  }
  function getCurrentStreamSec() {
    return localToStreamSec(getCurrentLocalSec(), state);
  }
  function seekToLocalSec(sec) {
    const v = getVideoEl();
    if (v) v.currentTime = Math.max(0, sec);
  }
  function getProgressDuration() {
    const video = getVideoEl();
    return video && video.duration && !Number.isNaN(video.duration) && video.duration || state.partDuration || 0;
  }
  function findActiveSegment(curSec) {
    return state.pageSegments.find((s) => curSec >= s.local_start && curSec <= s.local_end) || null;
  }
  var pendingSeek = null;
  var pendingSeekRecheckTimer = 0;
  function loadPendingSeekFromStorage() {
    if (pendingSeek) return pendingSeek;
    try {
      const raw = sessionStorage.getItem(PENDING_SEEK_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.bvid && Date.now() - Number(parsed.ts || 0) < 15e3) {
        pendingSeek = parsed;
        return pendingSeek;
      }
      sessionStorage.removeItem(PENDING_SEEK_STORAGE_KEY);
    } catch {
    }
    return null;
  }
  function setPendingSeek(info) {
    pendingSeek = info;
    if (pendingSeekRecheckTimer) {
      clearTimeout(pendingSeekRecheckTimer);
      pendingSeekRecheckTimer = 0;
    }
    try {
      if (info) {
        sessionStorage.setItem(PENDING_SEEK_STORAGE_KEY, JSON.stringify(info));
      } else {
        sessionStorage.removeItem(PENDING_SEEK_STORAGE_KEY);
      }
    } catch {
    }
  }
  function tryApplyPendingSeek() {
    const req = loadPendingSeekFromStorage();
    if (!req) return;
    if (Date.now() - Number(req.ts || 0) > 15e3) {
      setPendingSeek(null);
      return;
    }
    const { bvid, page } = parseUrlBvidAndPage();
    if (bvid !== req.bvid || page !== Number(req.page)) return;
    const v = getVideoEl();
    if (!v || v.readyState < 1) return;
    const targetSec = Math.max(0, Number(req.sec) || 0);
    if (Math.abs(v.currentTime - targetSec) > 1.5) {
      v.currentTime = targetSec;
    }
    if (!pendingSeekRecheckTimer) {
      pendingSeekRecheckTimer = window.setTimeout(() => {
        pendingSeekRecheckTimer = 0;
        const cur = pendingSeek;
        if (!cur) return;
        const nowInfo = parseUrlBvidAndPage();
        const curV = getVideoEl();
        if (curV && nowInfo.bvid === cur.bvid && nowInfo.page === Number(cur.page)) {
          if (Math.abs(curV.currentTime - targetSec) > 3) {
            curV.currentTime = targetSec;
          }
        }
        setPendingSeek(null);
      }, 380);
    }
  }
  function findBiliPartItem(targetPage, targetCid) {
    if (targetCid > 0) {
      const byCid = document.querySelector(`.video-pod__list .simple-base-item[data-key="${targetCid}"]`);
      if (byCid) return byCid;
    }
    const podItems = document.querySelectorAll(".video-pod__list .simple-base-item");
    if (podItems.length >= targetPage && targetPage >= 1) {
      return podItems[targetPage - 1];
    }
    const legacyItems = document.querySelectorAll(".multi-page .list-box li, .list-box li");
    if (legacyItems.length >= targetPage && targetPage >= 1) {
      return legacyItems[targetPage - 1];
    }
    return null;
  }
  function jumpToSegmentStart(seg) {
    if (!seg) return;
    if (seg.in_video === false) {
      notifyToast("该游戏片段不在当前视频分P范围内", "error");
      return;
    }
    const targetPage = Number(seg.start_page) || state.page;
    const targetLocal = Math.max(
      0,
      Math.floor(
        seg.start_local !== void 0 && seg.start_local !== null ? Number(seg.start_local) : Number(seg.local_start) || 0
      )
    );
    const targetCid = Number(seg.start_cid) || 0;
    const name = segGameName(seg);
    if (targetPage === state.page) {
      setPendingSeek(null);
      seekToLocalSec(targetLocal);
      notifyToast(`已跳至 ${name} 开头 (${fmtTime(targetLocal)})`, "info", 1800);
      return;
    }
    setPendingSeek({
      bvid: state.bvid,
      page: targetPage,
      sec: targetLocal,
      gameName: name,
      ts: Date.now()
    });
    const partItem = findBiliPartItem(targetPage, targetCid);
    if (partItem) {
      notifyToast(`切至 P${targetPage} · ${name} 开头 (${fmtTime(targetLocal)})`, "info", 2200);
      partItem.click();
      return;
    }
    location.href = `https://www.bilibili.com/video/${encodeURIComponent(state.bvid)}/?p=${targetPage}&t=${targetLocal}`;
  }

  // src/tagDraft.js
  function getTagSite(sites = loadSites()) {
    const { bvid } = parseUrlBvidAndPage();
    const active = bvid === state.bvid && sites.find((site) => site.enabled && site.origin === state.activeSite?.origin);
    return active || getDefaultSite(sites);
  }
  function syncTagDraftContext(sites = loadSites()) {
    const { bvid, page } = parseUrlBvidAndPage();
    const origin = getTagSite(sites)?.origin || "";
    const current = state.tagDraftContext;
    if (current?.bvid === bvid && current.page === page && current.origin === origin) return current;
    const next = { bvid, page, origin };
    Object.assign(state, {
      tagDraftContext: next,
      markStart: null,
      markEnd: null,
      selectedGame: null,
      searchQuery: "",
      searchResults: [],
      searching: false,
      draftSubTag: "",
      draftNote: ""
    });
    return next;
  }

  // src/hudTabs.js
  var searchDebounceTimer = 0;
  function renderChaptersTabHtml({ sites, activeSeg, workbenchUrl }) {
    if (state.lastErrorText) {
      return `<div style="color:#fda4af;padding:8px 0;display:flex;flex-direction:column;gap:8px;">
      <div>${escapeHtml(state.lastErrorText)}</div>
      <div style="display:flex;gap:6px;">
        <button class="bclip-btn primary" id="bclip-retry-load">重试加载</button>
        <button class="bclip-btn" data-tab="settings">检查站点设置</button>
      </div>
    </div>`;
    }
    let bodyHtml = "";
    const list = state.sessionSegments;
    if (sites.length === 0) {
      bodyHtml = `<div style="color:#94a3b8;padding:14px 4px;text-align:center;line-height:1.7;">
      尚未添加任何 Lycosthenes 站点（当前 0 后台请求）。<br/>
      请先前往 <b>「站点」</b> 添加实例地址并点击测试同步！<br/>
      <button class="bclip-btn primary" data-tab="settings" style="margin-top:10px;">去添加站点 →</button>
    </div>`;
    } else if (!state.activeSite) {
      bodyHtml = `<div style="color:#94a3b8;padding:12px 4px;text-align:center;line-height:1.7;">
      当前视频未命中已订阅主播/录播规则，已自动跳过请求以节省服务器资源。<br/>
      <div style="display:flex;justify-content:center;gap:8px;margin-top:10px;">
        <button class="bclip-btn primary" id="bclip-force-query">手动查询此视频</button>
        <button class="bclip-btn" data-tab="settings">管理站点</button>
      </div>
    </div>`;
    } else if (list.length === 0) {
      bodyHtml = `<div style="color:#94a3b8;padding:12px 0;text-align:center;line-height:1.6;">
      站点 <b>${escapeHtml(state.activeSite.name)}</b> 暂未收录本场打标切片。<br/>
      点上方「打标」或按 <b>Alt+I / Alt+O</b> 快速提交！
      <div style="margin-top:8px;">
        <button class="bclip-btn xs" id="bclip-force-refresh">强制刷新服务器</button>
      </div>
    </div>`;
    } else {
      const totalDurText = state.totalDuration > 0 ? fmtDuration(state.totalDuration) : "";
      const pageBadge = state.totalPages > 1 ? ` · P${state.page}/${state.totalPages}` : "";
      const cacheBadge = state.fromCache ? `<span class="bclip-tag ok" title="命中本地缓存，本次切P/刷新 0 服务器请求">本地缓存</span>` : "";
      const summaryHtml = `<div class="bclip-row" style="margin-bottom:8px;padding:5px 8px;border-radius:8px;background:rgba(30,41,59,0.6);color:#94a3b8;font-size:11px;">
      <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${totalDurText ? `整场 <strong style="color:#e2e8f0;">${escapeHtml(totalDurText)}</strong>` : "整场列表"} · ${list.length}段${escapeHtml(pageBadge)}</span>
      <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
        ${cacheBadge}
        <button class="bclip-btn xs" id="bclip-force-refresh" title="跳过本地缓存重新从服务器拉取">刷新</button>
      </div>
    </div>`;
      bodyHtml = summaryHtml + list.map((s, idx) => {
        const isCur = activeSeg && activeSeg.uuid === s.uuid;
        const gName = escapeHtml(segGameName(s));
        const gColor = escapeHtml(segGameColor(s));
        const subTagHtml = s.sub_tag ? `<span style="color:#7dd3fc;margin-left:4px;">[${escapeHtml(s.sub_tag)}]</span>` : "";
        const fullDur = segFullDurationSec(s);
        const durLabel = fullDur > 0 ? fmtDuration(fullDur) : "--";
        const rangeLabel = fmtSegRangeLabel(s, state.totalPages);
        const isCrossP = Number(s.start_page) > 0 && Number(s.end_page) > 0 && Number(s.end_page) !== Number(s.start_page);
        const isOtherStartP = Number(s.start_page) > 0 && Number(s.start_page) !== state.page;
        const startTip = s.in_video === false ? "该段不在当前视频分P范围内" : `点击跳至真实开头：${state.totalPages > 1 && s.start_page ? `P${s.start_page} ` : ""}${fmtTime(s.start_local ?? s.local_start ?? 0)}`;
        const crossBadge = isCrossP ? `<span style="color:#38bdf8;font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(56,189,248,0.14);margin-left:4px;">跨P</span>` : isOtherStartP ? `<span style="color:#94a3b8;font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(148,163,184,0.14);margin-left:4px;">P${Number(s.start_page)}</span>` : "";
        const voteHtml = s.is_ai_draft ? `<span style="color:#a78bfa;font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(139,92,246,0.18);">视觉分段</span>` : `<div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="bclip-btn up ${s.my_vote === 1 ? "active" : ""}" data-vote="${escapeHtml(s.uuid)}:1">👍 ${s.upvotes || 0}</button>
                <button class="bclip-btn down ${s.my_vote === -1 ? "active" : ""}" data-vote="${escapeHtml(s.uuid)}:-1">👎 ${s.downvotes || 0}</button>
              </div>`;
        const noteExtra = s.note && s.note !== "视觉自动分段" ? `<div style="margin-top:4px;color:#64748b;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(s.note)}">${escapeHtml(s.note)}</div>` : "";
        return `<div class="bclip-seg-item ${isCur ? "current" : ""}" data-seg-uuid="${escapeHtml(s.uuid || "")}" style="${s.in_video === false ? "opacity:0.55;" : ""}">
            <div class="bclip-row" style="cursor:${s.in_video === false ? "default" : "pointer"};" data-jump-idx="${idx}" title="${escapeHtml(startTip)}">
              <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${gColor};margin-right:5px;"></span>
                <strong style="color:#f8fafc;">${gName}</strong>
                ${subTagHtml}
                ${s.locked ? '<span style="color:#fbbf24;margin-left:4px;">🔒</span>' : ""}
              </div>
              <span style="color:#e2e8f0;font-weight:600;font-size:11px;flex-shrink:0;padding:1px 6px;border-radius:6px;background:rgba(51,65,85,0.65);">${escapeHtml(durLabel)}</span>
            </div>
            <div class="bclip-row" style="margin-top:6px;">
              <div style="cursor:${s.in_video === false ? "default" : "pointer"};min-width:0;flex:1;display:flex;align-items:center;overflow:hidden;" data-jump-idx="${idx}" title="${escapeHtml(startTip)}">
                <span style="font-family:ui-monospace,monospace;color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(rangeLabel)}</span>
                ${crossBadge}
              </div>
              ${voteHtml}
            </div>
            ${noteExtra}
          </div>`;
      }).join("");
    }
    return bodyHtml + `
      <div class="bclip-row" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(51,65,85,0.6);color:#94a3b8;font-size:11px;">
        <span>${state.activeSite ? `来源: ${escapeHtml(state.activeSite.name)}` : "快捷键: Alt+[ / Alt+]"}</span>
        ${workbenchUrl ? `<a class="bclip-link" href="${escapeHtml(workbenchUrl)}" target="_blank" rel="noopener noreferrer">去工作台精修 ↗</a>` : ""}
      </div>`;
  }
  function renderTagTabHtml(sites) {
    const targetSiteObj = getTagSite(sites);
    return `
    <div style="display:flex;flex-direction:column;gap:8px;">
      <div style="color:#94a3b8;font-size:11px;">目标站点：${targetSiteObj ? `<strong style="color:#e2e8f0;">${escapeHtml(targetSiteObj.name)}</strong>` : '<span style="color:#fda4af;">未配置（请先添加站点）</span>'}</div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div class="bclip-row">
          <button class="bclip-btn" id="bclip-set-start" style="flex:1;text-align:left;">起点 (Alt+I): ${state.markStart !== null ? fmtTime(state.markStart) : "--:--"}</button>
          <button class="bclip-btn xs" data-nudge="start:-5">-5s</button>
          <button class="bclip-btn xs" data-nudge="start:5">+5s</button>
        </div>
        <div class="bclip-row">
          <button class="bclip-btn" id="bclip-set-end" style="flex:1;text-align:left;">终点 (Alt+O): ${state.markEnd !== null ? fmtTime(state.markEnd) : "--:--"}</button>
          <button class="bclip-btn xs" data-nudge="end:-5">-5s</button>
          <button class="bclip-btn xs" data-nudge="end:5">+5s</button>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <input id="bclip-game-q" class="bclip-input" value="${escapeHtml(state.searchQuery)}" placeholder="输入游戏名自动检索 (本地库 + Steam)..." />
        <button class="bclip-btn primary" id="bclip-game-search" style="flex-shrink:0;">搜游戏</button>
      </div>
      ${state.selectedGame ? `<div style="color:#6ee7b7;font-size:11px;">✓ 已选游戏：<strong>${escapeHtml(state.selectedGame.name)}</strong> (#${Number(state.selectedGame.id)})</div>` : ""}
      <div id="bclip-search-results"></div>
      <input id="bclip-subtag" class="bclip-input" value="${escapeHtml(state.draftSubTag)}" placeholder="子标签/模式 (可选，如 大乱斗 / 整合包)" />
      <input id="bclip-note" class="bclip-input" value="${escapeHtml(state.draftNote)}" placeholder="备注说明 (可选)" />
      <button class="bclip-btn primary" id="bclip-submit-seg" style="padding:8px;">提交打标切片 (支持未入库视频自动登记)</button>
    </div>
  `;
  }
  function renderSettingsTabHtml(sites) {
    const sitesHtml = sites.length === 0 ? `<div style="color:#94a3b8;font-size:11px;padding:8px;border-radius:8px;background:rgba(2,6,23,0.5);text-align:center;">暂无已绑定站点。添加后点击「测试并添加」即可自动同步主播回放匹配规则。</div>` : sites.map((s, idx) => {
      const upSummary = [];
      if (s.targetUpMid > 0) {
        upSummary.push(`主UP ${s.targetUpName ? `${s.targetUpName}(${s.targetUpMid})` : s.targetUpMid}`);
      }
      if (s.officialSeriesId > 0) {
        upSummary.push(`合集 #${s.officialSeriesId}`);
      }
      if (s.backupSources && s.backupSources.length > 0) {
        upSummary.push(`+${s.backupSources.length}录播源`);
      }
      const modeTag = s.onlyIndexedBvids && s.indexedBvids.length > 0 ? `<span class="bclip-tag ok">白名单 ${s.indexedBvids.length}BV</span>` : s.syncedAt ? `<span class="bclip-tag">规则已同步</span>` : `<span class="bclip-tag warn">待测试同步</span>`;
      const isSyncing = state.syncingOrigin === s.origin;
      return `<div class="bclip-site-card ${s.enabled ? "" : "is-disabled"}">
              <div class="bclip-row">
                <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong style="color:#f8fafc;">${escapeHtml(s.name)}</strong>
                  ${s.isDefault ? '<span class="bclip-tag" style="margin-left:4px;">默认</span>' : ""}
                </div>
                ${modeTag}
              </div>
              <div style="color:#64748b;font-size:10px;font-family:ui-monospace,monospace;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(s.origin)}">${escapeHtml(s.origin)}</div>
              <div style="color:#94a3b8;font-size:10px;margin-top:3px;">${escapeHtml(upSummary.join(" · ") || "尚未拉取主播规则")} · ${escapeHtml(fmtRelativeTime(s.syncedAt))}</div>
              <div class="bclip-row" style="margin-top:7px;">
                <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#cbd5e1;cursor:pointer;">
                  <input type="checkbox" data-site-toggle="${idx}" ${s.enabled ? "checked" : ""} />
                  <span>启用</span>
                </label>
                <div style="display:flex;gap:4px;">
                  <button class="bclip-btn xs" data-site-sync="${idx}" ${isSyncing ? "disabled" : ""}>${isSyncing ? "同步中…" : "测试同步"}</button>
                  ${!s.isDefault ? `<button class="bclip-btn xs" data-site-default="${idx}">设默认</button>` : ""}
                  <button class="bclip-btn xs danger" data-site-del="${idx}">删除</button>
                </div>
              </div>
            </div>`;
    }).join("");
    const feedbackHtml = state.testFeedback ? `<div style="padding:6px 8px;border-radius:8px;font-size:11px;line-height:1.45;background:${state.testFeedback.ok ? "rgba(16,185,129,0.14)" : "rgba(244,63,94,0.14)"};border:1px solid ${state.testFeedback.ok ? "rgba(16,185,129,0.4)" : "rgba(244,63,94,0.4)"};color:${state.testFeedback.ok ? "#a7f3d0" : "#fecdd3"};">${escapeHtml(state.testFeedback.text)}</div>` : "";
    return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;flex-direction:column;gap:6px;padding:9px;border-radius:10px;background:rgba(2,6,23,0.65);border:1px solid rgba(56,189,248,0.28);">
        <label style="color:#bae6fd;font-size:11px;font-weight:600;">添加 Lycosthenes 站点</label>
        <div style="display:flex;gap:6px;">
          <input id="bclip-new-site-url" class="bclip-input" value="${escapeHtml(state.newSiteUrl)}" placeholder="https://clip.example.com 或 http://localhost:31629" />
          <button class="bclip-btn primary" id="bclip-test-add-site" style="flex-shrink:0;" ${state.testingSite ? "disabled" : ""}>${state.testingSite ? "测试中…" : "测试并添加"}</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;color:#94a3b8;font-size:10px;cursor:pointer;user-select:none;">
          <input id="bclip-new-site-indexed" type="checkbox" ${state.newSiteOnlyIndexed ? "checked" : ""} />
          <span>极致省流：仅对已收录 BV 白名单发请求（未入库回放也 0 请求）</span>
        </label>
        ${feedbackHtml}
      </div>

      <div>
        <div class="bclip-row" style="margin-bottom:6px;">
          <span style="color:#94a3b8;font-size:11px;">已添加站点 (${sites.length})</span>
          <button class="bclip-btn xs" id="bclip-clear-cache">清空分段缓存</button>
        </div>
        ${sitesHtml}
      </div>

      <div style="display:flex;flex-direction:column;gap:4px;padding-top:8px;border-top:1px solid rgba(51,65,85,0.6);">
        <label style="color:#94a3b8;font-size:11px;">贡献者私有密钥（与网页端一致可共享信誉）</label>
        <div style="display:flex;gap:6px;">
          <input id="bclip-cfg-pid" class="bclip-input" value="${escapeHtml(getOrCreatePrivateId())}" style="font-family:monospace;font-size:11px;" />
          <button class="bclip-btn" id="bclip-save-pid" style="flex-shrink:0;">保存</button>
        </div>
      </div>

      <div style="color:#64748b;font-size:10px;line-height:1.5;">
        公网提示：B站看进度条添加站点后即刻生效；如需在自建公网工作台使用本地拉雪碧图/Steam 检索，请将 <code>https://你的域名/*</code> 加入脚本管理器的「用户匹配 (User matches)」。
      </div>
    </div>
  `;
  }
  function bindCommonTabEvents(panelEl2, { renderHud: renderHud2, actions }) {
    panelEl2.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.getAttribute("data-tab");
        renderHud2();
      });
    });
    panelEl2.querySelectorAll("[data-jump-idx]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.getAttribute("data-jump-idx"));
        const targetSeg = state.sessionSegments[idx];
        if (targetSeg) jumpToSegmentStart(targetSeg);
      });
    });
    panelEl2.querySelectorAll("[data-vote]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [uuid, dirStr] = btn.getAttribute("data-vote").split(":");
        actions.voteSegment(uuid, Number(dirStr));
      });
    });
    const btnForceQuery = panelEl2.querySelector("#bclip-force-query");
    if (btnForceQuery) {
      btnForceQuery.addEventListener("click", () => {
        actions.loadSegmentsForCurrentVideo({ force: true, bypassCache: true });
      });
    }
    const btnForceRefresh = panelEl2.querySelector("#bclip-force-refresh");
    if (btnForceRefresh) {
      btnForceRefresh.addEventListener("click", () => {
        if (state.activeSite) invalidateCachedVideo(state.activeSite.origin, state.bvid);
        actions.loadSegmentsForCurrentVideo({
          force: true,
          forceSite: state.activeSite || getDefaultSite(),
          bypassCache: true
        });
      });
    }
    const btnRetryLoad = panelEl2.querySelector("#bclip-retry-load");
    if (btnRetryLoad) {
      btnRetryLoad.addEventListener("click", () => {
        actions.loadSegmentsForCurrentVideo({
          force: true,
          forceSite: state.activeSite || getDefaultSite(),
          bypassCache: true
        });
      });
    }
  }
  function bindTagTabEvents(panelEl2, { renderHud: renderHud2, updateSearchResultsDom: updateSearchResultsDom2, updateMarkTimeButtonsDom: updateMarkTimeButtonsDom2, actions }) {
    updateSearchResultsDom2();
    const draft = state.tagDraftContext;
    const isCurrentDraft = () => {
      if (syncTagDraftContext() === draft) return true;
      renderHud2();
      return false;
    };
    const btnStart = panelEl2.querySelector("#bclip-set-start");
    const btnEnd = panelEl2.querySelector("#bclip-set-end");
    if (btnStart) {
      btnStart.addEventListener("click", () => {
        if (!isCurrentDraft()) return;
        state.markStart = getCurrentLocalSec();
        updateMarkTimeButtonsDom2();
      });
    }
    if (btnEnd) {
      btnEnd.addEventListener("click", () => {
        if (!isCurrentDraft()) return;
        state.markEnd = getCurrentLocalSec();
        updateMarkTimeButtonsDom2();
      });
    }
    panelEl2.querySelectorAll("[data-nudge]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!isCurrentDraft()) return;
        const [which, deltaStr] = btn.getAttribute("data-nudge").split(":");
        const delta = Number(deltaStr) || 0;
        if (which === "start") {
          const base = state.markStart !== null ? state.markStart : getCurrentLocalSec();
          state.markStart = Math.max(0, base + delta);
        } else {
          const base = state.markEnd !== null ? state.markEnd : getCurrentLocalSec();
          state.markEnd = Math.max(0, base + delta);
        }
        updateMarkTimeButtonsDom2();
      });
    });
    const btnSearch = panelEl2.querySelector("#bclip-game-search");
    const inputSearch = panelEl2.querySelector("#bclip-game-q");
    if (btnSearch && inputSearch) {
      btnSearch.addEventListener("click", () => {
        if (isCurrentDraft()) actions.searchGames(inputSearch.value);
      });
      inputSearch.addEventListener("input", () => {
        if (!isCurrentDraft()) return;
        state.searchQuery = inputSearch.value;
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = window.setTimeout(() => {
          if (syncTagDraftContext() === draft) actions.searchGames(inputSearch.value);
        }, 260);
      });
      inputSearch.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          if (!isCurrentDraft()) return;
          if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
          actions.searchGames(inputSearch.value);
        }
      });
    }
    const inputSub = panelEl2.querySelector("#bclip-subtag");
    const inputNote = panelEl2.querySelector("#bclip-note");
    if (inputSub) inputSub.addEventListener("input", () => {
      if (isCurrentDraft()) state.draftSubTag = inputSub.value;
    });
    if (inputNote) inputNote.addEventListener("input", () => {
      if (isCurrentDraft()) state.draftNote = inputNote.value;
    });
    const btnSubmit = panelEl2.querySelector("#bclip-submit-seg");
    if (btnSubmit) {
      btnSubmit.addEventListener("click", () => {
        if (isCurrentDraft()) actions.submitInlineSegment(state.draftSubTag, state.draftNote);
      });
    }
  }
  function bindSettingsTabEvents(panelEl2, { renderHud: renderHud2, showToast: showToast2, actions }) {
    const inputUrl = panelEl2.querySelector("#bclip-new-site-url");
    const chkIdx = panelEl2.querySelector("#bclip-new-site-indexed");
    const btnTestAdd = panelEl2.querySelector("#bclip-test-add-site");
    if (inputUrl) {
      inputUrl.addEventListener("input", () => {
        state.newSiteUrl = inputUrl.value;
      });
      inputUrl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && btnTestAdd) btnTestAdd.click();
      });
    }
    if (chkIdx) {
      chkIdx.addEventListener("change", () => {
        state.newSiteOnlyIndexed = chkIdx.checked;
      });
    }
    if (btnTestAdd) {
      btnTestAdd.addEventListener("click", async () => {
        const rawUrl = (inputUrl ? inputUrl.value : state.newSiteUrl).trim();
        state.newSiteUrl = rawUrl;
        state.testingSite = true;
        state.testFeedback = null;
        renderHud2();
        try {
          const { site, latencyMs, stats } = await handshakeSite(rawUrl, {
            onlyIndexedBvids: state.newSiteOnlyIndexed
          });
          upsertSite(site);
          state.newSiteUrl = "";
          state.testingSite = false;
          const partsDesc = [
            site.targetUpMid ? `主UP ${site.targetUpName || site.targetUpMid}` : "",
            site.officialSeriesId ? `合集#${site.officialSeriesId}` : "",
            site.backupSources.length ? `${site.backupSources.length}个录播源` : "",
            site.onlyIndexedBvids && stats.indexedBvids ? `白名单${stats.indexedBvids}BV` : ""
          ].filter(Boolean).join(" / ");
          state.testFeedback = {
            ok: true,
            text: `✓ 连接成功 (${latencyMs}ms)：${site.name}${partsDesc ? `（已同步 ${partsDesc}）` : ""}`
          };
          showToast2(`已添加站点：${site.name}`, "ok", 2400);
          renderHud2();
          actions.loadSegmentsForCurrentVideo({ bypassCache: true });
        } catch (err) {
          state.testingSite = false;
          state.testFeedback = {
            ok: false,
            text: `✕ 测试失败：${err.message}`
          };
          renderHud2();
        }
      });
    }
    panelEl2.querySelectorAll("[data-site-toggle]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const idx = Number(chk.getAttribute("data-site-toggle"));
        const cur = loadSites();
        if (cur[idx]) {
          cur[idx].enabled = chk.checked;
          saveSites(cur);
          renderHud2();
          actions.loadSegmentsForCurrentVideo();
        }
      });
    });
    panelEl2.querySelectorAll("[data-site-sync]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.getAttribute("data-site-sync"));
        const cur = loadSites();
        const target = cur[idx];
        if (!target) return;
        state.syncingOrigin = target.origin;
        renderHud2();
        try {
          const { site, latencyMs } = await handshakeSite(target.origin, {
            onlyIndexedBvids: target.onlyIndexedBvids
          });
          upsertSite(Object.assign({}, target, site));
          invalidateCachedVideo(target.origin);
          state.syncingOrigin = "";
          showToast2(`✓ 已同步 ${site.name} 规则 (${latencyMs}ms)`, "ok", 2200);
          renderHud2();
          actions.loadSegmentsForCurrentVideo({ bypassCache: true });
        } catch (err) {
          state.syncingOrigin = "";
          showToast2(`同步失败: ${err.message}`, "error");
          renderHud2();
        }
      });
    });
    panelEl2.querySelectorAll("[data-site-default]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-site-default"));
        const cur = loadSites();
        cur.forEach((s, i) => {
          s.isDefault = i === idx;
        });
        saveSites(cur);
        showToast2("已更新默认站点", "ok", 1600);
        renderHud2();
      });
    });
    panelEl2.querySelectorAll("[data-site-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-site-del"));
        const cur = loadSites();
        const removed = cur.splice(idx, 1)[0];
        saveSites(cur);
        if (removed) invalidateCachedVideo(removed.origin);
        showToast2("已移除站点", "info", 1600);
        renderHud2();
        actions.loadSegmentsForCurrentVideo();
      });
    });
    const btnClearCache = panelEl2.querySelector("#bclip-clear-cache");
    if (btnClearCache) {
      btnClearCache.addEventListener("click", () => {
        invalidateCachedVideo();
        showToast2("已清空本地分段缓存", "ok", 1800);
        if (state.activeSite) {
          actions.loadSegmentsForCurrentVideo({ bypassCache: true });
        }
      });
    }
    const btnSavePid = panelEl2.querySelector("#bclip-save-pid");
    if (btnSavePid) {
      btnSavePid.addEventListener("click", () => {
        const pidVal = panelEl2.querySelector("#bclip-cfg-pid")?.value || "";
        if (pidVal.trim().length >= 8) {
          setPrivateId(pidVal);
          showToast2("私有密钥已保存", "ok", 1800);
        } else {
          showToast2("私有密钥长度至少 8 位", "error");
        }
      });
    }
  }

  // src/progressOverlay.js
  var boundProgressHosts = /* @__PURE__ */ new WeakSet();
  var progressHoverRaf = 0;
  var progressHoverEvent = null;
  var progressHoverHost = null;
  var onTogglePanelCb = () => {
  };
  function initProgressOverlayListeners(onTogglePanel) {
    onTogglePanelCb = onTogglePanel;
    window.addEventListener(
      "resize",
      () => {
        domCache.hoverRect = null;
      },
      { passive: true }
    );
  }
  function bindPassiveProgressHover(hostEl) {
    if (!hostEl || boundProgressHosts.has(hostEl)) return;
    boundProgressHosts.add(hostEl);
    const refreshHoverRect = () => {
      const scheduleEl = domCache.schedule && domCache.schedule.isConnected && domCache.schedule || hostEl.querySelector(".bpx-player-progress-schedule");
      domCache.hoverRect = scheduleEl ? scheduleEl.getBoundingClientRect() : null;
    };
    const updateHoverTip = () => {
      progressHoverRaf = 0;
      const e = progressHoverEvent;
      const host = progressHoverHost;
      if (!e || !host || !host.isConnected) return;
      const layer = domCache.layer;
      const tip = domCache.tip;
      if (!layer || !layer.isConnected || !tip || !tip.isConnected) return;
      const dur = getProgressDuration();
      if (!dur || state.pageSegments.length === 0) {
        if (domCache.lastHoverIdx !== -1) {
          domCache.lastHoverIdx = -1;
          tip.classList.remove("visible");
        }
        return;
      }
      let rect = domCache.hoverRect;
      if (!rect || rect.width <= 0) {
        refreshHoverRect();
        rect = domCache.hoverRect;
      }
      if (!rect || rect.width <= 0) return;
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const hoverSec = pct * dur;
      let matchedIdx = -1;
      for (let i = 0; i < state.pageSegments.length; i++) {
        const s = state.pageSegments[i];
        if (hoverSec >= s.local_start && hoverSec <= s.local_end) {
          matchedIdx = i;
          break;
        }
      }
      const popup = domCache.popup && domCache.popup.isConnected && domCache.popup || (domCache.popup = host.querySelector(".bpx-player-progress-popup"));
      const popupH = popup ? popup.offsetHeight : 0;
      if (matchedIdx !== domCache.lastHoverIdx) {
        const segEls = domCache.segEls;
        if (domCache.lastHoverIdx >= 0 && segEls[domCache.lastHoverIdx]) {
          segEls[domCache.lastHoverIdx].classList.remove("is-hover");
        }
        if (matchedIdx >= 0 && segEls[matchedIdx]) {
          segEls[matchedIdx].classList.add("is-hover");
        }
        domCache.lastHoverIdx = matchedIdx;
        if (matchedIdx < 0) {
          tip.classList.remove("visible");
          return;
        }
        const seg = state.pageSegments[matchedIdx];
        const gName = escapeHtml(segGameName(seg));
        const gColor = escapeHtml(segGameColor(seg));
        const subTag = seg.sub_tag ? `<span style="color:#7dd3fc;">#${escapeHtml(seg.sub_tag)}</span>` : "";
        const fullDur = segFullDurationSec(seg);
        const rangeStr = fmtSegRangeLabel(seg, state.totalPages);
        const durTag = fullDur > 0 ? ` · ${fmtDuration(fullDur)}` : "";
        const timeRange = `<span style="color:#94a3b8;font-family:ui-monospace,monospace;font-size:10px;">${escapeHtml(rangeStr + durTag)}</span>`;
        tip.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${gColor};flex-shrink:0;"></span><strong>${gName}</strong>${subTag}${timeRange}`;
        tip.classList.add("visible");
      } else if (matchedIdx < 0) {
        return;
      }
      const bottomOffset = popupH > 0 ? popupH + 20 : 14;
      const halfPad = Math.min(110, Math.max(56, rect.width * 0.14));
      const clampedPx = Math.max(halfPad, Math.min(rect.width - halfPad, pct * rect.width));
      tip.style.transform = `translate3d(calc(${clampedPx.toFixed(1)}px - 50%), -${bottomOffset}px, 0)`;
    };
    hostEl.addEventListener("mouseenter", refreshHoverRect, { passive: true });
    hostEl.addEventListener(
      "mousemove",
      (e) => {
        progressHoverEvent = e;
        progressHoverHost = hostEl;
        if (!progressHoverRaf) {
          progressHoverRaf = window.requestAnimationFrame(updateHoverTip);
        }
      },
      { passive: true }
    );
    hostEl.addEventListener(
      "mouseleave",
      () => {
        progressHoverEvent = null;
        domCache.hoverRect = null;
        if (progressHoverRaf) {
          cancelAnimationFrame(progressHoverRaf);
          progressHoverRaf = 0;
        }
        if (domCache.lastHoverIdx >= 0 && domCache.segEls[domCache.lastHoverIdx]) {
          domCache.segEls[domCache.lastHoverIdx].classList.remove("is-hover");
        }
        domCache.lastHoverIdx = -1;
        if (domCache.tip) domCache.tip.classList.remove("visible");
      },
      { passive: true }
    );
  }
  function buildSegmentsFragment(dur, collectArr) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.pageSegments.length; i++) {
      const seg = state.pageSegments[i];
      const gColor = segGameColor(seg);
      const leftPct = Math.max(0, Math.min(100, seg.local_start / dur * 100));
      const widthPct = Math.max(0.5, Math.min(100 - leftPct, (seg.local_end - seg.local_start) / dur * 100));
      const bar = document.createElement("div");
      bar.className = leftPct > 0.4 ? "bclip-progress-seg has-seam" : "bclip-progress-seg";
      bar.style.left = `${leftPct}%`;
      bar.style.width = `${widthPct}%`;
      bar.style.background = gColor;
      frag.appendChild(bar);
      if (collectArr) collectArr.push(bar);
    }
    return frag;
  }
  function updateShadowPlayhead(force = false) {
    if (state.pageSegments.length === 0) return;
    const head = domCache.shadowHead;
    if (!head || !head.isConnected) return;
    const video = getVideoEl();
    const dur = getProgressDuration();
    if (!dur || !video || Number.isNaN(video.currentTime)) return;
    const pct = Math.max(0, Math.min(100, video.currentTime / dur * 100));
    if (!force && Math.abs(pct - domCache.lastShadowPct) < 0.08) return;
    domCache.lastShadowPct = pct;
    head.style.transform = `translate3d(${pct.toFixed(2)}%, 0, 0)`;
  }
  function ensureCtrlBadge() {
    if (domCache.ctrlBadge && domCache.ctrlBadge.isConnected) return domCache.ctrlBadge;
    const timeWrap = document.querySelector(".bpx-player-ctrl-time");
    if (!timeWrap || !timeWrap.parentNode) return null;
    let badge = timeWrap.parentNode.querySelector(".bclip-ctrl-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.className = "bclip-ctrl-badge";
      badge.title = "点击展开/收起游戏时间轴面板（Alt+[ / Alt+] 切换章节）";
      badge.addEventListener("click", (e) => {
        e.stopPropagation();
        onTogglePanelCb();
      });
      timeWrap.insertAdjacentElement("afterend", badge);
    }
    domCache.ctrlBadge = badge;
    return badge;
  }
  function updateCtrlBadge(activeSeg) {
    const badge = ensureCtrlBadge();
    if (!badge) return;
    if (state.pageSegments.length === 0 || !activeSeg) {
      badge.classList.remove("visible");
      return;
    }
    const key = `${activeSeg.uuid || ""}:${segGameName(activeSeg)}:${activeSeg.sub_tag || ""}`;
    if (badge.dataset.key !== key) {
      badge.dataset.key = key;
      const dotColor = escapeHtml(segGameColor(activeSeg));
      const nameHtml = escapeHtml(segGameName(activeSeg));
      const subHtml = activeSeg.sub_tag ? ` · ${escapeHtml(activeSeg.sub_tag)}` : "";
      badge.innerHTML = `<span class="bclip-ctrl-badge-dot" style="background:${dotColor};"></span><span class="bclip-ctrl-badge-name">${nameHtml}${subHtml}</span>`;
    }
    badge.classList.add("visible");
  }
  function resolveProgressDom() {
    if (!domCache.progressWrap || !domCache.progressWrap.isConnected) {
      domCache.progressWrap = document.querySelector(".bpx-player-progress-wrap");
      domCache.progressEl = null;
      domCache.schedule = null;
      domCache.popup = null;
    }
    const progressWrap = domCache.progressWrap;
    if (!domCache.progressEl || !domCache.progressEl.isConnected) {
      domCache.progressEl = progressWrap && progressWrap.querySelector(".bpx-player-progress") || document.querySelector(".bpx-player-progress");
    }
    if (!domCache.schedule || !domCache.schedule.isConnected) {
      domCache.schedule = progressWrap && progressWrap.querySelector(".bpx-player-progress-schedule") || document.querySelector(".bpx-player-progress-schedule");
    }
    if (!domCache.shadowArea || !domCache.shadowArea.isConnected) {
      domCache.shadowArea = document.querySelector(".bpx-player-shadow-progress-area");
      domCache.shadowSchedule = null;
    }
    if (domCache.shadowArea && (!domCache.shadowSchedule || !domCache.shadowSchedule.isConnected)) {
      domCache.shadowSchedule = domCache.shadowArea.querySelector(".bpx-player-progress-schedule");
    }
  }
  function renderProgressOverlay() {
    resolveProgressDom();
    const { progressWrap, progressEl, schedule, shadowArea, shadowSchedule } = domCache;
    const hoverHost = progressWrap || progressEl || schedule;
    const dur = getProgressDuration();
    if (!schedule) return;
    let layer = domCache.layer && domCache.layer.isConnected && domCache.layer || schedule.querySelector(".bclip-progress-layer");
    let tip = domCache.tip && domCache.tip.isConnected && domCache.tip || progressEl && progressEl.querySelector(".bclip-progress-tip");
    let shadowLayer = domCache.shadowLayer && domCache.shadowLayer.isConnected && domCache.shadowLayer || shadowSchedule && shadowSchedule.querySelector(".bclip-progress-layer");
    let shadowHead = domCache.shadowHead && domCache.shadowHead.isConnected && domCache.shadowHead || shadowSchedule && shadowSchedule.querySelector(".bclip-shadow-playhead");
    if (state.pageSegments.length === 0 || !dur) {
      if (progressWrap) progressWrap.classList.remove("bclip-has-chapters");
      if (shadowArea) shadowArea.classList.remove("bclip-has-chapters");
      if (layer) layer.remove();
      if (tip) tip.remove();
      if (shadowLayer) shadowLayer.remove();
      if (shadowHead) shadowHead.remove();
      domCache.layer = null;
      domCache.tip = null;
      domCache.segEls = [];
      domCache.shadowLayer = null;
      domCache.shadowHead = null;
      domCache.lastShadowPct = -1;
      domCache.lastHoverIdx = -1;
      updateCtrlBadge(null);
      return;
    }
    bindPassiveProgressHover(hoverHost);
    if (progressWrap) progressWrap.classList.add("bclip-has-chapters");
    if (shadowArea) shadowArea.classList.add("bclip-has-chapters");
    const renderKey = `${state.bvid}#${state.page}#${Math.round(dur)}#${state.pageSegments.map((s) => `${s.uuid || ""}:${s.local_start}:${s.local_end}:${segGameName(s)}:${segGameColor(s)}:${s.sub_tag || ""}`).join("|")}`;
    if (!(layer && layer.isConnected && tip && tip.isConnected && layer.dataset.renderKey === renderKey)) {
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "bclip-progress-layer";
        schedule.appendChild(layer);
      }
      layer.dataset.renderKey = renderKey;
      layer.innerHTML = "";
      const nextSegEls = [];
      layer.appendChild(buildSegmentsFragment(dur, nextSegEls));
      domCache.segEls = nextSegEls;
      domCache.lastHoverIdx = -1;
      if (progressEl && !tip) {
        tip = document.createElement("div");
        tip.className = "bclip-progress-tip";
        progressEl.appendChild(tip);
      }
    }
    domCache.layer = layer;
    domCache.tip = tip;
    if (shadowSchedule) {
      if (!(shadowLayer && shadowLayer.isConnected && shadowLayer.dataset.renderKey === renderKey)) {
        if (!shadowLayer) {
          shadowLayer = document.createElement("div");
          shadowLayer.className = "bclip-progress-layer";
          shadowSchedule.appendChild(shadowLayer);
        }
        shadowLayer.dataset.renderKey = renderKey;
        shadowLayer.innerHTML = "";
        shadowLayer.appendChild(buildSegmentsFragment(dur));
      }
      if (!shadowHead) {
        shadowHead = document.createElement("div");
        shadowHead.className = "bclip-shadow-playhead";
        shadowSchedule.appendChild(shadowHead);
      }
      domCache.shadowLayer = shadowLayer;
      domCache.shadowHead = shadowHead;
      updateShadowPlayhead(true);
    }
  }

  // src/hud.js
  var hud = null;
  var toastEl = null;
  var panelEl = null;
  var pillEl = null;
  var toastTimer = 0;
  var actionsRef = null;
  function initHud(actions) {
    actionsRef = actions;
    if (hud) return;
    hud = document.createElement("div");
    hud.id = "bclip-hud";
    hud.innerHTML = `<div id="bclip-toast"></div><div id="bclip-panel"></div><div id="bclip-pill"></div>`;
    toastEl = hud.querySelector("#bclip-toast");
    panelEl = hud.querySelector("#bclip-panel");
    pillEl = hud.querySelector("#bclip-pill");
    document.addEventListener("fullscreenchange", mountHud);
    pillEl.addEventListener("click", () => {
      state.panelOpen = !state.panelOpen;
      if (state.panelOpen && loadSites().length === 0) {
        state.activeTab = "settings";
      }
      renderHud();
    });
    const handleOutsideDismiss = (e) => {
      if (!state.panelOpen) return;
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (hud.contains(t)) return;
      if (t instanceof Element && t.closest(".bclip-ctrl-badge")) return;
      closePanel();
    };
    document.addEventListener("pointerdown", handleOutsideDismiss, { capture: true, passive: true });
    document.addEventListener("focusin", handleOutsideDismiss, { capture: true, passive: true });
  }
  function mountHud() {
    if (!hud) return;
    const targetParent = document.fullscreenElement || document.body;
    if (!targetParent) return;
    if (hud.parentNode !== targetParent) {
      targetParent.appendChild(hud);
    }
  }
  function showToast(message, kind = "info", duration = 2600) {
    if (!toastEl) return;
    mountHud();
    toastEl.textContent = String(message || "");
    toastEl.className = `show${kind === "error" ? " is-err" : kind === "ok" ? " is-ok" : ""}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove("show");
    }, duration);
  }
  function closePanel() {
    if (!state.panelOpen) return;
    state.panelOpen = false;
    renderHud();
  }
  function updateActivePlaybackUI(force = false) {
    if (!hud || !pillEl || !panelEl) return;
    const totalCount = state.sessionSegments.length;
    if (!force && state.pageSegments.length === 0 && totalCount === 0) return;
    if (!hud.isConnected) mountHud();
    const curSec = getCurrentLocalSec();
    const activeSeg = state.pageSegments.length > 0 ? findActiveSegment(curSec) : null;
    const activeKey = `${state.bvid}#${state.page}#${state.pageSegments.length}#${totalCount}#${state.panelOpen ? 1 : 0}#${activeSeg ? activeSeg.uuid : "none"}`;
    updateShadowPlayhead(force);
    if (!force && activeKey === state.lastActiveSegKey) return;
    state.lastActiveSegKey = activeKey;
    updateCtrlBadge(activeSeg);
    const isIdle = totalCount === 0 && !state.panelOpen;
    pillEl.classList.toggle("is-idle", isIdle);
    if (activeSeg) {
      const color = escapeHtml(segGameColor(activeSeg));
      const name = escapeHtml(segGameName(activeSeg));
      const subTagHtml = activeSeg.sub_tag ? `<span style="color:#7dd3fc;">#${escapeHtml(activeSeg.sub_tag)}</span>` : "";
      pillEl.innerHTML = `<span style="width:9px;height:9px;border-radius:50%;background:${color};display:inline-block;flex-shrink:0;"></span>
      <strong style="color:#f8fafc;">${name}</strong>
      ${subTagHtml}
      <span style="color:#94a3b8;">(共${totalCount}段)</span>`;
    } else if (totalCount > 0) {
      pillEl.innerHTML = `<span style="color:#38bdf8;">🎮</span>
      <span class="bclip-pill-label">游戏时间轴 (共${totalCount}段)</span>`;
    } else {
      pillEl.innerHTML = `<span style="color:#38bdf8;">🎮</span>
      <span class="bclip-pill-label">Lycosthenes</span>`;
    }
    if (state.panelOpen && state.activeTab === "chapters") {
      const curUuid = activeSeg ? String(activeSeg.uuid || "") : "";
      panelEl.querySelectorAll(".bclip-seg-item[data-seg-uuid]").forEach((el) => {
        el.classList.toggle("current", Boolean(curUuid) && el.getAttribute("data-seg-uuid") === curUuid);
      });
    }
  }
  function updateSearchResultsDom() {
    if (!panelEl) return;
    const box = panelEl.querySelector("#bclip-search-results");
    if (!box) return;
    if (state.searching) {
      box.innerHTML = `<div style="color:#94a3b8;font-size:11px;padding:4px 2px;">正在检索本地库与 Steam…</div>`;
      return;
    }
    if (state.searchResults.length === 0) {
      box.innerHTML = state.searchQuery ? `<div style="color:#94a3b8;font-size:11px;padding:4px 2px;">未找到匹配游戏，可换个关键词重试</div>` : "";
      return;
    }
    box.innerHTML = state.searchResults.map(
      (r, idx) => `<div class="bclip-seg-item" style="cursor:pointer;" data-pick-game="${idx}">
          <strong>${escapeHtml(r.name)}</strong>
          <span style="color:#94a3b8;font-size:11px;">(${escapeHtml(r.sub)})</span>
        </div>`
    ).join("");
    box.querySelectorAll("[data-pick-game]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.getAttribute("data-pick-game"));
        if (state.searchResults[idx] && actionsRef) {
          actionsRef.selectGameCandidate(state.searchResults[idx]);
        }
      });
    });
  }
  function updateMarkTimeButtonsDom() {
    if (!panelEl) return;
    const btnStart = panelEl.querySelector("#bclip-set-start");
    const btnEnd = panelEl.querySelector("#bclip-set-end");
    if (btnStart) {
      btnStart.textContent = `起点 (Alt+I): ${state.markStart !== null ? fmtTime(state.markStart) : "--:--"}`;
    }
    if (btnEnd) {
      btnEnd.textContent = `终点 (Alt+O): ${state.markEnd !== null ? fmtTime(state.markEnd) : "--:--"}`;
    }
  }
  function renderHud() {
    if (!panelEl || !actionsRef) return;
    updateActivePlaybackUI(true);
    panelEl.className = state.panelOpen ? "open" : "";
    if (!state.panelOpen) return;
    const sites = loadSites();
    syncTagDraftContext(sites);
    const curSec = getCurrentLocalSec();
    const activeSeg = findActiveSegment(curSec);
    const activeOrigin = actionsRef.getActiveOriginForWrite();
    const workbenchUrl = activeOrigin ? `${activeOrigin}/workbench/${encodeURIComponent(state.bvid)}?t=${curSec}` : "";
    let bodyHtml = "";
    if (state.activeTab === "chapters") {
      bodyHtml = renderChaptersTabHtml({ sites, activeSeg, workbenchUrl });
    } else if (state.activeTab === "tag") {
      bodyHtml = renderTagTabHtml(sites);
    } else {
      bodyHtml = renderSettingsTabHtml(sites);
    }
    panelEl.innerHTML = `
    <div class="bclip-row" style="margin-bottom:10px;border-bottom:1px solid #334155;padding-bottom:8px;">
      <strong style="color:#38bdf8;">🎮 Lycosthenes v${escapeHtml(VERSION)}</strong>
      <div style="display:flex;gap:4px;">
        <button class="bclip-btn ${state.activeTab === "chapters" ? "primary" : ""}" data-tab="chapters">章节</button>
        <button class="bclip-btn ${state.activeTab === "tag" ? "primary" : ""}" data-tab="tag">打标</button>
        <button class="bclip-btn ${state.activeTab === "settings" ? "primary" : ""}" data-tab="settings">站点</button>
      </div>
    </div>
    ${bodyHtml}
  `;
    bindCommonTabEvents(panelEl, { renderHud, actions: actionsRef });
    if (state.activeTab === "tag") {
      bindTagTabEvents(panelEl, { renderHud, updateSearchResultsDom, updateMarkTimeButtonsDom, actions: actionsRef });
    } else if (state.activeTab === "settings") {
      bindSettingsTabEvents(panelEl, { renderHud, showToast, actions: actionsRef });
    }
  }

  // src/dataActions.js
  var domMetaRetryTimer = 0;
  var legacyMigrationTried = false;
  var searchSeq = 0;
  var submittingDrafts = /* @__PURE__ */ new WeakSet();
  function optionalNumber(value) {
    return value !== null && value !== void 0 && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  }
  function makeSegmentsPayload(segRes, page, previous) {
    const pageSegments = Array.isArray(segRes.page_segments) ? segRes.page_segments : [];
    const sessionSegments = Array.isArray(segRes.session_segments) && segRes.session_segments.length > 0 ? segRes.session_segments : pageSegments;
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
          pageSegments
        }
      }
    };
  }
  function getRegisteredPageClock(payload, page) {
    if (payload.registered !== true && !(payload.sessionId > 0)) return null;
    const part = payload.parts?.find((item) => Number(item.page) === page);
    const fallback = payload.fallbackPageMap?.[page];
    const partStartOffset = optionalNumber(part?.start_offset) ?? (fallback?.partDuration > 0 ? optionalNumber(fallback.partStartOffset) : null);
    const offsetSec = optionalNumber(payload.offsetSec);
    if (partStartOffset === null || offsetSec === null) return null;
    return { sessionId: payload.sessionId, offsetSec, partStartOffset };
  }
  function requestSegments(origin, bvid, page) {
    return siteRequest(origin, "GET", `/api/v1/segments?bvid=${encodeURIComponent(bvid)}&page=${page}`);
  }
  function applyLoadedPayload(site, cached, page, { fromCache }) {
    const projected = projectPageSegmentsLocally(cached, page);
    state.activeSite = site;
    syncTagDraftContext();
    state.fromCache = Boolean(fromCache);
    state.sessionId = Number(cached.sessionId) || 0;
    state.offsetSec = Number(cached.offsetSec) || 0;
    state.totalPages = Number(cached.totalPages) || 1;
    state.totalDuration = Number(cached.totalDuration) || 0;
    state.parts = Array.isArray(cached.parts) ? cached.parts : [];
    state.sessionSegments = Array.isArray(cached.sessionSegments) ? cached.sessionSegments : [];
    const clock = getRegisteredPageClock(cached, page);
    state.segmentClock = clock ? { ...clock, origin: site.origin, bvid: state.bvid, page } : null;
    if (projected) {
      state.partStartOffset = Number(projected.partStartOffset) || 0;
      state.partDuration = Number(projected.partDuration) || 0;
      state.pageSegments = Array.isArray(projected.pageSegments) ? projected.pageSegments : [];
    } else {
      state.partStartOffset = 0;
      state.partDuration = 0;
      state.pageSegments = [];
    }
    state.lastActiveSegKey = "__loaded__";
    renderProgressOverlay();
    updateActivePlaybackUI(true);
    tryApplyPendingSeek();
    if (state.panelOpen) renderHud();
  }
  async function loadSegmentsForCurrentVideo(opts = {}) {
    const { bvid, page } = parseUrlBvidAndPage();
    if (!bvid) return;
    if (domMetaRetryTimer) {
      clearTimeout(domMetaRetryTimer);
      domMetaRetryTimer = 0;
    }
    const reqSeq = ++state.loadSeq;
    const isCurrentLoad = () => {
      const current = parseUrlBvidAndPage();
      return reqSeq === state.loadSeq && current.bvid === bvid && current.page === page;
    };
    let sites = loadSites();
    const isSameVideoPartSwitch = bvid === state.bvid && page !== state.page && !opts.bypassCache && !opts.force && !opts.forceSite && sites.some((site) => site.enabled && site.origin === state.activeSite?.origin);
    if (bvid !== state.bvid) state.activeSite = null;
    state.bvid = bvid;
    state.page = page;
    state.lastErrorText = "";
    syncTagDraftContext(sites);
    if (isSameVideoPartSwitch) {
      const cached = getCachedVideoSegments(state.activeSite.origin, bvid);
      if (cached) {
        const projected = projectPageSegmentsLocally(cached, page);
        if (projected || !cached.hasSegments) {
          applyLoadedPayload(state.activeSite, cached, page, { fromCache: true });
          return;
        }
      }
    }
    state.pageSegments = [];
    state.sessionSegments = [];
    state.partDuration = 0;
    state.partStartOffset = 0;
    state.sessionId = 0;
    state.offsetSec = 0;
    state.segmentClock = null;
    state.totalDuration = 0;
    state.totalPages = 1;
    state.parts = [];
    state.fromCache = false;
    state.lastActiveSegKey = "__reset__";
    renderProgressOverlay();
    updateActivePlaybackUI(true);
    if (state.panelOpen) renderHud();
    if (!legacyMigrationTried && sites.some((s) => s.enabled && !s.syncedAt)) {
      legacyMigrationTried = true;
      const unsynced = sites.find((s) => s.enabled && !s.syncedAt);
      if (unsynced) {
        try {
          const { site } = await handshakeSite(unsynced.origin, { onlyIndexedBvids: unsynced.onlyIndexedBvids });
          sites = upsertSite(site);
        } catch {
        }
      }
      if (!isCurrentLoad()) return;
    }
    let targetSite = opts.forceSite || null;
    let matchReason = opts.force ? "manual" : "none";
    if (!targetSite) {
      if (opts.force) {
        targetSite = getDefaultSite(sites);
        matchReason = targetSite ? "manual" : "no_sites";
      } else {
        const meta = extractCurrentVideoMeta(bvid, getVideoEl);
        const retryCount = Number(opts._domRetry) || 0;
        if (!meta.ownerMid && sites.some((s) => s.enabled) && retryCount < 3) {
          domMetaRetryTimer = window.setTimeout(() => {
            domMetaRetryTimer = 0;
            loadSegmentsForCurrentVideo({ _domRetry: retryCount + 1 });
          }, 420);
          return;
        }
        const matched = matchSiteForVideo(bvid, meta, sites);
        targetSite = matched.site;
        matchReason = matched.reason;
      }
    }
    state.activeSite = targetSite;
    state.matchReason = matchReason;
    syncTagDraftContext(sites);
    if (state.panelOpen) renderHud();
    if (!targetSite) {
      updateActivePlaybackUI(true);
      return;
    }
    if (!opts.bypassCache) {
      const cached = getCachedVideoSegments(targetSite.origin, bvid);
      if (cached) {
        const projected = projectPageSegmentsLocally(cached, page);
        if (projected || !cached.hasSegments) {
          applyLoadedPayload(targetSite, cached, page, { fromCache: true });
          return;
        }
      }
    }
    try {
      const segRes = await requestSegments(targetSite.origin, bvid, page);
      if (!isCurrentLoad()) return;
      const existingCached = getCachedVideoSegments(targetSite.origin, bvid);
      const entry = makeSegmentsPayload(segRes, page, existingCached);
      setCachedVideoSegments(targetSite.origin, bvid, entry);
      applyLoadedPayload(targetSite, entry, page, { fromCache: false });
    } catch (err) {
      if (!isCurrentLoad()) return;
      console.warn("[Lycosthenes Helper] 加载打标切片失败:", err);
      state.lastErrorText = `连接站点失败 (${targetSite.name}: ${err.message})`;
      updateActivePlaybackUI(true);
      if (state.panelOpen) renderHud();
    }
  }
  function getActiveOriginForWrite() {
    return getTagSite()?.origin || "";
  }
  async function voteSegment(uuid, dir) {
    const site = getTagSite();
    const origin = site?.origin;
    const { bvid, page } = parseUrlBvidAndPage();
    if (!bvid || bvid !== state.bvid || page !== state.page) return;
    if (!origin) {
      showToast("请先在「设置」中添加并测试站点", "error");
      return;
    }
    try {
      await siteRequest(origin, "POST", `/api/v1/segments/${encodeURIComponent(uuid)}/vote`, { direction: dir });
      invalidateCachedVideo(origin, bvid);
      showToast(dir === 1 ? "已点赞该分段 👍" : "已反馈该分段 👎", "ok", 1800);
      const current = parseUrlBvidAndPage();
      if (current.bvid !== bvid || current.page !== page || getTagSite()?.origin !== origin) return;
      await loadSegmentsForCurrentVideo({
        force: true,
        forceSite: site,
        bypassCache: true
      });
    } catch (e) {
      showToast(`投票失败: ${e.message}`, "error");
    }
  }
  async function searchGames(q, { silentEmpty = false } = {}) {
    const draft = syncTagDraftContext();
    const { origin } = draft;
    const mySeq = ++searchSeq;
    if (!origin) {
      showToast("请先在「设置」中添加并测试站点", "error");
      return;
    }
    const clean = String(q || "").trim();
    state.searchQuery = clean;
    if (!clean) {
      state.searchResults = [];
      state.searching = false;
      if (!silentEmpty) updateSearchResultsDom();
      return;
    }
    state.searching = true;
    updateSearchResultsDom();
    try {
      const res = await siteRequest(
        origin,
        "GET",
        `/api/v1/games/search?q=${encodeURIComponent(clean)}&steam=true&external=true`
      );
      if (mySeq !== searchSeq || syncTagDraftContext() !== draft) return;
      const list = [];
      for (const g of res.local || []) {
        list.push({ source: "local", id: g.id, name: g.name, sub: g.platforms || "已收录" });
      }
      for (const s of res.steam || []) {
        list.push({ source: "steam", appid: s.appid, name: s.name, sub: `Steam #${s.appid}` });
      }
      state.searchResults = list.slice(0, 8);
      state.searching = false;
      updateSearchResultsDom();
    } catch (e) {
      if (mySeq !== searchSeq || syncTagDraftContext() !== draft) return;
      state.searching = false;
      updateSearchResultsDom();
      showToast(`搜索游戏失败: ${e.message}`, "error");
    }
  }
  async function selectGameCandidate(item) {
    const draft = syncTagDraftContext();
    const { origin } = draft;
    if (!origin || !state.searchResults.includes(item)) return;
    try {
      if (item.source === "local") {
        state.selectedGame = { id: item.id, name: item.name };
      } else if (item.source === "steam") {
        showToast(`正在绑定 Steam 游戏 ${item.name}…`, "info", 2e3);
        const ensured = await siteRequest(origin, "POST", "/api/v1/games/steam", {
          appid: item.appid,
          fallback_name: item.name
        });
        if (syncTagDraftContext() !== draft) return;
        state.selectedGame = { id: ensured.id, name: ensured.name };
      }
      state.searchResults = [];
      renderHud();
    } catch (e) {
      if (syncTagDraftContext() === draft) showToast(`绑定游戏失败: ${e.message}`, "error");
    }
  }
  async function getSubmitTiming({ origin, bvid, page }, videoTitle) {
    const loaded = state.segmentClock;
    if (loaded?.origin === origin && loaded.bvid === bvid && loaded.page === page) return loaded;
    const payload = makeSegmentsPayload(await requestSegments(origin, bvid, page), page);
    const clock = getRegisteredPageClock(payload, page);
    if (clock) return clock;
    if (payload.registered !== false || payload.sessionId > 0) {
      throw new Error("服务器未返回当前分 P 的完整时间轴，请重新加载章节后再提交");
    }
    const vd = await ensureVideoViewMeta(bvid);
    if (!Array.isArray(vd?.pages) || !vd.pages.some((part) => Number(part.page || 1) === page)) {
      throw new Error("无法读取当前分 P 的视频信息，请稍后重试");
    }
    return {
      offsetSec: 0,
      partStartOffset: computePartStartOffset(vd, page),
      videoMeta: {
        bvid: vd.bvid || bvid,
        aid: vd.aid || 0,
        title: vd.title || videoTitle,
        cover: vd.pic || "",
        duration: vd.duration || 0,
        pub_date: vd.pubdate || 0,
        owner_mid: vd.owner?.mid || 0,
        owner_name: vd.owner?.name || "",
        parts: vd.pages.map((part) => ({
          cid: part.cid,
          page: Number(part.page) || 1,
          part_title: part.part || `P${part.page || 1}`,
          duration: part.duration || 0
        }))
      }
    };
  }
  async function submitInlineSegment(subTag, note) {
    const draft = syncTagDraftContext();
    const { origin, bvid } = draft;
    if (!origin) {
      showToast("请先在「设置」中添加并测试站点", "error");
      return;
    }
    if (!bvid || submittingDrafts.has(draft)) return;
    const { markStart, markEnd, selectedGame, draftSubTag, draftNote } = state;
    if (!Number.isFinite(markStart) || !Number.isFinite(markEnd) || markEnd <= markStart) {
      showToast("请先设置有效的起点和终点（终点需大于起点）", "error");
      return;
    }
    if (!selectedGame) {
      showToast("请先搜索并选择对应的游戏", "error");
      return;
    }
    const nickname = GM_getValue(KEY_NICKNAME, "") || "";
    submittingDrafts.add(draft);
    try {
      const timing = await getSubmitTiming(draft, document.title);
      if (syncTagDraftContext() !== draft) return;
      await siteRequest(origin, "POST", "/api/v1/segments", {
        session_id: timing.sessionId || void 0,
        bvid,
        start_time: localToStreamSec(markStart, timing),
        end_time: localToStreamSec(markEnd, timing),
        game_id: selectedGame.id,
        sub_tag: (subTag || "").trim() || void 0,
        note: (note || "").trim(),
        nickname,
        video_meta: timing.videoMeta
      });
      invalidateCachedVideo(origin, bvid);
      showToast("✓ 打标提交成功", "ok", 3e3);
      if (syncTagDraftContext() !== draft) return;
      if (state.markStart === markStart && state.markEnd === markEnd && state.selectedGame === selectedGame && state.draftSubTag === draftSubTag && state.draftNote === draftNote) {
        state.markStart = markEnd;
        state.markEnd = null;
        state.draftSubTag = "";
        state.draftNote = "";
        if (state.activeTab === "tag") state.activeTab = "chapters";
      }
      await loadSegmentsForCurrentVideo({
        force: true,
        forceSite: getTagSite(),
        bypassCache: true
      });
    } catch (e) {
      if (syncTagDraftContext() === draft) showToast(`提交失败: ${e.message}`, "error");
    } finally {
      submittingDrafts.delete(draft);
    }
  }

  // src/styles.js
  var WATCH_PAGE_STYLES = `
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
    #bclip-pill.is-idle {
      padding: 6px 8px;
      opacity: 0.36;
      border-color: rgba(148, 163, 184, 0.25);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
    }
    #bclip-pill.is-idle:hover {
      opacity: 0.96;
      border-color: rgba(56, 189, 248, 0.7);
    }
    #bclip-pill.is-idle .bclip-pill-label { display: none; }
    #bclip-pill.is-idle:hover .bclip-pill-label { display: inline; }
    #bclip-panel {
      width: 382px;
      max-height: 78vh;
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
      max-width: 340px;
      line-height: 1.4;
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 0.18s ease, transform 0.18s ease;
      pointer-events: none;
      display: none;
    }
    #bclip-toast.show { display: block; opacity: 1; transform: translateY(0); }
    #bclip-toast.is-err { border-color: rgba(244, 63, 94, 0.75); color: #fecdd3; }
    #bclip-toast.is-ok { border-color: rgba(16, 185, 129, 0.75); color: #a7f3d0; }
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
    .bclip-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .bclip-btn.xs { padding: 3px 6px; font-size: 10px; border-radius: 6px; }
    .bclip-btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
    .bclip-btn.primary:hover { background: #0369a1; }
    .bclip-btn.danger { background: rgba(159, 18, 57, 0.3); border-color: rgba(244, 63, 94, 0.5); color: #fda4af; }
    .bclip-btn.danger:hover { background: rgba(159, 18, 57, 0.55); }
    .bclip-btn.up.active { background: rgba(16, 185, 129, 0.25); border-color: #10b981; color: #6ee7b7; }
    .bclip-btn.down.active { background: rgba(244, 63, 94, 0.25); border-color: #f43f5e; color: #fda4af; }
    .bclip-link { color: #7dd3fc; text-decoration: none; font-size: 11px; white-space: nowrap; }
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
    .bclip-site-card {
      padding: 8px 10px;
      border-radius: 10px;
      background: rgba(2, 6, 23, 0.75);
      border: 1px solid rgba(51, 65, 85, 0.7);
      margin-bottom: 7px;
    }
    .bclip-site-card.is-disabled { opacity: 0.55; }
    .bclip-tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      background: rgba(56, 189, 248, 0.14);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.25);
    }
    .bclip-tag.ok { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.3); }
    .bclip-tag.warn { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(245, 158, 11, 0.3); }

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
    .bclip-progress-seg.has-seam { box-shadow: inset 1.5px 0 0 rgba(15, 23, 42, 0.9); }
    .bclip-progress-seg.is-hover { opacity: 1; filter: brightness(1.18); }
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
    .bclip-progress-tip.visible { display: inline-flex; }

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
    .bclip-ctrl-badge.visible { display: inline-flex; }
    .bclip-ctrl-badge:hover {
      background: rgba(15, 23, 42, 0.95);
      border-color: rgba(56, 189, 248, 0.75);
    }
    .bclip-ctrl-badge-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
    .bclip-ctrl-badge-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  `;

  // src/watchBoot.js
  function bootWatchMode() {
    GM_addStyle(WATCH_PAGE_STYLES);
    registerPlayerToast(showToast);
    initProgressOverlayListeners(() => {
      state.panelOpen = !state.panelOpen;
      renderHud();
    });
    initHud({
      getActiveOriginForWrite,
      loadSegmentsForCurrentVideo,
      voteSegment,
      searchGames,
      selectGameCandidate,
      submitInlineSegment
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.panelOpen) {
        closePanel();
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "i") {
        e.preventDefault();
        const previousDraft = state.tagDraftContext;
        const draft = syncTagDraftContext();
        state.markStart = getCurrentLocalSec();
        if (state.panelOpen && state.activeTab === "tag" && previousDraft === draft) {
          updateMarkTimeButtonsDom();
        } else {
          state.panelOpen = true;
          state.activeTab = "tag";
          renderHud();
        }
        showToast(`已设起点 ${fmtTime(state.markStart)}`, "info", 1500);
      } else if (key === "o") {
        e.preventDefault();
        const previousDraft = state.tagDraftContext;
        const draft = syncTagDraftContext();
        state.markEnd = getCurrentLocalSec();
        if (state.panelOpen && state.activeTab === "tag" && previousDraft === draft) {
          updateMarkTimeButtonsDom();
        } else {
          state.panelOpen = true;
          state.activeTab = "tag";
          renderHud();
        }
        showToast(`已设终点 ${fmtTime(state.markEnd)}`, "info", 1500);
      } else if ((key === "[" || key === "]") && state.sessionSegments.length > 0) {
        e.preventDefault();
        const curStream = getCurrentStreamSec();
        const playable = state.sessionSegments.filter((s) => s.in_video !== false).sort((a, b) => (Number(a.start_time) || 0) - (Number(b.start_time) || 0));
        if (key === "]") {
          const next = playable.find((s) => (Number(s.start_time) || 0) > curStream + 2);
          if (next) jumpToSegmentStart(next);
        } else {
          const prev = [...playable].reverse().find((s) => (Number(s.start_time) || 0) < curStream - 3);
          if (prev) jumpToSegmentStart(prev);
        }
      }
    });
    const boundVideos = /* @__PURE__ */ new WeakSet();
    function bindVideoListeners() {
      const v = getVideoEl();
      if (!v || boundVideos.has(v)) return;
      boundVideos.add(v);
      const onDurationReady = () => {
        tryApplyPendingSeek();
        renderProgressOverlay();
        updateActivePlaybackUI(true);
      };
      const onPlayable = () => {
        tryApplyPendingSeek();
      };
      const onTimeUpdate = () => {
        updateActivePlaybackUI(false);
      };
      v.addEventListener("loadedmetadata", onDurationReady, { passive: true });
      v.addEventListener("durationchange", onDurationReady, { passive: true });
      v.addEventListener("canplay", onPlayable, { passive: true });
      v.addEventListener("playing", onPlayable, { passive: true });
      v.addEventListener("seeked", onTimeUpdate, { passive: true });
      v.addEventListener("timeupdate", onTimeUpdate, { passive: true });
    }
    let lastUrlKey = "";
    function checkUrlChange() {
      const { bvid, page } = parseUrlBvidAndPage();
      const key = `${bvid}#${page}`;
      if (key !== lastUrlKey) {
        const prevBvid = state.bvid;
        lastUrlKey = key;
        if (!bvid) {
          syncTagDraftContext();
          return;
        }
        if (prevBvid !== bvid) {
          state.videoViewCache = null;
        }
        ensurePlayerMountObserver();
        loadSegmentsForCurrentVideo();
      }
    }
    function installHistoryHooks() {
      try {
        const win = unsafeWindow || window;
        const hist = win.history;
        if (!hist || hist.__bclipHooked) return;
        hist.__bclipHooked = true;
        for (const method of ["pushState", "replaceState"]) {
          const orig = hist[method];
          if (typeof orig === "function") {
            hist[method] = function(...args) {
              const ret = orig.apply(this, args);
              queueMicrotask(checkUrlChange);
              return ret;
            };
          }
        }
        win.addEventListener("popstate", checkUrlChange, { passive: true });
      } catch {
      }
    }
    let mountObserver = null;
    let mountCheckRaf = 0;
    function stopMountObserver() {
      if (mountObserver) {
        mountObserver.disconnect();
        mountObserver = null;
      }
      if (mountCheckRaf) {
        cancelAnimationFrame(mountCheckRaf);
        mountCheckRaf = 0;
      }
    }
    function tryAttachPlayerDom() {
      bindVideoListeners();
      resolveProgressDom();
      const ready = Boolean(
        domCache.video && domCache.video.isConnected && domCache.schedule && domCache.schedule.isConnected
      );
      if (ready) {
        stopMountObserver();
        if (state.pageSegments.length > 0) {
          renderProgressOverlay();
          updateActivePlaybackUI(true);
        }
      }
      return ready;
    }
    function ensurePlayerMountObserver() {
      if (tryAttachPlayerDom() || mountObserver) return;
      const root = document.getElementById("bilibili-player") || document.body;
      if (!root) return;
      mountObserver = new MutationObserver(() => {
        if (mountCheckRaf) return;
        mountCheckRaf = window.requestAnimationFrame(() => {
          mountCheckRaf = 0;
          tryAttachPlayerDom();
        });
      });
      mountObserver.observe(root, { childList: true, subtree: true });
    }
    function startWatchLifecycle() {
      mountHud();
      installHistoryHooks();
      ensurePlayerMountObserver();
      checkUrlChange();
      window.setInterval(() => {
        checkUrlChange();
        const videoAlive = Boolean(domCache.video && domCache.video.isConnected);
        const overlayAlive = state.pageSegments.length === 0 || Boolean(domCache.layer && domCache.layer.isConnected && domCache.tip && domCache.tip.isConnected);
        if (!videoAlive || !overlayAlive) {
          ensurePlayerMountObserver();
          if (state.pageSegments.length > 0) {
            renderProgressOverlay();
            updateActivePlaybackUI(true);
          }
        }
      }, 4e3);
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startWatchLifecycle, { once: true });
    } else {
      startWatchLifecycle();
    }
  }

  // src/index.js
  var isBilibiliWatch = location.hostname === "www.bilibili.com" && location.pathname.startsWith("/video/");
  if (!isBilibiliWatch) {
    bootBridgeMode();
  } else {
    bootWatchMode();
  }
})();
