import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { parseIcsEvents } from "../src/ics.js";
import { imposeJournalPlan } from "../src/impose.js";
import {
  buildJournalPlan,
  type ResolvedCell,
  type ResolvedTable,
  type ResolvedTextItem,
} from "../src/planner.js";
import { type RawJournalConfig, resolveConfig } from "../src/schema.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function compilePlanToPdf(plan: ReturnType<typeof buildJournalPlan>, tag: string): number {
  const out = path.join(REPO_ROOT, "out");
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(path.join(out, "pdf-test-"));
  const planPath = path.join(dir, `${tag}.plan.json`);
  const pdfPath = path.join(dir, `${tag}.pdf`);
  const relPlan = "/" + path.relative(REPO_ROOT, planPath).split(path.sep).join("/");

  try {
    writeFileSync(planPath, JSON.stringify(plan), "utf8");
    execFileSync(
      "typst",
      [
        "compile",
        "--root",
        REPO_ROOT,
        "--font-path",
        path.join(REPO_ROOT, "assets", "fonts"),
        "--ignore-system-fonts",
        "--input",
        `plan=${relPlan}`,
        path.join(REPO_ROOT, "templates", "main.typ"),
        pdfPath,
      ],
      { stdio: "pipe" },
    );
    const info = execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
    const match = /Pages:\s+(\d+)/.exec(info);
    assert.ok(match, `pdfinfo did not report page count:\n${info}`);
    if (plan.imposition) {
      const size = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info);
      assert.ok(size, info);
      const { sheet_width_mm, sheet_height_mm } = plan.imposition;
      assert.ok(Math.abs((Number(size[1]) * 25.4) / 72 - sheet_width_mm) < 0.01, info);
      assert.ok(Math.abs((Number(size[2]) * 25.4) / 72 - sheet_height_mm) < 0.01, info);
    }
    return Number(match[1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function findFirstTable(cell: ResolvedCell): ResolvedTable | null {
  for (const ch of cell.children) {
    if (ch.kind === "table") return ch;
  }
  return null;
}

function collectTexts(cell: ResolvedCell): ResolvedTextItem[] {
  const out: ResolvedTextItem[] = [];
  for (const ch of cell.children) {
    if (ch.kind === "text") {
      out.push(ch);
    } else if (ch.kind === "table") {
      for (const row of ch.cells) {
        for (const sub of row) {
          out.push(...collectTexts(sub));
        }
      }
    }
  }
  return out;
}

/**
 * Checks v2 top-down inheritance, repeat+let rows, and Ergogen column -> row single-cell overrides.
 */
test("top-down inheritance and Ergogen column -> row single-cell overrides work cleanly in v2", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-31" },
    pages: [
      {
        repeat: "{{ months_in_range() }}",
        let: {
          my: "{{ range_month_year(i) }}",
          mm: "{{ range_month_num(i) }}",
        },
        page: {
          table: {
            rows: [
              {
                id: "group_header",
                height: "5mm",
                x_align: 0.5,
                y_align: 0.2,
                font_size: 5.5,
                font_weight: "bold",
                border: { bottom: "thick" },
              },
              {
                id: "col_header",
                height: "17mm",
                x_align: 0.5,
                y_align: 0.9,
                font_size: 5.4,
                rotate: -90,
                border: { bottom: "thin" },
              },
              {
                repeat: "{{ days_in_month(my, mm) }}",
                let: {
                  d: "{{ i + 1 }}",
                  dow: "{{ weekday(my, mm, d) }}",
                  dow_str: "{{ calendar.day_short[dow] }}",
                },
              },
            ],
            text_color: "#222222",
            columns: {
              day: {
                width: "11mm",
                text: "{{ d }} {{ dow_str }}",
                font_size: 5.6,
                font_weight: "bold",
                border: { left: "none" },
                rows: {
                  group_header: { text: "", border: { bottom: "none" } },
                  col_header: { text: "DAY", rotate: 0, x_align: 0, text_color: "muted" },
                },
              },
              good_habits: {
                border: { right: "thick" },
                rows: { group_header: { text: "GOOD HABITS" } },
                columns: {
                  sleep: {
                    width: 2,
                    bg_color: "#FAFAFA",
                    rows: {
                      col_header: { text: "Sleep", rotate: 0 },
                      "1": {
                        bg_color: "#FDE2D8",
                        text: "8.5",
                        x_align: 0.5,
                        y_align: 0.5,
                        text_color: "#B84A39",
                        font_weight: "bold",
                      },
                    },
                  },
                  ran: {
                    rows: { col_header: { text: "Ran" } },
                  },
                },
              },
              bad_habits: {
                rows: { group_header: { text: "BAD HABITS" } },
                columns: {
                  scroll: {
                    rows: { col_header: { text: "Scroll" } },
                  },
                },
              },
            },
          },
        },
      },
    ],
  });

  const plan = buildJournalPlan(cfg);
  assert.equal(plan.units.length, 1);
  const rootTbl = findFirstTable(plan.units[0]!.page!)!;
  const trackerTbl = findFirstTable(rootTbl.cells[0]![0]!)!;

  // Row 0: group_header ("GOOD HABITS" auto-spans 2 cols with y_align: 0.2)
  assert.equal(trackerTbl.cells[0]![1]!.col_span, 2);
  const ghText = trackerTbl.cells[0]![1]!.children[0] as ResolvedTextItem;
  assert.equal(ghText.text, "GOOD HABITS");
  assert.equal(ghText.y_align, 0.2);
  assert.equal(trackerTbl.cells[0]![1]!.border.right.style, "solid");
  assert.equal(trackerTbl.cells[0]![1]!.border.right.weight_pt, 0.9);

  // Row 1: col_header (Sleep horizontal rotate=0, Ran inherits rotate=-90)
  assert.equal((trackerTbl.cells[1]![1]!.children[0] as ResolvedTextItem).rotate, 0);
  assert.equal((trackerTbl.cells[1]![2]!.children[0] as ResolvedTextItem).rotate, -90);

  // Row 2: Day 1 — day column filled + Ergogen override on sleep row "1"
  const day1Text = trackerTbl.cells[2]![0]!.children[0] as ResolvedTextItem;
  assert.equal(day1Text.text, "1 Fri");
  assert.equal(day1Text.margin.top, 0);
  const sleepDay1 = trackerTbl.cells[2]![1]!;
  assert.equal(sleepDay1.bg_color, "#FDE2D8");
  const sleepText = sleepDay1.children[0] as ResolvedTextItem;
  assert.equal(sleepText.text, "8.5");
  assert.equal(sleepText.x_align, 0.5);
  assert.equal(sleepText.text_color, "#B84A39");
  assert.equal(sleepText.font_weight, "bold");
  assert.equal(sleepText.font_style, "normal");

  // Row 3: Day 2 — sleep keeps explicit column bg_color "#FAFAFA"
  assert.equal(trackerTbl.cells[3]![1]!.bg_color, "#FAFAFA");

  const pages = compilePlanToPdf(plan, "ergogen-override");
  assert.equal(pages, 1);
});

