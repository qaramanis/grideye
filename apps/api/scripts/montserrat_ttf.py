"""Convert Montserrat (SIL OFL 1.1) to the TrueType files the incident report PDF uses (app/reports/fonts/).

Source: the npm package @fontsource/montserrat (Latin subset, WOFF). Run it again only to change the weights.

    npm pack @fontsource/montserrat && tar xzf fontsource-montserrat-*.tgz
    python scripts/montserrat_ttf.py package/files
"""

from __future__ import annotations

import sys
from pathlib import Path

from fontTools.ttLib import TTFont

WEIGHTS = {400: "Regular", 600: "SemiBold", 700: "Bold"}
OUT = Path(__file__).resolve().parents[1] / "app" / "reports" / "fonts"


def main(src: str) -> None:
    for w, name in WEIGHTS.items():
        f = TTFont(Path(src) / f"montserrat-latin-{w}-normal.woff")
        f.flavor = None
        f.save(OUT / f"Montserrat-{name}.ttf")
        print("wrote", OUT / f"Montserrat-{name}.ttf")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "package/files")
