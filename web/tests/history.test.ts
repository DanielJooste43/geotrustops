// Tests for the history playback logic: the release-date clock and which records are present at a release.
// Synthetic events check each rule; the real timeline file is checked against an independent per-record count.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TIMELINE_KINDS, parseTimeline, type TimelineEvent } from "../src/contract";
import { ReleaseClock, SAME_DAY_DAYS, byRelease, presentAt, releaseDay } from "../src/history";

const [ADDED, REMOVED, MOVED] = [0, 1, 2];
it("uses the contract's kind order", () => expect(TIMELINE_KINDS).toEqual(["added", "removed", "position_changed"]));

/** [release, kind, id, lon, lat, from release, from lon, from lat, distance] */
const ev = (r: number, kind: number, id: number, lon: number, lat = 0, from: number[] | null = null): TimelineEvent => [
  r, kind, id, lon, lat, from ? from[0]! : null, from ? from[1]! : null, from ? from[2]! : null, from ? 10 : null,
];

describe("release clock", () => {
  // Monthly releases with one missing month, as in the real series (no June 2025 changelog).
  const clock = new ReleaseClock([
    { release: "2025-04-23.0" }, { release: "2025-05-21.0" }, { release: "2025-07-23.0" }, { release: "2025-08-20.1" },
  ]);

  it("reads the date from the release id", () => {
    expect(releaseDay("2025-05-21.0") - releaseDay("2025-04-23.0")).toBe(28);
    expect(() => releaseDay("latest")).toThrow(/without a date/);
  });

  it("spaces releases by real days, so a missing changelog is a longer interval", () => {
    expect(clock.days).toEqual([0, 28, 91, 119]);
    expect(clock.gapAfter(1)).toBe(63); // May → July: the June gap
    expect(clock.gapAfter(0)).toBe(28);
    expect(clock.gapAfter(3)).toBe(0);
  });

  it("maps a day to the last release on or before it", () => {
    expect(clock.releaseAt(-5)).toBe(0);
    expect(clock.releaseAt(0)).toBe(0);
    expect(clock.releaseAt(27.9)).toBe(0);
    expect(clock.releaseAt(28)).toBe(1);
    expect(clock.releaseAt(90)).toBe(1); // still May's release through the June gap
    expect(clock.releaseAt(91)).toBe(2);
    expect(clock.releaseAt(500)).toBe(3);
  });

  it("gives a release published the same day as the one before its own time, so none is skipped", () => {
    const patched = new ReleaseClock([{ release: "2025-07-23.0" }, { release: "2025-08-20.0" }, { release: "2025-08-20.1" }, { release: "2025-09-24.0" }]);
    expect(patched.days).toEqual([0, 28, 28 + SAME_DAY_DAYS, 63]);
    expect([0, 28, 28 + SAME_DAY_DAYS, 63].map((t) => patched.releaseAt(t))).toEqual([0, 1, 2, 3]);
  });

  it("refuses releases out of date order", () => {
    expect(() => new ReleaseClock([{ release: "2025-05-21.0" }, { release: "2025-04-23.0" }])).toThrow(/date order/);
  });
});

describe("records present at a release", () => {
  const events = [
    ev(0, ADDED, 1, 10),
    ev(0, ADDED, 2, 20),
    ev(1, MOVED, 1, 11, 0, [0, 10, 0]),
    ev(2, REMOVED, 2, 20),
    ev(3, ADDED, 3, 30),
    ev(3, ADDED, 2, 21), // re-added after its removal
  ];
  const grouped = byRelease(events, 4);
  const at = (i: number) => presentAt(grouped, i).map((p) => [p.rid, p.lon, p.current]);

  it("keeps each record at its latest position, brighter only in the release of its event", () => {
    expect(at(0)).toEqual([[1, 10, true], [2, 20, true]]);
    expect(at(1)).toEqual([[1, 11, true], [2, 20, false]]); // record 2 persists, not faded out
  });

  it("shows a removal in its own release, then drops the record", () => {
    const r2 = presentAt(grouped, 2);
    expect(r2.map((p) => [p.rid, p.current, p.kind])).toEqual([[1, false, MOVED], [2, true, REMOVED]]);
    expect(at(3)).toEqual([[1, 11, false], [2, 21, true], [3, 30, true]]);
  });

  it("keeps a record with no later events on the map, however many releases pass", () => {
    const quiet = byRelease([ev(0, ADDED, 7, 70), ev(5, ADDED, 8, 80)], 6);
    expect(presentAt(quiet, 5).map((p) => [p.rid, p.lon, p.current])).toEqual([[7, 70, false], [8, 80, true]]);
  });

  it("does not depend on the order of events within a release", () => {
    const shuffled = byRelease([...events].reverse(), 4);
    for (let i = 0; i < 4; i++) expect(presentAt(shuffled, i)).toEqual(presentAt(grouped, i));
  });
});

describe("real timeline file", () => {
  const read = (p: string) => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8")) as unknown;
  const tl = parseTimeline(read("../../out_timeline/timeline.json"));
  const grouped = byRelease(tl.events, tl.releases.length);

  it("has a clock in date order with the June 2025 gap, and shows every release", () => {
    const clock = new ReleaseClock(tl.releases);
    const shown = new Set<number>();
    for (let t = 0; t <= clock.span; t += 0.5) shown.add(clock.releaseAt(t));
    expect(shown.size).toBe(tl.releases.length); // 2025-08-20.0 and .1 share a date; both get time on screen
    const may = tl.releases.findIndex((r) => r.release.startsWith("2025-05"));
    expect(tl.releases[may + 1]!.release.startsWith("2025-07")).toBe(true);
    expect(clock.gapAfter(may)).toBeGreaterThan(55);
  });

  it("agrees with an independent per-record count at every release", () => {
    // Independent method: for each record, its last event at or before release i decides whether it is shown.
    const lastByRecord = new Map<number, TimelineEvent[]>();
    for (const e of tl.events) (lastByRecord.get(e[2]) ?? lastByRecord.set(e[2], []).get(e[2])!).push(e);
    for (let i = 0; i < tl.releases.length; i++) {
      let expected = 0;
      let current = 0;
      for (const list of lastByRecord.values()) {
        const upto = list.filter((e) => e[0] <= i);
        if (upto.length === 0) continue;
        const last = upto.reduce((a, b) => (b[0] >= a[0] ? b : a));
        if (last[1] === REMOVED && last[0] < i) continue;
        expected += 1;
        if (list.some((e) => e[0] === i)) current += 1;
      }
      const present = presentAt(grouped, i);
      expect(present.length, `release ${tl.releases[i]!.release}`).toBe(expected);
      expect(present.filter((p) => p.current).length).toBe(current);
    }
  });

  it("marks as current exactly the records the release row counts", () => {
    for (let i = 0; i < tl.releases.length; i++) {
      const r = tl.releases[i]!;
      const ids = new Set(grouped[i]!.map((e) => e[2]));
      const current = presentAt(grouped, i).filter((p) => p.current).length;
      expect(current).toBe(ids.size);
      expect(grouped[i]!.length).toBe(r.added + r.removed + r.position_changed); // counts come from the export
    }
  });
});
