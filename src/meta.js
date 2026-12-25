export const USERSCRIPT_VERSION = '1.4.0'

export const USERSCRIPT_HEADER = `// ==UserScript==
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
// ==/UserScript==`
