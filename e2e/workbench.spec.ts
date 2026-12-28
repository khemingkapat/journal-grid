import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

/** Blocks external HTTPS requests and waits for the workbench to be ready. */
test.beforeEach(async ({ page }) => {
  // The bundled preset references a public holiday feed. Keep tests offline.
  await page.route("https://**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#status-pill")).toContainText("Ready");
});

/** Fails the test if the page raised an uncaught JavaScript error. */
test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

/** Checks that the default journal displays a page once the editor is ready. */
test("default preset renders a visible journal page", async ({ page }) => {
  await expect(page.locator(".page-card svg").first()).toBeVisible();
});

const journal = `calendar: {year: 2027, start_date: "2027-01-01", end_date: "2027-01-31"}
paper: {preset: slim-tall, page_mode: single}
pages:
  - name: Notes
    page: {text: Hello}`;

/**
 * Replaces the document through the editor so its change handlers run.
 *
 * @param page The browser tab containing the workbench.
 * @param yaml The complete journal configuration to enter.
 */
async function edit(page: Page, yaml: string) {
  await page.locator(".cm-content").press("ControlOrMeta+a");
  await page.keyboard.insertText(yaml);
}

/**
 * Loads a one-page journal and waits for Notes to replace the preset.
 *
 * @param page The browser tab containing the workbench.
 */
async function showNotes(page: Page) {
  await edit(page, journal);
  await expect(page.locator(".page-sheet")).toHaveCount(1);
  await expect(page.locator(".page-label")).toContainText("Notes");
}

/** Checks that editing the journal updates both the page list and paper size. */
test("editing YAML replaces the preview with one page", async ({ page }) => {
  await showNotes(page);
  await expect(page.locator("#page-meta")).toContainText("94×188mm");
});

/** Checks that fixing an invalid alignment clears the error without a reload. */
test("invalid alignment reports a config error and a corrected edit recovers", async ({ page }) => {
  await edit(page, "pages: [{page: {text: Hello, x_align: 2}}]");
  await expect(page.locator("#error-bar")).toContainText("x_align");
  await showNotes(page);
  await expect(page.locator("#error-bar")).toBeHidden();
  await expect(page.locator("#status-pill")).toContainText("Ready");
});

/**
 * Checks the downloaded PDF for the edited page count and text.
 *
 * This catches exports that still use the preset after the preview updates.
 */
test("full PDF contains the edited journal", async ({ page }) => {
  await showNotes(page);
  const pending = page.waitForEvent("download");
  await page.locator("#dl-pdf").click();
  const file = await (await pending).path();
  expect(execFileSync("pdfinfo", [file], { encoding: "utf8" })).toMatch(/Pages:\s+1\b/);
  expect(execFileSync("pdftotext", [file, "-"], { encoding: "utf8" })).toContain("Hello");
});

/**
 * Checks that loose-leaf preview switches to a landscape A4 sheet.
 *
 * The SVG width-to-height ratio verifies the shape independently of zoom.
 */
test("loose-leaf preview imposes the journal on A4 sheets", async ({ page }) => {
  await showNotes(page);
  await page.locator("#print-mode").selectOption("loose-leaf");
  await page.locator("#print-preview-imposed").check();
  await expect(page.locator("#page-meta")).toHaveText(/A4 .*sides \(loose-leaf\)/);
  await expect(page.locator(".page-sheet").first()).toBeVisible();
  const ratio = await page.locator(".page-sheet").evaluate((svg: SVGSVGElement) => {
    const { width, height } = svg.viewBox.baseVal;
    return width / height;
  });
  expect(ratio).toBeCloseTo(297 / 210, 2);
});

/** Checks that the sheet label prints in the trim strip and never on top of a page. */
test("sheet label is printed only when there is a trim strip for it", async ({ page }) => {
  const sheetText = async (preset: string) => {
    await edit(page, journal.replace("slim-tall", preset));
    await expect(page.locator(".page-label")).toContainText("Notes");
    const pending = page.waitForEvent("download");
    await page.locator("#dl-pdf").click();
    const file = await (await pending).path();
    return execFileSync("pdftotext", [file, "-"], { encoding: "utf8" });
  };
  await showNotes(page);
  await page.locator("#print-mode").selectOption("loose-leaf");
  expect(await sheetText("slim-tall")).toContain("Sheet 1/1 Front");
  expect(await sheetText("a5")).not.toContain("Sheet 1/1 Front");
});

