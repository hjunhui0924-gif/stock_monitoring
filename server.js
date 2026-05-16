const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { exec } = require('child_process');

const { loadConfig } = require('./config');
const { DatabaseService } = require('./database');
const { MarketDataService } = require('./marketData');
const { AlertService } = require('./alerts');
const { PythonAnalysisService } = require('./agent');
const { HistoryService } = require('./historyService');
const { normalizeSymbol } = require('./symbolResolver');

const config = loadConfig();
const serverHost = process.env.WEB_HOST || '127.0.0.1';
const serverPort = Number(process.env.WEB_PORT || 8766);
const shouldOpenBrowser = process.env.WEB_OPEN_BROWSER !== '0';

const database = new DatabaseService({
  dbPath: path.join(__dirname, 'stock-monitor.db')
});
const marketData = new MarketDataService(config);
const alertService = new AlertService();
const historyService = new HistoryService({ marketData, database });

let marketStarted = false;
let lastMarketStatusKey = null;
let latestMarketStatus = null;
let initializationPromise = null;
let initializationError = null;
let servicesReady = false;
let isShuttingDown = false;

const sseClients = new Set();
const logHistory = [];
const MAX_LOG_HISTORY = 80;
const STOCK_NAME_OVERRIDES = {
  '000001.SH': '上证指数',
  '399001.SZ': '深证成指',
  '399006.SZ': '创业板指'
};

