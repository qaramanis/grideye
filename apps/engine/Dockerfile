# GRIDEYE engine (CLAUDE.md §7, TASKS.md T0.9): FastAPI service for stateless simulations.
# Build context: apps/engine. Run: docker build -t grideye-engine apps/engine
# Pinned versions: the Python base image and the uv image below, and every package in uv.lock.
# The base image must give the Python version in .python-version.
#
# Layers for less Docker storage (user request of 2026-12-10): the locked packages (about 1.5 GB) are
# one layer that changes only when a package changes, and the engine is a small layer of its own.
# Before, each change of the code or of the engine version (it is in pyproject.toml and uv.lock) made
# a new 1.5 GB layer and about 3 GB of build cache.

ARG PYTHON_IMAGE=python:3.12.16-slim-trixie

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

# --- The locked packages as a requirements file ---
# This step runs again when pyproject.toml or uv.lock changes (a new engine version changes both),
# but its output changes only when a package changes. Then the next stage stays in the cache.
FROM ${PYTHON_IMAGE} AS lock
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /build
COPY pyproject.toml uv.lock ./
RUN uv export --frozen --no-dev --no-emit-project --no-header --output-file /requirements.txt

# --- The locked packages in /opt/venv, without the engine ---
FROM ${PYTHON_IMAGE} AS deps
COPY --from=uv /uv /usr/local/bin/uv
# Compile bytecode now. Copy files out of the cache mount. Use the Python of the image, never download one.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
COPY --from=lock /requirements.txt /requirements.txt
RUN --mount=type=cache,target=/root/.cache/uv \
    uv venv /opt/venv \
 && uv pip install --python /opt/venv/bin/python --no-deps --require-hashes -r /requirements.txt

# --- Runtime: the venv, then the engine as a normal (not editable) install. No uv, no source tree ---
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:${PATH}" \
    ENGINE_BIND_HOST=0.0.0.0 \
    ENGINE_BIND_PORT=8000

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin grideye
COPY --from=deps /opt/venv /opt/venv
# The engine package (a few MB). uv and the build context (.dockerignore: pyproject.toml, uv.lock,
# src/) are mounted for this step only.
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv \
    --mount=type=bind,target=/src,rw \
    --mount=type=cache,target=/root/.cache/uv \
    UV_PYTHON_DOWNLOADS=never \
    uv pip install --python /opt/venv/bin/python --no-deps --compile-bytecode /src

USER grideye
WORKDIR /home/grideye
EXPOSE 8000
# Validates the settings, sets JSON logs, then starts uvicorn (src/engine/__main__.py).
CMD ["python", "-m", "engine"]
