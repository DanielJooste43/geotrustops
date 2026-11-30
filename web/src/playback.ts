// Release-history playback (data contract §12).
// Inputs: the validated timeline (out_timeline/timeline.json). Every count shown comes from its per-release rows;
// the browser only selects which records to draw for the chosen release (ADR 0004).
// Honesty rules: playback runs on release dates, so a longer gap between releases (for example the missing June 2025
// changelog) plays as a longer interval, not a stall. Positions are per release: a record steps from one release
// position to the next, with no drawn path between them. Once seen, a record stays at its latest position until the
// release that removes it. Releases without published changes are marked, not shown as zero. Reduced motion: playback
// steps one release at a time at a fixed pace and never starts by itself.
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import type { Timeline, TimelineEvent } from "./contract";
import { MOVED, REMOVED, ReleaseClock, byRelease, presentAt } from "./history";

export const HISTORY_LAYERS = ["tl-glow", "tl-core"];
/** Marker layers that can be clicked; each feature carries `rid`, the record's index into timeline.ids. */
export const HISTORY_CLICKABLE = ["tl-core", "tl-glow"];
const GLOW = "#e879f9";
const MOVE_CORE = "#fbbf24";
const GLOW_CURRENT = 0.34; // records with an event in the shown release
const GLOW_STEADY = 0.1; // records carried forward from earlier releases
const PLAY_MS = 40_000; // the whole series (first to last release date) plays in about this time
const STEP_MS = 1400; // reduced motion: time per release
const BAR_DAYS = 20; // bar width in days: monthly releases leave a small gap, longer gaps a wider one

const fmt = new Intl.NumberFormat("en-ZA");

export interface PlaybackDom {
  panel: HTMLElement;
  play: HTMLButtonElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  slider: HTMLInputElement;
  label: HTMLElement;
  note: HTMLElement;
  bars: SVGSVGElement;
}

export class Playback {
  private frame: number;
  private day: number;
  private playing = false;
  private raf: number | null = null;
  private timer: number | null = null;
  private readonly grouped: TimelineEvent[][];
  private readonly clock: ReleaseClock;

  constructor(
    private readonly map: MapLibreMap,
    private readonly tl: Timeline,
    private readonly dom: PlaybackDom,
    private readonly reducedMotion: boolean,
  ) {
    this.grouped = byRelease(tl.events, tl.releases.length);
    this.clock = new ReleaseClock(tl.releases);
    this.frame = tl.releases.length - 1;
    this.day = this.clock.span;
    this.addLayers();
    this.renderBars();
    const last = String(tl.releases.length - 1);
    dom.slider.min = "0";
    dom.slider.max = last;
    dom.slider.step = "1";
    dom.slider.addEventListener("input", () => { this.stop(); this.goTo(Number(dom.slider.value)); });
    dom.prev.addEventListener("click", () => { this.stop(); this.goTo(Math.max(0, this.frame - 1)); });
    dom.next.addEventListener("click", () => { this.stop(); this.goTo(Math.min(tl.releases.length - 1, this.frame + 1)); });
    dom.play.addEventListener("click", () => (this.playing ? this.stop() : this.start()));
    this.show(this.frame);
  }

