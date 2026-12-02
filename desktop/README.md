# 智学助手 · Windows 桌面端

Electron 壳 + **本地网关**，复用 `frontend/` 的 Vue3 构建产物，前端代码零改动。

## 为什么需要本地网关

Web 端所有请求是相对路径（`/api`、`/ws`、`/files`），路由是 history 模式，WebSocket 地址取自
`location.host`，且后端没有 CORS 头 —— 直接 `file://` 加载会全挂。

所以桌面壳在 `127.0.0.1` 起一个**随机端口**的 HTTP 服务（`gateway.js`）：

- 静态请求：本地托管 `frontend/dist`（带 hash 的 `/assets/` 长缓存，SPA fallback 到 index.html）
- `/api`、`/ws`、`/files`：反向代理到上游服务器（SSE 管道直通不缓冲；`upgrade` 事件转发 WebSocket）
- 窗口加载 `http://127.0.0.1:<port>`，页面与网关同源，无 CORS、无 webSecurity 问题

上游默认生产服务器（`http://47.117.57.44`，生产 Nginx 已负责答疑→Python、其余→Java 的分流；
直连 Java 8080 也兼容，Java 侧有答疑转发）。服务器地址可在应用菜单「设置 → 服务器设置」里改，
配置存在 `%APPDATA%/zhixue-desktop/config.json`。

## 开发

```bash
# 前端正常起 dev server（Vite 5173，代理到本地后端）
cd frontend && npm run dev

# 桌面壳 dev 模式加载 http://localhost:5173，不走网关
cd desktop && npm install && npm run dev
```

正式模式（本地网关 + 打包好的 dist，连生产）：

```bash
cd frontend && npm run build     # 先出 dist
cd desktop && npm run icon       # favicon.svg → build/icon.png（一次性）
cd desktop && npm start          # 网关 + 窗口，连默认生产地址
```

## 打 Windows 安装包

```bash
cd frontend && npm run build
cd desktop && npm run dist       # 产物 desktop/dist/zhixue-setup-<version>.exe（NSIS）
```

- 未签名，SmartScreen 会提示「未知发布者」，点「仍要运行」即可；打包配置见 `electron-builder.yml`
- `.npmrc` 已配 npmmirror 镜像加速 Electron/electron-builder 二进制下载，CI 上不受影响
- CI：`.github/workflows/desktop.yml` 在 windows-latest 上自动构建并上传安装包 Artifact

### 排障：`npm start` 报 Electron failed to install correctly

部分新版 npm 会拦 install scripts（allowScripts 机制），导致 `npm install` 后 electron 二进制
没下载。手动补一次（打包不受影响，electron-builder 自己拉 zip）：

```bash
cd desktop
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

## 工程结构

```
desktop/
├── main.js               # 主进程：窗口、中文菜单、设置窗口、网关启停
├── gateway.js            # 本地网关：静态托管 dist + 反代 /api /ws /files
├── settings-store.js     # 配置读写（userData/config.json），不依赖 electron 可单测
├── settings.html         # 设置窗口（原生 HTML，contextBridge IPC）
├── preload-settings.js   # 仅设置窗口用：暴露 get/save 两个方法
├── electron-builder.yml  # NSIS 打包配置（extraResources 打进 frontend-dist）
└── scripts/make-icon.js  # favicon.svg → 512px icon.png
```

## 已知边界（v1）

- 不做自动更新、托盘、开机自启、原生通知、代码签名
- 只出 Windows x64；macOS/Linux 后续按需在 `electron-builder.yml` 与 CI 里加 target
- 与 Android 端一致：客户端不调用任何 `/internal/*` 接口，不引入新的角色概念

## 构建与验证结果（2026-12-02 本机实测）

| 项 | 结果 |
| --- | --- |
| `node scripts/gateway-smoke.js`（对生产） | **8 项全过**：静态托管、assets 长缓存、SPA fallback、404、路径穿越拦截、`/api/auth/me` 反代（401 直通）、favicon 直出、上游不可达 502 JSON |
| 对话厅 WebSocket（无头验证） | 经网关 `ws://127.0.0.1:<port>/ws/hall` 握手 **101**，收到在线名单系统帧（`onlineCount`/`online`）——upgrade 转发链路通 |
| 开发版 `npm start` 连生产 | 登录、答疑 RAG 流式回答带引用来源 [1][2]、设置窗口、暗色主题、ECharts、窗口拉伸全部正常 |
| `npm run dist` | 产出 `dist/zhixue-setup-1.0.0.exe`（约 116 MB，未签名），`resources/frontend-dist` 就位 |
| 打包版 `dist/win-unpacked/智学助手.exe` | 启动 → 登录 → `/home` 数据看板全渲染；`/progress`、`/exam` 深链接直达正常 |
| 登录态跨版本 | 开发版与打包版共用同一 userData（`%APPDATA%/zhixue-desktop`），服务器地址配置共享 |

注意：用任务管理器强制结束进程可能导致 localStorage 最近写入回滚（Chromium leveldb 行为），
正常退出不受影响。
