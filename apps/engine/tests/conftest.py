import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from engine.app import create_app
from engine.settings import Settings

_LOGGERS = ("", "engine", "uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app(Settings())) as test_client:
        yield test_client


@pytest.fixture
def restore_logging() -> Iterator[None]:
    """Put back the logger state after a test that calls configure_logging."""
    saved = {
        name: (logger.level, list(logger.handlers), logger.propagate)
        for name in _LOGGERS
        for logger in [logging.getLogger(name)]
    }
    yield
    for name, (level, handlers, propagate) in saved.items():
        logger = logging.getLogger(name)
        logger.setLevel(level)
        logger.handlers[:] = handlers
        logger.propagate = propagate
