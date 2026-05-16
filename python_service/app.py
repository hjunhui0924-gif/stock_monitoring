from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.responses import StreamingResponse

from .agent_service import AgentService
from .config import load_settings
from .models import AnalysisRequest, StreamEvent

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger("stock-monitor.python")

settings = load_settings()
agent_service = AgentService(settings)
app = FastAPI(title="stock-monitor-python-service")

logger.info("Python analysis service initialized.")


@app.get("/health")
def health() -> dict:
    logger.info("health check ok")
    return {
        "status": "ok",
        "llmEnabled": settings.llm.enabled,
        "model": settings.llm.model,
        "provider": settings.llm.provider,
    }


@app.post("/analysis/stream")
async def analysis_stream(request: AnalysisRequest) -> StreamingResponse:
    logger.info("Received analysis request: stock=%s request_id=%s", request.stock_code, request.request_id)

    async def event_stream():
        try:
            async for chunk in agent_service.stream_analysis(request):
                yield chunk
        except Exception as error:  # noqa: BLE001
            logger.exception("Analysis stream failed: stock=%s request_id=%s", request.stock_code, request.request_id)
            event = StreamEvent(type="error", message=str(error))
            yield event.model_dump_json(exclude_none=True) + "\n"

    return StreamingResponse(event_stream(), media_type="application/x-ndjson; charset=utf-8")
