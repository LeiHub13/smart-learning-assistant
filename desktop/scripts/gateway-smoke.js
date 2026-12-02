'use strict'

/**
 * 网关冒烟验证（不需要 Electron）：
 *   node scripts/gateway-smoke.js [upstream]
 * 默认上游取 settings-store 的 DEFAULTS。覆盖：静态托管、SPA fallback、
 * 带 hash 资源缓存头、路径穿越拦截、/api 反代（只读请求）、上游不可达 502。
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { createGateway } = require('../gateway')
const { DEFAULTS } = require('../settings-store')

const upstream = process.argv[2] || DEFAULTS.upstream
let failures = 0

function check(name, cond, detail) {
  const mark = cond ? '✓' : '✗'
  console.log(`${mark} ${name}${cond ? '' : ' —— ' + (detail || '')}`)
  if (!cond) failures++
}

function get(url, headers = {}) {
  return new Promise((resolve) => {
    const req = http.get(url, { headers }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    })
    req.on('error', (e) => resolve({ error: e.message }))
    req.setTimeout(20000, () => {
      req.destroy(new Error('timeout'))
    })
  })
}

async function main() {
  // 假 dist：index.html + 带 hash 的 assets + 一张 svg
  const distRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixue-dist-'))
  fs.mkdirSync(path.join(distRoot, 'assets'), { recursive: true })
  fs.writeFileSync(
    path.join(distRoot, 'index.html'),
    '<!DOCTYPE html><html><head><script src="/assets/app-a1b2.js"></script></head><body>ok</body></html>'
  )
  fs.writeFileSync(path.join(distRoot, 'assets', 'app-a1b2.js'), 'console.log(1)')
  fs.writeFileSync(path.join(distRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')

  const gw = await createGateway({ upstream, distRoot })
  const base = gw.url
  console.log(`网关已启动：${base} → ${upstream}\n`)

  // 1. 静态文件
  let r = await get(base + '/index.html')
  check('静态托管 index.html', r.status === 200 && r.body.includes('app-a1b2.js'), `status=${r.status}`)
  check('index.html 禁缓存', (r.headers['cache-control'] || '').includes('no-cache'))

  // 2. 带 hash 资源长缓存
  r = await get(base + '/assets/app-a1b2.js')
  check('assets 资源 200 + immutable', r.status === 200 && (r.headers['cache-control'] || '').includes('immutable'))

  // 3. SPA fallback：无扩展名路径回 index.html
  r = await get(base + '/chat')
  check('SPA fallback /chat', r.status === 200 && r.body.includes('app-a1b2.js'), `status=${r.status}`)

  // 4. 带扩展名的不存在文件 404
  r = await get(base + '/nope.js')
  check('不存在资源 404', r.status === 404)

  // 5. 路径穿越拦截
  const evil = base + '/..%2F..%2Fpackage.json'
  r = await get(evil)
  check('路径穿越被拦截', r.status === 403 || r.status === 404, `status=${r.status}`)

  // 6. /api 反代到上游（只读：无 token 的 /api/auth/me，服务端应回 401/401 JSON）
  r = await get(base + '/api/auth/me', { Authorization: 'Bearer invalid-token' })
  check(
    '反代 /api/auth/me（期望 401）',
    !r.error && r.status === 401,
    r.error ? `error=${r.error}` : `status=${r.status} body=${(r.body || '').slice(0, 120)}`
  )

  // 7. 静态前缀不误伤
  r = await get(base + '/favicon.svg')
  check('静态 /favicon.svg 直出', r.status === 200 && r.body.startsWith('<svg'))

  await gw.close()

  // 8. 上游不可达 → 502 JSON
  const gw2 = await createGateway({ upstream: 'http://127.0.0.1:9', distRoot })
  r = await get(gw2.url + '/api/courses')
  check(
    '上游不可达返回 502 JSON',
    r.status === 502 && (r.body || '').includes('无法连接服务器'),
    `status=${r.status}`
  )
  await gw2.close()

  fs.rmSync(distRoot, { recursive: true, force: true })
  console.log(failures ? `\n${failures} 项失败` : '\n全部通过')
  process.exit(failures ? 1 : 0)
}

main().catch((e) => {
  console.error('冒烟脚本异常：' + e.message)
  process.exit(1)
})