/** Checks that the left edge of a page wider than the preview can be scrolled into view. */
test("a page wider than the preview is not cut off on the left", async ({ page }) => {
  await showNotes(page);
  for (let i = 0; i < 12; i++) await page.locator("#zoom-in").click();
  const gap = await page.locator("#preview-stage").evaluate(stage => {
    stage.scrollLeft = 0;
    const sheet = stage.querySelector(".page-sheet")!;
    return {
      overflow: stage.scrollWidth - stage.clientWidth,
      left: sheet.getBoundingClientRect().left - stage.getBoundingClientRect().left,
    };
  });
  expect(gap.overflow).toBeGreaterThan(0);
  expect(gap.left).toBeGreaterThanOrEqual(0);
});

/** Checks that a shared link is named in the preset menu and that Reset restores it. */
test("shared design is selected in the preset menu and restored by Reset", async ({ page }) => {
  await page.route("**/api/configs/abcd2345", route =>
    route.fulfill({
      body: journal,
      contentType: "text/yaml",
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.goto("/?id=abcd2345");
  await expect(page.locator(".page-label")).toContainText("Notes");
  await expect(page.locator("#preset-select option:checked")).toHaveText("Shared design (abcd2345)");
  await edit(page, journal.replace("name: Notes", "name: Edited"));
  await expect(page.locator(".page-label")).toContainText("Edited");
  await page.locator("#reset-btn").click();
  await expect(page.locator(".page-label")).toContainText("Notes");
});

/**
 * Renders one line of text and returns the outline of each distinct glyph drawn.
 *
 * @param page The browser tab containing the workbench.
 * @param text The text to print, which also names the page.
 * @param weight The font_weight to print it in.
 */
async function glyphShapes(page: Page, text: string, weight: string) {
  const name = `${text} ${weight}`;
  await edit(
    page,
    journal
      .replace("name: Notes", `name: "${name}"`)
      .replace("{text: Hello}", `{texts: [{text: "${text}", font_weight: ${weight}}]}`),
  );
  await expect(page.locator(".page-label")).toContainText(name);
  await expect(page.locator("#status-pill")).toContainText("Ready");
  return page
    .locator("#svg-container")
    .evaluate(el => [...new Set([...el.querySelectorAll("symbol path, defs path")].map(p => p.getAttribute("d")))]);
}

/** Checks that bold text is drawn with different letter shapes than regular text. */
test("font_weight bold changes the printed letters", async ({ page }) => {
  await showNotes(page);
  const regular = await glyphShapes(page, "abc", "regular");
  const bold = await glyphShapes(page, "abc", "bold");
  expect(regular).toHaveLength(3);
  expect(bold).toHaveLength(3);
  expect(bold).not.toEqual(regular);
});

/** Checks that Thai letters are drawn, not replaced by one missing-glyph box. */
test("Thai text prints real letters in regular and bold", async ({ page }) => {
  await showNotes(page);
  const regular = await glyphShapes(page, "กขค", "regular");
  const bold = await glyphShapes(page, "กขค", "bold");
  expect(regular).toHaveLength(3);
  expect(bold).toHaveLength(3);
  expect(bold).not.toEqual(regular);
});

/**
 * Checks that a CORS/network-blocked YAML .ics link surfaces an explicit error
 * and resolves cleanly when the user uploads the .ics file directly on that pill.
 */
test("blocked YAML .ics URL shows explicit error and accepts inline .ics upload", async ({ page }) => {
  const pill = page.locator("#ics-list .ics-pill-error").first();
  await expect(pill).toBeVisible();
  await expect(pill.locator(".ics-pill-error-msg")).toContainText("Blocked by CORS");
  await expect(pill.locator(".ics-action-link")).toHaveAttribute("href", /calendar\.google\.com/);

  const sampleIcs = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20270101",
    "DTEND;VALUE=DATE:20270102",
    "SUMMARY:New Year Day",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  await pill.locator('input[type="file"]').setInputFiles({
    name: "holidays.ics",
    mimeType: "text/calendar",
    buffer: Buffer.from(sampleIcs, "utf8"),
  });

  await expect(page.locator("#ics-list .ics-pill-error")).toHaveCount(0);
  await expect(page.locator("#ics-list .ics-pill").first()).toContainText("1 · file");
  await expect(page.locator("#status-pill")).toContainText("Ready");
});
