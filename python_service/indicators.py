from __future__ import annotations

from typing import Iterable, List, Optional


def _ema(values: List[float], period: int) -> List[float]:
    if len(values) < period:
        return []
    multiplier = 2 / (period + 1)
    ema_values = [sum(values[:period]) / period]
    for value in values[period:]:
        ema_values.append((value - ema_values[-1]) * multiplier + ema_values[-1])
    return ema_values


def _sma(values: List[float], period: int) -> Optional[float]:
    if len(values) < period:
        return None
    window = values[-period:]
    return sum(window) / period


def _rsi(values: List[float], period: int = 14) -> Optional[float]:
    if len(values) <= period:
        return None
    gains = []
    losses = []
    for index in range(1, len(values)):
        delta = values[index] - values[index - 1]
        gains.append(max(delta, 0))
        losses.append(max(-delta, 0))
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for gain, loss in zip(gains[period:], losses[period:]):
        avg_gain = ((avg_gain * (period - 1)) + gain) / period
        avg_loss = ((avg_loss * (period - 1)) + loss) / period
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100 - (100 / (1 + rs))


def _macd(values: List[float]) -> tuple[Optional[float], Optional[float], Optional[float]]:
    if len(values) < 35:
        return None, None, None
    ema12 = _ema(values, 12)
    ema26 = _ema(values, 26)
    if not ema12 or not ema26:
        return None, None, None
    offset = len(ema12) - len(ema26)
    macd_line = [fast - slow for fast, slow in zip(ema12[offset:], ema26)]
    signal_line = _ema(macd_line, 9)
    if not signal_line:
        return None, None, None
    macd_value = macd_line[-1]
    signal_value = signal_line[-1]
    histogram = macd_value - signal_value
    return macd_value, signal_value, histogram


def _close_values(rows: Iterable[dict]) -> List[float]:
    closes: List[float] = []
    for row in rows:
        try:
            value = float(row.get("close"))
        except (TypeError, ValueError):
            continue
        if value > 0:
            closes.append(value)
    return closes


def calculate_indicators(rows: Iterable[dict]) -> dict:
    closes = _close_values(rows)
    if len(closes) < 10:
        return {
            "ma5": None,
            "ma20": None,
            "rsi14": None,
            "macd": None,
            "signal": None,
            "histogram": None,
            "summary": "历史数据不足，技术指标可信度较低。",
        }

    ma5 = _sma(closes, 5)
    ma20 = _sma(closes, 20)
    rsi14 = _rsi(closes, 14)
    macd_value, signal_value, histogram = _macd(closes)
    latest_close = closes[-1]

    if ma5 is not None and ma20 is not None:
        trend_text = "短期均线位于长期均线上方，趋势偏强。" if ma5 >= ma20 else "短期均线位于长期均线下方，趋势偏弱。"
    else:
        trend_text = "均线样本不足，无法判断趋势。"

    if rsi14 is None:
        rsi_text = "RSI 样本不足。"
    elif rsi14 >= 70:
        rsi_text = "RSI 进入偏高区，需警惕短线过热。"
    elif rsi14 <= 30:
        rsi_text = "RSI 进入偏低区，存在技术性反弹可能。"
    else:
        rsi_text = "RSI 处于中性区间。"

    if ma20 is not None:
        price_text = "当前价格位于 20 日均线上方。" if latest_close >= ma20 else "当前价格位于 20 日均线下方。"
    else:
        price_text = "20 日均线尚不可用。"

    return {
        "ma5": ma5,
        "ma20": ma20,
        "rsi14": rsi14,
        "macd": macd_value,
        "signal": signal_value,
        "histogram": histogram,
        "summary": f"{trend_text} {rsi_text} {price_text}",
    }
