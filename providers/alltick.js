const WebSocket = require('ws');
const { fromProviderSymbol } = require('../symbolResolver');

function pickFirstFinite(...values) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      return numeric;
    }
  }
  return null;
}

function describeHttpError(status) {
  if (status === 429) {
    return 'AllTick rate limit reached. Please wait and retry.';
  }

  if (status === 604) {
    return 'AllTick does not currently return this A-share product for the configured account or endpoint.';
  }

  return `AllTick request failed: HTTP ${status}`;
}

function describeWebSocketError(message) {
  if (String(message || '').includes('429')) {
    return 'AllTick WebSocket rate limit reached. Real-time quotes are temporarily unavailable.';
  }

  return `AllTick connection error: ${message}`;
}

function firstArrayValue(...values) {
  for (const value of values) {
    if (Array.isArray(value) && value.length) {
      return value[0];
    }
  }
  return null;
}

class AllTickProvider {
  constructor(config) {
    this.config = config;
    this.ws = null;
    this.connected = false;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.subscriptions = new Set();
    this.statusListeners = [];
    this.quoteListeners = [];
    this.orderBookListeners = [];
    this.seqId = 1;
    this.shouldReconnect = true;
  }

  onStatus(listener) {
    this.statusListeners.push(listener);
  }

  onQuote(listener) {
    this.quoteListeners.push(listener);
  }

  onOrderBook(listener) {
    this.orderBookListeners.push(listener);
  }

  emitStatus(payload) {
    this.statusListeners.forEach((listener) => listener(payload));
  }

  emitQuote(payload) {
    this.quoteListeners.forEach((listener) => listener(payload));
  }

  emitOrderBook(payload) {
    this.orderBookListeners.forEach((listener) => listener(payload));
  }

  buildUrl() {
    const url = new URL(this.config.wsUrl);
    if (this.config.token) {
      url.searchParams.set('token', this.config.token);
    }
    return url.toString();
  }

  nextSeqId() {
    const current = this.seqId;
    this.seqId += 1;
    return current;
  }

