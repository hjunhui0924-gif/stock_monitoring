const { app, BrowserWindow, ipcMain, Notification } = require('electron');
const path = require('path');

const { loadConfig } = require('./config');
const { DatabaseService } = require('./database');
const { MarketDataService } = require('./marketData');
const { AlertService } = require('./alerts');
const { PythonAnalysisService } = require('./agent');

const config = loadConfig();
const database = new DatabaseService({
  dbPath: path.join(__dirname, 'stock-monitor.db')
});
const marketData = new MarketDataService(config);
const alertService = new AlertService();

let mainWindow = null;
let marketStarted = false;
let lastMarketStatusKey = null;

const logHistory = [];
const MAX_LOG_HISTORY = 80;

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function serializeLogDetail(detail) {
  if (!detail) {
    return undefined;
  }

  if (detail instanceof Error) {
    return {
      message: detail.message,
      stack: detail.stack
    };
  }

  if (typeof detail === 'object') {
    try {
      return JSON.parse(JSON.stringify(detail));
    } catch {
      return {
        message: String(detail)
      };
    }
  }

  return {
    message: String(detail)
  };
}

function createLogger() {
  return (level, message, detail) => {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      level,
      message,
      detail: serializeLogDetail(detail),
      timestamp: Date.now()
    };

    logHistory.unshift(entry);
    if (logHistory.length > MAX_LOG_HISTORY) {
      logHistory.length = MAX_LOG_HISTORY;
    }

    const prefix = `[${new Date(entry.timestamp).toLocaleTimeString()}] [${level.toUpperCase()}] ${message}`;
    if (level === 'error') {
      console.error(prefix, detail || '');
    } else {
      console.log(prefix, detail || '');
    }

    sendToRenderer('app-log', entry);
  };
}

const log = createLogger();
const aiService = new PythonAnalysisService({ config, log });

process.on('uncaughtException', (error) => {
  log('error', 'Uncaught exception in main process.', error);
});

