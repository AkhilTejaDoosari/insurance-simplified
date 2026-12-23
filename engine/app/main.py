"""FastAPI application factory."""

import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from pydantic.json_schema import models_json_schema

from app import __version__
from app.api import compare, extract, health
from app.core.activity import mark
from app.core.config import Settings
from app.core.logging import configure_logging, failure_place, trace_id_var
from app.core.metrics import UNMATCHED, write_metric
from app.schemas import CONTRACT_VERSION
from app.schemas.chat import ChatAnswer
from app.schemas.comparison import CompareRequest, Comparison
from app.schemas.contacts import Contact
from app.schemas.document import Document
from app.schemas.extraction import Extraction
from app.schemas.facts import Fact
from app.schemas.jobs import Job
from app.schemas.plans import PlanFamily
from app.schemas.scoring import MatchScore, Need

# Every contract model is published in the OpenAPI file, even before a route uses it,
# so the web app's generated types cover the whole contract from day one.
CONTRACT_MODELS: tuple[type[Any], ...] = (
    Document,
    Fact,
    PlanFamily,
    Comparison,
    CompareRequest,
    Need,
    MatchScore,
    ChatAnswer,
    Contact,
    Job,
    Extraction,
)

_TRACE_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_METHODS = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
HEALTH_ROUTES = frozenset({"/health", "/ready"})  # not visitor traffic: no metric line
log = logging.getLogger("engine.http")


def route_template(request: Request) -> str:
    """The matched route's template, known once the request was routed. Never the path the
    caller sent: that is visitor input (FR-024)."""
    path = getattr(request.scope.get("route"), "path", None)
    return path if isinstance(path, str) else UNMATCHED


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    configure_logging(settings.log_level)
    app = FastAPI(
        title="Insurance Simplified engine",
        version=CONTRACT_VERSION,
        summary=f"Engine {__version__}",
    )
    app.state.settings = settings
    app.include_router(health.router)
    app.include_router(extract.router)
    app.include_router(compare.router)

    @app.middleware("http")
    async def trace(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        incoming = request.headers.get("x-trace-id", "")
        trace_id = incoming if _TRACE_ID.match(incoming) else uuid.uuid4().hex
        token = trace_id_var.set(trace_id)
        started = time.perf_counter()
        try:
            try:
                response = await call_next(request)
            except Exception as exc:  # its text may quote the document: type and place only
                log.error(
                    "request failed",
                    extra={"error": type(exc).__name__, "place": failure_place(exc)},
                )
                response = JSONResponse({"detail": "Internal Server Error"}, status_code=500)
            response.headers["x-trace-id"] = trace_id
            route = route_template(request)
            ms = round((time.perf_counter() - started) * 1000, 1)
            log.info(
                "request",
                extra={
                    "method": request.method if request.method in _METHODS else "other",
                    "route": route,
                    "status": response.status_code,
                    "ms": ms,
                },
            )
            if route not in HEALTH_ROUTES:
                # a scanner's unknown paths and refused calls must not keep the server on
                if route != UNMATCHED and response.status_code not in (401, 403, 405):
                    mark("last-request")
                write_metric("request", route=route, status=response.status_code, duration_ms=ms)
            return response
        finally:
            trace_id_var.reset(token)

    def openapi() -> dict[str, Any]:
        if app.openapi_schema:
            return app.openapi_schema
        schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
        _, defs = models_json_schema(
            [(m, "validation") for m in CONTRACT_MODELS],
            ref_template="#/components/schemas/{model}",
        )
        components = schema.setdefault("components", {}).setdefault("schemas", {})
        components.update(defs.get("$defs", {}))
        app.openapi_schema = schema
        return schema

    app.openapi = openapi  # type: ignore[method-assign]
    return app


app = create_app()