  private addLayers(): void {
    const m = this.map;
    m.addSource("tl-events", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    m.addLayer({
      id: "tl-glow", type: "circle", source: "tl-events", layout: { visibility: "none" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 7, 15, 13, 18, 26],
        "circle-color": GLOW,
        "circle-opacity": ["case", ["get", "current"], GLOW_CURRENT, GLOW_STEADY],
        "circle-blur": 1,
      },
    });
    m.addLayer({
      id: "tl-core", type: "circle", source: "tl-events", layout: { visibility: "none" },
      filter: ["get", "current"],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 1.6, 15, 2.6, 18, 4.5],
        "circle-color": ["case", ["get", "moved"], MOVE_CORE, "#fdf4ff"],
        "circle-opacity": ["case", ["get", "removed"], 0.45, 0.95],
      },
    });
  }

  setVisible(on: boolean): void {
    for (const l of HISTORY_LAYERS) this.map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
    this.dom.panel.hidden = !on;
    if (!on) this.stop();
  }

  private start(): void {
    if (this.frame >= this.tl.releases.length - 1) this.goTo(0);
    this.playing = true;
    this.dom.play.textContent = "Pause";
    this.dom.play.setAttribute("aria-pressed", "true");
    if (this.reducedMotion) {
      this.timer = window.setInterval(() => {
        if (this.frame >= this.tl.releases.length - 1) return this.stop();
        this.goTo(this.frame + 1);
      }, STEP_MS);
      return;
    }
    const daysPerMs = this.clock.span / PLAY_MS;
    let last = performance.now();
    const tick = (now: number) => {
      this.day = Math.min(this.clock.span, this.day + (now - last) * daysPerMs);
      last = now;
      const i = this.clock.releaseAt(this.day);
      if (i !== this.frame) this.show(i);
      if (this.day >= this.clock.span) return this.stop();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    if (this.timer !== null) window.clearInterval(this.timer);
    this.raf = null;
    this.timer = null;
    this.playing = false;
    this.dom.play.textContent = "Play";
    this.dom.play.setAttribute("aria-pressed", "false");
  }

  /** Sets the clock to the date of release i and draws it. */
  private goTo(i: number): void {
    this.day = this.clock.days[i]!;
    this.show(i);
  }

  /** Draws release i: every record seen so far at its latest position; this release's records brighter. */
  private show(i: number): void {
    this.frame = i;
    this.dom.slider.value = String(i);
    const data: FeatureCollection = {
      type: "FeatureCollection",
      features: presentAt(this.grouped, i).map((p) => ({
        type: "Feature",
        properties: { rid: p.rid, current: p.current, moved: p.current && p.kind === MOVED, removed: p.current && p.kind === REMOVED },
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      })),
    };
    this.map.getSource<GeoJSONSource>("tl-events")?.setData(data);
    this.renderLabel();
    this.highlightBar();
  }

  private renderLabel(): void {
    const r = this.tl.releases[this.frame]!;
    this.dom.slider.setAttribute("aria-valuetext", `Release ${r.release}`);
    this.dom.label.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = r.release;
    this.dom.label.append(
      strong,
      r.changes_published // zeros from an unpublished change set are not counts, so none are shown
        ? ` · ${fmt.format(r.added)} added · ${fmt.format(r.removed)} removed · ${fmt.format(r.position_changed)} position changes`
        : " · no changes published",
    );
    const notes: string[] = [];
    if (!r.changes_published) notes.push("Overture published no added, removed or edited records for this release: not evidence of no change.");
    if (r.first_seen_without_added > 0) {
      notes.push(`${fmt.format(r.first_seen_without_added)} records first appear here without an added row (the changelog before this release is missing).`);
    }
    if (this.frame === 0) notes.push("First release in the series: moves need an earlier position, so none are shown.");
    this.dom.note.textContent = notes.join(" ");
    this.dom.note.hidden = notes.length === 0;
  }

  /** One bar per release, placed by its date, so a longer gap between releases shows as a wider space. */
  private renderBars(): void {
    const svg = this.dom.bars;
    const ns = "http://www.w3.org/2000/svg";
    const w = this.clock.span + BAR_DAYS;
    const totals = this.tl.releases.map((r) => r.added + r.removed + r.position_changed);
    const max = Math.max(...totals, 1);
    svg.setAttribute("viewBox", `0 0 ${w} 40`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.replaceChildren();
    this.tl.releases.forEach((r, i) => {
      const x = this.clock.days[i]!;
      if (!r.changes_published) {
        const tick = document.createElementNS(ns, "rect"); // a marker, not a zero bar
        tick.setAttribute("x", String(x + BAR_DAYS / 4)); tick.setAttribute("y", "36");
        tick.setAttribute("width", String(BAR_DAYS / 2)); tick.setAttribute("height", "4");
        tick.setAttribute("class", "unpublished");
        svg.append(tick);
        return;
      }
      const h = Math.max(1, (totals[i]! / max) * 36);
      const bar = document.createElementNS(ns, "rect");
      bar.setAttribute("x", String(x)); bar.setAttribute("y", String(40 - h));
      bar.setAttribute("width", String(BAR_DAYS)); bar.setAttribute("height", String(h));
      svg.append(bar);
    });
  }

  private highlightBar(): void {
    [...this.dom.bars.children].forEach((b, i) => b.classList.toggle("current", i === this.frame));
  }
}
