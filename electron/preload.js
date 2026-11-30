const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    isElectron: true,
    checkForUpdates: () => ipcRenderer.send('check-for-updates'),
    onUpdateStatus: (callback) => ipcRenderer.on('update-status', (event, data) => callback(data)),
    removeUpdateStatusListener: () => ipcRenderer.removeAllListeners('update-status'),
    notifyDatabaseModeChanged: (provider) => ipcRenderer.send('database-mode-changed', provider),
    onAutoReminderResult: (callback) => ipcRenderer.on('auto-reminder-result', (_event, data) => callback(data)),
    removeAutoReminderResultListener: () => ipcRenderer.removeAllListeners('auto-reminder-result')
});