function broadcastEvent(channel, payload) {
  const message = `event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    client.write(message);
  }
}

function sendSseEvent(res, channel, payload) {
  res.write(`event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`);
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

    broadcastEvent('app-log', entry);
  };
}

const log = createLogger();
const aiService = new PythonAnalysisService({ config, log });

process.on('uncaughtException', (error) => {
  log('error', 'Uncaught exception in web server process.', error);
});

process.on('unhandledRejection', (reason) => {
  log('error', 'Unhandled promise rejection in web server process.', reason);
});

function createUnavailableQuote(stockCode, stockName) {
  const normalizedStockCode = normalizeSymbol(stockCode);
  return {
    stock_code: normalizedStockCode,
    stock_name: stockName || normalizedStockCode,
    price: null,
    change: null,
    change_percent: null,
    open: null,
    high: null,
    low: null,
    prev_close: null,
    volume: null,
    turnover: null,
    trade_direction: null,
    timestamp: Date.now(),
    trade_date: new Date().toISOString().slice(0, 10),
    close: null,
    quality: 'missing',
    source: 'unavailable'
  };
}

function decodePathSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function createCapabilities(isWatchlist) {
  return {
    canAddToWatchlist: !isWatchlist,
    canRemoveFromWatchlist: isWatchlist,
    canConfigureAlerts: isWatchlist,
    canRunAnalysis: isWatchlist,
    hasPersistentSubscription: isWatchlist
  };
}

async function buildStockView(stockCode, stockName) {
  const normalizedStockCode = normalizeSymbol(stockCode);
  const watchlistItem = await database.getWatchlistItem(normalizedStockCode);
  const effectiveName = watchlistItem?.stock_name || stockName || STOCK_NAME_OVERRIDES[normalizedStockCode] || normalizedStockCode;
  const quote = await enrichQuoteWithPreviousClose(
    marketData.getLatestQuote(normalizedStockCode)
      || await marketData.fetchSnapshot(normalizedStockCode, effectiveName)
      || createUnavailableQuote(normalizedStockCode, effectiveName)
  );

  return {
    stockCode: normalizedStockCode,
    stockName: effectiveName,
    selectedSource: watchlistItem ? 'watchlist' : 'transient',
    watchlistItem,
    quote,
    quoteError: quote?.error || null,
    orderBook: marketData.getLatestOrderBook(normalizedStockCode),
    advice: watchlistItem ? await database.getLatestAdvice(normalizedStockCode) : null,
    capabilities: createCapabilities(Boolean(watchlistItem))
  };
}

function normalizeWatchlistItem(item, quote) {
  const currentPrice = quote?.price ?? null;
  const performance = item.added_price && currentPrice
    ? ((currentPrice - item.added_price) / item.added_price) * 100
    : null;

  return {
    ...item,
    stock_code: normalizeSymbol(item.stock_code),
    current_price: currentPrice,
    performance_percent: performance,
    quote: quote || createUnavailableQuote(item.stock_code, item.stock_name)
  };
}

async function enrichQuoteWithPreviousClose(quote) {
  if (!quote || quote.price == null || !Number.isFinite(Number(quote.price)) || (quote.prev_close && quote.prev_close > 0)) {
    return quote;
  }

  const prevClose = await database.getPreviousClose(quote.stock_code);
  if (!prevClose || !Number.isFinite(prevClose) || prevClose <= 0) {
    return quote;
  }

  const change = Number(quote.price) - prevClose;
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

async function backfillWatchlistHistory(watchlist) {
  for (const item of watchlist) {
    try {
      await historyService.ensureHistory(item.stock_code, { minBars: 30 });
    } catch (error) {
      log('error', 'Watchlist history backfill failed.', {
        stockCode: item.stock_code,
        message: error.message
      });
    }
  }
}

async function startMarketDataIfNeeded() {
  if (marketStarted) {
    return;
  }

  marketData.onStatus((status) => {
    latestMarketStatus = status;
    const key = `${status?.state || ''}:${status?.message || ''}`;
    if (key !== lastMarketStatusKey) {
      lastMarketStatusKey = key;
      log(status?.state === 'offline' ? 'error' : 'info', 'Market connection status updated.', status);
    }
    broadcastEvent('market-status', status);
  });

  marketData.onQuote(async (quote) => {
    try {
      const enrichedQuote = await enrichQuoteWithPreviousClose(quote);
      await database.upsertDailyQuote(enrichedQuote);
      const watchlistItem = await database.getWatchlistItem(enrichedQuote.stock_code);
      if (watchlistItem) {
        alertService.evaluate(watchlistItem, enrichedQuote, ({ title, body }) => {
          log('info', 'Price alert triggered.', {
            stockCode: enrichedQuote.stock_code,
            title,
            body
          });
        });
      }

      broadcastEvent('quote-update', enrichedQuote);
    } catch (error) {
      log('error', 'Market data processing failed.', error);
      const status = {
        state: 'offline',
        message: `Market data processing failed: ${error.message}`
      };
      latestMarketStatus = status;
      broadcastEvent('market-status', status);
    }
  });

  marketData.onOrderBook((orderBook) => {
    broadcastEvent('orderbook-update', orderBook);
  });

  await marketData.start();
  marketStarted = true;
  log('info', 'Market data service started.');

  const watchlist = await database.getWatchlist();
  if (watchlist.length) {
    await marketData.subscribe(watchlist.map((item) => item.stock_code));
    await backfillWatchlistHistory(watchlist);
    log('info', 'Watchlist subscriptions restored.', { count: watchlist.length });
  } else {
    log('info', 'No watchlist subscriptions to restore.');
  }
}

function ensureInitializationStarted() {
  if (initializationPromise) {
    return initializationPromise;
  }

  initializationPromise = (async () => {
    log('info', 'Web server initialization started in background.');
    await database.initialize();
    log('info', 'Database initialization completed.');
    await startMarketDataIfNeeded();
    servicesReady = true;
    log('info', 'Web server initialization completed.');
  })().catch((error) => {
    initializationError = error;
    log('error', 'Web server initialization failed.', error);
    throw error;
  });

  initializationPromise.catch(() => {});
  return initializationPromise;
}

async function waitForInitialization() {
  await ensureInitializationStarted();
  if (initializationError) {
    throw initializationError;
  }
}

function getContentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (!chunks.length) {
    return {};
  }

  const text = Buffer.concat(chunks).toString('utf-8').trim();
  return text ? JSON.parse(text) : {};
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, error) {
  const statusCode = error.statusCode || 500;
  sendJson(res, statusCode, {
    message: error.message || 'Internal server error.'
  });
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(res, 404, { message: 'File not found.' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': getContentType(filePath),
      'Content-Length': content.length
    });
    res.end(content);
  });
}

function getStaticFilePath(pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return path.join(__dirname, 'index.html');
  }

  const directFiles = new Map([
    ['/styles.css', path.join(__dirname, 'styles.css')],
    ['/renderer.js', path.join(__dirname, 'renderer.js')],
    ['/chart.js', path.join(__dirname, 'chart.js')],
    ['/browser-api.js', path.join(__dirname, 'browser-api.js')]
  ]);

  if (directFiles.has(pathname)) {
    return directFiles.get(pathname);
  }

  if (pathname === '/node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js') {
    return path.join(__dirname, 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.standalone.production.js');
  }

  return null;
}

function replayCachedEvents(res) {
  for (const entry of [...logHistory].reverse()) {
    sendSseEvent(res, 'app-log', entry);
  }

  if (latestMarketStatus) {
    sendSseEvent(res, 'market-status', latestMarketStatus);
  }

  for (const quote of marketData.latestQuotes.values()) {
    sendSseEvent(res, 'quote-update', quote);
  }

  for (const orderBook of marketData.latestOrderBooks.values()) {
    sendSseEvent(res, 'orderbook-update', orderBook);
  }
}

function attachSseClient(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive'
  });
  res.write(': connected\n\n');
  replayCachedEvents(res);

  sseClients.add(res);
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
}

async function handleAddStock(payload) {
  const stockCode = normalizeSymbol(payload.stockCode);
  const stockName = String(payload.stockName || stockCode).trim();
  if (!stockCode) {
    const error = new Error('Please enter a stock code.');
    error.statusCode = 400;
    throw error;
  }

  const snapshot = await enrichQuoteWithPreviousClose(
    marketData.getLatestQuote(stockCode) || await marketData.fetchSnapshot(stockCode, stockName)
  );

  await database.addWatchlistItem({
    stockCode,
    stockName,
    addedPrice: snapshot?.price ?? null
  });

  await marketData.subscribe([stockCode]);
  historyService.ensureHistory(stockCode, { minBars: 60 }).catch((error) => {
    log('error', 'Initial history backfill failed after adding stock.', {
      stockCode,
      message: error.message
    });
  });
  log('info', 'Stock added to watchlist.', { stockCode, stockName });

  return getWatchlistWithQuotes();
}

async function handleRemoveStock(stockCode) {
  const normalizedStockCode = normalizeSymbol(stockCode);
  await database.removeWatchlistItem(normalizedStockCode);
  await marketData.unsubscribe([normalizedStockCode]);
  alertService.clear(normalizedStockCode);
  log('info', 'Stock removed from watchlist.', { stockCode: normalizedStockCode });
  return getWatchlistWithQuotes();
}

async function handleRunAnalysis(payload) {
  const stockCode = normalizeSymbol(payload.stockCode);
  if (!stockCode) {
    const error = new Error('No stock code provided.');
    error.statusCode = 400;
    throw error;
  }

  const watchlistItem = await database.getWatchlistItem(stockCode);
  if (!watchlistItem) {
    const error = new Error('The stock is not in the watchlist.');
    error.statusCode = 404;
    throw error;
  }

  const requestId = `${stockCode}-${Date.now()}`;
  const historyResult = await historyService.ensureHistory(stockCode, { minBars: 30 });
  const quote = await enrichQuoteWithPreviousClose(
    marketData.getLatestQuote(stockCode) || await marketData.fetchSnapshot(stockCode, watchlistItem.stock_name)
  );
  const history = historyResult.rows;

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
      broadcastEvent('analysis-chunk', { requestId, stockCode, chunk });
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
      broadcastEvent('analysis-complete', { requestId, stockCode, result });
    },
    onError: (error) => {
      log('error', 'Analysis failed.', {
        stockCode,
        requestId,
        message: error.message || 'Analysis failed.'
      });
      broadcastEvent('analysis-error', {
        requestId,
        stockCode,
        message: error.message || 'Analysis failed.'
      });
    }
  });

  return { requestId };
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host || `${serverHost}:${serverPort}`}`);
    const { pathname } = requestUrl;

    if (req.method === 'GET' && pathname === '/api/events') {
      attachSseClient(req, res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, {
        market: config.market,
        llm: config.llmSummary,
        warnings: config.warnings
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/logs') {
      sendJson(res, 200, logHistory);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        status: initializationError ? 'error' : servicesReady ? 'ready' : 'starting',
        marketStarted,
        latestMarketStatus,
        servicesReady,
        initializationError: initializationError ? initializationError.message : null,
        python: {
          host: config.python.host,
          port: config.python.port,
          autoStart: config.python.autoStart
        }
      });
      return;
    }

    if (req.method === 'GET') {
      const filePath = getStaticFilePath(pathname);
      if (filePath) {
        serveFile(res, filePath);
        return;
      }
    }

    await waitForInitialization();

    if (req.method === 'GET' && pathname === '/api/watchlist') {
      sendJson(res, 200, await getWatchlistWithQuotes());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/watchlist') {
      sendJson(res, 200, await handleAddStock(await readRequestBody(req)));
      return;
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/watchlist/')) {
      const stockCode = decodePathSegment(pathname.slice('/api/watchlist/'.length));
      sendJson(res, 200, await handleRemoveStock(stockCode));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/stocks/') && pathname.endsWith('/history')) {
      const stockCode = normalizeSymbol(decodePathSegment(pathname.slice('/api/stocks/'.length, -'/history'.length)));
      const force = requestUrl.searchParams.get('backfill') === 'force';
      sendJson(res, 200, await historyService.ensureHistory(stockCode, { minBars: 30, force }));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/stocks/') && pathname.endsWith('/view')) {
      const stockCode = normalizeSymbol(decodePathSegment(pathname.slice('/api/stocks/'.length, -'/view'.length)));
      sendJson(res, 200, await buildStockView(stockCode));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/stocks/') && pathname.endsWith('/details')) {
      const stockCode = normalizeSymbol(decodePathSegment(pathname.slice('/api/stocks/'.length, -'/details'.length)));
      sendJson(res, 200, await buildStockView(stockCode));
      return;
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/alerts/')) {
      const stockCode = decodePathSegment(pathname.slice('/api/alerts/'.length));
      const payload = await readRequestBody(req);
      await database.updateAlerts(stockCode, {
        upperAlert: payload.upperAlert,
        lowerAlert: payload.lowerAlert,
        alertEnabled: payload.alertEnabled
      });

      log('info', 'Alert settings saved.', {
        stockCode,
        alertEnabled: payload.alertEnabled,
        upperAlert: payload.upperAlert,
        lowerAlert: payload.lowerAlert
      });

      sendJson(res, 200, await database.getWatchlistItem(stockCode));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/analysis/run') {
      sendJson(res, 200, await handleRunAnalysis(await readRequestBody(req)));
      return;
    }

    sendJson(res, 404, { message: 'Not found.' });
  } catch (error) {
    log('error', 'HTTP request handling failed.', error);
    sendError(res, error);
  }
});

