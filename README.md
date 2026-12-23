# Lycosthenes Companion Userscript

[Lycosthenes](https://github.com/Lycosthenes/lycosthenes) 的浏览器伴侣油猴脚本。

## 功能概览

- **B 站播放器原生进度条增强**：自动从你配置的 Lycosthenes 实例拉取当前视频的游戏章节分段，将播放进度条渲染为彩色游戏分段条、悬停预览当前游戏名称，并支持底部迷你条同步与快捷切段。
- **边看边打标 / 实时投票**：在观看直播回放时直接对分段点赞/纠错，或快速提交新分段。
- **自建站浏览器本地桥接**：在自建档案库工作台页面提供零风控的浏览器侧雪碧图拉取与 Steam/Bangumi 游戏检索辅助。

## 安装方式

1. 安装浏览器脚本管理器（推荐 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)）。
2. 一键安装脚本：
   - **推荐（GreasyFork 自动更新）**：<https://greasyfork.org/zh-CN/scripts/612554>
   - **GitHub Raw 直链**：<https://raw.githubusercontent.com/Lycosthenes/userscript/main/lycosthenes-helper.user.js>
3. 安装后在脚本设置面板填入你自建的 Lycosthenes 实例地址（例如 `http://localhost:31629` 或你的公网域名）。

## GreasyFork 自动同步说明

本仓库已配置为 GreasyFork 自动同步源（`https://raw.githubusercontent.com/Lycosthenes/userscript/main/lycosthenes-helper.user.js`）。每次更新脚本时递增 `@version` 并 push 到 `main` 分支，GreasyFork 会自动同步发布新版本。

## License

[AGPL-3.0](./LICENSE)
