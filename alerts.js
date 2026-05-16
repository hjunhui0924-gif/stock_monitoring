class AlertService {
  constructor() {
    this.triggerState = new Map();
  }

  clear(stockCode) {
    this.triggerState.delete(stockCode);
  }

  evaluate(watchlistItem, quote, notify) {
    if (!watchlistItem || !quote || !watchlistItem.alert_enabled) {
      return;
    }

    const stockCode = watchlistItem.stock_code;
    const lastState = this.triggerState.get(stockCode) || { upperTriggered: false, lowerTriggered: false };
    const nextState = { ...lastState };

    if (watchlistItem.upper_alert != null) {
      if (quote.price >= watchlistItem.upper_alert && !lastState.upperTriggered) {
        notify({
          title: `${stockCode} upper alert triggered`,
          body: `Current price ${quote.price.toFixed(2)} is above the configured upper threshold ${Number(watchlistItem.upper_alert).toFixed(2)}`
        });
        nextState.upperTriggered = true;
      }
      if (quote.price < watchlistItem.upper_alert) {
        nextState.upperTriggered = false;
      }
    }

    if (watchlistItem.lower_alert != null) {
      if (quote.price <= watchlistItem.lower_alert && !lastState.lowerTriggered) {
        notify({
          title: `${stockCode} lower alert triggered`,
          body: `Current price ${quote.price.toFixed(2)} is below the configured lower threshold ${Number(watchlistItem.lower_alert).toFixed(2)}`
        });
        nextState.lowerTriggered = true;
      }
      if (quote.price > watchlistItem.lower_alert) {
        nextState.lowerTriggered = false;
      }
    }

    this.triggerState.set(stockCode, nextState);
  }
}

module.exports = {
  AlertService
};
