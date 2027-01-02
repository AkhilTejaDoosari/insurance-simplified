# Engine (V2)

Python 3.12 · FastAPI · Pydantic v2. Owns everything the user is told about a
document: parsing, extraction, two-key verification and comparison. Chat answers
and the match score are in `web/`. The web app calls it over HTTPS with a service
token; browsers never call it.

```sh
uv sync
ENGINE_ENV=development ENGINE_SERVICE_TOKEN=dev uv run uvicorn app.main:app --port 8000
uv run pytest && uv run ruff check . && uv run mypy
uv run python scripts/export_openapi.py   # regenerate ../contracts/openapi.json
```

`app/schemas/` is the contract and a one-way door. Its validators are the
guardrails (five states kept apart, two keys for Verified, basis on every
amount, "not mentioned" only after a search and only relative to another
plan, levels in document order, score arithmetic). Never weaken one to get a
test green.

What is live and what is left: only the active `tasks.md` in `specs/`.
