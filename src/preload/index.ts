// プリロード：画面側に公開するAPIの窓口（Backlogとの通信はメインプロセスが行い、APIキーは画面に渡さない）
import { contextBridge, ipcRenderer, webFrame } from 'electron'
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
  fontData: urls => ipcRenderer.invoke('bpm:fontData', urls),
  checkUpdate: () => ipcRenderer.invoke('bpm:checkUpdate'),
  prepareUpdate: () => ipcRenderer.invoke('bpm:prepareUpdate'),
  applyUpdate: () => ipcRenderer.invoke('bpm:applyUpdate'),
  onUpdateProgress: cb => {
    const h = (_e: unknown, p: number) => cb(p)
    ipcRenderer.on('bpm:updateProgress', h)
    return () => { ipcRenderer.removeListener('bpm:updateProgress', h) }
  },
  openUrl: url => ipcRenderer.invoke('bpm:openUrl', url),
  setZoom: f => webFrame.setZoomFactor(f),
  ai: {
    status: () => ipcRenderer.invoke('bpm:aiStatus'),
    signIn: consent => ipcRenderer.invoke('bpm:aiSignIn', consent === true),
    cancelSignIn: () => ipcRenderer.invoke('bpm:aiSignInCancel'),
    check: () => ipcRenderer.invoke('bpm:aiCheck'),
    signOut: () => ipcRenderer.invoke('bpm:aiSignOut'),
    setModel: slug => ipcRenderer.invoke('bpm:aiSetModel', slug),
    welcomed: () => ipcRenderer.invoke('bpm:aiWelcomed'),
    respond: req => ipcRenderer.invoke('bpm:aiRespond', req),
    cancel: id => ipcRenderer.invoke('bpm:aiCancel', id),
    openUsage: () => ipcRenderer.invoke('bpm:aiUsage'),
    onDelta: cb => {
      const h = (_e: unknown, id: string, s: string) => cb(id, s)
      ipcRenderer.on('bpm:aiDelta', h)
      return () => { ipcRenderer.removeListener('bpm:aiDelta', h) }
    }
  }
}

contextBridge.exposeInMainWorld('bpm', bridge)
