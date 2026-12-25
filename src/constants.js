import { USERSCRIPT_VERSION } from './meta.js'

export const VERSION =
  (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.version) ||
  USERSCRIPT_VERSION

// 持久化存储键
export const KEY_SITES = 'lycosthenes_sites_v1'
export const KEY_SEG_CACHE = 'lycosthenes_seg_cache_v1'
export const KEY_LEGACY_API_BASE = 'biliup_clip_api_base'
export const KEY_PRIVATE_ID = 'biliup_clip_private_user_id'
export const KEY_NICKNAME = 'biliup_clip_nickname'
export const PENDING_SEEK_STORAGE_KEY = 'bclip_pending_seek_v1'

// 缓存策略：整视频单次请求 + 切P本地投影 + 正/负缓存，最大限度减少服务器压力
export const SEG_CACHE_POS_TTL_MS = 15 * 60 * 1000 // 有分段缓存 15 分钟
export const SEG_CACHE_NEG_TTL_MS = 10 * 60 * 1000 // 无记录/0分段负缓存 10 分钟
export const SEG_CACHE_MAX_ENTRIES = 40
export const SITE_RULE_REFRESH_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000 // 规则仅在手动同步或超 7 天才低频刷新

export const SERVER_DEFAULT_ORIGIN = '__BILIUP_ORIGIN__'

export const ALLOWED_GAME_API_PREFIXES = [
  'https://store.steampowered.com/',
  'https://api.steamcmd.net/',
  'https://www.cheapshark.com/',
  'https://api.bgm.tv/',
]

export const REPLAY_TITLE_RE =
  /直播回放|回放|录播|直播录像|录像|\d{2,4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日.*场/i
