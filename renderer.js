import { StockChart } from './chart.js';

const DEFAULT_INDEX = {
  stock_code: '000001.SH',
  stock_name: '上证指数',
  source: 'default-index',
  selectedSource: 'default-index',
  isWatchlist: false
};

const state = {
  watchlist: [],
  selectedInstrument: DEFAULT_INDEX,
  latestQuotes: new Map(),
  config: null,
  activeAnalysisRequestId: null,
  pendingAnalysisStockCode: null,
  logs: [],
  selectedRefreshToken: 0
};

const elements = {
  watchlist: document.getElementById('watchlist'),
  searchStockForm: document.getElementById('searchStockForm'),
  stockCodeInput: document.getElementById('stockCodeInput'),
  stockNameInput: document.getElementById('stockNameInput'),
  addToWatchlistButton: document.getElementById('addToWatchlistButton'),
  selectionHint: document.getElementById('selectionHint'),
  selectedStockTitle: document.getElementById('selectedStockTitle'),
  selectedStockCode: document.getElementById('selectedStockCode'),
  currentPrice: document.getElementById('currentPrice'),
  changePercent: document.getElementById('changePercent'),
  currentVolume: document.getElementById('currentVolume'),
  performanceSinceAdded: document.getElementById('performanceSinceAdded'),
  alertForm: document.getElementById('alertForm'),
  upperAlertInput: document.getElementById('upperAlertInput'),
  lowerAlertInput: document.getElementById('lowerAlertInput'),
  alertEnabledInput: document.getElementById('alertEnabledInput'),
  analyzeButton: document.getElementById('analyzeButton'),
  analysisOutput: document.getElementById('analysisOutput'),
  analysisMeta: document.getElementById('analysisMeta'),
  orderBookMeta: document.getElementById('orderBookMeta'),
  bidsContainer: document.getElementById('bidsContainer'),
  asksContainer: document.getElementById('asksContainer'),
  marketStatusDot: document.getElementById('marketStatusDot'),
  marketStatusText: document.getElementById('marketStatusText'),
  llmStatusText: document.getElementById('llmStatusText'),
  chartContainer: document.getElementById('chartContainer'),
  chartEmptyState: document.getElementById('chartEmptyState'),
  chartPanel: document.querySelector('.chart-panel'),
  chartHint: document.getElementById('chartHint'),
  logList: document.getElementById('logList')
};

const chart = new StockChart(elements.chartContainer);

function formatOrderBookLevel(level) {
  if (!level) {
    return '--';
  }
  return `${formatPrice(level.price)} · ${formatVolume(level.volume)}`;
}

function formatLogTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString();
}

function renderLogs() {
  if (!elements.logList) {
    return;
  }

  if (!state.logs.length) {
    elements.logList.innerHTML = '<div class="log-empty">暂无日志</div>';
    return;
  }

  elements.logList.innerHTML = state.logs.map((entry) => {
    const detailText = entry.detail?.stack || entry.detail?.output || entry.detail?.message || '';
    const detail = detailText ? `<div class="log-detail">${escapeHtml(detailText)}</div>` : '';
    return `
      <div class="log-item log-${entry.level}">
        <div class="log-meta">
          <span class="log-level">${String(entry.level || 'info').toUpperCase()}</span>
          <span class="log-time">${formatLogTime(entry.timestamp)}</span>
        </div>
        <div class="log-message">${escapeHtml(entry.message || '')}</div>
        ${detail}
      </div>
    `;
  }).join('');
}

function pushLog(entry) {
  state.logs = [entry, ...state.logs.filter((item) => item.id !== entry.id)].slice(0, 50);
  renderLogs();
}

