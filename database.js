const sqlite3 = require('sqlite3').verbose();

class DatabaseService {
  constructor({ dbPath }) {
    this.dbPath = dbPath;
    this.db = null;
  }

  async initialize() {
    this.db = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(this.dbPath, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(db);
      });
    });

    await this.exec(`
      CREATE TABLE IF NOT EXISTS watchlist (
        stock_code TEXT PRIMARY KEY,
        stock_name TEXT,
        added_date TEXT,
        added_price REAL,
        upper_alert REAL,
        lower_alert REAL,
        alert_enabled INTEGER DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS daily_quotes (
        stock_code TEXT,
        trade_date TEXT,
        open REAL,
        high REAL,
        low REAL,
        close REAL,
        volume INTEGER,
        turnover REAL,
        source TEXT,
        quality TEXT,
        updated_at TEXT,
        PRIMARY KEY (stock_code, trade_date)
      );

      CREATE TABLE IF NOT EXISTS ai_advice (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stock_code TEXT,
        advice_time TEXT,
        advice_content TEXT,
        model_name TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_daily_quotes_stock_date
      ON daily_quotes (stock_code, trade_date);

      CREATE INDEX IF NOT EXISTS idx_ai_advice_stock_time
      ON ai_advice (stock_code, advice_time);
    `);

    await this.exec('ALTER TABLE daily_quotes ADD COLUMN turnover REAL').catch(() => {});
    await this.exec('ALTER TABLE daily_quotes ADD COLUMN source TEXT').catch(() => {});
    await this.exec('ALTER TABLE daily_quotes ADD COLUMN quality TEXT').catch(() => {});
    await this.exec('ALTER TABLE daily_quotes ADD COLUMN updated_at TEXT').catch(() => {});
  }

  exec(sql) {
    return new Promise((resolve, reject) => {
      this.db.exec(sql, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  run(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.run(sql, params, function onRun(error) {
        if (error) {
          reject(error);
          return;
        }
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  }

  get(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.get(sql, params, (error, row) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(row || null);
      });
    });
  }

  all(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.all(sql, params, (error, rows) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(rows || []);
      });
    });
  }

  currentDate() {
    return new Date().toISOString().slice(0, 10);
  }

  currentDateTime() {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }

  async getWatchlist() {
    return this.all(`
      SELECT stock_code, stock_name, added_date, added_price, upper_alert, lower_alert, alert_enabled
      FROM watchlist
      ORDER BY added_date DESC, stock_code ASC
    `);
  }

  async getWatchlistItem(stockCode) {
    return this.get(`
      SELECT stock_code, stock_name, added_date, added_price, upper_alert, lower_alert, alert_enabled
      FROM watchlist
      WHERE stock_code = ?
    `, [stockCode]);
  }

  async addWatchlistItem({ stockCode, stockName, addedPrice }) {
    return this.run(`
      INSERT OR REPLACE INTO watchlist (
        stock_code,
        stock_name,
        added_date,
        added_price,
        upper_alert,
        lower_alert,
        alert_enabled
      ) VALUES (?, ?, ?, ?, COALESCE((SELECT upper_alert FROM watchlist WHERE stock_code = ?), NULL), COALESCE((SELECT lower_alert FROM watchlist WHERE stock_code = ?), NULL), COALESCE((SELECT alert_enabled FROM watchlist WHERE stock_code = ?), 1))
    `, [stockCode, stockName, this.currentDate(), addedPrice, stockCode, stockCode, stockCode]);
  }

  async removeWatchlistItem(stockCode) {
    await this.run('DELETE FROM watchlist WHERE stock_code = ?', [stockCode]);
  }

  async updateAlerts(stockCode, { upperAlert, lowerAlert, alertEnabled }) {
    await this.run(`
      UPDATE watchlist
      SET upper_alert = ?, lower_alert = ?, alert_enabled = ?
      WHERE stock_code = ?
    `, [upperAlert, lowerAlert, alertEnabled ? 1 : 0, stockCode]);
  }

  async getDailyQuotes(stockCode, limit = 240) {
    return this.all(`
      SELECT stock_code, trade_date, open, high, low, close, volume, turnover, source, quality, updated_at
      FROM daily_quotes
      WHERE stock_code = ?
      ORDER BY trade_date ASC
      LIMIT ?
    `, [stockCode, limit]);
  }

  async upsertDailyQuotes(quotes) {
    for (const quote of quotes || []) {
      await this.upsertDailyQuote(quote);
    }
  }

  async upsertDailyQuote(quote) {
    if (!quote || !quote.stock_code || !quote.trade_date) {
      return;
    }

    const quality = quote.quality || 'partial';
    const source = quote.source || 'unknown';
    if (quality === 'missing' || source === 'unavailable') {
      return;
    }

    await this.run(`
      INSERT INTO daily_quotes (stock_code, trade_date, open, high, low, close, volume, turnover, source, quality, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(stock_code, trade_date)
      DO UPDATE SET
        open = COALESCE(daily_quotes.open, excluded.open),
        high = CASE
          WHEN daily_quotes.high IS NULL THEN excluded.high
          WHEN excluded.high IS NULL THEN daily_quotes.high
          ELSE MAX(daily_quotes.high, excluded.high)
        END,
        low = CASE
          WHEN daily_quotes.low IS NULL THEN excluded.low
          WHEN excluded.low IS NULL THEN daily_quotes.low
          ELSE MIN(daily_quotes.low, excluded.low)
        END,
        close = COALESCE(excluded.close, daily_quotes.close),
        volume = COALESCE(excluded.volume, daily_quotes.volume),
        turnover = COALESCE(excluded.turnover, daily_quotes.turnover),
        source = COALESCE(excluded.source, daily_quotes.source),
        quality = COALESCE(excluded.quality, daily_quotes.quality),
        updated_at = excluded.updated_at
    `, [
      quote.stock_code,
      quote.trade_date,
      quote.open,
      quote.high,
      quote.low,
      quote.close,
      quote.volume,
      quote.turnover,
      source,
      quality,
      this.currentDateTime()
    ]);
  }

  async saveAdvice({ stockCode, adviceContent, modelName }) {
    return this.run(`
      INSERT INTO ai_advice (stock_code, advice_time, advice_content, model_name)
      VALUES (?, ?, ?, ?)
    `, [stockCode, this.currentDateTime(), adviceContent, modelName]);
  }

  async getLatestAdvice(stockCode) {
    return this.get(`
      SELECT id, stock_code, advice_time, advice_content, model_name
      FROM ai_advice
      WHERE stock_code = ?
      ORDER BY advice_time DESC, id DESC
      LIMIT 1
    `, [stockCode]);
  }

  async getPreviousClose(stockCode) {
    const row = await this.get(`
      SELECT close
      FROM daily_quotes
      WHERE stock_code = ?
      ORDER BY trade_date DESC
      LIMIT 1 OFFSET 1
    `, [stockCode]);

    return row ? Number(row.close) : null;
  }

  async close() {
    if (!this.db) {
      return;
    }

    await new Promise((resolve, reject) => {
      this.db.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}

module.exports = {
  DatabaseService
};
