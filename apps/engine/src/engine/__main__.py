"""Start the engine server: `python -m engine`. The container runs this command.

Order: validate the settings, set JSON logging, then start uvicorn. uvicorn gets
`log_config=None`, so it keeps the JSON logging and does not set its own.
"""

import logging

import uvicorn
from pydantic import ValidationError

from engine.app import create_app
from engine.logs import configure_logging
from engine.settings import Settings
from engine.version import ENGINE_VERSION

logger = logging.getLogger("engine")


def main() -> None:
    try:
        settings = Settings()
    except ValidationError as error:
        configure_logging("info")
        # No input values in the log: a later setting can be a secret.
        problems = [
            {"setting": ".".join(str(part) for part in item["loc"]), "error": item["msg"]}
            for item in error.errors(include_url=False, include_input=False)
        ]
        logger.error("invalid settings", extra={"problems": problems})
        raise SystemExit(1) from None

    configure_logging(settings.log_level)
    logger.info(
        "engine starting",
        extra={
            "engine_version": ENGINE_VERSION,
            "bind_host": settings.bind_host,
            "bind_port": settings.bind_port,
        },
    )
    uvicorn.run(
        create_app(settings),
        host=settings.bind_host,
        port=settings.bind_port,
        log_config=None,
        log_level=settings.log_level,
        server_header=False,
    )


if __name__ == "__main__":
    main()