function renderOrderBook(orderBook) {
  if (!orderBook) {
    elements.orderBookMeta.textContent = '等待盘口数据';
    elements.bidsContainer.innerHTML = '<div class="empty-state">暂无买盘数据</div>';
    elements.asksContainer.innerHTML = '<div class="empty-state">暂无卖盘数据</div>';
    return;
  }

  elements.orderBookMeta.textContent = `${orderBook.stock_code} · ${new Date(orderBook.timestamp).toLocaleTimeString()}`;
  elements.bidsContainer.innerHTML = (orderBook.bids || []).length
    ? orderBook.bids.map((level, index) => `<div class="orderbook-row"><span>买${index + 1}</span><span>${formatOrderBookLevel(level)}</span></div>`).join('')
    : '<div class="empty-state">暂无买盘数据</div>';
  elements.asksContainer.innerHTML = (orderBook.asks || []).length
    ? orderBook.asks.map((level, index) => `<div class="orderbook-row"><span>卖${index + 1}</span><span>${formatOrderBookLevel(level)}</span></div>`).join('')
    : '<div class="empty-state">暂无卖盘数据</div>';
}

function updateSelectedMetrics(item, quote) {
  const title = item?.stock_name || item?.stock_code || DEFAULT_INDEX.stock_name;
  const stockCode = item?.stock_code || DEFAULT_INDEX.stock_code;
  const changePercent = quote?.change_percent;
  const performance = item?.performance_percent;

  elements.selectedStockTitle.textContent = title;
  elements.selectedStockCode.textContent = stockCode;
  elements.currentPrice.textContent = formatPrice(quote?.price);
  elements.changePercent.textContent = formatPercent(changePercent);
  elements.changePercent.className = `metric-value ${toneClass(changePercent)}`;
  elements.currentVolume.textContent = formatVolume(quote?.volume);
  elements.performanceSinceAdded.textContent = item?.isWatchlist ? formatPercent(performance) : '--';
  elements.performanceSinceAdded.className = `metric-value ${toneClass(performance)}`;
}

function formatPrice(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return '--';
  }
  return Number(value).toFixed(2);
}

function formatPercent(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return '--';
  }
  return `${Number(value).toFixed(2)}%`;
}

function formatVolume(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return '--';
  }
  return new Intl.NumberFormat('zh-CN').format(Number(value));
}

function toneClass(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return 'text-flat';
  }
  if (value > 0) return 'text-rise';
  if (value < 0) return 'text-fall';
  return 'text-flat';
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function selectedItem() {
  if (!state.selectedInstrument?.stock_code) {
    return null;
  }

  const watchlistItem = state.watchlist.find((item) => item.stock_code === state.selectedInstrument.stock_code) || null;
  if (!watchlistItem) {
    return {
      ...state.selectedInstrument,
      isWatchlist: false
    };
  }

  return {
    ...watchlistItem,
    isWatchlist: true
  };
}

function selectedStockCode() {
  return state.selectedInstrument?.stock_code || null;
}

function setSelectedInstrument(instrument) {
  state.selectedInstrument = {
    ...DEFAULT_INDEX,
    ...instrument
  };
}

function updateSelectionControls(details) {
  const item = selectedItem();
  const isWatchlist = Boolean(details?.watchlistItem || item?.isWatchlist);
  const canAnalyze = Boolean(state.config?.llm?.enabled) && isWatchlist;
  const quoteError = details?.quoteError;

  elements.addToWatchlistButton.disabled = isWatchlist || !selectedStockCode();
  elements.alertForm.querySelector('button')?.toggleAttribute('disabled', !isWatchlist);
  elements.upperAlertInput.disabled = !isWatchlist;
  elements.lowerAlertInput.disabled = !isWatchlist;
  elements.alertEnabledInput.disabled = !isWatchlist;
  elements.analyzeButton.disabled = !canAnalyze;

  if (quoteError) {
    elements.selectionHint.textContent = `在线行情暂不可用：${quoteError}`;
    return;
  }

  elements.selectionHint.textContent = isWatchlist
    ? '该标的已在自选中，支持持续订阅、预警和 AI 分析。'
    : '当前是临时查看标的；加入自选后可启用持续订阅、预警和 AI 分析。';
}

function applyMarketStatus(status) {
  elements.marketStatusText.textContent = status?.message || '未知状态';
  elements.marketStatusDot.classList.remove('online', 'offline');
  if (status?.state === 'online') {
    elements.marketStatusDot.classList.add('online');
  } else if (status?.state === 'offline' || status?.state === 'disabled') {
    elements.marketStatusDot.classList.add('offline');
  }
}

function setChartEmptyState(isEmpty) {
  elements.chartPanel?.classList.toggle('is-empty', isEmpty);
  elements.chartEmptyState.classList.toggle('hidden', !isEmpty);
}

