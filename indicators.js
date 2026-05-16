const { RSI, MACD, SMA } = require('technicalindicators');

function toCloseValues(rows) {
  return rows
    .map((row) => Number(row.close))
    .filter((value) => Number.isFinite(value) && value > 0);
}

function latest(array) {
  return array.length ? array[array.length - 1] : null;
}

function calculateIndicators(rows) {
  const closes = toCloseValues(rows);
  if (closes.length < 10) {
    return {
      ma5: null,
      ma20: null,
      rsi14: null,
      macd: null,
      signal: null,
      histogram: null,
      summary: '历史数据不足，技术指标可信度较低。'
    };
  }

  const ma5 = latest(SMA.calculate({ period: 5, values: closes }));
  const ma20 = closes.length >= 20 ? latest(SMA.calculate({ period: 20, values: closes })) : null;
  const rsi14 = closes.length >= 14 ? latest(RSI.calculate({ period: 14, values: closes })) : null;
  const macdResult = closes.length >= 35
    ? latest(MACD.calculate({
      values: closes,
      fastPeriod: 12,
      slowPeriod: 26,
      signalPeriod: 9,
      SimpleMAOscillator: false,
      SimpleMASignal: false
    }))
    : null;

  const latestClose = closes[closes.length - 1];
  const trendText = ma5 && ma20
    ? (ma5 >= ma20 ? '短期均线位于长期均线上方，趋势偏强。' : '短期均线位于长期均线下方，趋势偏弱。')
    : '均线样本不足，无法判断趋势。';
  const rsiText = rsi14 == null
    ? 'RSI 样本不足。'
    : rsi14 >= 70
      ? 'RSI 进入偏高区，需警惕短线过热。'
      : rsi14 <= 30
        ? 'RSI 进入偏低区，存在技术性反弹可能。'
        : 'RSI 处于中性区间。';
  const priceText = ma20
    ? (latestClose >= ma20 ? '当前价格位于 20 日均线上方。' : '当前价格位于 20 日均线下方。')
    : '20 日均线尚不可用。';

  return {
    ma5,
    ma20,
    rsi14,
    macd: macdResult?.MACD ?? null,
    signal: macdResult?.signal ?? null,
    histogram: macdResult?.histogram ?? null,
    summary: `${trendText} ${rsiText} ${priceText}`
  };
}

module.exports = {
  calculateIndicators
};
