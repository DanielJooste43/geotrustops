"""The YAML under .github/ parses, and issue forms carry the keys GitHub requires.

A syntax error or a missing key in an issue form otherwise shows up only when someone opens the new-issue page;
a broken workflow or Dependabot file only after it is merged. Rules checked for issue forms (GitHub's issue-form
syntax): top-level `name`, `description` and a non-empty `body`; every body item has a known `type`; `markdown`
items have `attributes.value`; other items have `attributes.label`, and dropdowns and checkboxes have options; ids
are unique. The chooser file (`config.yml`) has a boolean `blank_issues_enabled` and complete contact links.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
import yaml

from tests.conftest import ROOT

GITHUB = ROOT / ".github"
TEMPLATES = GITHUB / "ISSUE_TEMPLATE"
ITEM_TYPES = {"markdown", "textarea", "input", "dropdown", "checkboxes"}
ALL_YAML = sorted(p for p in GITHUB.rglob("*") if p.suffix in {".yml", ".yaml"})
FORMS = sorted(p for p in TEMPLATES.glob("*.yml") if p.name != "config.yml")


def load(path: Path) -> Any:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def form_problems(doc: Any) -> list[str]:
    """Problems with one issue form, empty if it follows the rules in the module docstring."""
    if not isinstance(doc, dict):
        return ["not a mapping"]
    problems = [f"missing `{k}`" for k in ("name", "description") if not doc.get(k)]
    body = doc.get("body")
    if not isinstance(body, list) or not body:
        return [*problems, "`body` must be a non-empty list"]
    ids: list[str] = []
    for i, item in enumerate(body):
        where = f"body[{i}]"
        if not isinstance(item, dict) or item.get("type") not in ITEM_TYPES:
            problems.append(f"{where}: `type` must be one of {sorted(ITEM_TYPES)}")
            continue
        attrs = item.get("attributes") or {}
        if item["type"] == "markdown":
            if not attrs.get("value"):
                problems.append(f"{where}: markdown needs `attributes.value`")
            continue
        if not attrs.get("label"):
            problems.append(f"{where}: needs `attributes.label`")
        if item["type"] in {"dropdown", "checkboxes"} and not attrs.get("options"):
            problems.append(f"{where}: needs `attributes.options`")
        if "id" in item:
            ids.append(str(item["id"]))
    problems += [f"duplicate id `{x}`" for x in sorted({x for x in ids if ids.count(x) > 1})]
    return problems


def config_problems(doc: Any) -> list[str]:
    """Problems with the issue-template chooser file."""
    if not isinstance(doc, dict):
        return ["not a mapping"]
    problems = []
    if not isinstance(doc.get("blank_issues_enabled"), bool):
        problems.append("`blank_issues_enabled` must be true or false")
    for i, link in enumerate(doc.get("contact_links") or []):
        missing = [
            k for k in ("name", "url", "about") if not (isinstance(link, dict) and link.get(k))
        ]
        if missing:
            problems.append(f"contact_links[{i}]: missing {missing}")
    return problems


def test_there_is_yaml_to_check():
    assert {p.name for p in FORMS} == {"bug_report.yml", "data_question.yml"}
    assert len(ALL_YAML) >= 6  # forms, chooser, three workflows, Dependabot


@pytest.mark.parametrize("path", ALL_YAML, ids=lambda p: p.relative_to(GITHUB).as_posix())
def test_github_yaml_parses(path: Path):
    assert isinstance(load(path), dict), f"{path.name}: top level must be a mapping"


@pytest.mark.parametrize("path", FORMS, ids=lambda p: p.name)
def test_issue_form_has_the_keys_github_requires(path: Path):
    assert form_problems(load(path)) == []


def test_issue_chooser_config_is_complete():
    assert config_problems(load(TEMPLATES / "config.yml")) == []


def test_security_reports_have_one_route_on_the_new_issue_page():
    # With private vulnerability reporting on, GitHub adds its own "Report a security vulnerability" link to the
    # chooser; a contact link to the same advisory form would list the route twice.
    links = load(TEMPLATES / "config.yml").get("contact_links") or []
    assert not [link for link in links if "/security/advisories" in str(link.get("url", ""))]


@pytest.mark.parametrize(
    ("broken", "expected"),
    [
        (
            {"description": "d", "body": [{"type": "textarea", "attributes": {"label": "x"}}]},
            "missing `name`",
        ),
        ({"name": "n", "description": "d", "body": []}, "`body` must be a non-empty list"),
        ({"name": "n", "description": "d", "body": [{"type": "text"}]}, "`type` must be one of"),
        (
            {"name": "n", "description": "d", "body": [{"type": "input", "attributes": {}}]},
            "needs `attributes.label`",
        ),
        (
            {
                "name": "n",
                "description": "d",
                "body": [{"type": "dropdown", "attributes": {"label": "x"}}],
            },
            "needs `attributes.options`",
        ),
        (
            {"name": "n", "description": "d", "body": [{"type": "markdown", "attributes": {}}]},
            "`attributes.value`",
        ),
        (
            {
                "name": "n",
                "description": "d",
                "body": [
                    {"type": "input", "id": "a", "attributes": {"label": "x"}},
                    {"type": "input", "id": "a", "attributes": {"label": "y"}},
                ],
            },
            "duplicate id `a`",
        ),
    ],
)
def test_a_broken_form_is_reported(broken: dict[str, Any], expected: str):
    assert any(expected in p for p in form_problems(broken))


def test_broken_yaml_fails_to_parse(tmp_path: Path):
    bad = tmp_path / "bad.yml"
    bad.write_text(
        "name: Bug report\nbody:\n  - type: textarea\n   attributes: {label: x}\n", encoding="utf-8"
    )
    with pytest.raises(yaml.YAMLError):
        load(bad)