process.on('unhandledRejection', (reason) => {
  log('error', 'Unhandled promise rejection in main process.', reason);
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1280,
    minHeight: 820,
    backgroundColor: '#0b1220',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  log('info', 'Main window created.');
}

function normalizeWatchlistItem(item, quote) {
  const currentPrice = quote?.price ?? null;
  const performance = item.added_price && currentPrice
    ? ((currentPrice - item.added_price) / item.added_price) * 100
    : null;

  return {
    ...item,
    current_price: currentPrice,
    performance_percent: performance,
    quote: quote || null
  };
}

async function enrichQuoteWithPreviousClose(quote) {
  if (!quote || (quote.prev_close && quote.prev_close > 0)) {
    return quote;
  }

  const prevClose = await database.getPreviousClose(quote.stock_code);
  if (!prevClose || !Number.isFinite(prevClose) || prevClose <= 0) {
    return quote;
  }

  const change = quote.price - prevClose;
  const changePercent = prevClose ? (change / prevClose) * 100 : 0;
  return {
    ...quote,
    prev_close: prevClose,
    change,
    change_percent: changePercent
  };
}

async function getWatchlistWithQuotes() {
  const watchlist = await database.getWatchlist();
  return watchlist.map((item) => normalizeWatchlistItem(item, marketData.getLatestQuote(item.stock_code)));
}

async function startMarketDataIfNeeded() {
  if (marketStarted) {
    return;
  }

  marketData.onStatus((status) => {
    const key = `${status?.state || ''}:${status?.message || ''}`;
    if (key !== lastMarketStatusKey) {
      lastMarketStatusKey = key;
      log(status?.state === 'offline' ? 'error' : 'info', 'Market connection status updated.', status);
    }
    sendToRenderer('market-status', status);
  });

  marketData.onQuote(async (quote) => {
    try {
      const enrichedQuote = await enrichQuoteWithPreviousClose(quote);
      await database.upsertDailyQuote(enrichedQuote);
      const watchlistItem = await database.getWatchlistItem(enrichedQuote.stock_code);
      if (watchlistItem) {
        alertService.evaluate(watchlistItem, enrichedQuote, ({ title, body }) => {
          if (Notification.isSupported()) {
            new Notification({ title, body }).show();
          }
          log('info', 'Price alert triggered.', {
            stockCode: enrichedQuote.stock_code,
            title,
            body
          });
        });
      }

      sendToRenderer('quote-update', enrichedQuote);
    } catch (error) {
      log('error', 'Market data processing failed.', error);
      sendToRenderer('market-status', {
        state: 'offline',
        message: `Market data processing failed: ${error.message}`
      });
    }
  });

  marketData.onOrderBook((orderBook) => {
    sendToRenderer('orderbook-update', orderBook);
  });

  await marketData.start();
  marketStarted = true;
  log('info', 'Market data service started.');

  const watchlist = await database.getWatchlist();
  if (watchlist.length) {
    await marketData.subscribe(watchlist.map((item) => item.stock_code));
    log('info', 'Watchlist subscriptions restored.', { count: watchlist.length });
  } else {
    log('info', 'No watchlist subscriptions to restore.');
  }
}

function registerIpcHandlers() {
  ipcMain.handle('app:get-config', async () => ({
    market: config.market,
    llm: config.llmSummary,
    warnings: config.warnings
  }));

  ipcMain.handle('app:get-logs', async () => logHistory);

  ipcMain.handle('watchlist:list', async () => getWatchlistWithQuotes());

  ipcMain.handle('watchlist:add', async (_event, payload) => {
    const stockCode = String(payload.stockCode || '').trim().toUpperCase();
    const stockName = String(payload.stockName || stockCode).trim();
    if (!stockCode) {
      throw new Error('Please enter a stock code.');
    }

    let snapshot = marketData.getLatestQuote(stockCode);
    if (!snapshot) {
      snapshot = await marketData.fetchSnapshot(stockCode, stockName);
    }

    await database.addWatchlistItem({
      stockCode,
      stockName,
      addedPrice: snapshot?.price || 0
    });

    await marketData.subscribe([stockCode]);
    log('info', 'Stock added to watchlist.', { stockCode, stockName });

    return getWatchlistWithQuotes();
  });

  ipcMain.handle('watchlist:remove', async (_event, stockCode) => {
    const normalizedStockCode = String(stockCode || '').trim().toUpperCase();
    await database.removeWatchlistItem(normalizedStockCode);
    await marketData.unsubscribe([normalizedStockCode]);
    alertService.clear(normalizedStockCode);
    log('info', 'Stock removed from watchlist.', { stockCode: normalizedStockCode });
    return getWatchlistWithQuotes();
  });

  ipcMain.handle('stock:history', async (_event, stockCode) => database.getDailyQuotes(stockCode));

  ipcMain.handle('stock:details', async (_event, stockCode) => ({
    watchlistItem: await database.getWatchlistItem(stockCode),
    quote: marketData.getLatestQuote(stockCode),
    orderBook: marketData.getLatestOrderBook(stockCode),
    advice: await database.getLatestAdvice(stockCode)
  }));

  ipcMain.handle('alert:save', async (_event, payload) => {
    await database.updateAlerts(payload.stockCode, {
      upperAlert: payload.upperAlert,
      lowerAlert: payload.lowerAlert,
      alertEnabled: payload.alertEnabled
    });

    log('info', 'Alert settings saved.', {
      stockCode: payload.stockCode,
      alertEnabled: payload.alertEnabled,
      upperAlert: payload.upperAlert,
      lowerAlert: payload.lowerAlert
    });

    return database.getWatchlistItem(payload.stockCode);
  });

  ipcMain.handle('analysis:run', async (_event, payload) => {
    const stockCode = String(payload.stockCode || '').trim().toUpperCase();
    if (!stockCode) {
      throw new Error('No stock code provided.');
    }

    const watchlistItem = await database.getWatchlistItem(stockCode);
    if (!watchlistItem) {
      throw new Error('The stock is not in the watchlist.');
    }

    const requestId = `${stockCode}-${Date.now()}`;
    const quote = await enrichQuoteWithPreviousClose(
      marketData.getLatestQuote(stockCode) || await marketData.fetchSnapshot(stockCode, watchlistItem.stock_name)
    );
    const history = await database.getDailyQuotes(stockCode, 240);

    log('info', 'Analysis request received.', {
      stockCode,
      requestId,
      historyCount: history.length
    });

    aiService.runAnalysis({
      requestId,
      stockCode,
      stockName: watchlistItem.stock_name,
      quote,
      history,
      watchlistItem,
      onChunk: (chunk) => {
        log('info', 'Analysis stream chunk received.', {
          stockCode,
          requestId,
          chunkLength: chunk.length
        });
        sendToRenderer('analysis-chunk', { requestId, stockCode, chunk });
      },
      onComplete: async (result) => {
        log('info', 'Analysis completed, preparing database write.', {
          stockCode,
          requestId,
          modelName: result.modelName
        });

        await database.saveAdvice({
          stockCode,
          adviceContent: result.content,
          modelName: result.modelName
        });

        log('info', 'Analysis result written to database.', {
          stockCode,
          requestId,
          modelName: result.modelName
        });
        sendToRenderer('analysis-complete', { requestId, stockCode, result });
      },
      onError: (error) => {
        log('error', 'Analysis failed.', {
          stockCode,
          requestId,
          message: error.message || 'Analysis failed.'
        });
        sendToRenderer('analysis-error', {
          requestId,
          stockCode,
          message: error.message || 'Analysis failed.'
        });
      }
    });

    return { requestId };
  });

  log('info', 'IPC handlers registered.');
}

app.whenReady().then(async () => {
  log('info', 'App started, beginning initialization.');
  await database.initialize();
  log('info', 'Database initialization completed.');

  createWindow();
  registerIpcHandlers();
  await startMarketDataIfNeeded();
  log('info', 'App initialization completed.');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((error) => {
  log('error', 'App initialization failed.', error);
  throw error;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    log('info', 'All windows closed, app will exit.');
    app.quit();
  }
});

app.on('before-quit', async () => {
  log('info', 'App is preparing to quit and release resources.');
  try {
    await aiService.stop();
    await marketData.stop();
    await database.close();
    log('info', 'App resources released successfully.');
  } catch (error) {
    log('error', 'Failed to release app resources during shutdown.', error);
  }
});
