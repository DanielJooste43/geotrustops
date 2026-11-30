# GeoTrustOps

[![ci](https://github.com/DanielJooste43/geotrustops/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/DanielJooste43/geotrustops/actions/workflows/tests.yml)

**Change review and quality triage for map-data releases.** GeoTrustOps helps someone evaluating
[Overture Maps](https://overturemaps.org/) places for an area answer two questions quickly: **what really changed
between two releases** (every record classified, the counts reconciled, the result cross-checked against Overture's
own changelog), and **which records show warning signs worth a manual look** (for example, many places stacked on
one point).

**Live map: <https://danieljooste43.github.io/geotrustops/>** (central Pretoria, Overture releases 2026-10-21.0 →
2026-11-18.0). The **[case study](docs/case_study.md)** covers the problem, method, results, verification and limits
on one page.

[![The web map: changed place records in central Pretoria by change type, with stacked-place quality flags](docs/images/map-change-types.jpg)](https://danieljooste43.github.io/geotrustops/)

> **Status: validated demo.** The pipeline, its verification and the web map are complete for one study area and two
> release pairs. It is a reproducible case study, not a hosted service: it does not fetch new releases on its own.

Built with Python 3.12, DuckDB SQL, GeoParquet on S3, TypeScript and MapLibre GL JS; tested in GitHub Actions
(full list under [Stack](#stack)).

## Why

Overture publishes a changelog with every release. For central Pretoria (Oct → Nov 2026) it marks **79% of places
as changed** (`data_changed`). Most of that is not a change anyone needs to review:

| | Places (study area) |
|---|---|
| Overture's changelog marks as changed | 4,721 |
| **Material changes** found by GeoTrustOps (moved more than 25 m, or renamed / recategorised) | **227** (3.8% of the 5,967 place records in the study area across both releases) |
| Shifted 5–25 m without a rename or recategorisation, reported separately | 109 |
| Address changes that were only a reformatted province code (`GP` became `ZA-GP`) | 4,450 |
| Phone changes that were only a reformatted number (local to international, `+27…`) | 314 |

The changelog answers *"did any column change?"*; GeoTrustOps answers *"which changes matter, by how much, from
what to what?"*, and works for any two snapshots, including sources that publish no changelog. Added and removed
records (232 and 228) are reported separately: they agree one-to-one with the changelog, so the review effort lies in
telling real moves and renames apart from format noise.

**Terms used here.** `data_changed` is the label Overture's changelog gives a record when any of its columns
changed. *Moved* means the position changed by more than 25 m and *shifted* by 5–25 m. To *reconcile* is to
count the same population a second, independent way and require both counts to match; there are 10 such count
checks. An *excluded* record is set aside with a reason (no id, a duplicate id, no valid point).

## What it does

```mermaid
flowchart LR
  S3[("Overture S3<br/>2 pinned releases")] --> X["extract study area<br/>+ ~1 km buffer"]
  X --> N[normalise] --> V["validate<br/>(exclusion reasons)"]
  V --> M["match by stable id"] --> C[classify]
  C --> R{"reconcile<br/>10 count checks"}
  R -- all hold --> K["changelog cross-check"] --> E[["export to out/"]]
  R -- any fails --> F["write nothing,<br/>keep previous outputs"]
  E --> W["web map"]
  Q[("Overture context layers<br/>buildings, roads, boundaries")] --> T["stacked-place triage"] --> W
  L[("Overture changelogs<br/>29 releases")] --> H["record history"] --> W
```

**1. What changed** (`geotrustops build`)
- **One change type per record**, first match wins: `excluded`, `added`, `removed`, `moved` (more than 25 m),
  `attribute_changed` (renamed or recategorised), `shifted` (5–25 m), `unchanged`.
- **Flags** for what else changed: kind of rename (case/spacing, punctuation, expanded/trimmed, different), category,
  operating status, contact fields, format-only migrations, crossing the study-area boundary.
- **Fails safe:** a run that excludes more than 5% of a release, or where any reconciliation identity fails, writes
  nothing and keeps the previous outputs. The same inputs give byte-identical outputs.

**2. Which records show warning signs**
- **Stacked places** ([`scripts/investigate/stack_causes.py`](scripts/investigate/stack_causes.py)): places chained
  within 2 m of each other in the current release (one group holds 143 places), each group with a likely cause from simple checks against Overture's
  buildings, roads and boundaries, and a manual-inspection flag. There is no severity score: the aim is to point a
  reviewer at the groups worth checking. It is a script rather than part of the `geotrustops` command because it
  began as an investigation with pre-registered rules, needs Overture's context layers, and writes its own ODbL
  file (`out_triage/`).
- **Record stability** (`geotrustops timeline`): each record's position in every release since July 2024, from
  Overture's changelogs. A record that keeps changing position is a warning sign of its own: Pretoria Zoo's record,
  for example, alternates between two positions 62.7 m apart in most releases since September 2025.

**The web map** shows both: change records by type, a before/after divider between the two releases, the record
history played back release by release, and the stacked-place flags. Every record opens a panel with its previous
and current values and positions.

## Limitations

- **One study area** (central Pretoria, about 3.7 × 2.9 km) and **places only**; two release pairs are processed.
- **Matching is by Overture's stable id only.** A place that gets a new id is reported as one removal plus one
  addition; no fuzzy name or location matching is attempted.
- **The 25 m and 5 m thresholds are illustrative**, chosen for an urban street grid and documented as such; they are
  configuration, not truth.
- These are **map-record** changes: `added` ≠ a business opened, `removed` ≠ closed, `moved` ≠ the old position was
  wrong. Quality flags mean "worth a manual look", not "wrong".
- The record history depends on Overture's changelogs, which have gaps (no June 2025 changelog; some releases
  publish only unchanged records); the history view marks those releases instead of showing zeros.
- Reproducing the committed outputs after Overture removes a release from S3 needs the private archive described
  under [Reproducibility](#reproducibility).

## Quick start

Tested on Windows 10 with Python 3.12 (PowerShell). On Linux or macOS use `.venv/bin/` instead of `.venv\Scripts\`;
CI runs the same install and tests on Ubuntu.

```powershell
python -m venv .venv
.venv\Scripts\pip install -e ".[dev]"
.venv\Scripts\geotrustops fetch      # pinned extracts from Overture S3 -> data/raw (not committed), ~2 min;
                                     # S3 keeps a release ~60 days, then fetch needs the archive (see Reproducibility)
.venv\Scripts\geotrustops build      # -> out/changes.geojson, out/summary.json, out/qa_report.md
.venv\Scripts\geotrustops timeline --fetch   # changelog of every release -> out_timeline/timeline.json, ~10 min
.venv\Scripts\python -m pytest       # real-data tests are skipped if data/raw is absent
```

A second release pair: `geotrustops build --config config/pair_sep_oct.json`.
Inspect any record against the raw data: `python scripts/lookup_id.py <overture-id>`.

**Coordinates and units:** WGS 84 longitude/latitude (EPSG:4326) throughout; distances in metres by the haversine
formula on a 6,371 km sphere: within about 0.5% of the ellipsoidal distance, so about 0.1 m near the 25 m threshold
and about 2 m for the largest moves of about 400 m ([data contract §3](docs/data_contract.md)).

## Reproducibility

Overture keeps each release on S3 for at most 60 days, partly to honour data-protection removal requests, so the
pinned releases used here will disappear from the public bucket. Their extracts are therefore **not** republished:
they include business contact fields (phones, emails, websites, social links) that the outputs leave out.

- Every input is listed with its size and SHA-256 in [`data/archive.json`](data/archive.json): the five extracts
  behind the two release pairs, the changelogs of the 29 timeline releases, and the four context layers (divisions,
  buildings, road connectors and segments; ODbL) behind the quality-flag file.
- The files themselves are kept in a private archive. While S3 still serves a file, `geotrustops fetch` and
  `geotrustops timeline --fetch` read S3; when it no longer does, they restore the file from the archive
  (`GEOTRUSTOPS_ARCHIVE_REPO`, `GEOTRUSTOPS_ARCHIVE_TOKEN`) and accept it only if size and SHA-256 match the
  committed manifest. `--source s3` or `--source archive` forces one source; the context layers use
  `python scripts/investigate/fetch_context_layers.py` with the same option.
- Every Monday a scheduled workflow restores all of these from the archive, rebuilds both release pairs, the release
  timeline and the quality-flag file, and checks that they match the committed `out/`, `out_pairs/`,
  `out_timeline/` and `out_triage/` files byte for byte.
- **Access for verification is available on request** (open an issue).

### How long the archive is kept, and why

The archive has one job: to let anyone check that the published results really come from the data they name. It
is not a second copy of Overture, so it follows the same idea as Overture's own deletion of old releases.

- **Twelve months at most.** Overture deletes old releases partly so that people and businesses can have their
  details removed. Keeping copies forever would undo that. The files now in the archive will be deleted by
  27 November 2027, twelve months after the v1.0 release.
- **Removal on request, any time before that.** Any record is removed from the archive on request: open an issue
  with the "Data question or record removal" form.
- **What happens when the twelve months are up.** One of two things:
  1. *Refresh:* the results are rebuilt from newer Overture releases. The new extracts replace the old ones in the
     archive, the old ones are deleted, and the twelve months start again.
  2. *Retire:* the archive is deleted. The published results stay, with the SHA-256 of every input, but they can no
     longer be rebuilt from the original data. The weekly check then runs the test suite only, which uses small
     made-up data.

  This section will say which of the two happened, and when.

## Outputs

| File | For |
|---|---|
| `out/changes.geojson` | one point per changed place with before/after values, distance and flags (GeoJSON) |
| `out/summary.json` | counts, flags, reconciliation results, changelog cross-check, input hashes |
| `out/qa_report.md` | the same for a human reviewer: largest moves, renames by kind, exclusions, mismatches |
| `out_pairs/<prev>__<curr>/` | the same three files for the second release pair (Sep → Oct 2026) |
| `out_timeline/timeline.json` | record history: per-release counts and every added, removed or repositioned record in the study area across 29 releases since July 2024, from Overture's changelogs (data contract §12) |
| `out_triage/stack_causes.json` | quality triage: stacked places, each group with a likely cause and a manual-inspection flag (separate ODbL database; see [DATA_LICENSE.md](DATA_LICENSE.md)) |

## Web map

`web/` is a one-screen map of the exported files: change records by type (shape and colour), a before/after divider
between the two releases, a history view that plays the record history back release by release, quality flags for
stacked places, a record panel with previous and current values, positions and the record's position by release, a
keyboard-accessible records list, and a provenance panel with release ids, input checksums, reconciliation and the
changelog cross-check.

![Before/after view: earlier-release positions left of the divider, later-release positions right of it](docs/images/map-before-after.jpg)

It reads `out/changes.geojson`, `out/summary.json`, `out_triage/stack_causes.json` and `out_timeline/timeline.json`
only, and every number it shows comes from `summary.json` (or, for quality flags and history, from the triage and
timeline files): it never recomputes a classification or a count ([ADR 0004](docs/decisions/0004-engine-interface-separation.md)). A typed adapter validates the files against
the data contract and refuses to draw data that does not match.

```powershell
cd web
npm ci
npm run dev        # local map at the address it prints
npm test           # adapter and view tests, including checks against the committed exports
npm run licenses   # declared licence of every package; shipped code must be permissive
npm run build      # type check and production build into web/dist
```

The basemap is OpenFreeMap's Dark style (no key); if it cannot be loaded, the records are shown on a plain
background. Attribution stays visible on every screen size.

## How the results are verified

| Check | Independent because |
|---|---|
| Unit and pipeline tests ([`tests/test_pipeline.py`](tests/test_pipeline.py)) | include fault injection: deliberately broken classifications must fail reconciliation |
| Contract tests ([`tests/contract/`](tests/contract/)) | written from the specification alone, without reading the implementation |
| Golden records ([`tests/golden/`](tests/golden/)) | real places classified by hand from raw data before the pipeline's answers were seen (11/11 agree) |
| Overture changelog cross-check (`changelog_check` in [`out/summary.json`](out/summary.json)) | produced by Overture, not by this project (0 mismatches on both release pairs) |
| Weekly real-data run ([`.github/workflows/real-data.yml`](.github/workflows/real-data.yml)) | restores the hash-pinned inputs, runs the real-data tests and requires the rebuilt outputs to match the committed ones byte for byte |

Every pull request also runs the `lint`, `types` and `pytest` checks and receives an AI-assisted code review (Codex)
before merge, guided by the project's review rules in [`AGENTS.md`](AGENTS.md). Findings are verified before they are
acted on; review complements the checks above and does not replace them.

What each of these caught is in [`docs/engineering_review_log.md`](docs/engineering_review_log.md).

## Repository map

| Path | What it is |
|---|---|
| `src/geotrustops/` | the pipeline: `extract`, `pipeline` (SQL in DuckDB; each table states its row grain), `export`, `timeline`, `cli` |
| `tests/` | unit, pipeline, contract, golden-record and real-data tests |
| `config/` | study area, release pairs and timeline settings (no secrets) |
| `out/`, `out_pairs/` | committed change outputs; rebuilt byte for byte from the archived extracts and compared by the real-data workflow |
| `out_timeline/`, `out_triage/` | committed history and quality-flag outputs; rebuilt byte for byte from the archived changelogs and context layers and compared by the real-data workflow |
| `web/` | the web map (TypeScript, MapLibre GL JS); reads the committed outputs only |
| `scripts/investigate/` | the stacked-place triage and the investigations behind it |
| `scripts/history/` | the first feasibility probes, kept as a record of how the project started (not part of the pipeline) |
| `runs/history.jsonl` | one line per distinct run (inputs, config, version, counts), behind the [calibration log](docs/calibration_log.md) |
| `data/archive.json` | sizes and SHA-256 of every archived input (the files themselves are not committed) |
| `AGENTS.md` | contributor and code-review rules |

## Documentation

- [Case study](docs/case_study.md): the problem, approach, results, verification and limitations on one page
- [Methodology](docs/methodology.md): the logic stage by stage, with real examples
- [Data contract](docs/data_contract.md): the exact rules, tagged as generic, Overture-specific or South Africa-specific
- [Decision records](docs/decisions/): positioning, rule review, rule layers, engine/interface separation, naming
- [Engineering review log](docs/engineering_review_log.md): real defects and which check caught each
- [Source manifest](docs/source_manifest.md): the pinned releases, their schema and checksums
- [Calibration log](docs/calibration_log.md): each threshold and the evidence behind it
- [Investigation backlog](docs/investigation_backlog.md): open leads in the data, with pre-registered checks
- [Contributing](CONTRIBUTING.md): setup, checks and how changes are reviewed
- [Security](SECURITY.md): how to report a vulnerability privately
- [Accessibility](ACCESSIBILITY.md): what the map supports, how it was checked and its known limits

## Stack

Python 3.12, DuckDB (SQL, `spatial`, `httpfs`), GeoParquet on S3, pytest, ruff, mypy (strict), TypeScript,
MapLibre GL JS, GitHub Actions and Pages.

## Third-party tools and services

Each was checked against its own licence before use. Only MapLibre GL JS is shipped to visitors of the web map,
with its licence. Exact versions are pinned in [`pyproject.toml`](pyproject.toml),
[`web/package-lock.json`](web/package-lock.json) and the workflow files (Actions by commit SHA); monthly update pull
requests change them there, and a dependency with a new licence is checked before such an update is merged.

| Component | Used for | Licence |
|---|---|---|
| DuckDB and its `spatial` / `httpfs` extensions | SQL engine, geometry, S3 reads | MIT |
| Python 3.12 | runtime | PSF-2.0 |
| hatchling | build backend | MIT |
| pytest, pytest-cov | tests, coverage | MIT |
| ruff | lint and formatting | MIT |
| PyYAML (with libyaml) | test-only: checks that the YAML under `.github/` parses and that issue forms have the keys GitHub requires | MIT |
| mypy | static type checking | MIT (some bundled files PSF-2.0) |
| GitHub Actions: `actions/checkout`, `actions/setup-python`, `actions/setup-node`, `actions/upload-artifact` | CI (pinned to commit SHAs) | MIT |
| GitHub Actions: `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages` | web map deployment (pinned to commit SHAs) | MIT |
| GitHub Pages | hosting of the web map | GitHub Terms of Service; data licences as above |
| Dependabot (GitHub) | monthly grouped version-update pull requests for Python, web and Actions dependencies ([`.github/dependabot.yml`](.github/dependabot.yml)); nothing installed, no cost | GitHub Terms of Service |
| Overture Maps data via AWS Open Data | source data | see [DATA_LICENSE.md](DATA_LICENSE.md) |
| Overture divisions, buildings and transportation themes | context layers for the quality-triage checks; layers not redistributed, derived results in `out_triage/` | ODbL 1.0; see [DATA_LICENSE.md](DATA_LICENSE.md) |
| MapLibre GL JS | web map rendering (shipped) | BSD-3-Clause |
| TypeScript, Vite, Vitest, Node.js (LTS) | web map build and tests (not shipped) | Apache-2.0 / MIT / MIT / MIT; Vite's CSS minifier `lightningcss` is MPL-2.0, used at build time only |
| OpenFreeMap (Dark style, hosted tiles) | basemap | free service, no key; style BSD-3-Clause code and CC BY 4.0 design; map data © OpenStreetMap contributors (ODbL), © OpenMapTiles |
| GitHub Releases (private repository) | archive of the pinned extracts | GitHub Terms of Service; data licences as above |

## Data and licence

Code: MIT ([LICENSE](LICENSE)). Data is **not** MIT: it is derived from Overture Maps Foundation releases and keeps
each source's licence (CDLA-Permissive-2.0, Apache-2.0, CC0-1.0), named in every output feature's `source_licences`.
Licence texts, the Foursquare notice and how to attribute: [DATA_LICENSE.md](DATA_LICENSE.md), [NOTICE](NOTICE), [LICENSES/](LICENSES/).
