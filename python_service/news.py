from __future__ import annotations

from typing import Any, Dict

import httpx


def search_stock_news(*, api_key: str, enabled: bool, stock_code: str, stock_name: str | None) -> Dict[str, Any]:
    if not enabled or not api_key:
        return {
            "provider": "none",
            "available": False,
            "summary": "新闻数据不可用，未配置 Tavily API Key。",
            "items": [],
        }

    query = f"{stock_name or stock_code} {stock_code} 股票 最新新闻 市场情绪"
    response = httpx.post(
        "https://api.tavily.com/search",
        json={
            "api_key": api_key,
            "query": query,
            "topic": "news",
            "search_depth": "basic",
            "max_results": 5,
            "include_answer": False,
            "include_images": False,
            "include_raw_content": False,
        },
        timeout=20.0,
    )
    if response.status_code < 200 or response.status_code >= 300:
        raise RuntimeError(f"新闻搜索失败：HTTP {response.status_code}")

    data = response.json()
    items = [
        {
            "title": item.get("title"),
            "content": item.get("content"),
            "url": item.get("url"),
        }
        for item in data.get("results", [])
    ]
    summary = "\n\n".join(
        f"{index + 1}. {item['title']}\n{item['content']}\n{item['url']}"
        for index, item in enumerate(items)
    ) or "没有检索到相关新闻。"

    return {
        "provider": "tavily",
        "available": True,
        "summary": summary,
        "items": items,
    }
