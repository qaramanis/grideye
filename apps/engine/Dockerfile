# GRIDEYE engine (CLAUDE.md §7, TASKS.md T0.9): FastAPI service for stateless simulations.
# Build context: apps/engine. Run: docker build -t grideye-engine apps/engine
# Pinned versions: the Python base image and the uv image below, and every package in uv.lock.
# The base image must give the Python version in .python-version.

ARG PYTHON_IMAGE=python:3.12.16-slim-trixie

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

# --- Build: install the locked packages into /opt/venv ---
FROM ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /usr/local/bin/uv
# Compile bytecode now. Copy files out of the cache mount. Use the Python of the image, never download one.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /build

# Dependencies first: this layer changes only when pyproject.toml or uv.lock changes.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# Then the engine package itself, as a normal (not editable) install.
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable

# --- Runtime: the venv only, no uv, no source tree ---
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:${PATH}" \
    ENGINE_BIND_HOST=0.0.0.0 \
    ENGINE_BIND_PORT=8000

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin grideye
COPY --from=build /opt/venv /opt/venv

USER grideye
WORKDIR /home/grideye
EXPOSE 8000
# Validates the settings, sets JSON logs, then starts uvicorn (src/engine/__main__.py).
CMD ["python", "-m", "engine"]
