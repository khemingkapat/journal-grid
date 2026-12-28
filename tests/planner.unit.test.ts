import assert from "node:assert/strict";
import test from "node:test";
import { parseIcsEvents } from "../src/ics.js";
import { imposeJournalPlan } from "../src/impose.js";
import {
  addDays,
  buildJournalPlan,
  daysInMonth,
  formatIsoDate,
  isoWeekNumber,
  parseIsoDate,
  startOfWeek,
} from "../src/planner.js";
import { resolveConfig } from "../src/schema.js";

/**
 * Checks that invalid settings and legacy v1 syntax fail before the planner builds any pages.
 */
test("resolveConfig validates [0,1] alignment, v2 repeat/rows, hex colors, and reserved calendar bg", () => {
  assert.throws(
    () =>
      resolveConfig({
        pages: [{ page: { text: "Hi", x_align: 1.5 } }],
      }),
    /x_align must be a number in \[0, 1\]/,
  );

  assert.throws(
    () =>
      resolveConfig({
        pages: [{ page: { rows: "days_of_week" } }],
      }),
    /must be a non-negative integer/,
  );

  assert.throws(
    () =>
      resolveConfig({
        pages: [{ repeat: "monthly", page: { text: "Hi" } }],
      }),
    /must be a non-negative integer or a "\{\{ \.\.\. \}\}" expression/,
  );

  assert.throws(
    () =>
      resolveConfig({
        theme: { accent: "red" },
      }),
    /6-digit hex color/,
  );

  assert.throws(
    () =>
      resolveConfig({
        calendar: {
          ics: [{ name: "Bad", url: "https://example.com/a.ics", bg_color: "#B84A39" }],
        },
      }),
    /reserved day font color/,
  );
});

/**
 * Checks that std/components.yaml is auto-loaded and user components can override it.
 */
test("resolveConfig auto-loads std components and allows user overrides", () => {
  const cfg = resolveConfig({
    components: {
      "std.page_header": {
        params: { title: "required" },
        height: "12mm",
        text: "Custom {{ params.title }}",
      },
    },
  });
  assert.ok(cfg.components["std.weekday_header"]);
  assert.ok(cfg.components["std.month_matrix"]);
  assert.ok(cfg.components["std.mini_cal"]);
  assert.ok(cfg.components["std.calendar_legend"]);
  assert.equal(cfg.components["std.page_header"]?.height, "12mm");
});

/**
 * Checks component parameter validation, scope isolation, and recursion guard.
 */
test("components enforce required params, isolated scope, and max recursion depth", () => {
  // Missing required param
  const missingParamCfg = resolveConfig({
    components: {
      greeting: {
        params: { who: "required" },
        text: "Hi {{ params.who }}",
      },
    },
    pages: [
      {
        page: {
          use: "greeting",
          with: {},
        },
      },
    ],
  });
  assert.throws(() => buildJournalPlan(missingParamCfg), /requires parameter "who"/);

  // Scope isolation: caller `let` variable does not leak into component scope
  const leakCfg = resolveConfig({
    components: {
      leaky: {
        params: {},
        text: "{{ caller_secret }}",
      },
    },
    pages: [
      {
        let: { caller_secret: "oops" },
        page: {
          use: "leaky",
        },
      },
    ],
  });
  assert.throws(() => buildJournalPlan(leakCfg), /Unknown identifier "caller_secret"/);

  // Infinite component recursion guard
  const recursiveCfg = resolveConfig({
    components: {
      loop: {
        params: {},
        use: "loop",
      },
    },
    pages: [{ page: { use: "loop" } }],
  });
  assert.throws(() => buildJournalPlan(recursiveCfg), /Maximum component recursion depth/);
});

/**
 * Checks when January switches from the previous ISO year to week 1.
 */
test("ISO week numbers match standard calendar values", () => {
  assert.deepEqual(isoWeekNumber(parseIsoDate("2027-01-01")), { week: 53, year: 2026 });
  assert.deepEqual(isoWeekNumber(parseIsoDate("2027-01-04")), { week: 1, year: 2027 });
});

/**
 * Checks ordinary years and the century exception to the leap year rule.
 */
for (const [year, days] of [
  [1900, 28],
  [2000, 29],
  [2027, 28],
  [2028, 29],
] as const) {
  test(`February ${year} has ${days} days`, () => {
    assert.equal(daysInMonth(year, 2), days);
  });
}

/** Checks that stepping back from January 1 leaves the original date intact. */
test("date arithmetic crosses New Year without mutating its input", () => {
  const start = parseIsoDate("2028-01-01");
  assert.equal(formatIsoDate(addDays(start, -1)), "2027-12-31");
  assert.equal(formatIsoDate(start), "2028-01-01");
});

/** Checks whether Sunday ends the previous week or starts a new one. */
test("Sunday belongs to different weeks under Monday and Sunday starts", () => {
  const sunday = parseIsoDate("2027-01-03");
  assert.equal(formatIsoDate(startOfWeek(sunday, "monday")), "2026-12-28");
  assert.equal(formatIsoDate(startOfWeek(sunday, "sunday")), "2027-01-03");
});

/** Checks that the Monday of ISO week 1 can fall in late December. */
test("December can fall in the next ISO week year", () => {
  assert.deepEqual(isoWeekNumber(parseIsoDate("2024-12-30")), { week: 1, year: 2025 });
});

