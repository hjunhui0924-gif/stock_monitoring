from __future__ import annotations

import json
import logging
from typing import AsyncIterator

from openai import OpenAI

from .config import Settings
from .indicators import calculate_indicators
from .models import AnalysisCompleteResult, AnalysisRequest, StreamEvent
from .news import search_stock_news

logger = logging.getLogger("stock-monitor.python.agent")


class AgentService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.client = None
        if settings.llm.enabled:
            self.client = OpenAI(api_key=settings.llm.api_key, base_url=settings.llm.base_url)
            logger.info("LLM client initialized: provider=%s model=%s", settings.llm.provider, settings.llm.model)
        else:
            logger.warning("No valid model configuration detected; LLM client was not initialized.")

    def _clean_output(self, text: str) -> str:
        return str(text or "").replace("```", "").strip()

    def _run_stage(self, stage_title: str, stage_prompt: str) -> str:
        if not self.client:
            logger.error("Analysis stage failed: %s, because no valid model is configured.", stage_title)
            raise RuntimeError("No valid model is configured. Please check the API key and Base URL in .env.")

        logger.info("Starting analysis stage: %s", stage_title)
        try:
            response = self.client.chat.completions.create(
                model=self.settings.llm.model,
                temperature=self.settings.llm.temperature,
                max_tokens=self.settings.llm.max_tokens,
                messages=[
                    {
                        "role": "system",
                        "content": "你是一名专业股票分析助手。请给出结构化、谨慎且简洁的中文结论，不要捏造不存在的数据。",
                    },
                    {
                        "role": "user",
                        "content": stage_prompt,
                    },
                ],
            )
        except Exception:  # noqa: BLE001
            logger.exception("Analysis stage execution failed: %s", stage_title)
            raise

        text = response.choices[0].message.content or ""
        logger.info("Analysis stage completed: %s", stage_title)
        return self._clean_output(text)

    async def stream_analysis(self, request: AnalysisRequest) -> AsyncIterator[str]:
        stock_code = request.stock_code
        stock_name = request.stock_name or stock_code
        quote = request.quote.model_dump()
        history = [row.model_dump() for row in request.history]

        logger.info(
            "Starting stock analysis: stock=%s request_id=%s history_count=%s",
            stock_code,
            request.request_id,
            len(history),
        )

        indicators = calculate_indicators(history)
        logger.info("Technical indicators calculated: stock=%s", stock_code)

        try:
            news = search_stock_news(
                api_key=self.settings.news.tavily_api_key,
                enabled=self.settings.news.enabled,
                stock_code=stock_code,
                stock_name=stock_name,
            )
            logger.info(
                "News lookup completed: stock=%s available=%s count=%s",
                stock_code,
                news.get("available"),
                len(news.get("items", [])),
            )
        except Exception as error:  # noqa: BLE001
            logger.warning("News lookup failed: stock=%s error=%s", stock_code, error)
            news = {
                "provider": self.settings.news.provider,
                "available": False,
                "summary": f"新闻数据拉取失败：{error}",
                "items": [],
            }

        yield self._encode(StreamEvent(type="chunk", chunk=f"开始分析 {stock_name}，本次将综合技术面、新闻面和风险控制。\n"))

        technical_summary = self._run_stage(
            "技术分析",
            (
                f"股票：{stock_name}（{stock_code}）\n"
                f"当前价格：{quote.get('price')}\n"
                f"涨跌幅：{quote.get('change_percent')}%\n"
                f"成交量：{quote.get('volume')}\n"
                f"最近 {len(history)} 条日线数据已加载。\n"
                f"技术指标：{json.dumps(indicators, ensure_ascii=False, indent=2)}\n\n"
                "请以技术分析师身份，输出趋势判断、支撑/压力、超买超卖状态和需要警惕的信号。"
            ),
        )
        yield self._encode(StreamEvent(type="chunk", chunk=f"\n【技术分析】\n{technical_summary}\n"))

        news_summary = self._run_stage(
            "新闻情绪分析",
            (
                f"股票：{stock_name}（{stock_code}）\n"
                f"以下是近期新闻检索结果：\n{news['summary']}\n\n"
                "请以新闻分析师身份，总结整体情绪、主要利多/利空因素，以及新闻可信度与时效性的局限。"
            ),
        )
        yield self._encode(StreamEvent(type="chunk", chunk=f"\n【新闻情绪分析】\n{news_summary}\n"))

        final_decision = self._run_stage(
            "投资决策",
            (
                f"股票：{stock_name}（{stock_code}）\n"
                f"当前报价：{json.dumps(quote, ensure_ascii=False, indent=2)}\n"
                f"技术分析摘要：\n{technical_summary}\n\n"
                f"新闻情绪摘要：\n{news_summary}\n\n"
                "请模拟基金经理、风控经理和最终决策者共同评审后给出最终结论，输出以下结构：\n"
                "1. 综合评级（买入/持有/卖出）\n"
                "2. 主要理由\n"
                "3. 风险提示\n"
                "4. 操作建议\n"
                "5. 置信度（低/中/高）\n\n"
                "结论必须审慎，不得承诺收益。"
            ),
        )
        yield self._encode(StreamEvent(type="chunk", chunk=f"\n【投资决策】\n{final_decision}\n"))
        yield self._encode(
            StreamEvent(
                type="complete",
                result=AnalysisCompleteResult(modelName=self.settings.llm.model, content=final_decision),
            )
        )

        logger.info("Analysis completed: stock=%s request_id=%s", stock_code, request.request_id)

    def _encode(self, event: StreamEvent) -> str:
        return json.dumps(event.model_dump(exclude_none=True), ensure_ascii=False) + "\n"