  nextTrace(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  normalizeTimestamp(value) {
    const numeric = Number(value || Date.now());
    if (!Number.isFinite(numeric)) {
      return Date.now();
    }
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }

  async connect() {
    if (!this.config.enabled) {
      this.emitStatus({ state: 'disabled', message: 'AllTick token is not configured. Real-time market data is running in degraded mode.' });
      return;
    }

    this.shouldReconnect = true;

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.emitStatus({ state: 'connecting', message: 'Connecting to AllTick WebSocket...' });

    await new Promise((resolve) => {
      let settled = false;
      const settle = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      this.ws = new WebSocket(this.buildUrl());

      this.ws.on('open', () => {
        this.connected = true;
        this.shouldReconnect = true;
        this.emitStatus({ state: 'online', message: 'AllTick connected.' });
        this.startHeartbeat();
        this.resubscribeAll();
        settle();
      });

      this.ws.on('message', (buffer) => {
        this.handleMessage(buffer);
      });

      this.ws.on('close', () => {
        this.connected = false;
        this.stopHeartbeat();
        if (this.shouldReconnect) {
          this.emitStatus({ state: 'offline', message: 'AllTick connection closed. Reconnecting...' });
          this.scheduleReconnect();
        } else {
          this.emitStatus({ state: 'offline', message: 'AllTick connection closed.' });
        }
        settle();
      });

      this.ws.on('error', (error) => {
        this.emitStatus({ state: 'offline', message: describeWebSocketError(error.message) });
        settle();
      });
    });
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect().catch(() => {});
    }, this.config.reconnectIntervalMs);
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          cmd_id: 22000,
          seq_id: this.nextSeqId(),
          trace: this.nextTrace('ping'),
          data: {}
        }));
      }
    }, this.config.heartbeatIntervalMs);
  }

  stopHeartbeat() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  handleMessage(buffer) {
    let payload;
    try {
      payload = JSON.parse(buffer.toString());
    } catch {
      return;
    }

    const normalizedQuote = this.normalizeQuote(payload);
    if (normalizedQuote) {
      this.emitQuote(normalizedQuote);
      return;
    }

    const normalizedOrderBook = this.normalizeOrderBook(payload);
    if (normalizedOrderBook) {
      this.emitOrderBook(normalizedOrderBook);
    }
  }

  normalizeQuote(payload) {
    const data = firstArrayValue(
      payload?.data?.tick_list,
      payload?.data?.trade_tick_list,
      payload?.tick_list,
      payload?.trade_tick_list
    ) || payload?.data || payload?.tick || payload?.quote || null;
    if (!data) {
      return null;
    }

    const stockCode = fromProviderSymbol(String(
      data.code || data.symbol || data.stock_code || data.ticker || ''
    ).toUpperCase());

    const timestamp = this.normalizeTimestamp(data.tick_time || data.timestamp || data.ts || Date.now());
    const lastPrice = pickFirstFinite(data.price, data.last, data.last_price, data.close, data.current_price);
    const open = pickFirstFinite(data.open, data.open_price);
    const high = pickFirstFinite(data.high, data.high_price);
    const low = pickFirstFinite(data.low, data.low_price);
    const prevClose = pickFirstFinite(data.prev_close, data.pre_close, data.yesterday_close);
    const volume = pickFirstFinite(data.volume, data.vol);
    const turnover = pickFirstFinite(data.turnover, data.amount);
    const tradeDirection = pickFirstFinite(data.trade_direction);
    const change = pickFirstFinite(data.change, data.change_value);
    const changePercent = pickFirstFinite(data.change_percent, data.change_ratio, data.change_rate);

    if (!stockCode || !Number.isFinite(lastPrice) || lastPrice <= 0) {
      return null;
    }

    const resolvedChange = change ?? (Number.isFinite(prevClose) && prevClose > 0 ? lastPrice - prevClose : null);
    const resolvedChangePercent = changePercent ?? (
      Number.isFinite(prevClose) && prevClose > 0
        ? ((lastPrice - prevClose) / prevClose) * 100
        : null
    );

    return {
      stock_code: stockCode,
      stock_name: data.name || stockCode,
      price: lastPrice,
      change: resolvedChange,
      change_percent: resolvedChangePercent,
      open,
      high,
      low,
      prev_close: prevClose,
      volume,
      turnover,
      trade_direction: tradeDirection,
      timestamp,
      trade_date: new Date(timestamp).toISOString().slice(0, 10),
      close: lastPrice,
      quality: 'live',
      source: 'alltick-live'
    };
  }

  async subscribe(symbols) {
    const valid = symbols.filter(Boolean).map((item) => String(item).toUpperCase());
    valid.forEach((item) => this.subscriptions.add(item));

    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.ws.send(JSON.stringify({
      cmd_id: 22004,
      seq_id: this.nextSeqId(),
      trace: this.nextTrace('subscribe'),
      data: {
        symbol_list: valid.map((code) => ({ code }))
      }
    }));
  }

  async subscribeOrderBook(symbols, depthLevel = 5) {
    const valid = symbols.filter(Boolean).map((item) => String(item).toUpperCase());
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.ws.send(JSON.stringify({
      cmd_id: 22002,
      seq_id: this.nextSeqId(),
      trace: this.nextTrace('orderbook-subscribe'),
      data: {
        symbol_list: valid.map((code) => ({ code, depth_level: depthLevel }))
      }
    }));
  }

  async unsubscribe(symbols) {
    const valid = symbols.filter(Boolean).map((item) => String(item).toUpperCase());
    valid.forEach((item) => this.subscriptions.delete(item));

    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.ws.send(JSON.stringify({
      cmd_id: 22006,
      seq_id: this.nextSeqId(),
      trace: this.nextTrace('unsubscribe'),
      data: {
        cancel_type: 2
      }
    }));
  }

  async unsubscribeOrderBook() {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.ws.send(JSON.stringify({
      cmd_id: 22006,
      seq_id: this.nextSeqId(),
      trace: this.nextTrace('orderbook-unsubscribe'),
      data: {
        cancel_type: 1
      }
    }));
  }

  resubscribeAll() {
    if (!this.subscriptions.size) {
      return;
    }

    const symbols = [...this.subscriptions];
    this.subscribe(symbols).catch(() => {});
    this.subscribeOrderBook(symbols).catch(() => {});
  }

  normalizeOrderBook(payload) {
    if (payload?.cmd_id !== 22999) {
      return null;
    }

    const data = payload?.data || null;
    if (!data || !data.code) {
      return null;
    }

    return {
      stock_code: fromProviderSymbol(String(data.code).toUpperCase()),
      timestamp: this.normalizeTimestamp(data.tick_time || data.timestamp || data.ts || Date.now()),
      bids: Array.isArray(data.bids)
        ? data.bids.map((item) => ({
          price: Number(item.price || 0),
          volume: Number(item.volume || 0)
        }))
        : [],
      asks: Array.isArray(data.asks)
        ? data.asks.map((item) => ({
          price: Number(item.price || 0),
          volume: Number(item.volume || 0)
        }))
        : []
    };
  }

  async fetchQuote(stockCode, stockName) {
    if (!this.config.enabled || !this.config.token) {
      return null;
    }

    const endpoint = new URL('https://quote.alltick.co/quote-stock-b-api/trade-tick');
    endpoint.searchParams.set('token', this.config.token);
    endpoint.searchParams.set('query', JSON.stringify({
      trace: this.nextTrace('trade-tick'),
      data: {
        code: String(stockCode || '').toUpperCase(),
        query_kline_num: 1,
        kline_timestamp_end: 0
      }
    }));

    const response = await fetch(endpoint);
    if (!response.ok) {
      throw new Error(describeHttpError(response.status));
    }

    const payload = await response.json();
    const normalized = this.normalizeQuote(payload);
    if (!normalized) {
      return {
        stock_code: fromProviderSymbol(String(stockCode || '').toUpperCase()),
        stock_name: stockName || fromProviderSymbol(String(stockCode || '').toUpperCase()),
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
        source: 'alltick-http'
      };
    }

    return {
      ...normalized,
      stock_name: normalized.stock_name || stockName || normalized.stock_code,
      source: 'alltick-http',
      quality: normalized.price != null ? 'live' : 'missing'
    };
  }

  async fetchKlines(stockCode, { limit = 120, klineType = 8 } = {}) {
    if (!this.config.enabled || !this.config.token) {
      return [];
    }

    const endpoint = new URL('https://quote.alltick.co/quote-stock-b-api/kline');
    endpoint.searchParams.set('token', this.config.token);
    endpoint.searchParams.set('query', JSON.stringify({
      trace: this.nextTrace('kline'),
      data: {
        code: String(stockCode || '').toUpperCase(),
        kline_type: klineType,
        kline_timestamp_end: 0,
        query_kline_num: Math.min(Math.max(Number(limit) || 120, 2), 500),
        adjust_type: 0
      }
    }));

    const response = await fetch(endpoint);
    if (!response.ok) {
      throw new Error(describeHttpError(response.status));
    }

    const payload = await response.json();
    const list = payload?.data?.kline_list;
    if (!Array.isArray(list)) {
      return [];
    }

    return list.map((row) => {
      const timestamp = this.normalizeTimestamp(row.timestamp);
      return {
        stock_code: String(stockCode || '').toUpperCase(),
        trade_date: new Date(timestamp).toISOString().slice(0, 10),
        open: pickFirstFinite(row.open_price),
        high: pickFirstFinite(row.high_price),
        low: pickFirstFinite(row.low_price),
        close: pickFirstFinite(row.close_price),
        volume: pickFirstFinite(row.volume),
        turnover: pickFirstFinite(row.turnover),
        timestamp,
        source: 'alltick-history',
        quality: 'verified'
      };
    }).filter((row) => row.trade_date && row.close != null);
  }

  async close() {
    this.shouldReconnect = false;
    this.stopHeartbeat();
    clearTimeout(this.reconnectTimer);

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

module.exports = {
  AllTickProvider
};