function openBrowser(targetUrl) {
  const escapedUrl = targetUrl.replace(/&/g, '^&');
  const command = process.platform === 'win32'
    ? `cmd /c start "" "${escapedUrl}"`
    : process.platform === 'darwin'
      ? `open "${targetUrl}"`
      : `xdg-open "${targetUrl}"`;

  exec(command, (error) => {
    if (error) {
      log('error', 'Failed to open browser automatically.', {
        url: targetUrl,
        message: error.message
      });
    }
  });
}

async function shutdown() {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  log('info', 'Web server is preparing to shut down and release resources.');

  for (const client of sseClients) {
    client.end();
  }
  sseClients.clear();

  await new Promise((resolve) => server.close(() => resolve()));

  try {
    await aiService.stop();
    await marketData.stop();
    await database.close();
    log('info', 'Web server resources released successfully.');
  } catch (error) {
    log('error', 'Failed to release web server resources during shutdown.', error);
  }
}

async function start() {
  log('info', 'Starting local web server.');

  await new Promise((resolve) => {
    server.listen(serverPort, serverHost, resolve);
  });

  const url = `http://${serverHost}:${serverPort}`;
  log('info', 'Local web server is listening.', { url });

  if (shouldOpenBrowser) {
    openBrowser(url);
  }

  ensureInitializationStarted();
}

process.on('SIGINT', async () => {
  await shutdown();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await shutdown();
  process.exit(0);
});

start().catch(async (error) => {
  log('error', 'Failed to start local web server.', error);
  await shutdown();
  process.exit(1);
});
