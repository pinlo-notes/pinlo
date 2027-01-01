import { describe, expect, it } from "vitest";

import {
  boardHits,
  clampView,
  contentRect,
  cyclePaper,
  fitView,
  HOME_VIEW,
  isHome,
  MAX_ZOOM,
  MIN_ZOOM,
  OTHER_COLUMN,
  cardsBelow,
  openingView,
  panBelow,
  TIDY_FIT_MARGIN,
  BOARD_FOOT,
  TIDY_MIN_ZOOM,
  pickedApp,
  picksLabel,
  picksParts,
  tidyByApp,
  tidyLayout,
  tidyRows,
  tidyMessage,
  titleMatches,
  visibleRect,
  zoomAt,
  betweenViews,
  edgePan,
  fitAll,
  leastZoom,
  openSides,
  softPan,
  wheelZoom,
  zoomStop,
} from "./board";
import { NOTE_COLORS } from "./colors";
import type { FocusPlace, Note } from "../types";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n",
    kind: "simple",
    title: "Private journal",
    body_md: "printer secrets",
    checklist: [],
    color: "#E8C86A",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: null,
    device_id: "d",
    version_vector: {},
    overlay_x: null,
    overlay_y: null,
    overlay_w: null,
    overlay_h: null,
    sort_index: 0,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
    ...overrides,
  };
}

describe("titleMatches", () => {
  it("needs every word of the query to start a word of the title", () => {
    expect(titleMatches("Private journal", "priv")).toBe(true);
    expect(titleMatches("Private journal", "journal priv")).toBe(true);
    expect(titleMatches("Private journal", "ournal")).toBe(false);
    expect(titleMatches("Private journal", "private diary")).toBe(false);
    expect(titleMatches("Private journal", "  ")).toBe(false);
    expect(titleMatches("Ünïcode café", "café")).toBe(true);
  });
});

describe("boardHits", () => {
  it("keeps a locked note only when its title matches, and drops archived notes", () => {
    const hit = (n: Note) => ({ note: n, rank: 0, snippet: "" });
    const locked = note({ id: "locked", locked: true });
    const open = note({ id: "open" });
    const archived = note({ id: "old", archived_at: 5 });
    expect(boardHits([hit(locked), hit(open), hit(archived)], "printer").map((n) => n.id)).toEqual(["open"]);
    expect(boardHits([hit(locked), hit(open)], "private").map((n) => n.id)).toEqual(["locked", "open"]);
  });
});

describe("cyclePaper", () => {
  it("steps through the ramp in order and wraps both ways", () => {
    const first = NOTE_COLORS[0]?.value ?? "";
    const second = NOTE_COLORS[1]?.value ?? "";
    const last = NOTE_COLORS[NOTE_COLORS.length - 1]?.value ?? "";
    expect(cyclePaper(first, 1)).toBe(second);
    expect(cyclePaper(first, -1)).toBe(last);
    expect(cyclePaper(last, 1)).toBe(first);
    expect(cyclePaper(first.toLowerCase(), 1)).toBe(second);
    // An unknown paper starts the ramp.
    expect(cyclePaper("#123456", 1)).toBe(first);
  });
});

describe("the board's view", () => {
  const screen = { width: 1000, height: 600 };

  it("zooms around the pointer, within 50 %–150 %", () => {
    const zoomed = zoomAt(HOME_VIEW, 2, 500, 300);
    expect(zoomed.zoom).toBe(MAX_ZOOM);
    // The board point under the pointer stays under it.
    expect((500 - zoomed.x) / zoomed.zoom).toBeCloseTo(500);
    expect(zoomAt(HOME_VIEW, 0.1, 0, 0).zoom).toBe(MIN_ZOOM);
  });

  it("pans no further than the edge of what there is reaching the middle of the screen", () => {
    const content = contentRect(screen, [{ left: 1200, top: 100, right: 1440, bottom: 250 }]);
    expect(content).toEqual({ left: 0, top: 0, right: 1440, bottom: 600 });
    expect(clampView({ zoom: 1, x: -5000, y: 0 }, content, screen).x).toBe(500 - 1440);
    expect(clampView({ zoom: 1, x: 5000, y: 0 }, content, screen).x).toBe(500);
    expect(clampView({ zoom: 1, x: -200, y: 40 }, content, screen)).toEqual({ zoom: 1, x: -200, y: 40 });
  });

  it("knows what the screen shows, where a dragged card may go", () => {
    expect(visibleRect({ zoom: 0.5, x: -100, y: 0 }, screen)).toEqual({ left: 200, top: 0, right: 2200, bottom: 1200 });
    expect(isHome(HOME_VIEW)).toBe(true);
    expect(isHome({ zoom: 1, x: 3, y: 0 })).toBe(false);
  });

  it("fits a rectangle: 100 % when it fits, zoomed out just enough, never past 50 %", () => {
    expect(fitView({ left: 0, top: 0, right: 900, bottom: 500 }, screen, 40)).toEqual({ zoom: 1, x: 0, y: 0 });
    expect(fitView({ left: 0, top: 0, right: 1920, bottom: 500 }, screen, 40).zoom).toBeCloseTo(0.5);
    expect(fitView({ left: 0, top: 0, right: 1200, bottom: 500 }, screen, 40).zoom).toBeCloseTo(0.8);
    expect(fitView({ left: 0, top: 0, right: 5000, bottom: 500 }, screen, 40).zoom).toBe(MIN_ZOOM);
  });
});

