"""Engine version. Every response reports it (CLAUDE.md §7).

Increase it when the engine logic or its contract changes, and keep it in step with
`version` in pyproject.toml (tests/test_version.py checks it).
"""

ENGINE_VERSION = "engine-0.11.0"
