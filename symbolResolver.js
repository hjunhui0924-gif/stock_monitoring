function inferAshareMarket(code) {
  if (/^(?:60|68|51|56|58|11|113|118|900)/.test(code)) {
    return 'SH';
  }

  if (/^(?:00|001|002|003|159|16|18|20|30)/.test(code) || /^399/.test(code)) {
    return 'SZ';
  }

  return 'SZ';
}

function normalizeSymbol(stockCode) {
  const raw = String(stockCode || '').trim().toUpperCase();
  if (!raw) {
    return '';
  }

  const compact = raw.replace(/\s+/g, '').replace(/。/g, '.');

  const dotAshare = compact.match(/^(\d{6})\.(SH|SZ)$/);
  if (dotAshare) {
    const [, code, market] = dotAshare;
    return `${code}.${market}`;
  }

  const prefixedAshare = compact.match(/^(SH|SZ)[:.]?(\d{6})$/);
  if (prefixedAshare) {
    const [, market, code] = prefixedAshare;
    return `${code}.${market}`;
  }

  const plainAshare = compact.match(/^(\d{6})$/);
  if (plainAshare) {
    const code = plainAshare[1];
    return `${code}.${inferAshareMarket(code)}`;
  }

  const hkMatch = compact.match(/^(\d{1,5})\.HK$/);
  if (hkMatch) {
    return `${hkMatch[1].padStart(3, '0')}.HK`;
  }

  return compact;
}

function isSupportedStockSymbol(stockCode) {
  const normalized = normalizeSymbol(stockCode);
  return /^\d{6}\.(SH|SZ)$/.test(normalized)
    || /^\d{3,5}\.HK$/.test(normalized)
    || /^[A-Z][A-Z0-9-]{0,9}\.US$/.test(normalized);
}

function toProviderSymbol(stockCode) {
  return normalizeSymbol(stockCode);
}

function fromProviderSymbol(stockCode) {
  return normalizeSymbol(stockCode);
}

module.exports = {
  normalizeSymbol,
  isSupportedStockSymbol,
  toProviderSymbol,
  fromProviderSymbol
};
