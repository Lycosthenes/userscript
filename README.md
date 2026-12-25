# Lycosthenes Companion Userscript

[Lycosthenes](https://github.com/Lycosthenes/lycosthenes) 的浏览器伴侣油猴脚本。

## 功能概览

- **多站点管理与握手同步**：支持添加多个自建 Lycosthenes 实例，点击「测试并添加」自动握手获取主播 UID、回放合集 ID 与第三方录播源过滤规则。
- **极致省流（零冗余服务器请求）**：
  - **L1 本地零请求预筛**：全新安装未添加站点时发送 **0 后台请求**；添加并同步站点后，仅在 B 站页面纯本地读取 UP 主 UID、合集与标题规则，浏览无关视频或日常短视频时**严格不向服务器发任何请求**（仍可在面板手动点「查询此视频」）。
  - **L2 整视频单次请求 + 切 P 零请求**：首次进入一场多 P 直播回放仅发 **1 次**请求，脚本在本地缓存整场分段与分 P 时间偏移，在 `P1 ~ Pn` 之间来回切换时全部在本地投影计算（**0 服务器请求**），同时具备 15 分钟正缓存与 10 分钟负缓存。
  - **L3 可选「极致省流白名单」**：添加站点时勾选该选项，仅当当前视频 BV 号位于已同步的收录索引内才发请求。
- **B 站播放器原生进度条增强**：彩色游戏分段进度条 + 保留原生小电视指示器 + 底部 2px 迷你进度条同步 + 控制栏当前游戏胶囊 + 整场时长显示与**跨 P 精准跳转游戏真实开头**（支持 `Alt+[` / `Alt+]` 切段、`Alt+I` / `Alt+O` 边看边打标）。
- **自建站浏览器本地桥接**：在自建档案库工作台页面安全挂载本地直连通道（自动校验 `<meta name="lycosthenes-app" content="1">` 指纹，绝不向无关站点暴露），提供零风控的浏览器侧雪碧图拉取与 Steam/Bangumi 游戏检索辅助。

## 安装与配置

1. 安装浏览器脚本管理器（推荐 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)）。
2. 一键安装脚本：
   - **推荐（GreasyFork 自动更新）**：<https://greasyfork.org/zh-CN/scripts/612554>
   - **GitHub Raw 直链**：<https://raw.githubusercontent.com/Lycosthenes/userscript/main/lycosthenes-helper.user.js>
3. **添加并测试站点**：
   - 打开任意 B 站视频页，点击右下角 `🎮 Lycosthenes` 悬浮胶囊 → 切到 **「站点」** 标签。
   - 输入你的 Lycosthenes 实例地址（例如 `http://localhost:31629` 或 `https://clip.example.com`），点击 **「测试并添加」**。
   - 握手成功后脚本会自动拉取并保存该站点的主播 UID / 合集 / 录播过滤规则，之后在对应回放页自动生效；后续主播配置变更时点该站点的 **「测试同步」** 即可刷新规则。

## 公网域名使用说明

脚本的两个能力在公网部署时的要求不同，请按需配置：

1. **在 B 站播放页查看进度条与边看边打标（开箱即用）**：
   - 只需按上文在脚本 **「站点」** 面板里填入 `https://你的域名` 并点击 **「测试并添加」** 即可，**无需修改脚本匹配规则**。
   - 若 Tampermonkey 弹出跨域连接确认提示，点击「始终允许该域名」即可。
2. **在自建公网工作台使用本地直连（拉取 B 站雪碧图 / Steam 检索）**：
   - 出于浏览器安全原则，脚本不会默认匹配所有网站（不使用 `@match *://*/*`），默认仅匹配本地 `localhost` / `127.0.0.1` 的常用端口（`31629` / `5174` / `8080`）。
   - 如果你将 Lycosthenes 部署在公网域名并需要进入工作台打标，请在脚本管理器中把你的公网域名加入**用户匹配（不会随脚本更新被覆盖）**：
     - **Tampermonkey**：管理面板 → 点击本脚本 → **设置（Settings）** → **包括/排除 → 用户匹配（User matches）** → 添加 `https://你的域名/*` → 保存。
     - **Violentmonkey**：脚本编辑器 → **设置** → **自定义 `@match`** → 添加 `https://你的域名/*` → 保存。
   - 加入后，脚本会在检测到 `<meta name="lycosthenes-app" content="1">` 页面指纹时自动挂载本地桥接并同步该站点。

在播放页打标时，已入库视频使用站点提供的分 P 起点和视频偏移换算到场次时间轴。未入库视频沿用旧流程，暂时按 B 站提供的分 P 时长累计。切换视频、分 P 或打标站点会清空当前打标草稿。

## 本地开发与构建

脚本源码按职责拆分为 ES 模块存放在 `src/` 目录，根目录的 `lycosthenes-helper.user.js` 为面向 GreasyFork 自动同步的非压缩单文件产物（每次修改 `src/` 后重新构建并一并提交即可）：

建议使用与 CI 一致的 Node.js 22 和 pnpm 10。

```bash
pnpm install --frozen-lockfile  # 按锁文件安装 esbuild
pnpm build                      # 打包生成 lycosthenes-helper.user.js
pnpm test                       # 运行原生 node:test 单元测试
pnpm build:check                # 校验发布产物与源码一致
```

推送到 `main` 或向 `main` 提交拉取请求时，GitHub Actions 会按锁文件安装依赖、运行单测并校验发布产物。如果产物校验失败，请运行 `pnpm build`，并把更新后的 `lycosthenes-helper.user.js` 与源码一起提交。

更新版本号时，请同步修改 `src/meta.js` 中的 `USERSCRIPT_VERSION` 与 `package.json` 中的 `version`，然后重新构建并运行检查。

## GreasyFork 自动同步说明

本仓库已配置为 GreasyFork 自动同步源（`https://raw.githubusercontent.com/Lycosthenes/userscript/main/lycosthenes-helper.user.js`）。每次更新脚本时递增 `@version` 并 push 到 `main` 分支，GreasyFork 会自动同步发布新版本。

## License

[AGPL-3.0](./LICENSE)
