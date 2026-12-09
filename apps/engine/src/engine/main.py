"""App instance for `fastapi dev` and import strings (`engine.main:app`).

The container does not import this module: it runs `python -m engine` (src/engine/__main__.py).
"""

from engine.app import create_app

app = create_app()
