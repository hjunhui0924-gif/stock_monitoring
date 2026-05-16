from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class QuotePayload(BaseModel):
    stock_code: str
    stock_name: Optional[str] = None
    price: Optional[float] = None
    change: Optional[float] = None
    change_percent: Optional[float] = None
    open: Optional[float] = None
    high: Optional[float] = None
    low: Optional[float] = None
    prev_close: Optional[float] = None
    volume: Optional[float] = None
    turnover: Optional[float] = None
    trade_direction: Optional[int] = None
    timestamp: Optional[int] = None
    trade_date: Optional[str] = None
    close: Optional[float] = None


class HistoryRow(BaseModel):
    stock_code: str
    trade_date: str
    open: Optional[float] = None
    high: Optional[float] = None
    low: Optional[float] = None
    close: Optional[float] = None
    volume: Optional[float] = None


class WatchlistItemPayload(BaseModel):
    stock_code: str
    stock_name: Optional[str] = None
    added_date: Optional[str] = None
    added_price: Optional[float] = None
    upper_alert: Optional[float] = None
    lower_alert: Optional[float] = None
    alert_enabled: Optional[int] = None


class AnalysisRequest(BaseModel):
    request_id: str = Field(alias="requestId")
    stock_code: str = Field(alias="stockCode")
    stock_name: Optional[str] = Field(default=None, alias="stockName")
    quote: QuotePayload
    history: List[HistoryRow] = Field(default_factory=list)
    watchlist_item: Optional[WatchlistItemPayload] = Field(default=None, alias="watchlistItem")


class AnalysisCompleteResult(BaseModel):
    modelName: str
    content: str


class StreamEvent(BaseModel):
    type: str
    chunk: Optional[str] = None
    result: Optional[AnalysisCompleteResult] = None
    message: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None
