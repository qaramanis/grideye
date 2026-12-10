"""Draw an incident report (``incident.py`` model) as a 2-page A4 PDF.

Renderer: fpdf2, pure Python. It runs on Vercel's Python runtime, which has none of the system libraries (Pango,
Cairo) that WeasyPrint needs. The layout follows the team template ``GridEye_Incident_Report_Template.pdf``: the same
content (eye logo top left, escalation band, the two maps, situation and timeline, evidence, then grid impact, affected
assets, teams, actions, SOP and stand-down on page 2) and, since 10 Dec, the look of Elia Group's own reports: Montserrat,
orange bold section titles, dark sub-titles, dash bullets, tables with a slate header row in white bold text and thin grey
row lines on a plain white page. No tinted boxes, coloured bars or chips.

Fonts: Montserrat (SIL Open Font License 1.1, see fonts/OFL.txt), Latin subset, converted to TrueType by
scripts/montserrat_ttf.py.
Map outlines: Natural Earth 1:50m via world-atlas (public domain).
"""

from __future__ import annotations

import io
import json
import math
import re
from functools import lru_cache
from pathlib import Path

from fpdf import FPDF

HERE = Path(__file__).parent
DARK = (0x39, 0x4D, 0x55)
INK = (0x34, 0x3E, 0x43)
MUTED = (0x6F, 0x76, 0x7A)
MINT = (0xEA, 0xF6, 0xF5)
ORANGE = (0xF3, 0x64, 0x10)
RED = (0xD7, 0x26, 0x1E)
AMBER = (0xE8, 0xA3, 0x17)
GREEN = (0x2E, 0x7D, 0x5B)
LINE = (0xC8, 0xCB, 0xCC)
BAND_SUB = (0xC8, 0xD6, 0xD9)
BAND_DIV = (0x57, 0x70, 0x7A)
VIOLET = (0x69, 0x4D, 0xAF)
WHITE = (255, 255, 255)
LEFT, RIGHT, TOP = 13.0, 13.0, 18.0
W = 210 - LEFT - RIGHT

LOGO_SVG = (b'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#394D55"/>'
            b'<path d="M8 32 Q32 10 56 32 Q32 54 8 32Z" fill="#EAF6F5"/><circle cx="32" cy="32" r="10" fill="#F36410"/><circle cx="32" cy="32" r="4" fill="#394D55"/></svg>')