/**
 * Checks that std.mini_cal floating inside a patterned cell compiles cleanly.
 */
test("floating std.mini_cal inside patterned cell with placement overrides compiles cleanly", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-07" },
    pages: [
      {
        repeat: "{{ weeks_in_month(2027, 1) }}",
        let: {
          w: "{{ i }}",
          wrange: "{{ week_range_label(2027, 1, w) }}",
        },
        left: {
          margin: { top: "6mm", bottom: "6mm", inner: "8mm", outer: "5mm" },
          rows: [
            {
              use: "std.page_header",
              with: {
                title: "W{{ iso_week(2027, 1, w) }}",
                right_text: "{{ wrange }}",
              },
            },
            {
              height: "1fr",
              pattern: "lined",
            },
          ],
        },
        right: {
          pattern: "square",
          border: "thin",
          children: [
            {
              use: "std.mini_cal",
              with: {
                year: 2027,
                month: 1,
                highlight_week: true,
                week_year: 2027,
                week_month: 1,
                week_index: "{{ w }}",
              },
              width: "32mm",
              height: "24mm",
              x_align: 1,
              y_align: 0,
              margin: "2mm",
              bg_color: "#FFFFFF",
            },
          ],
        },
      },
    ],
  });

  const plan = buildJournalPlan(cfg);
  const pages = compilePlanToPdf(plan, "floating-mini-v2");
  assert.equal(pages, plan.units.length * 2);
});

