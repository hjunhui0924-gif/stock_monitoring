const https = require('https');

function postJson(url, payload) {
  if (typeof fetch === 'function') {
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }).then(async (response) => {
      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data
      };
    });
  }

  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const request = https.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (response) => {
      let raw = '';
      response.on('data', (chunk) => {
        raw += chunk;
      });
      response.on('end', () => {
        try {
          resolve({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            data: raw ? JSON.parse(raw) : {}
          });
        } catch (error) {
          reject(error);
        }
      });
    });

    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

async function searchStockNews({ config, stockCode, stockName }) {
  if (!config.news.enabled || !config.news.tavilyApiKey) {
    return {
      provider: 'none',
      available: false,
      summary: '新闻数据不可用，未配置 Tavily API Key。',
      items: []
    };
  }

  const query = `${stockName || stockCode} ${stockCode} 股票 最新新闻 市场情绪`;
  const response = await postJson('https://api.tavily.com/search', {
    api_key: config.news.tavilyApiKey,
    query,
    topic: 'news',
    search_depth: 'basic',
    max_results: 5,
    include_answer: false,
    include_images: false,
    include_raw_content: false
  });

  if (!response.ok) {
    throw new Error(`新闻搜索失败：HTTP ${response.status}`);
  }

  const data = response.data;
  const items = (data.results || []).map((item) => ({
    title: item.title,
    content: item.content,
    url: item.url
  }));

  const summary = items.length
    ? items.map((item, index) => `${index + 1}. ${item.title}\n${item.content}\n${item.url}`).join('\n\n')
    : '没有检索到相关新闻。';

  return {
    provider: 'tavily',
    available: true,
    summary,
    items
  };
}

module.exports = {
  searchStockNews
};