def _hex(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


@lru_cache(maxsize=1)
def _outlines() -> dict:
    return json.loads((HERE / "data" / "outlines.json").read_text())


@lru_cache(maxsize=1)
def _client_logo() -> tuple[Path, float] | None:
    """(file, width/height) of the client logo in assets/, or None when the team has not added one."""
    for name in ("client-logo.png", "client-logo.jpg"):
        f = HERE / "assets" / name
        if f.exists():
            from PIL import Image

            with Image.open(f) as im:
                return f, im.width / im.height
    return None


def _md(s: str) -> str:
    """Our text -> fpdf2 markdown: <b>..</b> to **..**, and neutralise markdown markers that come from data."""
    s = str(s).replace("**", "*").replace("--", "–").replace("__", "_")
    return re.sub(r"<b>(.*?)</b>", r"**\1**", s)


class _Doc(FPDF):
    def __init__(self, model: dict):
        super().__init__(format="A4", unit="mm")
        self.m = model
        fd = HERE / "fonts"
        self.add_font("Mont", "", str(fd / "Montserrat-Regular.ttf"))
        self.add_font("Mont", "B", str(fd / "Montserrat-Bold.ttf"))
        self.add_font("MontSB", "", str(fd / "Montserrat-SemiBold.ttf"))
        self.add_font("MontSB", "B", str(fd / "Montserrat-Bold.ttf"))
        self.set_margins(LEFT, TOP, RIGHT)
        self.set_auto_page_break(True, 16)
        self.alias_nb_pages()
        self.set_title(f"GridEye incident report {model['id']}")
        self.set_author("GridEye")
        self.set_creator(model["version"])

    def header(self):
        self.set_xy(LEFT, 9)
        self.set_font("MontSB", "", 8.5)
        self.set_text_color(*INK)
        self.cell(W / 2, 5, "GridEye | Incident report")
        right = W / 2
        logo = _client_logo()
        if logo:
            # client logo top right (assets/client-logo.png or .svg, supplied by the team); the page tag moves to its left
            path, ratio = logo
            h = 7.0
            w = min(h * ratio, 40.0)
            self.image(str(path), x=LEFT + W - w, y=7, w=w, h=w / ratio)
            right -= w + 4
        self.set_xy(LEFT + W / 2, 9)
        self.set_text_color(*ORANGE)
        tag = "WHAT-IF" if self.m["kind"] == "scenario" else self.m["id"]
        self.cell(right, 5, f"{tag}  •  {self.page_no()} / {{nb}}", align="R")
        self.set_xy(LEFT, TOP)

    def footer(self):
        self.set_xy(LEFT, 297 - 11)
        self.set_font("Mont", "", 7.5)
        self.set_text_color(*MUTED)
        self.cell(W * 0.75, 4, self.m["footer"])
        self.cell(W * 0.25, 4, f"{self.m['version']} · {self.m['sop_version']}", align="R")

    # ------------------------------------------------------------------ primitives
    def h2(self, text: str, extra: str | None = None, gap: float = 3.2, x: float = LEFT, colour=ORANGE):
        """Section title as in Elia's reports: orange bold; ``extra`` follows in small grey."""
        self.set_y(self.get_y() + gap)
        y = self.get_y()
        self.set_xy(x, y)
        self.set_font("Mont", "B", 11.5)
        self.set_text_color(*colour)
        self.cell(self.get_string_width(text) + 1.5, 6, text)
        if extra:
            self.set_font("Mont", "", 8)
            self.set_text_color(*MUTED)
            self.cell(0, 6.4, extra)
        self.set_xy(x, y + 7.2)

    def bullet(self, x: float, w: float, text: str, size: float = 8.6, lh: float = 3.8, dash=DARK) -> float:
        """Dash bullet ("—") with hanging indent; returns the height used."""
        y = self.get_y()
        self.set_font("Mont", "", size)
        self.set_text_color(*dash)
        self.set_xy(x, y)
        self.cell(4, lh, "—")
        self.set_xy(x + 4.2, y)
        self.set_text_color(*INK)
        n = len(self.multi_cell(w - 4.2, lh, _md(text), dry_run=True, output="LINES", markdown=True))
        self.multi_cell(w - 4.2, lh, _md(text), markdown=True, align="L")
        self.set_xy(x, y + n * lh + 0.9)
        return n * lh + 0.9

    def tag(self, x: float, y: float, label: str):
        lab = label.lower()
        col = {"confirmed": GREEN, "corroborated": GREEN, "reported": AMBER, "unconfirmed": MUTED, "unverified": MUTED, "disputed": RED, "model": VIOLET}.get(lab, MUTED)
        self.set_font("Mont", "B", 7.5)
        self.set_text_color(*col)
        self.set_xy(x, y)
        self.cell(self.get_string_width(label.capitalize()) + 1, 3.8, label.capitalize())

    def table(self, cols: list[tuple[str, float]], rows: list[list[str]], *, size: float = 9.5, bold_first: bool = False, hl_last: bool = False,
              tag_col: int | None = None, max_y: float | None = None) -> int:
        """Header + rows with wrapped cells. Returns how many rows fit (stops before ``max_y``)."""
        x0 = LEFT
        self.set_font("Mont", "B", size)
        self.set_fill_color(*DARK)
        self.set_text_color(*WHITE)
        y = self.get_y()
        x = x0
        for name, w in cols:
            self.set_xy(x, y)
            self.cell(w, 6, "", fill=True)
            self.set_xy(x + 2, y)
            self.cell(w - 2, 6, name)
            x += w
        y += 6
        lh = size * 0.47
        n = 0
        for r in rows:
            heights = []
            for i, (_, w) in enumerate(cols):
                if i == tag_col:
                    heights.append(lh + 1.6)
                    continue
                self.set_font("Mont", "B" if (bold_first and i == 0) else "", size)
                lines = self.multi_cell(w - 4, lh, _md(r[i]), dry_run=True, output="LINES", markdown=True, align="L")
                heights.append(len(lines) * lh + 1.6)
            h = max(heights)
            if max_y is not None and y + h > max_y:
                break
            x = x0
            for i, (_, w) in enumerate(cols):
                if i == tag_col:
                    self.tag(x + 2, y + 0.8, r[i])
                else:
                    self.set_xy(x + 2, y + 0.8)
                    self.set_font("Mont", "B" if (bold_first and i == 0) else "", size)
                    self.set_text_color(*INK)
                    self.multi_cell(w - 4, lh, _md(r[i]), markdown=True, align="L")
                x += w
            self.set_draw_color(*LINE)
            self.set_line_width(0.15)
            self.line(x0, y + h, x0 + sum(w for _, w in cols), y + h)
            y += h
            n += 1
        self.set_xy(LEFT, y)
        return n

    # ------------------------------------------------------------------ maps
    @staticmethod
    def _proj(box, x, y, w, h):
        x0, y0, x1, y1 = box
        k = math.cos(math.radians((y0 + y1) / 2))
        s = min(w / ((x1 - x0) * k), h / (y1 - y0))
        ox = (w - (x1 - x0) * k * s) / 2
        oy = (h - (y1 - y0) * s) / 2
        return lambda lon, lat: (x + ox + (lon - x0) * k * s, y + oy + (y1 - lat) * s), s / (111.32 * k) * k  # mm per km (lon-scaled)

    def overview_map(self, x: float, y: float, w: float, h: float):
        mp = self.m["map"]
        ov = mp["overview"]
        p, _ = self._proj(ov["box"], x, y, w, h)
        outl = _outlines()
        with self.local_context():
            self.set_line_width(0.2)
            self.set_draw_color(0xD5, 0xDA, 0xDC)
            self.set_fill_color(0xF7, 0xF8, 0xF8)
            for c, rings in outl.items():
                if c == ov["country"]:
                    continue
                for ring in rings:
                    pts = [p(lo, la) for lo, la in ring]
                    pts = [(min(max(a, x), x + w), min(max(b, y), y + h)) for a, b in pts]
                    self.polygon(pts, style="DF")
            self.set_draw_color(*DARK)
            self.set_fill_color(*MINT)
            self.set_line_width(0.4)
            for ring in outl[ov["country"]]:
                self.polygon([p(lo, la) for lo, la in ring], style="DF")
            self.set_font("Mont", "", 6.5)
            self.set_text_color(*INK)
            for name, lo, la in ov["cities"]:
                cx, cy = p(lo, la)
                self.set_fill_color(*MUTED)
                self.circle(cx, cy, 0.8, style="F")
                self.text(cx + 1.3, cy + 0.9, name)
            zb = mp.get("zoom_box")
            if zb:
                ax, ay = p(zb[0], zb[3])
                bx, by = p(zb[2], zb[1])
                if bx - ax < 3:
                    cxm, cym = (ax + bx) / 2, (ay + by) / 2
                    ax, bx, ay, by = cxm - 1.5, cxm + 1.5, cym - 1.5, cym + 1.5
                self.set_draw_color(*RED)
                self.set_line_width(0.5)
                self.rect(ax, ay, bx - ax, by - ay)
            f = mp.get("focus")
            if f:
                cx, cy = p(f["lon"], f["lat"])
                self.set_fill_color(*RED)
                self.circle(cx, cy, 1.0, style="F")

    def zoom_map(self, x: float, y: float, w: float, h: float):
        mp = self.m["map"]
        zb = mp.get("zoom_box")
        with self.local_context():
            self.set_fill_color(0xF7, 0xFB, 0xFB)
            self.rect(x, y, w, h, style="F")
            if not zb:
                self.set_font("Mont", "", 8)
                self.set_text_color(*MUTED)
                self.set_xy(x, y + h / 2 - 3)
                self.cell(w, 6, "No location for this report", align="C")
                return
            p, _ = self._proj(zb, x, y, w, h)
            # rectangle clip by hand: skip segments fully outside
            def inside(pt):
                return x - 2 <= pt[0] <= x + w + 2 and y - 2 <= pt[1] <= y + h + 2

            clip = self.rect_clip(x, y, w, h)
            clip.__enter__()
            for ln in mp["lines"]:
                pts = [p(lo, la) for lo, la in ln["coords"]]
                self.set_line_width(0.7 if ln["kind"] == "out" else 0.6)
                self.set_draw_color(*(RED if ln["kind"] == "out" else ORANGE))
                self.set_dash_pattern(dash=1.6, gap=1.0) if ln["kind"] == "out" else self.set_dash_pattern()
                for a, b in zip(pts, pts[1:]):
                    if inside(a) or inside(b):
                        self.line(a[0], a[1], b[0], b[1])
            self.set_dash_pattern()
            byk = {pt["key"]: pt for pt in mp["points"]}
            t = byk.get("T")
            # distance rings around the target
            km_w = (zb[2] - zb[0]) * 111.32 * math.cos(math.radians((zb[1] + zb[3]) / 2))
            r1 = next((v for v in (0.5, 1, 2, 5, 10, 20, 50, 100) if v >= km_w / 14), 200)
            x0, _ = p(zb[0], zb[1])
            x1, _ = p(zb[0] + r1 / (111.32 * math.cos(math.radians((zb[1] + zb[3]) / 2))), zb[1])
            mm_r1 = x1 - x0
            if t:
                tx, ty = p(t["lon"], t["lat"])
                for r in (2 * mm_r1, mm_r1):
                    with self.local_context(fill_opacity=0.07):
                        self.set_fill_color(*RED)
                        self.circle(tx, ty, r, style="F")
                    self.set_draw_color(*RED)
                    self.set_line_width(0.25)
                    self.set_dash_pattern(dash=0.8, gap=0.8)
                    self.circle(tx, ty, r)
                    self.set_dash_pattern()
                self.set_font("Mont", "", 6)
                self.set_text_color(*RED)
                self.text(min(tx + 2, x + w - 22), max(ty - 2 * mm_r1 - 1, y + 3), f"{r1:g} km / {2 * r1:g} km rings")
            if mp.get("arrow") and t and "P" in byk:
                px, py = p(byk["P"]["lon"], byk["P"]["lat"])
                tx, ty = p(t["lon"], t["lat"])
                d = math.hypot(tx - px, ty - py)
                if d > 6:
                    ux, uy = (tx - px) / d, (ty - py) / d
                    ex, ey = tx - ux * 4.2, ty - uy * 4.2
                    self.set_draw_color(*ORANGE)
                    self.set_line_width(0.6)
                    self.line(px + ux * 3.4, py + uy * 3.4, ex, ey)
                    self.set_fill_color(*ORANGE)
                    self.polygon([(ex + ux * 1.8, ey + uy * 1.8), (ex - uy * 1.1, ey + ux * 1.1), (ex + uy * 1.1, ey - ux * 1.1)], style="F")
            for pt in mp["points"]:
                cx, cy = p(pt["lon"], pt["lat"])
                r = 3.0 if pt["key"] == "T" else 2.5
                col = {"target": RED, "event": ORANGE, "asset": DARK}.get(pt["kind"], DARK)
                self.set_fill_color(*col)
                self.set_draw_color(*WHITE)
                self.set_line_width(0.4)
                self.circle(cx, cy, r, style="DF")
                self.set_font("Mont", "B", 6.5 if len(pt["key"]) > 1 else 7.5)
                self.set_text_color(*WHITE)
                self.set_xy(cx - r, cy - r)
                self.cell(2 * r, 2 * r, pt["key"], align="C")
            clip.__exit__(None, None, None)
            # scale bar
            self.set_draw_color(*INK)
            self.set_line_width(0.5)
            self.line(x + 4, y + h - 3, x + 4 + mm_r1, y + h - 3)
            self.set_font("Mont", "", 6.5)
            self.set_text_color(*INK)
            self.text(x + 4, y + h - 4.2, f"{r1:g} km")


# ====================================================================================== pages


def _page1(d: _Doc):
    m = d.m
    d.add_page()
    d.image(io.BytesIO(LOGO_SVG), x=LEFT, y=TOP - 1, w=10, h=10)
    d.set_xy(LEFT + 13, TOP - 0.5)
    d.set_font("Mont", "B", 22)
    d.set_text_color(*DARK)
    d.cell(d.get_string_width("GridEye "), 10, "GridEye ")
    d.set_text_color(*ORANGE)
    d.cell(0, 10, "incident report")
    d.set_xy(LEFT, TOP + 10.5)
    d.set_font("Mont", "", 9.5)
    d.set_text_color(*MUTED)
    lead = "Prepared for Elia Group security   |   "
    d.cell(d.get_string_width(lead), 5, lead)
    d.set_font("Mont", "B", 9.5)
    d.set_text_color(*ORANGE)
    d.cell(0, 5, m["banner"] or f"Generated by GridEye from {m['ref']}")

    # ---- escalation band: a table in the Elia report style (slate header row, white value row, thin grey line)
    y = TOP + 18
    hh, vh = 6.0, 13.5
    widths = [1.2, 1.05, 1.95, 0.75, 0.95, 1.1]
    tot = sum(widths)
    xs = [LEFT]
    for wv in widths:
        xs.append(xs[-1] + W * wv / tot)
    d.set_fill_color(*DARK)
    d.rect(LEFT, y, W, hh, style="F")
    level_col = _hex(m["level_colour"])
    cells = [("Incident ID", m["id"]), ("Issued", m["issued"]), ("Escalation level", None), ("Severity", f"ICS {m['ics']}"),
             ("Likelihood", m["likelihood"]), ("Validation", m["validation"].capitalize())]
    for i, (lab, val) in enumerate(cells):
        x = xs[i]
        cw = xs[i + 1] - xs[i]
        d.set_xy(x + 2, y)
        d.set_font("Mont", "B", 7.5)
        d.set_text_color(*WHITE)
        d.cell(cw - 3, hh, lab)
        if val is not None:
            size = 10
            d.set_font("Mont", "B", size)
            while d.get_string_width(val) > cw - 4 and size > 7:
                size -= 0.5
                d.set_font("Mont", "B", size)
            d.set_xy(x + 2, y + hh + 1.2)
            d.set_text_color(*DARK)
            d.cell(cw - 3, 5, val)
            if lab == "Likelihood":
                d.set_xy(x + 2, y + hh + 6.6)
                d.set_font("Mont", "", 6)
                d.set_text_color(*MUTED)
                d.multi_cell(cw - 3, 2.6, m["likelihood_note"], align="L")
        else:
            d.set_xy(x + 2, y + hh + 1.2)
            d.set_font("Mont", "B", 10.5)
            d.set_text_color(*level_col)
            d.cell(cw - 3, 5, m["level"].upper())
            # the level scale as text: the current level bold in its colour, the others grey
            size = 7
            d.set_font("Mont", "", size)
            sep = "  ·  "
            while d.get_string_width(sep.join(m["levels"])) + 4 > cw - 3 and size > 5:
                size -= 0.25
                d.set_font("Mont", "", size)
            d.set_xy(x + 2, y + hh + 7.2)
            for j, lv in enumerate(m["levels"]):
                cur = lv == m["level"]
                d.set_font("Mont", "B" if cur else "", size)
                d.set_text_color(*(level_col if cur else MUTED))
                d.cell(d.get_string_width(lv), 4, lv)
                if j < len(m["levels"]) - 1:
                    d.set_font("Mont", "", size)
                    d.set_text_color(*MUTED)
                    d.cell(d.get_string_width(sep), 4, sep)
    bh = hh + vh
    d.set_draw_color(*LINE)
    d.set_line_width(0.15)
    d.line(LEFT, y + bh, LEFT + W, y + bh)
    d.set_xy(LEFT, y + bh)

    # ---- maps
    d.h2("Map and points of threat")
    my = d.get_y()
    bw = (W - 4) / 2
    mh = 50
    for i in range(2):
        bx = LEFT + i * (bw + 4)
        d.set_draw_color(*LINE)
        d.set_line_width(0.25)
        d.rect(bx, my, bw, mh + 9)
    d.overview_map(LEFT + 1.5, my + 1.5, bw - 3, mh)
    d.zoom_map(LEFT + bw + 4 + 1.5, my + 1.5, bw - 3, mh)
    d.set_font("Mont", "", 7.5)
    d.set_text_color(*MUTED)
    cname = {"BE": "Belgium", "DE": "Germany"}[m["map"]["overview"]["country"]]
    d.set_xy(LEFT + 1.5, my + mh + 2.2)
    d.multi_cell(bw - 3, 3.3, f"{cname} – red frame marks the incident area.", align="L")
    d.set_xy(LEFT + bw + 5.5, my + mh + 2.2)
    cap = "Incident area. " + ("Arrow: event location to target. " if m["map"].get("arrow") else "") + \
          ("Red dashed: lines out in the worst case; orange: overloaded." if m["map"]["lines"] else "")
    d.multi_cell(bw - 3, 3.3, cap, align="L")
    # legend, two columns
    ly = my + mh + 11
    pts = m["map"]["points"][:6]
    half = math.ceil(len(pts) / 2)
    for i, pt in enumerate(pts):
        col, row = divmod(i, half)
        x = LEFT + col * (bw + 4)
        yy = ly + row * 5
        c = {"target": RED, "event": ORANGE, "asset": DARK}.get(pt["kind"], DARK)
        d.set_fill_color(*c)
        d.circle(x + 2, yy + 2, 2, style="F")
        d.set_font("Mont", "B", 6 if len(pt["key"]) > 1 else 6.5)
        d.set_text_color(*WHITE)
        d.set_xy(x, yy)
        d.cell(4, 4, pt["key"], align="C")
        d.set_font("Mont", "", 8.5)
        d.set_text_color(*INK)
        d.set_xy(x + 5.5, yy)
        lab = pt["label"]
        while d.get_string_width(lab) > bw - 7 and len(lab) > 10:
            lab = lab[:-2].rstrip() + "…"
        d.cell(bw - 6, 4, lab)
    d.set_xy(LEFT, ly + max(half, 1) * 5)

    # ---- situation + timeline
    sy = d.get_y()
    lw_ = W * 0.56
    rw = W - lw_ - 5
    d.h2("State and situation", gap=2.5)
    bx_y = d.get_y()
    d.set_font("Mont", "", 9.5)
    txt = f"<b>What happened.</b> {m['situation']['what_happened']}\n<b>What it means for Elia.</b> {m['situation']['what_it_means']}"
    lines = d.multi_cell(lw_ - 3, 4.4, _md(txt), dry_run=True, output="LINES", markdown=True, align="L")
    bh2 = min(len(lines) * 4.4 + 2, 70)
    d.set_xy(LEFT, bx_y + 1)
    d.set_text_color(*INK)
    d.multi_cell(lw_ - 3, 4.4, _md(txt), markdown=True, max_line_height=4.4, align="L")
    left_end = bx_y + bh2
    # timeline on the right
    d.set_xy(LEFT + lw_ + 5, sy)
    yy = sy + 2.5
    d.set_xy(LEFT + lw_ + 5, yy)
    d.set_font("Mont", "B", 11.5)
    d.set_text_color(*ORANGE)
    d.cell(40, 6, "Timeline")
    yy += 7.2
    for t in m["timeline"][:6]:
        d.set_font("Mont", "B", 8.8)
        d.set_text_color(*INK)
        d.set_xy(LEFT + lw_ + 5, yy + 0.8)
        d.cell(22, 4, t["when"])
        d.set_font("Mont", "", 8.8)
        d.set_xy(LEFT + lw_ + 28, yy + 0.8)
        n = len(d.multi_cell(rw - 24, 4, t["what"], dry_run=True, output="LINES"))
        d.multi_cell(rw - 24, 4, t["what"], align="L")
        yy += n * 4 + 1.8
        d.set_draw_color(*LINE)
        d.set_line_width(0.15)
        d.line(LEFT + lw_ + 5, yy, LEFT + W, yy)
    d.set_xy(LEFT, max(left_end, yy))

    # ---- evidence
    d.h2("Evidence", gap=3)
    rows = [[e["source"], e["finding"], e["label"]] for e in m["evidence"]]
    shown = d.table([("Source", W * 0.30), ("Finding", W * 0.70 - 26), ("Label", 26)], rows, size=8.8, tag_col=2, max_y=297 - 17)
    if shown < len(rows):
        d.set_font("Mont", "", 7.5)
        d.set_text_color(*MUTED)
        d.cell(0, 4, f"+ {len(rows) - shown} more in GridEye")


def _page2(d: _Doc):
    m = d.m
    d.add_page()
    d.set_y(TOP - 3)
    d.h2("Grid impact", "(model output)" if m["kind"] == "alert" else "(what-if model output)", gap=0)
    ky = d.get_y()
    kw = (W - 9) / 4
    for i, k in enumerate(m["kpis"]):
        x = LEFT + i * (kw + 3)
        d.set_xy(x, ky + 1)
        d.set_font("Mont", "B", 14)
        d.set_text_color(*DARK)
        d.cell(kw - 2, 6.5, k["value"])
        d.set_xy(x, ky + 7.8)
        d.set_font("Mont", "", 7.6)
        d.set_text_color(*INK)
        d.multi_cell(kw - 2, 3.2, k["label"], max_line_height=3.2, align="L")
    d.set_xy(LEFT, ky + 16)
    d.set_font("Mont", "", 7.3)
    d.set_text_color(*MUTED)
    d.multi_cell(W, 3.2, m["kpi_note"], align="L")
    # why this level
    d.set_y(d.get_y() + 1)
    steps = "; ".join(f"{s['rule']} to {s['level']}" for s in m["escalation"]["steps"])
    d.set_font("Mont", "", 8)
    d.set_text_color(*INK)
    d.multi_cell(W, 3.6, _md(f"<b>Why {m['level']}</b> ({m['sop_version']} escalation logic): {steps}."), markdown=True, align="L")

    _affected(d)

    d.h2("Teams involved", gap=2.5)
    d.table([("Team", W * 0.22), ("Role in this incident", W * 0.43), ("Channel", W * 0.22), ("Deadline", W * 0.13)],
            [[t["team"], t["role"], t["channel"], t["deadline"]] for t in m["teams"]], size=8.2, bold_first=True, hl_last=True)

    d.h2("Actions", gap=3)
    ay = d.get_y()
    cw = W / 3
    heads = [("Now", "now"), ("Next 24 h", "next"), (m["before_label"], "before")]
    d.set_fill_color(*DARK)
    d.rect(LEFT, ay, W, 6, style="F")
    yend = ay + 6
    for i, (title, key) in enumerate(heads):
        x = LEFT + i * cw
        d.set_xy(x + 2, ay)
        d.set_font("Mont", "B", 8.8)
        d.set_text_color(*WHITE)
        d.cell(cw - 3, 6, title)
        d.set_xy(x + 2, ay + 7.2)
        for it in m["actions"][key] or ["No step from the rules"]:
            d.bullet(x + 2, cw - 5, it, size=8.4, dash=RED if key == "now" else DARK)
        yend = max(yend, d.get_y())
    d.set_draw_color(*LINE)
    d.set_line_width(0.15)
    d.line(LEFT, yend + 0.5, LEFT + W, yend + 0.5)
    d.set_xy(LEFT, yend + 0.5)

    # ---- SOP + stand-down
    sy = d.get_y()
    lw_ = W * 0.60
    rw = W - lw_ - 5
    s = m["sop"]
    d.h2(f"Standard operating procedure – {s['id']}" if s else "Standard operating procedure", gap=3)
    if s:
        d.set_font("Mont", "", 7.6)
        d.set_text_color(*MUTED)
        fit = "matches every band" if s["fit"] == "exact" else f"closest rule (written for {s['written_for']})"
        d.multi_cell(lw_, 3.3, f"{s['threat_type']}: {s['situation']} – {fit}.", align="L")
        d.set_y(d.get_y() + 1)
        for n, st in enumerate(s["steps"], 1):
            d.set_x(LEFT)
            d.set_font("Mont", "B", 9)
            d.set_text_color(*ORANGE)
            d.cell(5.5, 4.2, f"{n}.")
            d.set_font("Mont", "", 9)
            d.set_text_color(*INK)
            d.multi_cell(lw_ - 6, 4.2, st, align="L")
            d.set_y(d.get_y() + 0.4)
    else:
        d.set_font("Mont", "", 9)
        d.set_text_color(*INK)
        d.multi_cell(lw_, 4.2, f"No SOP rule fits: {m['threat_why']}. Follow the actions above and the operator's own procedures.", align="L")
    left_end = d.get_y()
    # stand-down box on the right
    x = LEFT + lw_ + 5
    yy = sy + 3
    d.set_xy(x, yy)
    d.set_font("Mont", "B", 11.5)
    d.set_text_color(*ORANGE)
    d.cell(rw - 6, 6, "Stand-down criteria")
    yy += 7.2
    d.set_font("Mont", "", 9)
    n = len(d.multi_cell(rw, 4.2, m["stand_down"], dry_run=True, output="LINES"))
    bh = n * 4.2 + 1
    d.set_xy(x, yy)
    d.set_text_color(*INK)
    d.multi_cell(rw, 4.2, m["stand_down"], align="L")
    d.set_xy(LEFT, max(left_end, yy + bh) + 3)
    d.set_auto_page_break(False)  # the caveat always stays on page 2, above the footer
    d.set_y(min(d.get_y(), 297 - 14 - 11))
    # one-line caveat (the template's Sources paragraph was removed on 10 Dec by the user)
    d.set_draw_color(*LINE)
    d.line(LEFT, d.get_y(), LEFT + W, d.get_y())
    d.set_y(d.get_y() + 1.2)
    d.set_font("Mont", "", 7.3)
    d.set_text_color(*MUTED)
    demo = "Demonstration case, not a real event. " if m.get("synthetic") else ""
    d.multi_cell(W, 3.2, demo + "Rule-based report: every number comes from the GridEye rules and models named here. Thresholds, levels and roles are starting "
                         "assumptions to agree with Elia and 50Hertz security, grid operations and the authorities. It does not replace operator procedures "
                         "or the system-defence plan.", align="L")


def _affected(d: _Doc):
    """Affected assets (affected-v1): how the threat spreads, then up to 6 assets in two columns of short bullets."""
    a = d.m.get("affected") or {}
    d.h2("Affected assets", "(model estimate)", gap=2.5)
    d.set_font("Mont", "", 7.8)
    d.set_text_color(*MUTED)
    d.multi_cell(W, 3.4, a.get("rule", ""), align="L")
    items = a.get("items") or []
    if not items:
        d.set_font("Mont", "", 8.8)
        d.set_text_color(*INK)
        d.multi_cell(W, 4, "No other modelled 220-380 kV substation in range.", align="L")
        return
    y0 = d.get_y() + 1
    cw = (W - 4) / 2
    half = math.ceil(len(items) / 2)
    yend = y0
    for col in range(2):
        y = y0
        for it in items[col * half:(col + 1) * half]:
            x = LEFT + col * (cw + 4)
            parts = [f"{it['km']:g} km" if it.get("km") is not None else None, f"~{it['load_mw']:,} MW load" if it.get("load_mw") else None, *it["why"]]
            txt = f"<b>{it['name']} ({it['kv']} kV)</b> · " + " · ".join(p for p in parts if p)
            d.set_xy(x, y)
            y += d.bullet(x, cw, txt, size=8.4, dash=ORANGE if it["critical"] else DARK)
        yend = max(yend, y)
    d.set_xy(LEFT, yend)
    d.set_font("Mont", "", 7)
    d.set_text_color(*MUTED)
    d.multi_cell(W, 3, ("Orange dash = critical (380 kV, 150 MW or more, or cut off). " + a.get("note", "")).strip(), align="L")


def render(model: dict) -> bytes:
    d = _Doc(model)
    _page1(d)
    _page2(d)
    return bytes(d.output())


__all__ = ["render"]
