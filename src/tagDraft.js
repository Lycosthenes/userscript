import { parseUrlBvidAndPage } from './matcher.js'
import { state } from './state.js'
import { getDefaultSite, loadSites } from './storage.js'

export function getTagSite(sites = loadSites()) {
  const { bvid } = parseUrlBvidAndPage()
  const active = bvid === state.bvid && sites.find((site) => site.enabled && site.origin === state.activeSite?.origin)
  return active || getDefaultSite(sites)
}

export function syncTagDraftContext(sites = loadSites()) {
  const { bvid, page } = parseUrlBvidAndPage()
  const origin = getTagSite(sites)?.origin || ''
  const current = state.tagDraftContext
  if (current?.bvid === bvid && current.page === page && current.origin === origin) return current

  const next = { bvid, page, origin }
  Object.assign(state, {
    tagDraftContext: next,
    markStart: null,
    markEnd: null,
    selectedGame: null,
    searchQuery: '',
    searchResults: [],
    searching: false,
    draftSubTag: '',
    draftNote: '',
  })
  return next
}
