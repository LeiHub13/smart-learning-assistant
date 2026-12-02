'use strict'

// 仅给设置窗口用：暴露读取/保存配置两个 IPC 方法，不暴露任何 Node 能力
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('zhixueSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (patch) => ipcRenderer.invoke('settings:save', patch)
})