/** Checks that leap year 2028 emits 29 rows in February via repeat: "{{ days_in_month(...) }}". */
test("leap year 2028 includes 29 body rows in February repeat table", () => {
  const cfg = resolveConfig({
    calendar: { year: 2028, start_date: "2028-02-01", end_date: "2028-02-29" },
    pages: [
      {
        page: {
          table: {
            rows: [{ repeat: "{{ days_in_month(2028, 2) }}" }],
            columns: { Sleep: { width: 2 }, Read: {} },
          },
        },
      },
    ],
  });
  const plan = buildJournalPlan(cfg);
  const rootTbl = findFirstTable(plan.units[0]!.page!)!;
  const tbl = findFirstTable(rootTbl.cells[0]![0]!)!;
  assert.equal(tbl.cells.length, 29);
});

/**
 * Checks that overlapping .ics events emit multi-slice badge_colors on std.month_matrix and compile in Typst.
 */
test("parseIcsEvents + overlapping calendars emit multi-slice pie badges and compile in Typst", () => {
  const icsA = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20270101",
    "DTEND;VALUE=DATE:20270102",
    "SUMMARY:New Year's Day",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const icsB = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20270101",
    "SUMMARY:Team Kickoff",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const cfg = resolveConfig({
    calendar: {
      year: 2027,
      start_date: "2027-01-01",
      end_date: "2027-01-31",
      events: [...parseIcsEvents(icsA, "#FDE2D8"), ...parseIcsEvents(icsB, "#DBEAFE")],
      calendars: [
        { name: "Holidays", bg_color: "#FDE2D8", text_color: "#262626" },
        { name: "Work", bg_color: "#DBEAFE", text_color: "#262626" },
      ],
    },
    pages: [
      {
        name: "Overview",
        anchor: "overview",
        page: {
          rows: [
            {
              height: "1fr",
              use: "std.month_matrix",
              with: { year: 2027, month: 1, show_events: true, cell_border: "thin" },
            },
            { height: "5.5mm", border: { top: "thin" }, use: "std.calendar_legend" },
          ],
        },
      },
    ],
  });

  const plan = buildJournalPlan(cfg);
  const texts = collectTexts(plan.units[0]!.page!);
  const jan1 = texts.find((t) => t.text === "1" && t.badge_slot);
  assert.ok(jan1, "Expected Jan 1 badge text item");
  assert.deepEqual(jan1.badge_colors, ["#FDE2D8", "#DBEAFE"]);
  assert.ok(texts.some((t) => t.text.includes("New Year's Day · Team Kickoff")));
  assert.ok(texts.some((t) => t.text === "Holidays" && t.dot_color === "#FDE2D8"));
  assert.ok(texts.some((t) => t.text === "Work" && t.dot_color === "#DBEAFE"));

  const pages = compilePlanToPdf(plan, "ics-overlap-v2");
  assert.equal(pages, 1);
});

/**
 * Checks that presets/weekly-slim.yaml parses, expands, and compiles cleanly in Typst (single & spread).
 */