describe("tidyLayout", () => {
  const card = (id: string, ...tags: string[]) => ({ id, tags: tags.map((name) => ({ name })) });

  it("files each note under its first tag A–Z, columns A–Z, untagged last", () => {
    const layout = tidyLayout([
      card("weekly", "work"),
      card("groceries", "home"),
      card("laptop"),
      card("agenda", "work", "design"),
      card("plants", "home"),
    ]);
    expect(layout.columns).toEqual([
      { label: "#design", count: 1, x: 68, span: 1 },
      { label: "#home", count: 2, x: 368, span: 1 },
      { label: "#work", count: 1, x: 668, span: 1 },
      { label: OTHER_COLUMN, count: 1, x: 968, span: 1 },
    ]);
    // The board's order within a column, 164 apart from 148.
    expect(layout.spots).toEqual([
      { id: "agenda", x: 68, y: 148 },
      { id: "groceries", x: 368, y: 148 },
      { id: "plants", x: 368, y: 312 },
      { id: "weekly", x: 668, y: 148 },
      { id: "laptop", x: 968, y: 148 },
    ]);
    expect(layout.extent).toEqual({ left: 68, top: 109, right: 968 + 240, bottom: 312 + 150 });
    expect(tidyMessage(10, 4)).toBe("Tidied 10 notes into 4 groups by tag");
    expect(tidyMessage(1, 1)).toBe("Tidied 1 note into 1 group by tag");
  });

  it("wraps a long column after the rows that fit at 75 %, under its one header", () => {
    const screen = { width: 1920, height: 1080 };
    const rows = tidyRows(screen);
    expect(rows).toBe(7);
    expect(tidyRows({ width: 1280, height: 720 })).toBe(4);
    const examples = Array.from({ length: 19 }, (_, i) => card(`e${i}`, "pinlo-examples"));
    const layout = tidyLayout([...examples, card("w", "work")], rows);
    expect(layout.columns).toEqual([
      { label: "#pinlo-examples", count: 19, x: 68, span: 3 },
      { label: "#work", count: 1, x: 68 + 3 * 300, span: 1 },
    ]);
    expect(layout.spots[6]).toEqual({ id: "e6", x: 68, y: 148 + 6 * 164 });
    expect(layout.spots[7]).toEqual({ id: "e7", x: 368, y: 148 });
    expect(layout.spots[18]).toEqual({ id: "e18", x: 668, y: 148 + 4 * 164 });
    expect(layout.spots[19]).toEqual({ id: "w", x: 968, y: 148 });
    expect(layout.extent).toEqual({ left: 68, top: 109, right: 968 + 240, bottom: 148 + 6 * 164 + 150 });
    // Fitted as FocusView fits it: 40 px beside, the zoom readout's room under.
    const view = fitView(layout.extent, screen, TIDY_FIT_MARGIN, BOARD_FOOT);
    expect(view.zoom).toBeGreaterThanOrEqual(TIDY_MIN_ZOOM);
    expect(view.zoom).toBeCloseTo((1080 - 109 - 80) / (148 + 6 * 164 + 150 - 109));
  });

  it("fits the columns from where they start, keeping the headers under the bar", () => {
    const view = fitView({ left: 68, top: 109, right: 2168, bottom: 500 }, { width: 1920, height: 1032 }, 40);
    expect(view.zoom).toBeCloseTo((1920 - 68 - 40) / 2100);
    // The columns' top-left stays where it is at 100 %.
    expect(view.x + 68 * view.zoom).toBeCloseTo(68);
    expect(view.y + 109 * view.zoom).toBeCloseTo(109);
  });
});

