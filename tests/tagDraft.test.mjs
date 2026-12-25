import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import { loadSegmentsForCurrentVideo, searchGames, submitInlineSegment } from '../src/dataActions.js'
import { state } from '../src/state.js'
import { getCachedVideoSegments, resetSegCacheForTest, saveSites } from '../src/storage.js'
import { syncTagDraftContext } from '../src/tagDraft.js'

const bvid = 'BV1A11111111'
const nextBvid = 'BV1B22222222'
const origin = 'https://clip.example.com'
const otherOrigin = 'https://second.example.com'
const site = { origin, name: 'Test Archive', enabled: true, isDefault: true, syncedAt: 123 }
const otherSite = { ...site, origin: otherOrigin, isDefault: false }
const registered = {
  registered: true,
  session_id: 42,
  offset_sec: -12,
  total_pages: 2,
  parts: [
    { page: 1, start_offset: 0, duration: 100 },
    { page: 2, start_offset: 165, duration: 150 },
  ],
}
const gmStore = new Map()
const initialState = { ...state }
let requests
let onRequest

globalThis.GM_getValue = (key, fallback) => gmStore.get(key) ?? fallback
globalThis.GM_setValue = (key, value) => gmStore.set(key, value)
globalThis.GM_xmlhttpRequest = (request) => {
  requests.push(request)
  onRequest(request)
}

function navigate(next = bvid, page = 2) {
  globalThis.location = { pathname: `/video/${next}/`, search: `?p=${page}` }
}

function respond(request, body) {
  request.onload({ status: 200, responseText: JSON.stringify(body) })
}

function fillDraft() {
  syncTagDraftContext()
  Object.assign(state, {
    markStart: 10,
    markEnd: 25,
    selectedGame: { id: 7, name: 'Example game' },
    draftNote: 'draft note',
  })
}

function submit() {
  return submitInlineSegment('', state.draftNote)
}

