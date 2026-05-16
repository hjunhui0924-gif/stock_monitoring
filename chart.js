const { createChart, CandlestickSeries, HistogramSeries } = window.LightweightCharts;

export class StockChart {
  constructor(container) {
    this.container = container;
    this.chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { color: '#0f1c2e' },
        textColor: '#cbd5e1'
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.08)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.08)' }
      },
      crosshair: {
        mode: 0
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.18)'
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.18)',
        timeVisible: true
      }
    });

    this.candleSeries = this.chart.addSeries(CandlestickSeries, {
      upColor: '#ef4444',
      downColor: '#22c55e',
      borderVisible: false,
      wickUpColor: '#ef4444',
      wickDownColor: '#22c55e'
    });

    this.volumeSeries = this.chart.addSeries(HistogramSeries, {
      priceFormat: {
        type: 'volume'
      },
      priceScaleId: 'volume'
    });

    this.chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top: 0.72,
        bottom: 0
      }
    });
  }

  setData(rows) {
    const candleData = rows.map((row) => ({
      time: row.trade_date,
      open: Number(row.open || row.close || 0),
      high: Number(row.high || row.close || 0),
      low: Number(row.low || row.close || 0),
      close: Number(row.close || 0)
    }));

    const volumeData = rows.map((row) => ({
      time: row.trade_date,
      value: Number(row.volume || 0),
      color: Number(row.close || 0) >= Number(row.open || row.close || 0)
        ? 'rgba(239, 68, 68, 0.65)'
        : 'rgba(34, 197, 94, 0.65)'
    }));

    this.candleSeries.setData(candleData);
    this.volumeSeries.setData(volumeData);
    this.chart.timeScale().fitContent();
  }
}
