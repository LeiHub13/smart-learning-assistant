'use strict'

/**
 * 本地网关：桌面端的核心。
 *
 * 前端（frontend/dist）所有请求都是相对路径（/api、/ws、/files），路由是 history 模式，
 * WebSocket 地址取自 location.host —— 所以桌面壳在 127.0.0.1 起一个随机端口的 HTTP 服务：
 *   - 静态请求：本地托管 frontend/dist（SPA fallback 到 index.html）
 *   - /api、/ws、/files：反向代理到可配置的上游服务器（默认生产，Nginx 负责 Java/Python 分流）
 *   - SSE：http-proxy 管道直通，不缓冲
 *   - WebSocket：转发 upgrade 事件
 *
 * 窗口加载 http://127.0.0.1:<port>，页面与网关同源，无 CORS 问题，前端代码零改动。
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const { createProxyServer } = require('http-proxy')

// 走反代的前缀（与 frontend/nginx.conf 对齐）；其余一律按静态文件处理
const PROXIED_PREFIXES = ['/api/', '/ws/', '/files/']

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

function isProxied(pathname) {
  return PROXIED_PREFIXES.some((p) => pathname === p.slice(0, -1) || pathname.startsWith(p))
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

/**
 * 创建并启动网关。
 * @param {object} opts
 * @param {string} opts.upstream   上游 origin，如 http://47.117.57.44
 * @param {string} opts.distRoot   前端构建产物目录（frontend/dist）
 * @param {boolean} [opts.ignoreSelfSigned] 上游 https 自签名证书时放行
 * @param {(error: Error) => void} [opts.onProxyError] 代理出错（供主进程提示）
 * @returns {Promise<{port:number,url:string,server:http.Server,close:()=>Promise<void>}>}
 */
function createGateway(opts) {
  const { upstream, distRoot, ignoreSelfSigned = false, onProxyError } = opts

  const proxy = createProxyServer({
    target: upstream,
    changeOrigin: true,
    ws: true,
    secure: !ignoreSelfSigned,
    xfwd: true
  })

  proxy.on('error', (err, req, res) => {
    const msg = `无法连接服务器（${upstream}）：${err.code || err.message}`
    if (onProxyError) onProxyError(new Error(msg))
    if (res && !res.headersSent) {
      sendJson(res, 502, { code: 502, message: msg })
    } else if (res && res.socket) {
      res.destroy()
    }
  })

  const server = http.createServer((req, res) => {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    } catch {
      return sendJson(res, 400, { code: 400, message: '请求路径不合法' })
    }

    if (isProxied(pathname)) return proxy.web(req, res)

    // ---- 静态文件（带 SPA fallback）----
    const root = path.resolve(distRoot)
    let filePath = path.normalize(path.join(root, pathname))
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      return sendJson(res, 403, { code: 403, message: '拒绝访问' })
    }

    let stat = statSafe(filePath)
    // 目录命中时找 index.html；找不到文件时：无扩展名的 GET 走 SPA fallback，其余 404
    if (stat && stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html')
      stat = statSafe(filePath)
    }
    if (!stat) {
      const hasExtension = Boolean(path.extname(pathname))
      if (!hasExtension && (req.method === 'GET' || req.method === 'HEAD')) {
        filePath = path.join(root, 'index.html')
        stat = statSafe(filePath)
      }
      if (!stat) return sendJson(res, 404, { code: 404, message: '资源不存在' })
    }

    const ext = path.extname(filePath).toLowerCase()
    const isHashedAsset = /^\/assets\//.test(pathname) // vite 产物带内容 hash，可长缓存
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
    })
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(filePath).pipe(res)
  })

  // 对话厅等 WebSocket：upgrade 事件转发给上游
  server.on('upgrade', (req, socket, head) => {
    let pathname
    try {
      pathname = new URL(req.url, 'http://127.0.0.1').pathname
    } catch {
      socket.destroy()
      return
    }
    if (isProxied(pathname)) proxy.ws(req, socket, head)
    else socket.destroy()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    // 端口 0：由系统分配空闲端口，只绑回环
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      resolve({
        port,
        url: `http://127.0.0.1:${port}`,
        server,
        close: () =>
          new Promise((done) => {
            proxy.close()
            server.close(() => done())
            // 已有 keep-alive 连接会让 close 迟迟不回调，这里强断
            server.closeAllConnections?.()
          })
      })
    })
  })
}

function statSafe(p) {
  try {
    return fs.statSync(p)
  } catch {
    return null
  }
}

module.exports = { createGateway, isProxied }
