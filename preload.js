const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  getLogs: () => ipcRenderer.invoke('app:get-logs'),
  getWatchlist: () => ipcRenderer.invoke('watchlist:list'),
  addStock: (payload) => ipcRenderer.invoke('watchlist:add', payload),
  removeStock: (stockCode) => ipcRenderer.invoke('watchlist:remove', stockCode),
  getStockHistory: (stockCode) => ipcRenderer.invoke('stock:history', stockCode),
  getStockDetails: (stockCode) => ipcRenderer.invoke('stock:details', stockCode),
  saveAlertSettings: (payload) => ipcRenderer.invoke('alert:save', payload),
  runAnalysis: (payload) => ipcRenderer.invoke('analysis:run', payload),
  onQuoteUpdate: (listener) => ipcRenderer.on('quote-update', (_event, payload) => listener(payload)),
  onOrderBookUpdate: (listener) => ipcRenderer.on('orderbook-update', (_event, payload) => listener(payload)),
  onMarketStatus: (listener) => ipcRenderer.on('market-status', (_event, payload) => listener(payload)),
  onAnalysisChunk: (listener) => ipcRenderer.on('analysis-chunk', (_event, payload) => listener(payload)),
  onAnalysisComplete: (listener) => ipcRenderer.on('analysis-complete', (_event, payload) => listener(payload)),
  onAnalysisError: (listener) => ipcRenderer.on('analysis-error', (_event, payload) => listener(payload)),
  onAppLog: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('app-log', wrapped);
    return () => ipcRenderer.removeListener('app-log', wrapped);
  }
});
