"""Write the OpenAPI schema of the engine to apps/engine/openapi.json.

Run it from apps/engine after each change to an endpoint or a model:

    uv run python scripts/export_openapi.py          # write openapi.json
    uv run python scripts/export_openapi.py --check  # exit code 1 if openapi.json is old

Then `pnpm gen:engine` (TASKS.md T0.10) makes the TypeScript types from the file.
"""

import argparse
import sys
from pathlib import Path

from engine.app import create_app
from engine.openapi import openapi_json

OUTPUT = Path(__file__).resolve().parent.parent / "openapi.json"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--check",
        action="store_true",
        help="do not write; exit with code 1 if openapi.json is not current",
    )
    args = parser.parse_args(argv)

    text = openapi_json(create_app())
    if args.check:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.exists() else ""
        if current != text:
            print(
                f"{OUTPUT} is old. Run: uv run python scripts/export_openapi.py",
                file=sys.stderr,
            )
            return 1
        print(f"{OUTPUT} is current.")
        return 0

    OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {OUTPUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