function renderWatchlist() {
  if (!state.watchlist.length) {
    elements.watchlist.innerHTML = '<div class="empty-state">暂无自选股，请先添加。</div>';
    return;
  }

  elements.watchlist.innerHTML = state.watchlist.map((item) => {
    const performance = item.performance_percent;
    const quote = state.latestQuotes.get(item.stock_code) || item.quote;
    return `
      <div class="watchlist-item ${item.stock_code === selectedStockCode() ? 'active' : ''}" data-stock-code="${item.stock_code}">
        <div class="watchlist-top">
          <div>
            <div class="symbol">${item.stock_code}</div>
            <div class="name">${item.stock_name || item.stock_code}</div>
          </div>
          <button class="remove-button" data-remove-stock="${item.stock_code}">删除</button>
        </div>
        <div class="watchlist-bottom">
          <span class="label-soft watchlist-price">现价 ${formatPrice(quote?.price ?? item.current_price)}</span>
          <span class="watchlist-performance ${toneClass(performance)}">${formatPercent(performance)}</span>
        </div>
      </div>
    `;
  }).join('');
}

function updateWatchlistItemView(stockCode) {
  const item = state.watchlist.find((entry) => entry.stock_code === stockCode);
  if (!item) {
    return;
  }

  const node = elements.watchlist.querySelector(`.watchlist-item[data-stock-code="${stockCode}"]`);
  if (!node) {
    return;
  }

  const quote = state.latestQuotes.get(stockCode) || item.quote;
  const priceNode = node.querySelector('.watchlist-price');
  const performanceNode = node.querySelector('.watchlist-performance');

  if (priceNode) {
    priceNode.textContent = `现价 ${formatPrice(quote?.price ?? item.current_price)}`;
  }

  if (performanceNode) {
    performanceNode.textContent = formatPercent(item.performance_percent);
    performanceNode.className = `watchlist-performance ${toneClass(item.performance_percent)}`;
  }
}

async function refreshSelectedStock() {
  const item = selectedItem();
  const refreshToken = ++state.selectedRefreshToken;
  if (!item?.stock_code) {
    updateSelectedMetrics(DEFAULT_INDEX, null);
    chart.setData([]);
    elements.chartHint.textContent = '请选择股票后查看历史数据';
    setChartEmptyState(true);
    renderOrderBook(null);
    return;
  }

  const [details, historyResult] = await Promise.all([
    window.api.viewStock(item.stock_code),
    window.api.getStockHistory(item.stock_code)
  ]);

  if (refreshToken !== state.selectedRefreshToken || item.stock_code !== selectedStockCode()) {
    return;
  }

  setSelectedInstrument({
    stock_code: details.stockCode,
    stock_name: details.stockName,
    selectedSource: details.selectedSource,
    isWatchlist: Boolean(details.watchlistItem)
  });

  const history = Array.isArray(historyResult) ? historyResult : historyResult?.rows || [];
  const historyMeta = Array.isArray(historyResult)
    ? { stale: history.length < 2, barsCount: history.length, source: 'legacy' }
    : (historyResult?.meta || {});
  const quote = state.latestQuotes.get(details.stockCode) || details.quote;

  updateSelectedMetrics(selectedItem(), quote);
  renderOrderBook(details.orderBook);
  updateSelectionControls(details);

  elements.upperAlertInput.value = details.watchlistItem?.upper_alert ?? '';
  elements.lowerAlertInput.value = details.watchlistItem?.lower_alert ?? '';
  elements.alertEnabledInput.checked = Boolean(details.watchlistItem?.alert_enabled);
  elements.analysisOutput.textContent = details.advice?.advice_content || (details.watchlistItem
    ? '点击“获取 AI 投资建议”开始分析。'
    : '当前标的未加入自选，暂不提供 AI 分析。');
  elements.analysisMeta.textContent = details.advice
    ? `最近分析：${details.advice.advice_time} · ${details.advice.model_name}`
    : (details.watchlistItem ? '尚未分析' : '加入自选后可用');

  if (history.length) {
    chart.setData(history);
    elements.chartHint.textContent = historyMeta.stale
      ? `历史数据偏旧 · 共 ${historyMeta.barsCount || history.length} 根`
      : `历史数据来源：${historyMeta.source || 'local-cache'} · 共 ${historyMeta.barsCount || history.length} 根`;
    setChartEmptyState(false);
  } else {
    chart.setData([]);
    elements.chartHint.textContent = historyMeta.error
      ? `历史回填失败：${historyMeta.error}`
      : '暂无可信历史数据，正在等待回填';
    setChartEmptyState(true);
  }
}

