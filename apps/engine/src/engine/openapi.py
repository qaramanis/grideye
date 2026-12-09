"""OpenAPI contract (CLAUDE.md §7): the Pydantic models are the contract.

packages/engine-client generates its TypeScript types from apps/engine/openapi.json.
"""

import json

from fastapi import FastAPI


def openapi_json(app: FastAPI) -> str:
    """The OpenAPI schema as stable text: sorted keys, 2-space indent, trailing newline."""
    return json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
