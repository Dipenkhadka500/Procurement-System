const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('dipenDesktop', {
  isDesktop: true,
  platform: process.platform,
  appName: 'DIPEN SYSTEM',
});