async function loadInitialData() {
  const [config, logs, watchlist] = await Promise.all([
    window.api.getConfig(),
    window.api.getLogs(),
    window.api.getWatchlist()
  ]);

  state.config = config;
  elements.llmStatusText.textContent = state.config.llm.enabled
    ? `模型已就绪：${state.config.llm.provider} / ${state.config.llm.model}`
    : '未检测到可用模型配置，AI 功能将不可用';

  state.logs = logs;
  renderLogs();

  state.watchlist = watchlist;
  state.watchlist.forEach((item) => {
    if (item.quote) {
      state.latestQuotes.set(item.stock_code, item.quote);
    }
  });
  setSelectedInstrument(DEFAULT_INDEX);
  renderWatchlist();
  updateSelectionControls(null);
  await refreshSelectedStock();
}

elements.searchStockForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const stockCode = elements.stockCodeInput.value.trim();
  const stockName = elements.stockNameInput.value.trim();
  if (!stockCode) {
    return;
  }

  try {
    const details = await window.api.viewStock(stockCode);
    setSelectedInstrument({
      stock_code: details.stockCode,
      stock_name: details.stockName,
      selectedSource: details.selectedSource,
      isWatchlist: Boolean(details.watchlistItem)
    });
    renderWatchlist();
    await refreshSelectedStock();
    elements.searchStockForm.reset();
  } catch (error) {
    pushLog({
      id: `local-view-error-${Date.now()}`,
      level: 'error',
      message: error.message || '查看股票失败。',
      timestamp: Date.now()
    });
    alert(error.message || '查看股票失败。');
  }
});


elements.addToWatchlistButton.addEventListener('click', async () => {
  const stockCode = selectedStockCode();
  const stockName = selectedItem()?.stock_name || state.selectedInstrument?.stock_name || '';
  if (!stockCode || selectedItem()?.isWatchlist) {
    return;
  }

  try {
    state.watchlist = await window.api.addStock({ stockCode, stockName });
    state.watchlist.forEach((item) => {
      if (item.quote) {
        state.latestQuotes.set(item.stock_code, item.quote);
      }
    });
    setSelectedInstrument({
      stock_code: stockCode,
      stock_name: stockName,
      selectedSource: 'watchlist',
      isWatchlist: true
    });
    renderWatchlist();
    await refreshSelectedStock();
  } catch (error) {
    pushLog({
      id: `local-add-error-${Date.now()}`,
      level: 'error',
      message: error.message || '添加股票失败。',
      timestamp: Date.now()
    });
    alert(error.message || '添加股票失败。');
  }
});

elements.watchlist.addEventListener('click', async (event) => {
  const removeStock = event.target.getAttribute('data-remove-stock');
  if (removeStock) {
    event.stopPropagation();
    state.watchlist = await window.api.removeStock(removeStock);
    if (selectedStockCode() === removeStock) {
      setSelectedInstrument(DEFAULT_INDEX);
    }
    renderWatchlist();
    await refreshSelectedStock();
    return;
  }

  const item = event.target.closest('.watchlist-item');
  if (!item) {
    return;
  }

  const stockCode = item.getAttribute('data-stock-code');
  const watchlistItem = state.watchlist.find((entry) => entry.stock_code === stockCode);
  if (!watchlistItem) {
    return;
  }

  setSelectedInstrument({
    stock_code: watchlistItem.stock_code,
    stock_name: watchlistItem.stock_name,
    selectedSource: 'watchlist',
    isWatchlist: true
  });
  renderWatchlist();
  await refreshSelectedStock();
});

