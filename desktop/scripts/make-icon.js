'use strict'

/**
 * 一次性图标生成：frontend/public/favicon.svg → build/icon.png（512×512）。
 * electron-builder 会用 ≥256px 的 PNG 自动生成 Windows ico。
 * favicon.svg 缺失时（老分支）退回内置占位图标，保证构建不中断。
 *
 * 用法：cd desktop && npm run icon
 */

const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

const ROOT = path.join(__dirname, '..')
const FAVICON = path.join(ROOT, '..', 'frontend', 'public', 'favicon.svg')
const OUT = path.join(ROOT, 'build', 'icon.png')

const FALLBACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
  <rect width="512" height="512" rx="112" fill="#0969da"/>
  <text x="256" y="256" text-anchor="middle" dominant-baseline="central"
        font-family="Microsoft YaHei, sans-serif" font-weight="700" font-size="300" fill="#ffffff">智</text>
</svg>`

async function main() {
  const svg = fs.existsSync(FAVICON) ? fs.readFileSync(FAVICON, 'utf8') : FALLBACK_SVG
  if (!fs.existsSync(FAVICON)) {
    console.warn('[icon] 未找到 frontend/public/favicon.svg，使用占位图标')
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  await sharp(Buffer.from(svg), { density: 300 }).resize(512, 512).png().toFile(OUT)
  console.log('[icon] 已生成 ' + OUT)
}

main().catch((err) => {
  console.error('[icon] 生成失败：' + err.message)
  process.exit(1)
})