test("presets/weekly-slim.yaml parses and compiles in Typst (single & spread)", () => {
  const fullRaw = parseYaml(
    readFileSync(path.join(REPO_ROOT, "presets/weekly-slim.yaml"), "utf8"),
    { merge: true },
  ) as RawJournalConfig;

  const singleCfg = resolveConfig({
    ...fullRaw,
    calendar: { ...fullRaw.calendar, start_date: "2027-01-01", end_date: "2027-01-31", ics: [] },
    paper: { ...fullRaw.paper, page_mode: "single" },
  });
  const singlePlan = buildJournalPlan(singleCfg);
  // Cover(1) + Overview(1) + Jan Tracker(spread=2) + Jan Cal(spread=2) + 5 Jan weeks(spread=10) = 16 pages
  assert.equal(singlePlan.units.length, 9);
  const singlePages = compilePlanToPdf(singlePlan, "weekly-slim-single");
  assert.equal(singlePages, 16);

  // Verify GoodNotes hyperlinks survive sanitization (e.g. Overview -> month-2027-01, Tracker -> overview & week)
  const overviewTexts = collectTexts(singlePlan.units[1]!.page!);
  assert.ok(
    overviewTexts.some((t) => t.link_anchor === "month-2027-01"),
    "Overview should link to month-2027-01",
  );
  const trackerTexts = collectTexts(singlePlan.units[2]!.left!);
  assert.ok(trackerTexts.some((t) => t.link_anchor === "overview"));
  assert.ok(trackerTexts.some((t) => t.link_anchor?.startsWith("week-")));

  const spreadCfg = resolveConfig({
    ...fullRaw,
    calendar: { ...fullRaw.calendar, start_date: "2027-01-01", end_date: "2027-01-31", ics: [] },
    paper: { ...fullRaw.paper, page_mode: "spread" },
  });
  const spreadPlan = buildJournalPlan(spreadCfg);
  const spreadPages = compilePlanToPdf(spreadPlan, "weekly-slim-spread");
  assert.equal(spreadPages, spreadPlan.units.length);
});

/**
 * Checks that presets/hobonichi-5year.yaml builds all 372 units (Cover + 5 column-major yearly overviews
 * + 366 daily 5-year spreads), handles Feb 29 leap-year validity, preserves GoodNotes hyperlinks,
 * and compiles cleanly in Typst!
 */
test("presets/hobonichi-5year.yaml builds 372 units, handles Feb 29 & column-major overview, and compiles in Typst", () => {
  const fullRaw = parseYaml(
    readFileSync(path.join(REPO_ROOT, "presets/hobonichi-5year.yaml"), "utf8"),
    { merge: true },
  ) as RawJournalConfig;

  const fullCfg = resolveConfig(fullRaw);
  const fullPlan = buildJournalPlan(fullCfg);

  // 1 Cover + 5 Yearly Overviews + 366 Daily Spreads = 372 units
  assert.equal(fullPlan.units.length, 372);
  assert.equal(fullPlan.units[0]!.anchor, "cover");
  assert.equal(fullPlan.units[1]!.anchor, "year-2026");
  assert.equal(fullPlan.units[5]!.anchor, "year-2030");
  assert.equal(fullPlan.units[6]!.anchor, "day-01-01");

  // Column-major 6x2 yearly overview: (r=0,c=0)=Jan, (r=1,c=0)=Feb, (r=0,c=1)=Jul
  const ov2026Root = findFirstTable(fullPlan.units[1]!.page!)!;
  const ov2026Stack = findFirstTable(ov2026Root.cells[0]![0]!)!;
  const ovGrid = findFirstTable(ov2026Stack.cells[1]![0]!)!;
  assert.equal(ovGrid.cells.length, 6);
  assert.equal(ovGrid.cells[0]!.length, 2);
  const r0c0Texts = collectTexts(ovGrid.cells[0]![0]!);
  const r1c0Texts = collectTexts(ovGrid.cells[1]![0]!);
  const r0c1Texts = collectTexts(ovGrid.cells[0]![1]!);
  assert.equal(r0c0Texts[0]!.text, "Jan 2026");
  assert.equal(r0c0Texts[0]!.link_anchor, "day-01-01");
  assert.equal(r1c0Texts[0]!.text, "Feb 2026");
  assert.equal(r1c0Texts[0]!.link_anchor, "day-02-01");
  assert.equal(r0c1Texts[0]!.text, "Jul 2026");
  assert.equal(r0c1Texts[0]!.link_anchor, "day-07-01");

  // Feb 29 spread (index 6 + 59 = 65): 2028 is leap year (square), 2026/2027/2029/2030 are Non-leap year (blank)
  const feb29 = fullPlan.units.find((u) => u.anchor === "day-02-29");
  assert.ok(feb29, "Expected day-02-29 unit");
  assert.equal(feb29.bookmark, "Feb 29");
  const feb29LeftTexts = collectTexts(feb29.left!);
  assert.equal(
    feb29LeftTexts.filter((t) => t.text === "Non-leap year").length,
    4,
    "4 of 5 years (2026, 2027, 2029, 2030) should be marked Non-leap year",
  );
  assert.ok(
    feb29LeftTexts.some((t) => t.text === "TUE"),
    "2028-02-29 should render TUE",
  );
  // Header hyperlink back to year-2026
  assert.ok(feb29LeftTexts.some((t) => t.link_anchor === "year-2026"));

  // Compile the full 372-unit (738-page) 5-year journal in real Typst
  const pdfPages = compilePlanToPdf(fullPlan, "hobonichi-5year-full");
  // 1 Cover + 5 Overviews + 366 spreads × 2 pages = 738 PDF pages
  assert.equal(pdfPages, 738);
});

