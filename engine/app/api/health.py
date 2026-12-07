"""Liveness, readiness and version metadata."""

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field

from app import __version__
from app.api.extract import cloud_uploads_available, upload_judge
from app.core.auth import require_service_token
from app.schemas import CONTRACT_VERSION
from app.schemas.common import ContractModel
from app.schemas.document import DOCUMENT_MODEL_VERSION

router = APIRouter()


class Health(ContractModel):
    ok: Literal[True] = True


class Meta(ContractModel):
    engine_version: str
    contract_version: str
    document_model_version: str
    cloud_uploads: bool = Field(
        description="Whether a user's upload, with the user's consent, can be read by a "
        "cloud model on this deployment (the cloud policy approves customer documents for "
        "Claude, Claude is configured, and the spend settings let it run). False: only the "
        "engine's own readers run, so the web does not ask for consent."
    )
    upload_judge: Literal["gemini_paid", "openai"] | None = Field(
        default=None,
        description="Which provider double-checks a consented upload's values on this "
        "deployment: 'gemini_paid' (a paid Gemini account judges every value), 'openai' "
        "(GPT judges Claude's values), or null (none configured). The upload consent text "
        "names it. Null whenever cloud_uploads is false.",
    )


@router.get("/health", response_model=Health, tags=["health"])
def health() -> Health:
    return Health()


@router.get("/ready", response_model=Health, tags=["health"])
def ready() -> Health:
    # Grows with real dependencies (database, storage) in later work packages.
    return Health()


@router.get(
    "/v1/meta",
    response_model=Meta,
    tags=["meta"],
    dependencies=[Depends(require_service_token)],
)
def meta() -> Meta:
    return Meta(
        engine_version=__version__,
        contract_version=CONTRACT_VERSION,
        document_model_version=DOCUMENT_MODEL_VERSION,
        cloud_uploads=(cloud := cloud_uploads_available()),
        upload_judge=upload_judge() if cloud else None,
    )
