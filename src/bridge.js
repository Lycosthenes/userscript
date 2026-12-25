import { SITE_RULE_REFRESH_COOLDOWN_MS, VERSION } from './constants.js'
import { biliGetJson, handshakeSite, steamGetJson } from './network.js'
import { getDefaultSite, getOrCreatePrivateId, loadSites, setPrivateId, upsertSite } from './storage.js'
import { normalizeOrigin } from './utils.js'

// =========================================================================
// 模式 1：在自建 Lycosthenes 档案库网页端安全挂载 window.__BILI_CLIP_BRIDGE__
// =========================================================================
export function bootBridgeMode() {
  const host = location.hostname
  const curOrigin = location.origin
  const isLocalHost = host === 'localhost' || host === '127.0.0.1'
  const configuredSites = loadSites()
  const knownSite = configuredSites.find((s) => s.origin === curOrigin)

  function mountBridge(autoRegister) {
    if (autoRegister && !curOrigin.includes(':5174')) {
      const existing = loadSites().find((s) => s.origin === curOrigin)
      if (!existing || !existing.syncedAt || Date.now() - existing.syncedAt > SITE_RULE_REFRESH_COOLDOWN_MS) {
        handshakeSite(curOrigin, { onlyIndexedBvids: Boolean(existing && existing.onlyIndexedBvids) })
          .then(({ site }) => upsertSite(site))
          .catch(() => {
            if (!existing) upsertSite({ origin: curOrigin })
          })
      }
    }

    const bridge = {
      version: VERSION,
      biliGetJson,
      steamGetJson,
      async getSyncedConfig() {
        const def = getDefaultSite()
        return {
          privateUserId: getOrCreatePrivateId(),
          apiBase: (knownSite && knownSite.origin) || (def && def.origin) || curOrigin,
        }
      },
      async syncConfig(cfg) {
        if (cfg && cfg.privateUserId) {
          setPrivateId(cfg.privateUserId)
        }
        if (cfg && cfg.apiBase) {
          const base = normalizeOrigin(cfg.apiBase)
          if (base && !base.includes(':5174')) {
            const existing = loadSites().find((s) => s.origin === base)
            if (!existing) {
              upsertSite({ origin: base })
            }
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
    console.log(`[Lycosthenes Helper v${VERSION}] 本地 B站/Steam 直连通道已就绪 (${curOrigin})`)
  }

  // 已知站点或本地开发地址立即挂载；未知公网域名仅在检测到 <meta name="lycosthenes-app"> 指纹时才挂载，绝不向第三方网站暴露 B 站凭据
  if (knownSite || isLocalHost) {
    mountBridge(Boolean(knownSite))
  } else {
    const checkFingerprint = () => {
      if (document.querySelector('meta[name="lycosthenes-app"]')) {
        mountBridge(true)
      }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', checkFingerprint, { once: true })
    } else {
      checkFingerprint()
    }
  }
}
