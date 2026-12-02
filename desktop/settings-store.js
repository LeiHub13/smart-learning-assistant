'use strict'

const fs = require('fs')
const path = require('path')

// 默认上游：生产服务器（Nginx 已负责 /api/chat/sessions → ai-service、其余 /api → backend 的分流）。
// 用户可在「设置」里改成局域网/本机地址（如 http://localhost:8080，Java 侧有答疑兼容转发）。
const DEFAULTS = {
  upstream: 'http://47.117.57.44',
  ignoreSelfSigned: false,
  windowBounds: null
}

/** 把用户输入的服务器地址归一化成可代理的 origin，非法时抛错。 */
function normalizeUpstream(input) {
  let s = String(input || '').trim()
  if (!s) throw new Error('服务器地址不能为空')
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) s = 'http://' + s
  s = s.replace(/\/+$/, '')
  let u
  try {
    u = new URL(s)
  } catch {
    throw new Error('服务器地址格式不正确：' + input)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('仅支持 http/https 地址：' + input)
  }
  if (!u.hostname) throw new Error('服务器地址缺少主机名：' + input)
  // 保留非默认端口；丢弃路径部分（本应用按 origin 代理）
  const port = u.port ? ':' + u.port : ''
  return `${u.protocol}//${u.hostname}${port}`
}

/**
 * 配置存储：一个 JSON 文件（userData/config.json）。不依赖 electron，方便单测。
 * 读写都做 merge，坏文件回退默认值，避免损坏的配置卡死启动。
 */
class SettingsStore {
  constructor(filePath) {
    this.filePath = filePath
  }

  load() {
    const out = { ...DEFAULTS, windowBounds: null }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'))
      if (raw && typeof raw === 'object') {
        if (typeof raw.upstream === 'string' && raw.upstream.trim()) {
          try {
            out.upstream = normalizeUpstream(raw.upstream)
          } catch {
            // 留默认值，别让一条坏地址挡住启动
          }
        }
        out.ignoreSelfSigned = raw.ignoreSelfSigned === true
        if (
          raw.windowBounds &&
          typeof raw.windowBounds === 'object' &&
          Number.isFinite(raw.windowBounds.x) &&
          Number.isFinite(raw.windowBounds.y) &&
          Number.isFinite(raw.windowBounds.width) &&
          Number.isFinite(raw.windowBounds.height)
        ) {
          out.windowBounds = { ...raw.windowBounds }
        }
      }
    } catch (e) {
      // 文件不存在或坏 JSON：用默认值
    }
    return out
  }

  save(patch) {
    const merged = { ...this.load(), ...patch }
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    fs.writeFileSync(this.filePath, JSON.stringify(merged, null, 2), 'utf8')
    return merged
  }
}

module.exports = { SettingsStore, normalizeUpstream, DEFAULTS }
