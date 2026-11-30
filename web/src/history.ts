// Release-history logic for the playback (data contract §12), kept free of the map so it can be tested.
// Inputs: the validated timeline. Outputs: a clock on release dates, and the records present at a release.
// Honesty rules: release ids carry the release date, so the clock spaces releases by real days (a missing
// changelog becomes a longer interval, not a stall); positions are per release, so a record steps from one release
// position to the next. Nothing here creates or drops records: presence follows the exported events only.
import { TIMELINE_KINDS, type TimelineEvent, type TimelineRelease } from "./contract";

const DAY_MS = 86_400_000;
const RELEASE_DATE = /^(\d{4})-(\d{2})-(\d{2})\./;
const ADDED = TIMELINE_KINDS.indexOf("added");
const REMOVED = TIMELINE_KINDS.indexOf("removed");
const MOVED = TIMELINE_KINDS.indexOf("position_changed");

/** Days since 1970-01-01 (UTC) of a release id such as "2026-11-18.0". */
export function releaseDay(release: string): number {
  const m = RELEASE_DATE.exec(release);
  if (!m) throw new Error(`release id without a date: ${release}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
}

/** Clock days given to a release published on the same day as the one before (e.g. a .1 patch release). */
export const SAME_DAY_DAYS = 14;

/**
 * A clock in days from the first release; each release starts at its own date and lasts until the next one.
 * A release dated the same day as the one before starts SAME_DAY_DAYS later instead, so every release is shown.
 */
export class ReleaseClock {
  /** Day offset of each release from the first (strictly increasing). */
  readonly days: number[];

  constructor(releases: Pick<TimelineRelease, "release">[]) {
    const d = releases.map((r) => releaseDay(r.release));
    for (let i = 1; i < d.length; i++) {
      if (d[i]! < d[i - 1]!) throw new Error("releases are not in date order");
    }
    this.days = [];
    d.forEach((x, i) => {
      const date = x - d[0]!;
      this.days.push(i === 0 ? 0 : Math.max(date, this.days[i - 1]! + (date <= this.days[i - 1]! ? SAME_DAY_DAYS : 0)));
    });
  }

  get span(): number {
    return this.days[this.days.length - 1]!;
  }

  /** Index of the release shown at day t: the last release whose date is on or before t (clamped to the series). */
  releaseAt(t: number): number {
    let lo = 0;
    let hi = this.days.length - 1;
    if (t <= 0) return 0;
    if (t >= this.span) return hi;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.days[mid]! <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Days until the next release (0 for the last). */
  gapAfter(i: number): number {
    return i + 1 < this.days.length ? this.days[i + 1]! - this.days[i]! : 0;
  }
}

export interface PresentRecord {
  rid: number;
  lon: number;
  lat: number;
  /** The record has an event in the shown release (it is drawn brighter). */
  current: boolean;
  /** Kind index of its latest event at or before the shown release. */
  kind: number;
}

/** Events grouped by release index. */
export function byRelease(events: TimelineEvent[], releaseCount: number): TimelineEvent[][] {
  const out: TimelineEvent[][] = Array.from({ length: releaseCount }, () => []);
  for (const e of events) out[e[0]]!.push(e);
  return out;
}

/**
 * Records present at release i: every record seen so far, at its latest position. A record removed in release i is
 * still listed (at its last position, flagged current) so the removal is visible; after release i it is gone.
 * Sorted by record index, so the result does not depend on event order.
 */
export function presentAt(grouped: TimelineEvent[][], i: number): PresentRecord[] {
  const state = new Map<number, PresentRecord>();
  for (let r = 0; r <= i && r < grouped.length; r++) {
    for (const e of grouped[r]!) {
      const [, kind, rid, lon, lat] = e;
      if (kind === REMOVED && r < i) {
        state.delete(rid);
        continue;
      }
      if (kind === ADDED || kind === MOVED || kind === REMOVED) {
        state.set(rid, { rid, lon, lat, current: r === i, kind });
      }
    }
  }
  return [...state.values()].sort((a, b) => a.rid - b.rid);
}

export { ADDED, MOVED, REMOVED };
