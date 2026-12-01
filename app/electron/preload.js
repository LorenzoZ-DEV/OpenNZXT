const { contextBridge, ipcRenderer } = require('electron')

const call = async (...args) => {
  const reply = await ipcRenderer.invoke(...args)
  if (!reply.ok) throw new Error(reply.error)
  return reply.data
}

contextBridge.exposeInMainWorld('nzxt', {
  status: () => call('status'),
  set: (channel, duty) => call('set', channel, duty),
  cpu: () => call('cpu'),
  auto: (enabled, profile) => call('auto', enabled, profile),
  lcd: (mode, value) => call('lcd', mode, value),
  pickLcdFile: (kind) => call('pick-lcd-file', kind),
  lcdHistory: () => call('lcd-history'),
})
