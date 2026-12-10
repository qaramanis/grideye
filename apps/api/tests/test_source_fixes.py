"""Fixes for the sources that failed live (10 Dec 2026): the 50Hertz GDELT query, a feed with one malformed item, Dresden's
block layout, and sources that cannot work from the cloud hosts or without credentials."""

from __future__ import annotations

from sqlalchemy import select

from app.core.models import Source
from app.ingestion.adapters import parse_feed
from app.risk.demo_forecast import _block_rows, berlin_rows
from app.seed.seed import GDELT_50HZ_QUERY, SWITCHED_OFF, sync_reference


def test_50hertz_gdelt_query_is_short_plain_ascii():
    assert len(GDELT_50HZ_QUERY) <= 220
    assert GDELT_50HZ_QUERY.isascii()
    assert '"' not in GDELT_50HZ_QUERY  # no quoted phrases
    assert GDELT_50HZ_QUERY.count("(") == GDELT_50HZ_QUERY.count(")") == 2
    assert "sourcecountry:germany" in GDELT_50HZ_QUERY


BROKEN_FEED = b"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>The Brussels Times</title>
<item><title>Police prepare for farmers' protest in Brussels</title><link>https://www.brusselstimes.com/1</link>
<pubDate>Wed, 10 Dec 2026 08:00:00 +0000</pubDate><description>Tractors expected near the EU quarter.</description></item>
<item><title>Broken item</title><link>https://www.brusselstimes.com/2</link><description><p>unclosed paragraph</description></item>
<item><title>Drone sighted over Doel</title><link>https://www.brusselstimes.com/3</link><description>Flight ban in force.</description></item>
</channel></rss>"""


def test_feed_with_one_malformed_item_keeps_the_good_items():
    items = parse_feed(BROKEN_FEED)
    titles = [i.title for i in items]
    assert "Police prepare for farmers' protest in Brussels" in titles
    assert "Drone sighted over Doel" in titles


DRESDEN_LIKE = """<html><body><table><tr><td>Landeshauptstadt Dresden - www.dresden.de</td><td></td></tr></table>
<div class="content"><h2>Versammlungen in Dresden</h2><p>Der Datensatz wird einmal täglich bis 8 Uhr aktualisiert.</p>
<div class="entry"><strong>12.12.2026</strong><div>14:00 - 17:00 Uhr</div><div>Gegen Stromtrassen und Netzausbau</div><div>Theaterplatz</div></div>
<div class="entry"><strong>13.12.2026</strong><div>10:00 bis 12:00</div><div>Klimastreik: Kohleausstieg jetzt</div></div>
<div class="entry"><strong>14.12.2026</strong></div>
</div><script>var x = "01.01.2026 not an assembly";</script></body></html>"""


def test_dresden_block_layout_gives_assemblies():
    raw = _block_rows(DRESDEN_LIKE)
    rows = berlin_rows(raw)
    assert [r["date"] for r in rows] == ["2026-12-12", "2026-12-13"]
    assert rows[0]["from"] == "14:00" and rows[0]["to"] == "17:00"
    assert "Stromtrassen" in rows[0]["topic"]
    assert "Kohleausstieg" in rows[1]["topic"]


def test_sources_that_cannot_work_are_switched_off_with_a_reason(db):
    sync_reference(db)
    db.flush()
    by_key = {s.key: s for s in db.scalars(select(Source))}
    for key in SWITCHED_OFF:
        if key in by_key:
            assert by_key[key].is_active is False
            assert "Switched off:" in by_key[key].terms_note
    for key in ("reddit-belgium", "reddit-germany", "x-institutions", "meta-institutions"):
        assert by_key[key].is_active is False, key
        assert "Not connected" in by_key[key].terms_note
    # Running it again does not stack the reason.
    sync_reference(db)
    db.flush()
    assert by_key["reddit-belgium"].terms_note.count("Switched off:") == 1
    db.rollback()