/** Checks that square and circle shapes render inside cells with [0,1] alignment and compile in Typst. */
test("square and circle shape objects render inside cells with [0,1] alignment and compile in Typst", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-01" },
    pages: [
      {
        name: "Shapes",
        page: {
          rows: [
            {
              height: "34mm",
              table: {
                rows: 4,
                columns: 1,
                border: { bottom: "thin" },
                shape: {
                  kind: "square",
                  size: "2.5mm",
                  radius: "0.5pt",
                  stroke: "rule_line",
                  x_align: 0,
                  y_align: 0.5,
                },
              },
            },
            {
              height: "20mm",
              shapes: [
                { kind: "circle", size: "4mm", fill: "#FDE2D8", stroke: "none", x_align: 0.5, y_align: 0.5 },
              ],
            },
          ],
        },
      },
    ],
  });

  const plan = buildJournalPlan(cfg);
  const pages = compilePlanToPdf(plan, "shapes-v2");
  assert.equal(pages, 1);
});

/** Checks that Typst compiles custom borders with independent font_weight and font_style. */
test("border style+weight+color and decoupled font_weight+font_style compile cleanly in Typst", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-01" },
    pages: [
      {
        name: "Styled",
        page: {
          rows: [
            {
              height: "20mm",
              border: {
                bottom: { style: "dashed", weight: "1pt", color: "accent" },
              },
              texts: [
                {
                  text: "Semibold Italic",
                  font_weight: "semibold",
                  font_style: "italic",
                  font_size: 9,
                  x_align: 0,
                  y_align: 0.5,
                },
                {
                  text: "Light 300",
                  font_weight: 300,
                  font_style: "normal",
                  font_size: 8,
                  x_align: 1,
                  y_align: 0.5,
                },
              ],
            },
            { height: "1fr", pattern: "square", border: "thin" },
          ],
        },
      },
    ],
  });

  const plan = buildJournalPlan(cfg);
  const pages = compilePlanToPdf(plan, "border-font-weight-v2");
  assert.equal(pages, 1);
});

/** Checks that std.month_matrix slicing via row_start/row_end/col_start/col_end works cleanly. */
test("std.month_matrix supports parameterized row/column slicing and compiles in Typst", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-31" },
    pages: [
      {
        left: {
          use: "std.month_matrix",
          with: { year: 2027, month: 1, col_start: 0, col_end: 5 },
        },
        right: {
          use: "std.month_matrix",
          with: { year: 2027, month: 1, row_start: 0, row_end: 3, col_start: 0, col_end: 7 },
        },
      },
    ],
  });
  const plan = buildJournalPlan(cfg);
  const leftRoot = findFirstTable(plan.units[0]!.left!)!;
  const leftMat = findFirstTable(leftRoot.cells[0]![0]!)!;
  assert.equal(leftMat.col_tracks.length, 5);
  assert.equal(leftMat.row_tracks.length, 6);

  const rightRoot = findFirstTable(plan.units[0]!.right!)!;
  const rightMat = findFirstTable(rightRoot.cells[0]![0]!)!;
  assert.equal(rightMat.col_tracks.length, 7);
  assert.equal(rightMat.row_tracks.length, 3);

  const pages = compilePlanToPdf(plan, "month-matrix-slice-v2");
  assert.equal(pages, 2);
});