elements.alertForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const stockCode = selectedStockCode();
  if (!stockCode || !selectedItem()?.isWatchlist) {
    return;
  }

  await window.api.saveAlertSettings({
    stockCode,
    upperAlert: elements.upperAlertInput.value === '' ? null : Number(elements.upperAlertInput.value),
    lowerAlert: elements.lowerAlertInput.value === '' ? null : Number(elements.lowerAlertInput.value),
    alertEnabled: elements.alertEnabledInput.checked
  });

  state.watchlist = await window.api.getWatchlist();
  renderWatchlist();
  await refreshSelectedStock();
});

elements.analyzeButton.addEventListener('click', async () => {
  const stockCode = selectedStockCode();
  if (!stockCode || !selectedItem()?.isWatchlist) {
    return;
  }

  state.pendingAnalysisStockCode = stockCode;
  state.activeAnalysisRequestId = null;
  elements.analysisOutput.textContent = 'AI 正在分析中，请稍候...\n';
  elements.analysisMeta.textContent = '分析进行中';

  pushLog({
    id: `local-analysis-start-${Date.now()}`,
    level: 'info',
    message: `已发起 ${stockCode} 的 AI 分析请求。`,
    timestamp: Date.now()
  });

  try {
    const result = await window.api.runAnalysis({ stockCode });
    state.activeAnalysisRequestId = result.requestId;
  } catch (error) {
    state.pendingAnalysisStockCode = null;
    elements.analysisOutput.textContent = error.message || 'AI 分析启动失败。';
    pushLog({
      id: `local-analysis-error-${Date.now()}`,
      level: 'error',
      message: error.message || 'AI 分析启动失败。',
      timestamp: Date.now()
    });
  }
});

window.api.onAppLog((entry) => {
  pushLog(entry);
});

window.api.onMarketStatus((status) => {
  applyMarketStatus(status);
});

window.api.onOrderBookUpdate((orderBook) => {
  if (selectedStockCode() === orderBook.stock_code) {
    renderOrderBook(orderBook);
  }
});

window.api.onQuoteUpdate((quote) => {
  state.latestQuotes.set(quote.stock_code, quote);
  state.watchlist = state.watchlist.map((item) => {
    if (item.stock_code !== quote.stock_code) {
      return item;
    }
    const performance = item.added_price && quote.price != null
      ? ((quote.price - item.added_price) / item.added_price) * 100
      : null;
    return {
      ...item,
      current_price: quote.price,
      quote,
      performance_percent: performance
    };
  });

  updateWatchlistItemView(quote.stock_code);
  if (selectedStockCode() === quote.stock_code) {
    updateSelectedMetrics(selectedItem(), quote);
  }
});

window.api.onAnalysisChunk((payload) => {
  if (!state.activeAnalysisRequestId && payload.stockCode === state.pendingAnalysisStockCode) {
    state.activeAnalysisRequestId = payload.requestId;
  }
  if (payload.requestId !== state.activeAnalysisRequestId) {
    return;
  }
  elements.analysisOutput.textContent += payload.chunk;
});

window.api.onAnalysisComplete(async (payload) => {
  if (!state.activeAnalysisRequestId && payload.stockCode === state.pendingAnalysisStockCode) {
    state.activeAnalysisRequestId = payload.requestId;
  }
  if (payload.requestId !== state.activeAnalysisRequestId) {
    return;
  }
  state.pendingAnalysisStockCode = null;
  elements.analysisMeta.textContent = `分析完成 · ${payload.result.modelName}`;
  state.watchlist = await window.api.getWatchlist();
  renderWatchlist();
  await refreshSelectedStock();
});

window.api.onAnalysisError((payload) => {
  if (!state.activeAnalysisRequestId && payload.stockCode === state.pendingAnalysisStockCode) {
    state.activeAnalysisRequestId = payload.requestId;
  }
  if (payload.requestId !== state.activeAnalysisRequestId) {
    return;
  }
  state.pendingAnalysisStockCode = null;
  elements.analysisMeta.textContent = '分析失败';
  elements.analysisOutput.textContent = payload.message;
  pushLog({
    id: `local-stream-error-${Date.now()}`,
    level: 'error',
    message: payload.message || '分析失败。',
    timestamp: Date.now()
  });
});

loadInitialData();
