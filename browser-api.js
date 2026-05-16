const eventNames = [
  'app-log',
  'market-status',
  'quote-update',
  'orderbook-update',
  'analysis-chunk',
  'analysis-complete',
  'analysis-error'
];

const eventSource = new EventSource('/api/events');
const listeners = new Map();
const latestPayloads = new Map();

function dispatchEvent(eventName, payload) {
  latestPayloads.set(eventName, payload);
  for (const listener of listeners.get(eventName) || []) {
    listener(payload);
  }
}

for (const eventName of eventNames) {
  listeners.set(eventName, new Set());
  eventSource.addEventListener(eventName, (event) => {
    let payload = null;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }

    dispatchEvent(eventName, payload);
  });
}

function addListener(eventName, listener) {
  if (!listeners.has(eventName)) {
    listeners.set(eventName, new Set());
  }

  const bucket = listeners.get(eventName);
  bucket.add(listener);

  if (latestPayloads.has(eventName)) {
    listener(latestPayloads.get(eventName));
  }

  return () => bucket.delete(listener);
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json'
    },
    ...options
  });

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json()
    : null;

  if (!response.ok) {
    throw new Error(payload?.message || `Request failed: HTTP ${response.status}`);
  }

  return payload;
}

window.api = {
  getConfig: () => request('/api/config'),
  getLogs: () => request('/api/logs'),
  getWatchlist: () => request('/api/watchlist'),
  addStock: (payload) => request('/api/watchlist', {
    method: 'POST',
    body: JSON.stringify(payload || {})
  }),
  removeStock: (stockCode) => request(`/api/watchlist/${encodeURIComponent(stockCode)}`, {
    method: 'DELETE'
  }),
  getStockHistory: (stockCode, options = {}) => {
    const params = new URLSearchParams();
    if (options.backfill === 'force') {
      params.set('backfill', 'force');
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/stocks/${encodeURIComponent(stockCode)}/history${suffix}`);
  },
  viewStock: (stockCode) => request(`/api/stocks/${encodeURIComponent(stockCode)}/view`),
  getStockDetails: (stockCode) => request(`/api/stocks/${encodeURIComponent(stockCode)}/details`),
  saveAlertSettings: (payload) => request(`/api/alerts/${encodeURIComponent(payload.stockCode)}`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  }),
  runAnalysis: (payload) => request('/api/analysis/run', {
    method: 'POST',
    body: JSON.stringify(payload || {})
  }),
  onQuoteUpdate: (listener) => addListener('quote-update', listener),
  onOrderBookUpdate: (listener) => addListener('orderbook-update', listener),
  onMarketStatus: (listener) => addListener('market-status', listener),
  onAnalysisChunk: (listener) => addListener('analysis-chunk', listener),
  onAnalysisComplete: (listener) => addListener('analysis-complete', listener),
  onAnalysisError: (listener) => addListener('analysis-error', listener),
  onAppLog: (listener) => addListener('app-log', listener)
};
