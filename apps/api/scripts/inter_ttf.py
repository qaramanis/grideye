"""Make the report fonts: subset Inter (OTF, CFF outlines) to Latin and convert it to TrueType for fpdf2.

Usage: python scripts/inter_ttf.py /usr/share/fonts/opentype/inter/Inter-Regular.otf app/reports/fonts/Inter-Regular.ttf
(also SemiBold and Bold). Needs fonttools (dev only).
"""

from __future__ import annotations

import sys

from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable

EXTRA = [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC, 0x2192, 0x2264, 0x2265, 0x00D7, 0x2212, 0x2248, 0x00B7,
         0x2191, 0x2193, 0x00B0, 0x2082]


def main(src: str, dst: str) -> None:
    opts = subset.Options()
    opts.layout_features = ["kern"]
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    font = TTFont(src)
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=list(range(0x20, 0x17F)) + EXTRA)
    sub.subset(font)
    order = font.getGlyphOrder()
    cff = font["CFF "].cff
    charstrings = cff[cff.fontNames[0]].CharStrings
    glyphs = {}
    for g in order:
        pen = TTGlyphPen(None)
        charstrings[g].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyphs[g] = pen.glyph()
    del font["CFF "]
    font["loca"] = newTable("loca")
    font["glyf"] = newTable("glyf")
    font["glyf"].glyphOrder = order
    font["glyf"].glyphs = glyphs
    maxp = font["maxp"] = newTable("maxp")
    maxp.tableVersion = 0x00010000
    for k in ("maxTwilightPoints", "maxStorage", "maxFunctionDefs", "maxInstructionDefs", "maxStackElements", "maxSizeOfInstructions", "maxComponentElements"):
        setattr(maxp, k, 0)
    maxp.maxZones = 1
    maxp.numGlyphs = len(order)
    post = font["post"]
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = order
    font["head"].glyphDataFormat = 0
    font.sfntVersion = "\0\1\0\0"
    font.save(dst)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