/** Checks sewn signature imposition on A4 Portrait and Typst compilation. */
test("imposeJournalPlan produces exact 16-page sewn signature order on A4 Portrait and compiles in Typst", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-31" },
    paper: { preset: "slim-tall", page_mode: "single" },
    pages: [
      {
        repeat: 16,
        name: "Page {{ i + 1 }}",
        page: { text: "P{{ i + 1 }}", x_align: 0.5, y_align: 0.5 },
      },
    ],
  });
  const plan = buildJournalPlan(cfg);
  const imposed = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
  });

  const imp = imposed.imposition!;
  assert.equal(imp.sheet_width_mm, 210);
  assert.equal(imp.sheet_height_mm, 297);
  assert.equal(imp.orientation, "portrait");
  assert.equal(imp.duplex_flip, "long-edge");
  assert.equal(imp.signature_count, 1);
  assert.equal(imp.sheets.length, 8);

  const pairs = imp.sheets.map((s) => s.slots.map((sl) => sl.page_num));
  assert.deepEqual(pairs, [
    [16, 1],
    [2, 15],
    [14, 3],
    [4, 13],
    [12, 5],
    [6, 11],
    [10, 7],
    [8, 9],
  ]);

  assert.equal(imp.sheets[0]!.slots[0]!.x_mm, 0);
  assert.equal(imp.sheets[0]!.slots[0]!.y_mm, 0);
  assert.equal(imp.sheets[1]!.slots[0]!.x_mm, 210 - 188);
  assert.equal(imp.sheets[1]!.slots[0]!.y_mm, 0);

  const pdfPages = compilePlanToPdf(imposed, "impose-signatures-a4-v2");
  assert.equal(pdfPages, 8);
});

/** Checks spread facing-page alignment and loose-leaf duplex mirroring. */
test("imposeJournalPlan aligns spreads on even/odd facing pages and supports loose-leaf duplex mirroring", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-07" },
    paper: { preset: "a5", page_mode: "single" },
    pages: [
      { name: "Cover", page: { text: "Cover" } },
      { name: "Overview", page: { text: "Overview" } },
      { name: "Spread 1", left: { text: "Left" }, right: { text: "Right" } },
    ],
  });
  const plan = buildJournalPlan(cfg);

  const sig = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
  });
  assert.equal(sig.imposition!.orientation, "landscape");
  assert.equal(sig.imposition!.duplex_flip, "short-edge");
  assert.equal(sig.imposition!.total_logical_pages, 5);

  const slimPlan = buildJournalPlan(
    resolveConfig({
      calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-07" },
      paper: { preset: "slim-tall", page_mode: "single" },
      pages: [{ repeat: 4, page: { text: "P{{ i + 1 }}" } }],
    }),
  );
  const loose = imposeJournalPlan(slimPlan, {
    mode: "loose-leaf",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
  });
  assert.equal(loose.imposition!.sheets.length, 2);
  const frontSlots = loose.imposition!.sheets[0]!.slots;
  const backSlots = loose.imposition!.sheets[1]!.slots;
  assert.equal(loose.imposition!.sheet_width_mm, 297);
  assert.equal(frontSlots[0]!.page_num, 1);
  assert.equal(frontSlots[0]!.x_mm, 0);
  assert.equal(frontSlots[1]!.page_num, 3);
  assert.equal(frontSlots[1]!.x_mm, 94);
  assert.equal(backSlots[0]!.page_num, 2);
  assert.equal(backSlots[0]!.x_mm, 297 - 94);
  assert.equal(backSlots[1]!.page_num, 4);
  assert.equal(backSlots[1]!.x_mm, 297 - 188);

  const pdfPages = compilePlanToPdf(loose, "impose-loose-a4-v2");
  assert.equal(pdfPages, 2);
});

