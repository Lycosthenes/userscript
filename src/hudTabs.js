import { handshakeSite } from './network.js'
import { getCurrentLocalSec, jumpToSegmentStart } from './player.js'
import { state } from './state.js'
import { getTagSite, syncTagDraftContext } from './tagDraft.js'
import {
  getDefaultSite,
  getOrCreatePrivateId,
  invalidateCachedVideo,
  loadSites,
  saveSites,
  setPrivateId,
  upsertSite,
} from './storage.js'
import {
  escapeHtml,
  fmtDuration,
  fmtRelativeTime,
  fmtSegRangeLabel,
  fmtTime,
  segFullDurationSec,
  segGameColor,
  segGameName,
} from './utils.js'

let searchDebounceTimer = 0

export function renderChaptersTabHtml({ sites, activeSeg, workbenchUrl }) {
  if (state.lastErrorText) {
    return `<div style="color:#fda4af;padding:8px 0;display:flex;flex-direction:column;gap:8px;">
      <div>${escapeHtml(state.lastErrorText)}</div>
      <div style="display:flex;gap:6px;">
        <button class="bclip-btn primary" id="bclip-retry-load">重试加载</button>
        <button class="bclip-btn" data-tab="settings">检查站点设置</button>
      </div>
    </div>`
  }

  let bodyHtml = ''
  const list = state.sessionSegments
  if (sites.length === 0) {
    bodyHtml = `<div style="color:#94a3b8;padding:14px 4px;text-align:center;line-height:1.7;">
      尚未添加任何 Lycosthenes 站点（当前 0 后台请求）。<br/>
      请先前往 <b>「站点」</b> 添加实例地址并点击测试同步！<br/>
      <button class="bclip-btn primary" data-tab="settings" style="margin-top:10px;">去添加站点 →</button>
    </div>`
  } else if (!state.activeSite) {
    bodyHtml = `<div style="color:#94a3b8;padding:12px 4px;text-align:center;line-height:1.7;">
      当前视频未命中已订阅主播/录播规则，已自动跳过请求以节省服务器资源。<br/>
      <div style="display:flex;justify-content:center;gap:8px;margin-top:10px;">
        <button class="bclip-btn primary" id="bclip-force-query">手动查询此视频</button>
        <button class="bclip-btn" data-tab="settings">管理站点</button>
      </div>
    </div>`
  } else if (list.length === 0) {
    bodyHtml = `<div style="color:#94a3b8;padding:12px 0;text-align:center;line-height:1.6;">
      站点 <b>${escapeHtml(state.activeSite.name)}</b> 暂未收录本场打标切片。<br/>
      点上方「打标」或按 <b>Alt+I / Alt+O</b> 快速提交！
      <div style="margin-top:8px;">
        <button class="bclip-btn xs" id="bclip-force-refresh">强制刷新服务器</button>
      </div>
    </div>`
  } else {
    const totalDurText = state.totalDuration > 0 ? fmtDuration(state.totalDuration) : ''
    const pageBadge = state.totalPages > 1 ? ` · P${state.page}/${state.totalPages}` : ''
    const cacheBadge = state.fromCache
      ? `<span class="bclip-tag ok" title="命中本地缓存，本次切P/刷新 0 服务器请求">本地缓存</span>`
      : ''
    const summaryHtml = `<div class="bclip-row" style="margin-bottom:8px;padding:5px 8px;border-radius:8px;background:rgba(30,41,59,0.6);color:#94a3b8;font-size:11px;">
      <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${totalDurText ? `整场 <strong style="color:#e2e8f0;">${escapeHtml(totalDurText)}</strong>` : '整场列表'} · ${list.length}段${escapeHtml(pageBadge)}</span>
      <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
        ${cacheBadge}
        <button class="bclip-btn xs" id="bclip-force-refresh" title="跳过本地缓存重新从服务器拉取">刷新</button>
      </div>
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
          const rangeLabel = fmtSegRangeLabel(s, state.totalPages)
          const isCrossP =
            Number(s.start_page) > 0 && Number(s.end_page) > 0 && Number(s.end_page) !== Number(s.start_page)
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

  return (
    bodyHtml +
    `
      <div class="bclip-row" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(51,65,85,0.6);color:#94a3b8;font-size:11px;">
        <span>${state.activeSite ? `来源: ${escapeHtml(state.activeSite.name)}` : '快捷键: Alt+[ / Alt+]'}</span>
        ${workbenchUrl ? `<a class="bclip-link" href="${escapeHtml(workbenchUrl)}" target="_blank" rel="noopener noreferrer">去工作台精修 ↗</a>` : ''}
      </div>`
  )
}

export function renderTagTabHtml(sites) {
  const targetSiteObj = getTagSite(sites)
  return `
    <div style="display:flex;flex-direction:column;gap:8px;">
      <div style="color:#94a3b8;font-size:11px;">目标站点：${targetSiteObj ? `<strong style="color:#e2e8f0;">${escapeHtml(targetSiteObj.name)}</strong>` : '<span style="color:#fda4af;">未配置（请先添加站点）</span>'}</div>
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
}

export function renderSettingsTabHtml(sites) {
  const sitesHtml =
    sites.length === 0
      ? `<div style="color:#94a3b8;font-size:11px;padding:8px;border-radius:8px;background:rgba(2,6,23,0.5);text-align:center;">暂无已绑定站点。添加后点击「测试并添加」即可自动同步主播回放匹配规则。</div>`
      : sites
          .map((s, idx) => {
            const upSummary = []
            if (s.targetUpMid > 0) {
              upSummary.push(`主UP ${s.targetUpName ? `${s.targetUpName}(${s.targetUpMid})` : s.targetUpMid}`)
            }
            if (s.officialSeriesId > 0) {
              upSummary.push(`合集 #${s.officialSeriesId}`)
            }
            if (s.backupSources && s.backupSources.length > 0) {
              upSummary.push(`+${s.backupSources.length}录播源`)
            }
            const modeTag =
              s.onlyIndexedBvids && s.indexedBvids.length > 0
                ? `<span class="bclip-tag ok">白名单 ${s.indexedBvids.length}BV</span>`
                : s.syncedAt
                  ? `<span class="bclip-tag">规则已同步</span>`
                  : `<span class="bclip-tag warn">待测试同步</span>`
            const isSyncing = state.syncingOrigin === s.origin
            return `<div class="bclip-site-card ${s.enabled ? '' : 'is-disabled'}">
              <div class="bclip-row">
                <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong style="color:#f8fafc;">${escapeHtml(s.name)}</strong>
                  ${s.isDefault ? '<span class="bclip-tag" style="margin-left:4px;">默认</span>' : ''}
                </div>
                ${modeTag}
              </div>
              <div style="color:#64748b;font-size:10px;font-family:ui-monospace,monospace;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(s.origin)}">${escapeHtml(s.origin)}</div>
              <div style="color:#94a3b8;font-size:10px;margin-top:3px;">${escapeHtml(upSummary.join(' · ') || '尚未拉取主播规则')} · ${escapeHtml(fmtRelativeTime(s.syncedAt))}</div>
              <div class="bclip-row" style="margin-top:7px;">
                <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#cbd5e1;cursor:pointer;">
                  <input type="checkbox" data-site-toggle="${idx}" ${s.enabled ? 'checked' : ''} />
                  <span>启用</span>
                </label>
                <div style="display:flex;gap:4px;">
                  <button class="bclip-btn xs" data-site-sync="${idx}" ${isSyncing ? 'disabled' : ''}>${isSyncing ? '同步中…' : '测试同步'}</button>
                  ${!s.isDefault ? `<button class="bclip-btn xs" data-site-default="${idx}">设默认</button>` : ''}
                  <button class="bclip-btn xs danger" data-site-del="${idx}">删除</button>
                </div>
              </div>
            </div>`
          })
          .join('')

  const feedbackHtml = state.testFeedback
    ? `<div style="padding:6px 8px;border-radius:8px;font-size:11px;line-height:1.45;background:${state.testFeedback.ok ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.14)'};border:1px solid ${state.testFeedback.ok ? 'rgba(16,185,129,0.4)' : 'rgba(244,63,94,0.4)'};color:${state.testFeedback.ok ? '#a7f3d0' : '#fecdd3'};">${escapeHtml(state.testFeedback.text)}</div>`
    : ''

  return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;flex-direction:column;gap:6px;padding:9px;border-radius:10px;background:rgba(2,6,23,0.65);border:1px solid rgba(56,189,248,0.28);">
        <label style="color:#bae6fd;font-size:11px;font-weight:600;">添加 Lycosthenes 站点</label>
        <div style="display:flex;gap:6px;">
          <input id="bclip-new-site-url" class="bclip-input" value="${escapeHtml(state.newSiteUrl)}" placeholder="https://clip.example.com 或 http://localhost:31629" />
          <button class="bclip-btn primary" id="bclip-test-add-site" style="flex-shrink:0;" ${state.testingSite ? 'disabled' : ''}>${state.testingSite ? '测试中…' : '测试并添加'}</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;color:#94a3b8;font-size:10px;cursor:pointer;user-select:none;">
          <input id="bclip-new-site-indexed" type="checkbox" ${state.newSiteOnlyIndexed ? 'checked' : ''} />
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
  `
}

export function bindCommonTabEvents(panelEl, { renderHud, actions }) {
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
      actions.voteSegment(uuid, Number(dirStr))
    })
  })

  const btnForceQuery = panelEl.querySelector('#bclip-force-query')
  if (btnForceQuery) {
    btnForceQuery.addEventListener('click', () => {
      actions.loadSegmentsForCurrentVideo({ force: true, bypassCache: true })
    })
  }
  const btnForceRefresh = panelEl.querySelector('#bclip-force-refresh')
  if (btnForceRefresh) {
    btnForceRefresh.addEventListener('click', () => {
      if (state.activeSite) invalidateCachedVideo(state.activeSite.origin, state.bvid)
      actions.loadSegmentsForCurrentVideo({
        force: true,
        forceSite: state.activeSite || getDefaultSite(),
        bypassCache: true,
      })
    })
  }
  const btnRetryLoad = panelEl.querySelector('#bclip-retry-load')
  if (btnRetryLoad) {
    btnRetryLoad.addEventListener('click', () => {
      actions.loadSegmentsForCurrentVideo({
        force: true,
        forceSite: state.activeSite || getDefaultSite(),
        bypassCache: true,
      })
    })
  }
}

export function bindTagTabEvents(panelEl, { renderHud, updateSearchResultsDom, updateMarkTimeButtonsDom, actions }) {
  updateSearchResultsDom()
  const draft = state.tagDraftContext
  const isCurrentDraft = () => {
    if (syncTagDraftContext() === draft) return true
    renderHud()
    return false
  }
  const btnStart = panelEl.querySelector('#bclip-set-start')
  const btnEnd = panelEl.querySelector('#bclip-set-end')
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      if (!isCurrentDraft()) return
      state.markStart = getCurrentLocalSec()
      updateMarkTimeButtonsDom()
    })
  }
  if (btnEnd) {
    btnEnd.addEventListener('click', () => {
      if (!isCurrentDraft()) return
      state.markEnd = getCurrentLocalSec()
      updateMarkTimeButtonsDom()
    })
  }
  panelEl.querySelectorAll('[data-nudge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isCurrentDraft()) return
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
    btnSearch.addEventListener('click', () => {
      if (isCurrentDraft()) actions.searchGames(inputSearch.value)
    })
    inputSearch.addEventListener('input', () => {
      if (!isCurrentDraft()) return
      state.searchQuery = inputSearch.value
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
      searchDebounceTimer = window.setTimeout(() => {
        if (syncTagDraftContext() === draft) actions.searchGames(inputSearch.value)
      }, 260)
    })
    inputSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (!isCurrentDraft()) return
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
        actions.searchGames(inputSearch.value)
      }
    })
  }

  const inputSub = panelEl.querySelector('#bclip-subtag')
  const inputNote = panelEl.querySelector('#bclip-note')
  if (inputSub) inputSub.addEventListener('input', () => {
    if (isCurrentDraft()) state.draftSubTag = inputSub.value
  })
  if (inputNote) inputNote.addEventListener('input', () => {
    if (isCurrentDraft()) state.draftNote = inputNote.value
  })

  const btnSubmit = panelEl.querySelector('#bclip-submit-seg')
  if (btnSubmit) {
    btnSubmit.addEventListener('click', () => {
      if (isCurrentDraft()) actions.submitInlineSegment(state.draftSubTag, state.draftNote)
    })
  }
}

export function bindSettingsTabEvents(panelEl, { renderHud, showToast, actions }) {
  const inputUrl = panelEl.querySelector('#bclip-new-site-url')
  const chkIdx = panelEl.querySelector('#bclip-new-site-indexed')
  const btnTestAdd = panelEl.querySelector('#bclip-test-add-site')

  if (inputUrl) {
    inputUrl.addEventListener('input', () => {
      state.newSiteUrl = inputUrl.value
    })
    inputUrl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && btnTestAdd) btnTestAdd.click()
    })
  }
  if (chkIdx) {
    chkIdx.addEventListener('change', () => {
      state.newSiteOnlyIndexed = chkIdx.checked
    })
  }
  if (btnTestAdd) {
    btnTestAdd.addEventListener('click', async () => {
      const rawUrl = (inputUrl ? inputUrl.value : state.newSiteUrl).trim()
      state.newSiteUrl = rawUrl
      state.testingSite = true
      state.testFeedback = null
      renderHud()
      try {
        const { site, latencyMs, stats } = await handshakeSite(rawUrl, {
          onlyIndexedBvids: state.newSiteOnlyIndexed,
        })
        upsertSite(site)
        state.newSiteUrl = ''
        state.testingSite = false
        const partsDesc = [
          site.targetUpMid ? `主UP ${site.targetUpName || site.targetUpMid}` : '',
          site.officialSeriesId ? `合集#${site.officialSeriesId}` : '',
          site.backupSources.length ? `${site.backupSources.length}个录播源` : '',
          site.onlyIndexedBvids && stats.indexedBvids ? `白名单${stats.indexedBvids}BV` : '',
        ]
          .filter(Boolean)
          .join(' / ')
        state.testFeedback = {
          ok: true,
          text: `✓ 连接成功 (${latencyMs}ms)：${site.name}${partsDesc ? `（已同步 ${partsDesc}）` : ''}`,
        }
        showToast(`已添加站点：${site.name}`, 'ok', 2400)
        renderHud()
        actions.loadSegmentsForCurrentVideo({ bypassCache: true })
      } catch (err) {
        state.testingSite = false
        state.testFeedback = {
          ok: false,
          text: `✕ 测试失败：${err.message}`,
        }
        renderHud()
      }
    })
  }

  panelEl.querySelectorAll('[data-site-toggle]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const idx = Number(chk.getAttribute('data-site-toggle'))
      const cur = loadSites()
      if (cur[idx]) {
        cur[idx].enabled = chk.checked
        saveSites(cur)
        renderHud()
        actions.loadSegmentsForCurrentVideo()
      }
    })
  })

  panelEl.querySelectorAll('[data-site-sync]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.getAttribute('data-site-sync'))
      const cur = loadSites()
      const target = cur[idx]
      if (!target) return
      state.syncingOrigin = target.origin
      renderHud()
      try {
        const { site, latencyMs } = await handshakeSite(target.origin, {
          onlyIndexedBvids: target.onlyIndexedBvids,
        })
        upsertSite(Object.assign({}, target, site))
        invalidateCachedVideo(target.origin)
        state.syncingOrigin = ''
        showToast(`✓ 已同步 ${site.name} 规则 (${latencyMs}ms)`, 'ok', 2200)
        renderHud()
        actions.loadSegmentsForCurrentVideo({ bypassCache: true })
      } catch (err) {
        state.syncingOrigin = ''
        showToast(`同步失败: ${err.message}`, 'error')
        renderHud()
      }
    })
  })

  panelEl.querySelectorAll('[data-site-default]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-site-default'))
      const cur = loadSites()
      cur.forEach((s, i) => {
        s.isDefault = i === idx
      })
      saveSites(cur)
      showToast('已更新默认站点', 'ok', 1600)
      renderHud()
    })
  })

  panelEl.querySelectorAll('[data-site-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-site-del'))
      const cur = loadSites()
      const removed = cur.splice(idx, 1)[0]
      saveSites(cur)
      if (removed) invalidateCachedVideo(removed.origin)
      showToast('已移除站点', 'info', 1600)
      renderHud()
      actions.loadSegmentsForCurrentVideo()
    })
  })

  const btnClearCache = panelEl.querySelector('#bclip-clear-cache')
  if (btnClearCache) {
    btnClearCache.addEventListener('click', () => {
      invalidateCachedVideo()
      showToast('已清空本地分段缓存', 'ok', 1800)
      if (state.activeSite) {
        actions.loadSegmentsForCurrentVideo({ bypassCache: true })
      }
    })
  }

  const btnSavePid = panelEl.querySelector('#bclip-save-pid')
  if (btnSavePid) {
    btnSavePid.addEventListener('click', () => {
      const pidVal = panelEl.querySelector('#bclip-cfg-pid')?.value || ''
      if (pidVal.trim().length >= 8) {
        setPrivateId(pidVal)
        showToast('私有密钥已保存', 'ok', 1800)
      } else {
        showToast('私有密钥长度至少 8 位', 'error')
      }
    })
  }
}