/** Checks that horizontal alignment allows both the left and right edges. */
for (const x_align of [0, 1]) {
  test(`alignment accepts endpoint ${x_align}`, () => {
    resolveConfig({ pages: [{ page: { text: "Edge", x_align } }] });
  });
}

function event(fields: string) {
  return `BEGIN:VEVENT\r\n${fields}\r\nEND:VEVENT`;
}

/** Checks that a trip ending March 1 includes leap day and stops there. */
test("all-day ICS excludes DTEND across leap day", () => {
  const input = event("DTSTART;VALUE=DATE:20280228\nDTEND;VALUE=DATE:20280301\nSUMMARY:Trip");
  assert.deepEqual(parseIcsEvents(input), [
    { date: "2028-02-28", label: "Trip" },
    { date: "2028-02-29", label: "Trip" },
  ]);
});

/** Checks that the parser rejoins a split word, restores the escaped comma, and keeps the color. */
test("ICS unfolds and unescapes a title and preserves the calendar color", () => {
  const input = event("DTSTART;TZID=Asia/Bangkok:20270102T080000\nSUMMARY:Tea\\, co\r\n ffee");
  assert.deepEqual(parseIcsEvents(input, "#abcdef"), [
    { date: "2027-01-02", label: "Tea, coffee", color: "#abcdef" },
  ]);
});

/** Checks that each event starts with an empty title and date. */
test("incomplete ICS events cannot inherit the preceding title or date", () => {
  const input = [event("DTSTART:20270101T080000Z\nSUMMARY:OK"), event("DTSTART:20270102"), event("SUMMARY:Missing")];
  assert.deepEqual(parseIcsEvents(input.join("\n")), [{ date: "2027-01-01", label: "OK" }]);
});

/** Checks that both limits of the supported calendar year range are inclusive. */
for (const year of [1900, 2100]) {
  test(`calendar accepts boundary year ${year}`, () => {
    assert.equal(resolveConfig({ calendar: { year } }).calendar.year, year);
  });
}

/** Checks that calendar years must be whole numbers from 1900 through 2100. */
for (const year of [1899, 2101, 2027.5]) {
  test(`calendar rejects year ${year}`, () => {
    assert.throws(() => resolveConfig({ calendar: { year } }), /Invalid calendar.year/);
  });
}

/** Checks that supplying a start date also requires an end date. */
test("a partial date range is rejected", () => {
  assert.throws(() => resolveConfig({ calendar: { start_date: "2027-01-01" } }), /Specify both/);
});

/** Checks that a date range cannot run backwards. */
test("the end date cannot precede the start date", () => {
  const calendar = { start_date: "2027-01-02", end_date: "2027-01-01" };
  assert.throws(() => resolveConfig({ calendar }), /must be on or after/);
});

/** Checks that a loose-leaf spread faces across two leaves instead of sharing one leaf's front and back. */
test("loose-leaf printing pads an even number of single pages so spreads face each other", () => {
  const plan = buildJournalPlan(
    resolveConfig({
      calendar: { year: 2027, start_date: "2027-01-01", end_date: "2027-01-07" },
      paper: { preset: "a5" },
      pages: [
        { page: { text: "Cover" } },
        { page: { text: "Overview" } },
        { left: { text: "Left" }, right: { text: "Right" } },
      ],
    }),
  );
  const { sheets } = imposeJournalPlan(plan, {
    mode: "loose-leaf",
    sheet: "a4",
    sheets_per_signature: 4,
    crop_marks: true,
  }).imposition!;

  // Front: Cover, blank pad. Back: Overview, Left (p.4). Next sheet front: Right (p.5).
  assert.deepEqual(
    sheets.map((s) => s.slots.map((slot) => slot.page_num)),
    [[1, 0], [2, 4], [5]],
  );
});

test("imposeJournalPlan supports flexible sheets_per_signature (0..maxSheets, e.g. 20) and rejects invalid values", () => {
  const plan = buildJournalPlan(
    resolveConfig({
      paper: { preset: "custom", width_mm: 110, height_mm: 210, page_mode: "single" },
      pages: [{ repeat: 157, page: { text: "P{{ i }}" } }],
    }),
  );

  // 20 sheets/sig = 80p/sig -> 2 signatures for 157 pages (40 sheets total = 80 sides)
  const imp20 = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 20,
    crop_marks: true,
  }).imposition!;
  assert.equal(imp20.signature_count, 2);
  assert.equal(imp20.sheets.length, 80);

  // 0 = single booklet (all 40 sheets in 1 signature)
  const imp0 = imposeJournalPlan(plan, {
    mode: "signatures",
    sheet: "a4",
    sheets_per_signature: 0,
    crop_marks: true,
  }).imposition!;
  assert.equal(imp0.signature_count, 1);
  assert.equal(imp0.sheets.length, 80);

  // Negative or non-integer throws a clear error
  assert.throws(
    () =>
      imposeJournalPlan(plan, {
        mode: "signatures",
        sheet: "a4",
        sheets_per_signature: -1,
        crop_marks: true,
      }),
    /Invalid sheets_per_signature/,
  );
  assert.throws(
    () =>
      imposeJournalPlan(plan, {
        mode: "signatures",
        sheet: "a4",
        sheets_per_signature: 4.5,
        crop_marks: true,
      }),
    /Invalid sheets_per_signature/,
  );
});
