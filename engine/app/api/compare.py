"""POST /v1/compare: the selected documents' extractions in, the comparison out (P5).

Stateless and model-free (``app.compare``): every benefit in exactly one section (in all /
in some / only one), "differs" and "different basis" markers, and a search of the
document's page text before any cell says "not mentioned in this document". Only the web
service may call it (service token, like /v1/extract); the caller sends the session's own
extractions and page text - nothing is stored and nothing is logged.
"""

from fastapi import APIRouter, Depends
from starlette.concurrency import run_in_threadpool

from app.compare import compare as build_comparison
from app.core.auth import require_service_token
from app.schemas.comparison import CompareRequest, Comparison

router = APIRouter()


@router.post(
    "/v1/compare",
    response_model=Comparison,
    tags=["comparison"],
    dependencies=[Depends(require_service_token)],
)
async def compare(request: CompareRequest) -> Comparison:
    return await run_in_threadpool(build_comparison, request)
