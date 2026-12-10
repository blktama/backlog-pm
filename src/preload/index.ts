// プリロード：画面側に公開するAPIの窓口（Backlogとの通信はメインプロセスが行い、APIキーは画面に渡さない）
import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/bridge'

const bridge: Bridge = {
  platform: process.platform,
  demo: process.argv.includes('--bpm-demo'),
  spaces: () => ipcRenderer.invoke('bpm:spaces'),
  addSpace: (url, key) => ipcRenderer.invoke('bpm:addSpace', url, key),
  removeSpace: origin => ipcRenderer.invoke('bpm:removeSpace', origin),
  api: (origin, method, path, query, form) => ipcRenderer.invoke('bpm:api', origin, method, path, query, form),
  saveFile: (name, kind, data) => ipcRenderer.invoke('bpm:saveFile', name, kind, data),
  render: (name, kind, html) => ipcRenderer.invoke('bpm:render', name, kind, html),
  openFile: path => ipcRenderer.invoke('bpm:openFile', path),
  showFile: path => ipcRenderer.invoke('bpm:showFile', path),
  fontData: urls => ipcRenderer.invoke('bpm:fontData', urls)
}

contextBridge.exposeInMainWorld('bpm', bridge)