describe("several places on one board", () => {
  const place = (at: string, label: string): FocusPlace => ({ place: at, label, icon: null, count: 1 });
  const desktop = place("desktop", "Desktop");
  const code = place("app:code.exe", "Code");
  const word = place("app:winword.exe", "Word");
  const at = (attached_target: string | null) => ({ attached_target });

  it("names the board after what is ticked", () => {
    expect(picksLabel(["Code"])).toBe("Code");
    expect(picksLabel(["Code", "Word"])).toBe("Code + Word");
    expect(picksLabel(["Desktop", "Code", "Word"])).toBe("Desktop + 2 more");
    expect(picksParts(["Code"])).toEqual(["Code"]);
    expect(picksParts(["Code", "Word"])).toEqual(["Code", "+ Word"]);
    expect(picksParts(["Desktop", "Code", "Word"])).toEqual(["Desktop", "+ 2 more"]);
  });

  it("files a note under the first ticked app it belongs to, directly or by a tag, whatever the case", () => {
    expect(pickedApp(at("CODE.EXE"), [], [desktop, word, code])).toBe("Code");
    expect(pickedApp(at(null), [at(null), at("WinWord.exe")], [code, word])).toBe("Word");
    expect(pickedApp(at("winword.exe"), [at("code.exe")], [word, code])).toBe("Code");
    // Attached to an app that isn't ticked, it is here as the desktop's.
    expect(pickedApp(at("slack.exe"), [], [desktop, code])).toBeNull();
    expect(pickedApp(at(null), [], [desktop, code])).toBeNull();
  });

  it("Tidy makes a column for each app, A–Z, then the desktop's own notes; a long one wraps as a tag's does", () => {
    const layout = tidyByApp(
      [
        { id: "w1", app: "Word" },
        { id: "d1", app: null },
        { id: "c1", app: "Code" },
        { id: "c2", app: "Code" },
        { id: "c3", app: "Code" },
      ],
      2,
    );
    expect(layout.columns).toEqual([
      { label: "Code", count: 3, x: 68, span: 2 },
      { label: "Word", count: 1, x: 668, span: 1 },
      { label: "Desktop", count: 1, x: 968, span: 1 },
    ]);
    expect(layout.spots).toEqual([
      { id: "c1", x: 68, y: 148 },
      { id: "c2", x: 68, y: 312 },
      { id: "c3", x: 368, y: 148 },
      { id: "w1", x: 668, y: 148 },
      { id: "d1", x: 968, y: 148 },
    ]);
    expect(tidyMessage(5, 3, "app")).toBe("Tidied 5 notes into 3 groups by app");
  });
});

describe("the opening view", () => {
  const screen = { width: 1920, height: 1080 };
  const at = (left: number, top: number, width = 224, height = 176) => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
  });

  it("is 100 % when every card fits, and nothing is below", () => {
    const cards = [at(68, 108), at(308, 700)];
    expect(openingView(cards, screen)).toEqual(HOME_VIEW);
    expect(openingView([], screen)).toEqual(HOME_VIEW);
    expect(cardsBelow(HOME_VIEW, cards, screen)).toBe(0);
  });

  it("zooms out from the board's corner just enough to hold every card", () => {
    const cards = [at(68, 108), at(68, 1100)];
    const view = openingView(cards, screen);
    // Clear of the zoom readout at the foot: 80 px under the last card.
    expect(view.zoom).toBeCloseTo((1080 - 80) / (1100 + 176));
    expect([view.x, view.y]).toEqual([0, 0]);
    expect(cardsBelow(view, cards, screen)).toBe(0);
  });

  it("stops at 75 %, counts the cards still below, and pans to the first of them", () => {
    const cards = [at(68, 108), at(68, 1500), at(308, 1600), at(548, 1300, 224, 100)];
    const view = openingView(cards, screen);
    expect(view.zoom).toBe(0.75);
    // 1300 + 100 at 75 % ends at 1050, on the screen; the other two run past it.
    expect(cardsBelow(view, cards, screen)).toBe(2);
    const panned = panBelow(view, cards, screen);
    expect(panned.zoom).toBe(0.75);
    expect(1500 * 0.75 + panned.y).toBeCloseTo(96);
    expect(cardsBelow(panned, cards, screen)).toBe(0);
    // With nothing below, it stays.
    expect(panBelow(panned, cards, screen)).toEqual(panned);
  });
});