describe('inline segment drafts', () => {
  beforeEach(() => {
    Object.assign(state, initialState)
    gmStore.clear()
    resetSegCacheForTest()
    saveSites([site, otherSite])
    navigate()
    globalThis.document = {
      title: 'Example archive replay',
      querySelector: () => null,
      querySelectorAll: () => [],
    }
    requests = []
    onRequest = (request) => respond(request, request.method === 'GET' ? registered : {})
  })

  it('uses the loaded part clock and signed video offset without querying Bilibili', async () => {
    await loadSegmentsForCurrentVideo({ force: true })
    fillDraft()
    await submit()

    assert.deepEqual(requests.map((request) => request.method), ['GET', 'POST', 'GET'])
    assert.ok(requests.every((request) => request.url.startsWith(origin)))
    assert.deepEqual(JSON.parse(requests[1].data), {
      session_id: 42,
      bvid,
      start_time: 163,
      end_time: 178,
      game_id: 7,
      note: 'draft note',
      nickname: '',
    })
    assert.equal(state.markStart, 25)
    assert.equal(state.markEnd, null)
  })

  it('projects a cached part when switching P, and resets the old draft with no extra request', async () => {
    navigate(bvid, 1)
    await loadSegmentsForCurrentVideo({ force: true })
    fillDraft()

    navigate(bvid, 2)
    await loadSegmentsForCurrentVideo()
    assert.equal(state.markStart, null)
    assert.equal(state.selectedGame, null)
    assert.equal(state.segmentClock.partStartOffset, 165)
    assert.equal(requests.length, 1)
  })

  it('looks up missing timing and uses the server per-page fallback with zero offsets', async () => {
    onRequest = (request) => respond(request, request.method === 'GET' ? {
      registered: true,
      session_id: 42,
      offset_sec: 0,
      part_start_offset: 0,
      part_duration: 100,
    } : {})
    navigate(bvid, 1)
    fillDraft()
    await submit()

    assert.equal(new URL(requests[0].url).searchParams.get('page'), '1')
    const body = JSON.parse(requests[1].data)
    assert.equal(body.start_time, 10)
    assert.equal(body.end_time, 25)
  })

  it('blocks submissions if the server says the video is registered but its part clock is missing', async () => {
    onRequest = (request) => respond(request, { registered: true, session_id: 42, offset_sec: -12 })
    fillDraft()
    await submit()

    assert.deepEqual(requests.map((request) => request.method), ['GET'])
    assert.equal(state.markStart, 10)
    assert.equal(state.markEnd, 25)
  })

  it('preserves the unregistered-video fallback using Bilibili durations and metadata', async () => {
    onRequest = (request) => {
      if (request.method === 'POST') return respond(request, {})
      if (!request.url.startsWith('https://api.bilibili.com/')) return respond(request, { registered: false })
      respond(request, {
        code: 0,
        data: { bvid, title: 'Bilibili title', pages: [
          { cid: 123, page: 1, duration: 100 },
          { cid: 124, page: 2, duration: 150 },
        ] },
      })
    }

    fillDraft()
    await submit()

    const body = JSON.parse(requests.find((request) => request.method === 'POST').data)
    assert.equal(body.session_id, undefined)
    assert.equal(body.start_time, 110)
    assert.equal(body.end_time, 125)
    assert.equal(body.video_meta.title, 'Bilibili title')
    assert.equal(body.video_meta.parts[1].cid, 124)
  })

  it('scopes drafts to the video, part, and target site', () => {
    fillDraft()
    const first = state.tagDraftContext
    assert.equal(syncTagDraftContext(), first)
    assert.equal(state.markStart, 10)

    navigate(nextBvid)
    fillDraft()
    const second = state.tagDraftContext
    assert.notEqual(first, second)
    assert.equal(second.bvid, nextBvid)

    saveSites([{ ...site, isDefault: false }, { ...otherSite, isDefault: true }])
    const third = syncTagDraftContext()
    assert.notEqual(second, third)
    assert.equal(third.origin, otherOrigin)
    assert.equal(state.markStart, null)
    assert.equal(state.markEnd, null)
    assert.equal(state.selectedGame, null)
    assert.equal(state.draftNote, '')
  })

  it('does not send a draft when navigation changes during the timing lookup', async () => {
    let pending
    onRequest = (request) => { pending = request }
    fillDraft()
    const oldSubmit = submit()
    navigate(nextBvid)
    fillDraft()
    state.markStart = 6

    respond(pending, registered)
    await oldSubmit
    assert.deepEqual(requests.map((request) => request.method), ['GET'])
    assert.equal(state.markStart, 6)
    assert.equal(state.tagDraftContext.bvid, nextBvid)
  })

  it('invalidates only the submitted video and preserves a new draft if a POST completes after navigation', async () => {
    await loadSegmentsForCurrentVideo({ force: true })
    fillDraft()
    let notifyPost
    const postReceived = new Promise((resolve) => { notifyPost = resolve })
    onRequest = notifyPost
    const oldSubmit = submit()
    const pending = await postReceived
    assert.equal(pending.method, 'POST')

    navigate(nextBvid)
    fillDraft()
    state.markStart = 6
    respond(pending, {})
    await oldSubmit

    assert.equal(getCachedVideoSegments(origin, bvid), null)
    assert.equal(state.markStart, 6)
    assert.equal(state.markEnd, 25)
    assert.deepEqual(requests.map((request) => request.method), ['GET', 'POST'])
  })

  it('submits a snapshot and preserves edits made to the same draft while the request is pending', async () => {
    await loadSegmentsForCurrentVideo({ force: true })
    fillDraft()
    let notifyPost
    const postReceived = new Promise((resolve) => { notifyPost = resolve })
    onRequest = (request) => {
      if (request.method === 'POST') notifyPost(request)
      else respond(request, registered)
    }
    const oldSubmit = submit()
    const pending = await postReceived
    state.markEnd = 35
    state.draftNote = 'a new note'

    await submit()
    respond(pending, {})
    await oldSubmit

    const body = JSON.parse(pending.data)
    assert.equal(body.end_time, 178)
    assert.equal(body.note, 'draft note')
    assert.equal(state.markEnd, 35)
    assert.equal(state.draftNote, 'a new note')
    assert.deepEqual(requests.map((request) => request.method), ['GET', 'POST', 'GET'])
  })

  it('discards search results from the previous part', async () => {
    let pending
    onRequest = (request) => { pending = request }
    const search = searchGames('Example game')
    assert.equal(state.searching, true)
    navigate(bvid, 1)
    syncTagDraftContext()
    respond(pending, { local: [{ id: 7, name: 'Wrong draft result' }] })
    await search
    assert.equal(state.searching, false)
    assert.deepEqual(state.searchResults, [])
  })
})
