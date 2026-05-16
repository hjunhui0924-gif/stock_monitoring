const { normalizeSymbol, isSupportedStockSymbol, toProviderSymbol } = require('./symbolResolver');

class HistoryService {
  constructor({ marketData, database }) {
    this.marketData = marketData;
    this.database = database;
    this.lastFetchStartedAt = 0;
    this.fetchIntervalMs = 10000;
  }

  async waitForRateLimitWindow() {
    const now = Date.now();
    const waitMs = this.lastFetchStartedAt + this.fetchIntervalMs - now;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    this.lastFetchStartedAt = Date.now();
  }

  async ensureHistory(stockCode, { minBars = 30, force = false } = {}) {
    const normalizedStockCode = normalizeSymbol(stockCode);
    let rows = await this.database.getDailyQuotes(normalizedStockCode, 240);
    const latestRow = rows.at(-1) || null;
    const stale = !latestRow || latestRow.trade_date !== new Date().toISOString().slice(0, 10);

    if (!force && rows.length >= minBars && !stale) {
      return {
        rows,
        meta: {
          source: rows.length ? 'local-cache' : 'empty',
          stale: false,
          barsCount: rows.length,
          lastBackfillAt: latestRow?.updated_at || null
        }
      };
    }

    if (!isSupportedStockSymbol(normalizedStockCode)) {
      return {
        rows,
        meta: {
          source: rows.length ? 'local-cache' : 'empty',
          stale,
          barsCount: rows.length,
          lastBackfillAt: latestRow?.updated_at || null,
          error: 'Unsupported or invalid stock code format for AllTick history lookup.'
        }
      };
    }

    const providerSymbol = toProviderSymbol(normalizedStockCode);
    let fetchedRows = [];
    let fetchError = null;
    try {
      await this.waitForRateLimitWindow();
      fetchedRows = await this.marketData.fetchHistory(providerSymbol, { limit: Math.max(minBars, 120) });
    } catch (error) {
      fetchError = error;
    }

    if (fetchedRows.length) {
      await this.database.upsertDailyQuotes(fetchedRows.map((row) => ({
        ...row,
        stock_code: normalizedStockCode,
        source: 'alltick',
        quality: 'verified'
      })));
      rows = await this.database.getDailyQuotes(normalizedStockCode, 240);
    }

    const refreshedLatestRow = rows.at(-1) || null;
    return {
      rows,
      meta: {
        source: fetchedRows.length ? 'alltick-backfill' : rows.length ? 'local-cache' : 'empty',
        stale: !refreshedLatestRow || refreshedLatestRow.trade_date !== new Date().toISOString().slice(0, 10),
        barsCount: rows.length,
        lastBackfillAt: refreshedLatestRow?.updated_at || null,
        error: fetchError ? fetchError.message : null
      }
    };
  }
}

module.exports = {
  HistoryService
};