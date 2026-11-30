"""Download the Overture context layers used by the stacked-coordinates cascade (investigation I-1).

Divisions (points), buildings and transportation (connectors, segments), for the extraction bbox only, from the
same pinned releases as the places. ODbL (© OpenStreetMap contributors, Overture Maps Foundation); used for
internal analysis only and not redistributed. Each file gets a manifest with its source URI and SHA-256.

Usage: python scripts/investigate/fetch_context_layers.py [--source auto|s3|archive] [release ...]
(default: both configured releases; auto reads S3 and falls back to the private archive, which holds the layers
of the release behind out_triage/stack_causes.json; see README, Reproducibility)
Output: data/raw/context/<release>/<type>/data.parquet (+ manifest.json; git-ignored)
"""

from __future__ import annotations

import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from geotrustops.config import load_config  # noqa: E402
from geotrustops.extract import Archive, ExtractError, context_path, download  # noqa: E402

URI = "s3://overturemaps-us-west-2/release/{release}/theme={theme}/type={type}/*.parquet"
LAYERS = [
    ("divisions", "division", 'id, geometry, subtype, names."primary" AS name, bbox'),
    (
        "buildings",
        "building",
        'id, geometry, height, num_floors, class, subtype, names."primary" AS name, bbox',
    ),
    ("transportation", "connector", "id, geometry, bbox"),
    ("transportation", "segment", 'id, geometry, subtype, class, names."primary" AS name, bbox'),
]


def main(argv: list[str]) -> int:
    source = "auto"
    if argv[:1] == ["--source"] and len(argv) > 1:
        source, argv = argv[1], argv[2:]
    if source not in ("auto", "s3", "archive"):
        print(f"unknown --source {source}", file=sys.stderr)
        return 2
    cfg = load_config(ROOT / "config" / "study_area.json")
    releases = argv or [cfg.prev_release, cfg.curr_release]
    store = Archive(ROOT / "data" / "archive.json")
    con: duckdb.DuckDBPyConnection | None = None

    def connect() -> duckdb.DuckDBPyConnection:
        nonlocal con
        if con is None:
            con = duckdb.connect()
            con.execute("INSTALL httpfs; LOAD httpfs;")
            con.execute("SET s3_region = $r", {"r": cfg.s3_region})
        return con

    try:
        for release in releases:
            for theme, typ, select in LAYERS:
                out = context_path(ROOT / "data" / "raw", release, typ)
                if out.exists():
                    print(f"skip: {out.relative_to(ROOT)} exists")
                    continue
                kind = f"context:{typ}"
                if source == "archive":
                    m = store.restore(kind, release, cfg.extraction_bbox, out)
                else:
                    uri = URI.format(release=release, theme=theme, type=typ)
                    meta = {"kind": kind, "release": release, "licence": "ODbL-1.0"}
                    try:
                        m = download(connect(), uri, select, cfg.extraction_bbox, out, meta)
                    except (ExtractError, duckdb.Error) as exc:
                        if source == "s3":
                            raise
                        print(f"S3 could not provide {kind} {release} ({exc}); trying the archive")
                        m = store.restore(kind, release, cfg.extraction_bbox, out)
                print(f"{release} {typ}: {m['row_count']} rows, {m['bytes']} B")
    except (ExtractError, duckdb.Error) as exc:
        print(f"FAILED: {exc}", file=sys.stderr)
        return 2
    finally:
        if con is not None:
            con.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
