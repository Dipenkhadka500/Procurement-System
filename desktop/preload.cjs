const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dipenDesktop', {
  isDesktop: true,
  platform: process.platform,
  appName: 'Yantra',
  setTheme: (theme) => ipcRenderer.send('yantra:set-theme', theme === 'dark' ? 'dark' : 'light'),
});