describe("a trackpad on the board", () => {
  const screen = { width: 1000, height: 600 };
  const content = { left: 0, top: 0, right: 1000, bottom: 600 };

  it("a pinch to twice the distance is twice the size; a wheel's step is smaller", () => {
    expect(wheelZoom(-100 * Math.log(2), true)).toBeCloseTo(2);
    expect(wheelZoom(-100, false)).toBeCloseTo(Math.exp(0.2));
  });

  it("a pan slows into the end and never passes it or comes back", () => {
    // Free in the middle: the fingers' own distance.
    expect(softPan(HOME_VIEW, 100, 0, content, screen).x).toBe(100);
    let view = HOME_VIEW;
    let step = Infinity;
    for (let i = 0; i < 80; i++) {
      const next = softPan(view, 30, 0, content, screen);
      const moved = next.x - view.x;
      expect(moved).toBeGreaterThan(-1e-9);
      expect(moved).toBeLessThanOrEqual(step + 1e-9);
      step = moved;
      view = next;
    }
    expect(view.x).toBeLessThanOrEqual(500);
    expect(view.x).toBeGreaterThan(499);
    // One big flick ends in the same place as its pieces, and back is free.
    expect(softPan(HOME_VIEW, 2400, 0, content, screen).x).toBeCloseTo(view.x, 3);
    expect(softPan(view, -30, 0, content, screen).x).toBeCloseTo(view.x - 30);
  });

  it("− and + stop at 100 %, and − goes as far out as Fit", () => {
    expect(zoomStop(0.95, 1)).toBe(1);
    expect(zoomStop(0.998, 1)).toBe(1.1);
    expect(zoomStop(1.05, -1)).toBe(1);
    expect(zoomStop(1.5, 1)).toBe(1.5);
    expect(zoomStop(0.5, -1, 0.3)).toBe(0.3);
  });

  it("a glide that zooms keeps its still point still", () => {
    const from = HOME_VIEW;
    const to = zoomAt(from, 1.5, 400, 300);
    for (const t of [0.2, 0.5, 0.9]) {
      const view = betweenViews(from, to, t);
      expect((400 - view.x) / view.zoom).toBeCloseTo(400);
      expect((300 - view.y) / view.zoom).toBeCloseTo(300);
    }
    expect(betweenViews(from, to, 1)).toEqual(to);
  });

  it("Fit puts every card between the bars, and never grows them", () => {
    const one = { left: 50, top: 50, right: 250, bottom: 200 };
    expect(fitAll([one], screen).zoom).toBe(1);
    expect(fitAll([], screen)).toEqual(HOME_VIEW);
    const many = [one, { left: 4000, top: -900, right: 4200, bottom: -700 }];
    const view = fitAll(many, screen);
    for (const card of many) {
      expect(card.left * view.zoom + view.x).toBeGreaterThanOrEqual(39.9);
      expect(card.right * view.zoom + view.x).toBeLessThanOrEqual(960.1);
      expect(card.top * view.zoom + view.y).toBeGreaterThanOrEqual(95.9);
      expect(card.bottom * view.zoom + view.y).toBeLessThanOrEqual(512.1);
    }
    expect(leastZoom(many, screen)).toBe(view.zoom);
    expect(leastZoom([one], screen)).toBe(MIN_ZOOM);
    // And the ends of a pan leave it where Fit put it.
    expect(clampView(view, contentRect(screen, many), screen, view.zoom)).toEqual(view);
  });

  it("the edge moves the board quicker the nearer, and the middle not at all", () => {
    expect(edgePan(500, 300, screen)).toEqual({ x: 0, y: 0 });
    expect(edgePan(0, 300, screen).x).toBeGreaterThan(edgePan(20, 300, screen).x);
    expect(edgePan(999, 300, screen).x).toBe(-900);
    expect(edgePan(500, 599, screen).y).toBe(-900);
  });

  it("a side with another screen beside it is a way through, only where that screen is", () => {
    // To the left, a taller screen at another scale, a hair off; its foot ends at 400.
    const others = [{ left: -1700, top: -350, right: -0.4, bottom: 400 }];
    expect(openSides(5, 300, screen, others)).toEqual({ left: true, top: false, right: false, bottom: false });
    expect(openSides(5, 500, screen, others).left).toBe(false);
    expect(edgePan(0, 300, screen, openSides(0, 300, screen, others)).x).toBe(0);
    expect(edgePan(0, 500, screen, openSides(0, 500, screen, others)).x).toBe(900);
  });
});
