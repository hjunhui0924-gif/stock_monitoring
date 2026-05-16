const { AllTickProvider } = require('./providers/alltick');
const { normalizeSymbol, toProviderSymbol } = require('./symbolResolver');

class MarketDataService {
  constructor(config) {
    this.config = config;
    this.provider = new AllTickProvider(config.market);
    this.latestQuotes = new Map();
    this.symbolAliases = new Map();
    this.quoteListeners = [];
    this.orderBookListeners = [];
    this.statusListeners = [];
    this.latestOrderBooks = new Map();
    this.subscribedSymbols = new Set();

    this.provider.onStatus((payload) => {
      this.statusListeners.forEach((listener) => listener(payload));
    });

    this.provider.onQuote((quote) => {
      const normalizedQuote = this.normalizeQuoteSymbol(quote);
      this.latestQuotes.set(normalizedQuote.stock_code, normalizedQuote);
      this.quoteListeners.forEach((listener) => listener(normalizedQuote));
    });

    this.provider.onOrderBook((orderBook) => {
      const normalizedOrderBook = this.normalizeOrderBookSymbol(orderBook);
      this.latestOrderBooks.set(normalizedOrderBook.stock_code, normalizedOrderBook);
      this.orderBookListeners.forEach((listener) => listener(normalizedOrderBook));
    });
  }

  onQuote(listener) {
    this.quoteListeners.push(listener);
  }

  onStatus(listener) {
    this.statusListeners.push(listener);
  }

  onOrderBook(listener) {
    this.orderBookListeners.push(listener);
  }

  async start() {
    await this.provider.connect();
  }

  async stop() {
    await this.provider.close();
  }

  rememberAlias(originalSymbol, providerSymbol) {
    const normalizedOriginal = normalizeSymbol(originalSymbol);
    const normalizedProvider = normalizeSymbol(providerSymbol);
    if (normalizedOriginal && normalizedProvider) {
      this.symbolAliases.set(normalizedProvider, normalizedOriginal);
    }
  }

  normalizeQuoteSymbol(quote) {
    const normalizedProviderCode = normalizeSymbol(quote?.stock_code);
    const stockCode = this.symbolAliases.get(normalizedProviderCode) || normalizedProviderCode;
    return {
      ...quote,
      stock_code: stockCode
    };
  }

  normalizeOrderBookSymbol(orderBook) {
    const normalizedProviderCode = normalizeSymbol(orderBook?.stock_code);
    const stockCode = this.symbolAliases.get(normalizedProviderCode) || normalizedProviderCode;
    return {
      ...orderBook,
      stock_code: stockCode
    };
  }

  getLatestQuote(stockCode) {
    return this.latestQuotes.get(normalizeSymbol(stockCode)) || null;
  }

  getLatestOrderBook(stockCode) {
    return this.latestOrderBooks.get(normalizeSymbol(stockCode)) || null;
  }

  async subscribe(symbols) {
    symbols.forEach((symbol) => {
      const canonical = normalizeSymbol(symbol);
      const providerSymbol = toProviderSymbol(canonical);
      if (!canonical || !providerSymbol) {
        return;
      }
      this.subscribedSymbols.add(canonical);
      this.rememberAlias(canonical, providerSymbol);
    });
    const allSymbols = [...this.subscribedSymbols].map((symbol) => toProviderSymbol(symbol));
    await this.provider.subscribe(allSymbols);
    await this.provider.subscribeOrderBook(allSymbols);
  }

  async unsubscribe(symbols) {
    const removed = symbols.map((symbol) => normalizeSymbol(symbol));
    removed.forEach((symbol) => this.subscribedSymbols.delete(symbol));
    removed.forEach((symbol) => {
      this.latestQuotes.delete(symbol);
      this.latestOrderBooks.delete(symbol);
    });

    const allSymbols = [...this.subscribedSymbols].map((symbol) => toProviderSymbol(symbol));
    if (allSymbols.length) {
      await this.provider.subscribe(allSymbols);
      await this.provider.subscribeOrderBook(allSymbols);
      return;
    }

    await this.provider.unsubscribe(removed.map((symbol) => toProviderSymbol(symbol)));
    await this.provider.unsubscribeOrderBook();
  }

  async fetchSnapshot(stockCode, stockName) {
    const normalized = normalizeSymbol(stockCode);
    const existing = this.getLatestQuote(normalized);
    if (existing) {
      return existing;
    }

    const fallback = {
      stock_code: normalized,
      stock_name: stockName || normalized,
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

    const providerSymbol = toProviderSymbol(normalized);
    if (!providerSymbol) {
      return fallback;
    }

    try {
      this.rememberAlias(normalized, providerSymbol);
      const fetchedQuote = await this.provider.fetchQuote(providerSymbol, stockName);
      if (fetchedQuote) {
        const normalizedQuote = this.normalizeQuoteSymbol(fetchedQuote);
        this.latestQuotes.set(normalizedQuote.stock_code, normalizedQuote);
        return normalizedQuote;
      }
    } catch (error) {
      return {
        ...fallback,
        source: 'alltick-http',
        error: error.message
      };
    }

    return fallback;
  }

  async fetchHistory(stockCode, options = {}) {
    const providerSymbol = toProviderSymbol(stockCode);
    return this.provider.fetchKlines(providerSymbol, options);
  }
}

module.exports = {
  MarketDataService
};
