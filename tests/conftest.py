"""Shared test helpers: a config writer and a one-call build runner."""

from __future__ import annotations

import contextlib
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import duckdb
import pytest

from geotrustops.cli import main
from tests.fixtures.make_fixture import write_changelog, write_places

ROOT = Path(__file__).resolve().parents[1]
REAL_CONFIG = ROOT / "config" / "study_area.json"
RAW = ROOT / "data" / "raw"

# AOI used by synthetic tests: the real study AOI, so coordinates look familiar.
INSIDE = (28.18, -25.74)  # a point well inside the AOI
OUTSIDE = (28.30, -25.74)  # east of the AOI (east edge 28.205): outside the study area
METRES_PER_DEG_LAT = 6371000 * 3.141592653589793 / 180  # ~111,195 m on the haversine sphere

_duckdb_connect = duckdb.connect


def _connect_without_arrow_lambdas(*args: Any, **kwargs: Any) -> duckdb.DuckDBPyConnection:
    """A DuckDB connection that rejects the `x -> ...` lambda syntax, as DuckDB 2.0 does."""
    con = _duckdb_connect(*args, **kwargs)
    # A later DuckDB may drop the setting because it rejects arrow lambdas by default.
    with contextlib.suppress(duckdb.Error):
        con.execute("SET lambda_syntax = 'DISABLE_SINGLE_ARROW'")
    return con


@pytest.fixture(autouse=True)
def _no_arrow_lambdas(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every query the tests run, in the package and the fixtures, must use `lambda x: ...` (DuckDB 2.0 syntax)."""
    monkeypatch.setattr(duckdb, "connect", _connect_without_arrow_lambdas)


def write_config(path: Path, **overrides: Any) -> Path:
    cfg = json.loads(REAL_CONFIG.read_text(encoding="utf-8"))
    cfg.update(overrides)
    path.write_text(json.dumps(cfg), encoding="utf-8")
    return path


@pytest.fixture
def build(tmp_path: Path) -> Callable[..., tuple[int, Path]]:
    """build(prev_places, curr_places, changelog=None, **config_overrides) -> (exit_code, out_dir)."""

    def _build(
        prev: list[dict], curr: list[dict], changelog: list[dict] | None = None, **cfg: Any
    ) -> tuple[int, Path]:
        cfg.setdefault("max_excluded_share", 1.0)  # most tests exclude rows on purpose
        args = [
            "build",
            "--config",
            str(write_config(tmp_path / "cfg.json", **cfg)),
            "--prev",
            str(write_places(tmp_path / "prev.parquet", prev)),
            "--curr",
            str(write_places(tmp_path / "curr.parquet", curr)),
            "--out",
            str(tmp_path / "out"),
            "--no-history",
        ]
        if changelog is not None:
            args += ["--changelog", str(write_changelog(tmp_path / "cl.parquet", changelog))]
        return main(args), tmp_path / "out"

    return _build


def summary(out: Path) -> dict:
    return json.loads((out / "summary.json").read_text(encoding="utf-8"))


def features(out: Path) -> dict[str, dict]:
    fc = json.loads((out / "changes.geojson").read_text(encoding="utf-8"))
    return {f["id"]: f for f in fc["features"]}


def place(id_: str, lon: float = INSIDE[0], lat: float = INSIDE[1], **kw: Any) -> dict:
    return {"id": id_, "lon": lon, "lat": lat, "name": kw.pop("name", f"Place {id_}"), **kw}