/** Checks outer spine-wrap creep progression, exact duplex mirror registration, and fold-line modes. */
test("imposeJournalPlan applies outer spine-wrap creep with 0mm duplex registration and compiles all fold-line modes", () => {
  const cfg = resolveConfig({
    calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-31" },
    paper: { preset: "slim-tall", page_mode: "single" },
    pages: [
      {
        repeat: 16,
        name: "Page {{ i + 1 }}",
        page: { text: "P{{ i + 1 }}", x_align: 0.5, y_align: 0.5 },
      },
    ],
  });
  const plan = buildJournalPlan(cfg);

  const imposed = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
    paper_thickness_mm: 0.1,
    fold_line: "dashed",
  });

  const imp = imposed.imposition!;
  assert.equal(imp.fold_line, "dashed");
  assert.equal(imp.paper_thickness_mm, 0.1);
  assert.equal(imp.max_spine_gap_mm, 0.942);

  // 4 sheets = 8 sides; π * k * 0.10mm -> k=3: 0.942, k=2: 0.628, k=1: 0.314, k=0: 0
  const expectedGaps = [0.942, 0.942, 0.628, 0.628, 0.314, 0.314, 0, 0];
  assert.deepEqual(
    imp.sheets.map((s) => s.spine_gap_mm),
    expectedGaps,
  );

  // Verify each sheet preserves 100% page width (94mm) and registers Front & Back to 0.000mm when flipped
  for (let i = 0; i < 4; i++) {
    const front = imp.sheets[i * 2]!;
    const back = imp.sheets[i * 2 + 1]!;
    const gap = expectedGaps[i * 2]!;
    const expectedFolioW = Math.round((188 + gap) * 1000) / 1000;

    assert.equal(front.crop_box!.width_mm, expectedFolioW);
    assert.equal(back.crop_box!.width_mm, expectedFolioW);
    assert.equal(front.slots[0]!.width_mm, 94);
    assert.equal(front.slots[1]!.width_mm, 94);
    assert.equal(front.slots[0]!.x_mm, 0);
    assert.equal(front.slots[1]!.x_mm, Math.round((94 + gap) * 1000) / 1000);
    assert.equal(back.slots[0]!.x_mm, Math.round((210 - expectedFolioW) * 1000) / 1000);
    assert.equal(back.slots[1]!.x_mm, Math.round((210 - 94) * 1000) / 1000);
    assert.equal(Math.round((front.fold_x_mm! + back.fold_x_mm!) * 1000) / 1000, 210);
  }

  // Compile Typst PDFs for all fold_line styles
  for (const style of ["inside-ticks", "dashed", "outside-ticks", "none"] as const) {
    const impStyle = imposeJournalPlan(plan, {
      mode: "signatures",
      sheet: "a4",
      sheets_per_signature: 4,
      crop_marks: true,
      paper_thickness_mm: 0.1,
      fold_line: style,
    });
    const pdfPages = compilePlanToPdf(impStyle, `impose-creep-${style}`);
    assert.equal(pdfPages, 8);
  }

  // Custom creep_factor (e.g. 2.5 for tighter crease) + validation (> 0 finite float)
  const customFactor = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
    paper_thickness_mm: 0.1,
    creep_factor: 2.5,
  });
  assert.equal(customFactor.imposition!.creep_factor, 2.5);
  assert.equal(customFactor.imposition!.max_spine_gap_mm, 0.75);

  for (const bad of [0, -1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        imposeJournalPlan(plan, {
          mode: "signatures",
          sheet: "a4",
          sheets_per_signature: 4,
          crop_marks: true,
          paper_thickness_mm: 0.1,
          creep_factor: bad,
        }),
      /Invalid creep_factor/i,
    );
  }

  // Overflow guard: A5 (2 * 148 = 296mm) on A4 landscape (297mm) overflows when spine gap > 1mm
  const a5Plan = buildJournalPlan(
    resolveConfig({
      calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-31" },
      paper: { preset: "a5", page_mode: "single" },
      pages: [{ repeat: 16, page: { text: "P{{ i + 1 }}" } }],
    }),
  );
  assert.throws(
    () =>
      imposeJournalPlan(a5Plan, {
        mode: "signatures",
        sheet: "a4",
        sheets_per_signature: 4,
        crop_marks: true,
        paper_thickness_mm: 0.15, // π * 3 * 0.15 = 1.414mm -> 297.414mm > 297mm
      }),
    /larger than A4/i,
  );
});
