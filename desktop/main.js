'use strict'

/**
 * 智学助手桌面端主进程。
 * 职责：窗口生命周期、本地网关（gateway.js）、中文菜单、设置窗口、外链跳系统浏览器。
 * 页面内容全部来自本地网关（静态 dist + 反代上游），渲染进程不开放任何 Node 能力。
 */

const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron')
const path = require('path')
const fs = require('fs')
const { SettingsStore, normalizeUpstream } = require('./settings-store')
const { createGateway } = require('./gateway')

const IS_DEV = process.argv.includes('--dev')
const VITE_DEV_URL = process.env.ZHIXUE_VITE_URL || 'http://localhost:5173'
const APP_TITLE = '智学助手'

// 打包后 frontend/dist 由 electron-builder 放进 resources/frontend-dist
function resolveDistRoot() {
  if (!app.isPackaged) return path.join(__dirname, '..', 'frontend', 'dist')
  return path.join(process.resourcesPath, 'frontend-dist')
}

if (!app.isPackaged && !fs.existsSync(resolveDistRoot())) {
  // 给出可读的中文提示，而不是让网关 404 一整天
  console.warn('[zhixue] 未找到前端构建产物：' + resolveDistRoot() + '，请先在 frontend/ 下执行 npm run build')
}

/** @type {SettingsStore} */
let settings
/** @type {{port:number,url:string,close:()=>Promise<void>}|null} */
let gateway = null
/** @type {BrowserWindow|null} */
let mainWindow = null
/** @type {BrowserWindow|null} */
let settingsWindow = null

async function startGateway() {
  if (gateway) {
    await gateway.close()
    gateway = null
  }
  const cfg = settings.load()
  const distRoot = resolveDistRoot()
  if (!fs.existsSync(path.join(distRoot, 'index.html'))) {
    throw new Error('前端构建产物缺失（frontend/dist），请先执行：cd frontend && npm run build')
  }
  gateway = await createGateway({
    upstream: cfg.upstream,
    distRoot,
    ignoreSelfSigned: cfg.ignoreSelfSigned
  })
  return gateway
}

function createMainWindow() {
  const cfg = settings.load()
  const bounds = cfg.windowBounds || { width: 1280, height: 800 }

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow.show())

  // 尽量让窗口标题稳定为「智学助手」，不被页面标题带偏
  mainWindow.on('page-title-updated', (e) => e.preventDefault())

  // 任何新窗口/外链一律走系统浏览器，不在应用里开第二个内容窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const internal = gateway?.url || VITE_DEV_URL
    if (/^https?:/i.test(url) && !url.startsWith(internal)) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 关闭时记忆窗口位置尺寸
  mainWindow.on('close', () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isMaximized()) return
    try {
      settings.save({ windowBounds: mainWindow.getBounds() })
    } catch {
      // 存不进去也无妨，下次用默认尺寸
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (IS_DEV) {
    // 开发模式：加载 Vite dev server（frontend/ npm run dev），走 Vite 代理到本地后端
    mainWindow.loadURL(VITE_DEV_URL)
  } else {
    mainWindow.loadURL(gateway.url)
  }
}

function buildMenu() {
  const template = [
    {
      label: '设置',
      submenu: [
        {
          label: '服务器设置…',
          accelerator: 'CmdOrCtrl+,',
          click: () => openSettingsWindow()
        },
        { type: 'separator' },
        { label: '重新加载页面', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.reload() },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: '关于',
              message: `${APP_TITLE} 桌面端 v${app.getVersion()}`,
              detail: `当前服务器：${IS_DEV ? VITE_DEV_URL + '（开发模式）' : settings.load().upstream}`
            })
          }
        }
      ]
    }
  ]
  // 开发模式加一个调试菜单
  if (!app.isPackaged) {
    template[0].submenu.push({ type: 'separator' })
    template[0].submenu.push({
      label: '开发者工具',
      accelerator: 'CmdOrCtrl+Shift+I',
      click: () => mainWindow?.webContents.openDevTools({ mode: 'detach' })
    })
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

async function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus()
    return
  }
  settingsWindow = new BrowserWindow({
    title: '服务器设置',
    width: 520,
    height: 360,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWindow || undefined,
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload-settings.js')
    }
  })
  settingsWindow.setMenuBarVisibility(false)
  settingsWindow.once('ready-to-show', () => settingsWindow.show())
  settingsWindow.on('closed', () => {
    settingsWindow = null
  })
  await settingsWindow.loadFile('settings.html')
}

// ---- 设置窗口 IPC ----
ipcMain.handle('settings:get', () => {
  const cfg = settings.load()
  return { upstream: cfg.upstream, ignoreSelfSigned: cfg.ignoreSelfSigned, isDev: IS_DEV }
})

ipcMain.handle('settings:save', async (_e, patch) => {
  try {
    if (typeof patch?.upstream === 'string') {
      patch.upstream = normalizeUpstream(patch.upstream) // 非法地址会抛中文错误
    }
    if (typeof patch?.ignoreSelfSigned !== 'undefined') {
      patch.ignoreSelfSigned = patch.ignoreSelfSigned === true
    }
    const saved = settings.save(patch)

    if (!IS_DEV) {
      // 用新上游重建网关并让主窗口重载，地址立即生效
      await startGateway()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(gateway.url)
    }
    return { ok: true, upstream: saved.upstream, ignoreSelfSigned: saved.ignoreSelfSigned }
  } catch (err) {
    return { ok: false, message: err.message }
  }
})

// ---- 启动 ----
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    settings = new SettingsStore(path.join(app.getPath('userData'), 'config.json'))

    try {
      buildMenu()
      if (!IS_DEV) await startGateway()
      createMainWindow()
    } catch (err) {
      dialog.showErrorBox('启动失败', err.message)
      app.quit()
      return
    }

    app.on('activate', () => {
      // macOS 惯例：点 dock 再开窗口；本项目目前只出 Windows，保底处理
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('before-quit', async (e) => {
    if (!gateway) return
    e.preventDefault()
    const g = gateway
    gateway = null
    await g.close()
    app.quit()
  })
}
