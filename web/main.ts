import { indentWithTab } from "@codemirror/commands";
import { yaml } from "@codemirror/lang-yaml";
import { indentUnit } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { parse as parseYaml, parseDocument } from "yaml";
import { parseIcsEvents } from "../src/ics.js";
import {
  flattenLogicalPages,
  imposeJournalPlan,
  type FoldLineStyle,
  type PrintMode,
  type PrintOptions,
  type SheetSizeName,
} from "../src/impose.js";
import { buildJournalPlan, daysInMonth, type JournalPlan } from "../src/planner.js";
import {
  type CalendarEventConfig,
  type JournalConfig,
  type RawJournalConfig,
  resolveConfig,
} from "../src/schema.js";
import { parseStdComponentsYaml, registerStdComponents } from "../src/std.js";
import type { WorkerRequest, WorkerResponse } from "./worker.js";

import stdComponentsYaml from "../std/components.yaml?raw";
import fullPresetYaml from "../presets/weekly-slim.yaml?raw";
import fiveYearPresetYaml from "../presets/hobonichi-5year.yaml?raw";
import gridFitPresetYaml from "../presets/grid-fit-demo.yaml?raw";
import aiGuideMd from "../docs/AI_GUIDE.md?raw";

registerStdComponents(parseStdComponentsYaml(stdComponentsYaml));

const STORAGE_KEY = "journalgen:yaml:v31";
const PRESETS: Record<string, string> = {
  full: fullPresetYaml,
  "five-year": fiveYearPresetYaml,
  "grid-fit": gridFitPresetYaml,
};

// In local dev (`npm run web:dev`), auto-load any gitignored `presets/*.local.yaml` into the Preset dropdown!
const localPresetModules: Record<string, string> = import.meta.env.DEV
  ? (import.meta.glob("../presets/*.local.yaml", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>)
  : {};
let defaultPresetKey = "full";
for (const [modPath, content] of Object.entries(localPresetModules)) {
  const fileName = modPath.split("/").pop()?.replace(/\.local\.yaml$/, "") ?? "personal";
  const key = `local:${fileName}`;
  PRESETS[key] = content;
  if (fileName === "personal") defaultPresetKey = key;
}

const BLOCK_SNIPPETS: Array<{ label: string; title: string; snippet: string }> = [
  {
    label: "header row",
    title: "Table row styled as a page header with flush [0, 1] texts",
    snippet: [
      "- height: 9mm",
      "  border:",
      "    bottom: thin",
      "  texts:",
      '    - text: "{{month_name}} {{year}}"',
      "      x_align: 0",
      "      y_align: 1",
      "      margin:",
      "        bottom: 1.5pt",
      "      font_size: 9.5",
      "      text_style: bold",
      '    - text: "Overview"',
      "      x_align: 1",
      "      y_align: 1",
      "      margin:",
      "        bottom: 1.5pt",
      "      font_size: 6",
      "      text_color: muted",
      "      link_to: overview",
      "",
    ].join("\n"),
  },
  {
    label: "grid cell",
    title: "Patterned note cell (square | dot | lined | blank)",
    snippet: "- height: 1fr\n  pattern: square # square | dot | lined | blank\n  border: thin\n",
  },
  {
    label: "checklist",
    title: "N-row table with bottom borders and vector square checkboxes",
    snippet: [
      "- height: 36mm",
      "  table:",
      "    rows: 4",
      "    columns: 1",
      "    border:",
      "      bottom: thin",
      "    shape:",
      "      kind: square",
      "      size: 2.5mm",
      "      radius: 0.5pt",
      "      stroke: rule_line",
      "      x_align: 0",
      "      y_align: 0.5",
      "",
    ].join("\n"),
  },
  {
    label: "tracker",
    title: "Pure-row monthly tracker table with semantic columns & cell overrides",
    snippet: [
      "- height: 1fr",
      "  table:",
      "    rows:",
      "      group_header:",
      "        height: 5mm",
      "        x_align: 0.5",
      "        y_align: 0.25",
      "        font_size: 5.4",
      "        text_style: bold",
      "        border:",
      "          bottom: thick",
      "      col_header:",
      "        height: 17mm",
      "        x_align: 0.5",
      "        y_align: 0.92",
      "        font_size: 5.4",
      "        rotate: -90",
      "        border:",
      "          bottom: thin",
      "      days_of_month:",
      "    columns:",
      "      day:",
      "        width: 11mm",
      '        text: "{{day}} {{weekday}}"',
      "        font_size: 5.6",
      "        text_style: bold",
      "        border:",
      "          left: none",
      "        rows:",
      "          group_header:",
      "            border:",
      "              bottom: none",
      "          col_header:",
      '            text: "DAY"',
      "            rotate: 0",
      "            x_align: 0",
      "            text_color: muted",
      "      good_habits:",
      "        border:",
      "          right: thick",
      "        rows:",
      "          group_header:",
      '            text: "GOOD HABITS"',
      "        columns:",
      "          sleep:",
      "            width: 2",
      "            rows:",
      "              col_header:",
      '                text: "Sleep"',
      "                rotate: 0",
      "          ran:",
      "            rows:",
      "              col_header:",
      '                text: "Ran"',
      "",
    ].join("\n"),
  },
  {
    label: "log table",
    title: "Custom multi-column log table",
    snippet: [
      "- height: 48mm",
      "  table:",
      "    rows: 8",
      "    columns:",
      "      Date:",
      "        width: 1",
      "      Item:",
      "        width: 4",
      "      Value:",
      "        width: 2",
      "",
    ].join("\n"),
  },
  {
    label: "weekly table",
    title: "7-day weekly table (inside weekly repeat) with date stack & dotted midline",
    snippet: [
      "- height: 1fr",
      "  table:",
      "    rows: days_of_week",
      "    columns:",
      "      date:",
      "        width: 11.5mm",
      "        border:",
      "          left: none",
      "          right: thin",
      "          bottom: thin",
      "        texts:",
      '          - text: "{{day}}"',
      "            badge: true",
      "            x_align: 0",
      "            y_align: 0",
      "            margin:",
      "              top: 0.8mm",
      "              left: 0.6mm",
      "            font_size: 9.5",
      "            text_style: bold",
      '          - text: "{{weekday_upper}}"',
      "            x_align: 0",
      "            y_align: 0.55",
      "            margin:",
      "              left: 0.6mm",
      "            font_size: 5.5",
      "      notes:",
      "        width: 1fr",
      "        border:",
      "          left: none",
      "          bottom: thin",
      "        children:",
      "          - table:",
      "              margin:",
      "                left: 1.5mm",
      "                right: 0.5mm",
      "              rows:",
      "                - border:",
      "                    bottom: dotted",
      "                - {}",
      '          - text: "{{events}}"',
      "            x_align: 1",
      "            y_align: 0",
      "            margin:",
      "              top: 0.7mm",
      "              right: 0.7mm",
      "            font_size: 5",
      "",
    ].join("\n"),
  },
  {
    label: "month_matrix",
    title: "Pure 6x7 month_matrix (combine with a weekdays row and slice: ':, 0:4')",
    snippet: [
      "- height: 4.5mm",
      "  table:",
      "    fill: weekdays",
      '    slice: ":, :"',
      "    chars: 3",
      "    font_size: 6",
      "    text_color: muted",
      "- height: 1fr",
      "  table:",
      "    fill: month_matrix",
      '    slice: ":, :"',
      "    day_cell:",
      "      border: thin",
      "      shade_weekends: true",
      "      texts:",
      '        - text: "{{day}}"',
      "          badge: true",
      "          x_align: 0",
      "          y_align: 0",
      "          margin: 0.7mm",
      "          font_size: 6.5",
      "          text_style: bold",
      "",
    ].join("\n"),
  },
];

// Typst cannot use variable fonts, so each weight and style needs its own static file.
const fontUrls = [
  "Inter-Regular.ttf",
  "Inter-Bold.ttf",
  "Inter-Italic.ttf",
  "Inter-BoldItalic.ttf",
  "NotoSansThai-Regular.ttf",
  "NotoSansThai-Bold.ttf",
].map(file => new URL(`fonts/${file}`, window.location.href).href);

const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const resetBtn = document.getElementById("reset-btn") as HTMLButtonElement;
const scopeSelect = document.getElementById("scope-select") as HTMLSelectElement;
const autoToggle = document.getElementById("auto-toggle") as HTMLInputElement;
const statusPill = document.getElementById("status-pill") as HTMLSpanElement;
const generateBtn = document.getElementById("generate-btn") as HTMLButtonElement;
const shareConfigBtn = document.getElementById("share-config-btn") as HTMLButtonElement;
const shareConfigStatus = document.getElementById("share-config-status") as HTMLSpanElement;
const downloadYamlIcon = document.getElementById("download-yaml-icon") as HTMLButtonElement;
const zoomOutBtn = document.getElementById("zoom-out") as HTMLButtonElement;
const zoomInBtn = document.getElementById("zoom-in") as HTMLButtonElement;
const zoomResetBtn = document.getElementById("zoom-reset") as HTMLButtonElement;
const zoomLabel = document.getElementById("zoom-label") as HTMLSpanElement;
const viewModeSelect = document.getElementById("view-mode-select") as HTMLSelectElement;
const pageMeta = document.getElementById("page-meta") as HTMLSpanElement;
const previewStage = document.getElementById("preview-stage") as HTMLDivElement;
const svgContainer = document.getElementById("svg-container") as HTMLDivElement;
const errorBar = document.getElementById("error-bar") as HTMLDivElement;
const dlPdfBtn = document.getElementById("dl-pdf") as HTMLButtonElement;
const dlPdfStatus = document.getElementById("dl-pdf-status") as HTMLSpanElement;
const dlSamplePdfBtn = document.getElementById("dl-sample-pdf") as HTMLButtonElement;
const dlSamplePdfStatus = document.getElementById("dl-sample-pdf-status") as HTMLSpanElement;
const dlYamlBtn = document.getElementById("dl-yaml") as HTMLButtonElement;
const aiGuideWrap = document.getElementById("ai-guide-wrap") as HTMLDivElement;
const aiGuideToggleBtn = document.getElementById("ai-guide-toggle") as HTMLButtonElement;
const aiGuideCloseBtn = document.getElementById("ai-guide-close") as HTMLButtonElement;
const copyAiGuideBtn = document.getElementById("copy-ai-guide") as HTMLButtonElement;
const copyAiGuideStatus = document.getElementById("copy-ai-guide-status") as HTMLSpanElement;
const copyMcpUrlBtn = document.getElementById("copy-mcp-url") as HTMLButtonElement;
const copyMcpUrlStatus = document.getElementById("copy-mcp-url-status") as HTMLSpanElement;
const mcpEndpointCode = document.getElementById("mcp-endpoint-code") as HTMLElement;
const printModeSelect = document.getElementById("print-mode") as HTMLSelectElement;
const printOptsEl = document.getElementById("print-opts") as HTMLDivElement;
const printSheetSelect = document.getElementById("print-sheet") as HTMLSelectElement;
const printSigRow = document.getElementById("print-sig-row") as HTMLLabelElement;
const printSigSheetsInput = document.getElementById("print-sig-sheets") as HTMLInputElement;
const printCreepRow = document.getElementById("print-creep-row") as HTMLLabelElement;
const printPaperThicknessSelect = document.getElementById("print-paper-thickness") as HTMLSelectElement;
const printCreepFactorRow = document.getElementById("print-creep-factor-row") as HTMLLabelElement;
const printCreepFactorInput = document.getElementById("print-creep-factor") as HTMLInputElement;
const printFoldRow = document.getElementById("print-fold-row") as HTMLLabelElement;
const printFoldLineSelect = document.getElementById("print-fold-line") as HTMLSelectElement;
const printCropCheck = document.getElementById("print-crop") as HTMLInputElement;
const printPreviewImposedCheck = document.getElementById("print-preview-imposed") as HTMLInputElement;
const printGuideBody = document.getElementById("print-guide-body") as HTMLDivElement;
const icsInput = document.getElementById("ics-input") as HTMLInputElement;
const icsUrlInput = document.getElementById("ics-url-input") as HTMLInputElement;
const icsUrlAddBtn = document.getElementById("ics-url-add") as HTMLButtonElement;
const icsList = document.getElementById("ics-list") as HTMLDivElement;
const blockPalette = document.getElementById("block-palette") as HTMLDivElement;
const spreadCount = document.getElementById("spread-count") as HTMLSpanElement;
const spreadList = document.getElementById("spread-list") as HTMLUListElement;

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

let nextReqId = 1;
let latestPreviewReqId = 0;
let pendingPdfReqId: number | null = null;
let pendingPdfTarget: {
  btn: HTMLButtonElement;
  statusEl: HTMLSpanElement;
  defaultLabel: string;
  filename: string;
} | null = null;
// Curated pastel palette — guaranteed high contrast with reserved ink / Sat / Sun font colors.
const CALENDAR_SWATCHES = [
  { name: "Peach", hex: "#FDE2D8" },
  { name: "Sky", hex: "#DBEAFE" },
  { name: "Mint", hex: "#DCFCE7" },
  { name: "Butter", hex: "#FEF3C7" },
  { name: "Lavender", hex: "#EDE9FE" },
  { name: "Rose", hex: "#FCE7F3" },
];

interface ImportedCalendar {
  name: string;
  bg_color: string;
  events: CalendarEventConfig[];
}

let lastFullPlan: JournalPlan | null = null;
let lastPreviewPlan: JournalPlan | null = null;
let lastRenderedSvg: string | null = null;
let pendingScrollAnchor: string | null = null;
let zoom = 1;
let debounceTimer: number | null = null;
const importedCalendars: ImportedCalendar[] = [];
const icsUrlCache = new Map<string, CalendarEventConfig[]>();
const icsUrlErrors = new Map<string, string>();
const icsUrlInFlight = new Set<string>();
const icsUrlFromFile = new Set<string>();

function setStatus(text: string, state: "idle" | "ok" | "err" = "idle"): void {
  statusPill.textContent = text;
  statusPill.classList.remove("ok", "err");
  if (state !== "idle") statusPill.classList.add(state);
}

function showError(msg: string | null): void {
  if (!msg) {
    errorBar.classList.add("hidden");
    errorBar.textContent = "";
    return;
  }
  errorBar.classList.remove("hidden");
  errorBar.textContent = msg;
}

function applyZoom(): void {
  zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  const sheets = svgContainer.querySelectorAll<SVGSVGElement>("svg.page-sheet");
  if (sheets.length > 0) {
    svgContainer.style.transform = "";
    sheets.forEach((svg) => {
      const baseW = Number(svg.dataset.baseW) || 266.46;
      const baseH = Number(svg.dataset.baseH) || 532.91;
      svg.style.width = `${(baseW * zoom).toFixed(1)}px`;
      svg.style.height = `${(baseH * zoom).toFixed(1)}px`;
    });
  } else {
    svgContainer.style.transform = `scale(${zoom})`;
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildSamplePlan(fullCfg: JournalConfig, fullPlan: JournalPlan): JournalPlan {
  const start = fullCfg.calendar.start_date!;
  const [y, m] = start.split("-").map(Number) as [number, number];
  const lastDay = daysInMonth(y, m);
  const sampleEnd = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const clampedEnd = sampleEnd < fullCfg.calendar.end_date! ? sampleEnd : fullCfg.calendar.end_date!;
  const samplePlan = buildJournalPlan({
    ...fullCfg,
    calendar: {
      ...fullCfg.calendar,
      end_date: clampedEnd,
    },
    pages: fullCfg.pages.map((p) =>
      p.count !== undefined ? { ...p, count: Math.min(p.count, 2) } : p,
    ),
  });

  // Preserve the full date range's Overview unit so Sample preview still shows all 12 months + legend.
  const fullOverview = fullPlan.units.find((u) => u.anchor === "overview");
  const sampleOverview = samplePlan.units.find((u) => u.anchor === "overview");
  if (fullOverview && sampleOverview) {
    const validAnchors = new Set(samplePlan.units.map((u) => u.anchor));
    const cloneAndStrip = <T,>(obj: T): T => {
      const cloned = structuredClone(obj);
      const walk = (node: unknown): void => {
        if (!node || typeof node !== "object") return;
        const rec = node as Record<string, unknown>;
        if (rec.kind === "text" && typeof rec.link_anchor === "string" && !validAnchors.has(rec.link_anchor)) {
          rec.link_anchor = null;
        }
        if (Array.isArray(rec.children)) rec.children.forEach(walk);
        if (Array.isArray(rec.cells)) {
          for (const row of rec.cells) {
            if (Array.isArray(row)) row.forEach(walk);
          }
        }
      };
      walk(cloned);
      return cloned;
    };
    if (fullOverview.page) sampleOverview.page = cloneAndStrip(fullOverview.page);
    if (fullOverview.left) sampleOverview.left = cloneAndStrip(fullOverview.left);
    if (fullOverview.right) sampleOverview.right = cloneAndStrip(fullOverview.right);
  }

  return samplePlan;
}

function scrollToAnchor(anchor: string): boolean {
  const target = svgContainer.querySelector<HTMLElement>(
    `.page-card[data-anchor="${CSS.escape(anchor)}"]`,
  );
  if (!target) return false;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  target.classList.add("page-card-flash");
  window.setTimeout(() => target.classList.remove("page-card-flash"), 700);
  return true;
}

function renderStructureList(plan: JournalPlan): void {
  spreadCount.textContent = String(plan.units.length);
  spreadList.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const u of plan.units) {
    const li = document.createElement("li");
    li.className = "spread-item";
    li.title = "Click to jump to this page in preview";
    const label = document.createElement("span");
    label.textContent = u.bookmark || u.anchor;
    const kind = document.createElement("span");
    kind.className = "spread-kind";
    kind.textContent = u.kind;
    li.append(label, kind);
    li.addEventListener("click", () => {
      if (scrollToAnchor(u.anchor)) return;
      // If the clicked page is outside the 1-month sample, switch to Full range and jump once rendered!
      if (scopeSelect.value !== "full") {
        pendingScrollAnchor = u.anchor;
        scopeSelect.value = "full";
        triggerPreview();
      }
    });
    frag.appendChild(li);
  }
  spreadList.appendChild(frag);
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function bindIcsFileToUrl(url: string, file: File): Promise<void> {
  try {
    const text = await file.text();
    if (!text.includes("BEGIN:VCALENDAR")) {
      icsUrlErrors.set(url, "Selected file is not a valid .ics calendar.");
      renderIcsList();
      return;
    }
    const events = parseIcsEvents(text);
    icsUrlCache.set(url, events);
    icsUrlFromFile.add(url);
    icsUrlErrors.delete(url);
    renderIcsList();
    triggerPreview();
  } catch (err) {
    icsUrlErrors.set(
      url,
      `Could not read .ics file: ${err instanceof Error ? err.message : String(err)}`,
    );
    renderIcsList();
  }
}

async function fetchIcsUrl(url: string): Promise<void> {
  if (icsUrlCache.has(url) || icsUrlInFlight.has(url)) return;
  icsUrlInFlight.add(url);
  icsUrlErrors.delete(url);
  renderIcsList();
  try {
    // In local `npm run web:dev`, use Vite's /api/ics proxy to avoid Google Calendar CORS blocks;
    // on static GitHub Pages, try direct fetch first and require a local .ics upload if CORS blocks it.
    const endpoint = import.meta.env.DEV
      ? `/api/ics?url=${encodeURIComponent(url)}`
      : url;
    const resp = await fetch(endpoint);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    if (!text.includes("BEGIN:VCALENDAR")) {
      throw new Error("Response is not a valid .ics calendar");
    }
    const events = parseIcsEvents(text);
    icsUrlCache.set(url, events);
    icsUrlFromFile.delete(url);
  } catch (err) {
    const isNetworkOrCors = err instanceof TypeError;
    const msg =
      !import.meta.env.DEV && isNetworkOrCors
        ? "Blocked by CORS — download the .ics file and upload it here."
        : `${err instanceof Error ? err.message : String(err)} — download the .ics file and upload it here.`;
    icsUrlErrors.set(url, msg);
  } finally {
    icsUrlInFlight.delete(url);
    renderIcsList();
    triggerPreview();
  }
}

function parseEditorConfig(source: string): JournalConfig {
  const parsed = parseYaml(source, { merge: true }) as RawJournalConfig;
  const cfg = resolveConfig(parsed);

  // Merge portable YAML `calendar.ics` URLs (triggering async fetch for any uncached URLs)
  for (const src of cfg.calendar.ics) {
    const cached = icsUrlCache.get(src.url);
    if (cached) {
      cfg.calendar.events.push(
        ...cached.map((ev) => ({
          ...ev,
          bg_color: src.bg_color,
          color: src.bg_color,
          calendar_name: src.name,
        })),
      );
      cfg.calendar.calendars.push({
        name: src.name,
        bg_color: src.bg_color,
        text_color: cfg.theme.ink,
      });
    } else if (!icsUrlErrors.has(src.url)) {
      void fetchIcsUrl(src.url);
    }
  }

  if (importedCalendars.length > 0) {
    cfg.calendar.events = [
      ...cfg.calendar.events,
      ...importedCalendars.flatMap((c) =>
        c.events.map((ev) => ({
          ...ev,
          bg_color: c.bg_color,
          color: c.bg_color,
          calendar_name: c.name,
        })),
      ),
    ];
    cfg.calendar.calendars = [
      ...cfg.calendar.calendars,
      ...importedCalendars.map((c) => ({
        name: c.name,
        bg_color: c.bg_color,
        text_color: cfg.theme.ink,
      })),
    ];
  }
  return cfg;
}

function addIcsUrlToYaml(url: string): void {
  const cleanUrl = url.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    showError("Please paste a valid http(s) .ics URL.");
    return;
  }
  const source = editor.state.doc.toString();
  const doc = parseDocument(source);
  const existing = (doc.getIn(["calendar", "ics"]) as { items?: unknown[] } | undefined)?.items ?? [];
  const idx = existing.length + importedCalendars.length;
  const swatch = CALENDAR_SWATCHES[idx % CALENDAR_SWATCHES.length]!;
  const guessedName = cleanUrl.includes("th%23holiday") || cleanUrl.includes("th#holiday")
    ? "Thai Holidays"
    : `Calendar ${idx + 1}`;

  const entry = doc.createNode({
    name: guessedName,
    url: cleanUrl,
    bg_color: swatch.hex,
  });

  const icsSeq = doc.getIn(["calendar", "ics"], true);
  if (icsSeq && typeof (icsSeq as { add?: unknown }).add === "function") {
    (icsSeq as { add: (n: unknown) => void }).add(entry);
  } else {
    doc.setIn(["calendar", "ics"], [entry]);
  }

  const nextYaml = doc.toString();
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: nextYaml },
  });
  icsUrlInput.value = "";
  triggerPreview();
}

function renderIcsList(): void {
  icsList.innerHTML = "";
  let yamlIcsCount = 0;
  try {
    const parsed = parseYaml(editor.state.doc.toString()) as DeepPartial<JournalConfig>;
    const yamlIcs = Array.isArray(parsed?.calendar?.ics) ? parsed.calendar.ics : [];
    yamlIcsCount = yamlIcs.length;
    for (const src of yamlIcs) {
      if (!src || typeof src.url !== "string") continue;
      const pill = document.createElement("div");
      pill.className = "ics-pill";
      const top = document.createElement("div");
      top.className = "ics-pill-top";
      const dot = document.createElement("span");
      dot.className = "ics-swatch";
      dot.style.background = src.bg_color ?? CALENDAR_SWATCHES[0]!.hex;
      const title = document.createElement("span");
      title.textContent = src.name ?? "YAML Calendar";
      title.style.flex = "1";
      const badge = document.createElement("span");
      badge.className = "panel-hint";
      const cached = icsUrlCache.get(src.url);
      const err = icsUrlErrors.get(src.url);
      const srcUrl = src.url;
      badge.textContent = err
        ? "Needs .ics"
        : cached
          ? `${cached.length} · ${icsUrlFromFile.has(srcUrl) ? "file" : "YAML"}`
          : "loading…";
      if (err) badge.classList.add("ics-badge-error");
      top.append(dot, title, badge);
      pill.appendChild(top);

      if (err) {
        pill.classList.add("ics-pill-error");
        const errBox = document.createElement("div");
        errBox.className = "ics-pill-error-msg";
        errBox.setAttribute("role", "alert");
        errBox.textContent = err;

        const actions = document.createElement("div");
        actions.className = "ics-pill-actions";

        if (isSafeHttpUrl(srcUrl)) {
          const dlLink = document.createElement("a");
          dlLink.className = "ics-action-link";
          dlLink.href = srcUrl;
          dlLink.target = "_blank";
          dlLink.rel = "noopener noreferrer";
          dlLink.textContent = "Download .ics ↗";
          actions.appendChild(dlLink);
        }

        const uploadLabel = document.createElement("label");
        uploadLabel.className = "ics-action-upload";
        uploadLabel.textContent = "Upload .ics";
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = ".ics,text/calendar";
        fileInput.hidden = true;
        fileInput.addEventListener("change", () => {
          const file = fileInput.files?.[0];
          fileInput.value = "";
          if (file) void bindIcsFileToUrl(srcUrl, file);
        });
        uploadLabel.appendChild(fileInput);

        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "ics-action-btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => {
          icsUrlErrors.delete(srcUrl);
          void fetchIcsUrl(srcUrl);
        });

        actions.append(uploadLabel, retryBtn);
        pill.append(errBox, actions);
      }

      icsList.appendChild(pill);
    }
  } catch {
    // ignore mid-edit YAML errors
  }

  if (importedCalendars.length === 0 && yamlIcsCount === 0) {
    const empty = document.createElement("div");
    empty.className = "panel-hint";
    empty.textContent = "Paste a .ics link or upload a file";
    icsList.appendChild(empty);
    return;
  }
  importedCalendars.forEach((cal, idx) => {
    const pill = document.createElement("div");
    pill.className = "ics-pill";

    const top = document.createElement("div");
    top.className = "ics-pill-top";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "ics-name-input";
    nameInput.value = cal.name;
    nameInput.title = "Calendar label shown in legend";
    nameInput.addEventListener("input", () => {
      cal.name = nameInput.value.trim() || "Calendar";
      triggerPreview();
    });

    const rm = document.createElement("button");
    rm.className = "ics-pill-remove";
    rm.textContent = "×";
    rm.title = "Remove calendar";
    rm.addEventListener("click", () => {
      importedCalendars.splice(idx, 1);
      renderIcsList();
      triggerPreview();
    });
    top.append(nameInput, rm);

    const controls = document.createElement("div");
    controls.className = "ics-pill-controls";

    const countEl = document.createElement("span");
    countEl.textContent = `${cal.events.length} events`;

    const swatchRow = document.createElement("div");
    swatchRow.className = "ics-swatch-row";
    for (const sw of CALENDAR_SWATCHES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ics-swatch" + (cal.bg_color.toUpperCase() === sw.hex ? " active" : "");
      btn.style.background = sw.hex;
      btn.title = sw.name;
      btn.addEventListener("click", () => {
        cal.bg_color = sw.hex;
        renderIcsList();
        triggerPreview();
      });
      swatchRow.appendChild(btn);
    }

    controls.append(countEl, swatchRow);
    pill.append(top, controls);
    icsList.appendChild(pill);
  });
}

function getPrintOptions(): PrintOptions {
  const thickness = Number(printPaperThicknessSelect.value) || 0;
  const rawFactor = printCreepFactorInput.value.trim();
  const parsedFactor = rawFactor === "" ? NaN : Number(rawFactor);
  const rawSigSheets = printSigSheetsInput.value.trim();
  const parsedSigSheets = rawSigSheets === "" ? 0 : Number(rawSigSheets);
  return {
    mode: printModeSelect.value as PrintMode,
    sheet: printSheetSelect.value as SheetSizeName,
    sheets_per_signature: parsedSigSheets,
    crop_marks: printCropCheck.checked,
    paper_thickness_mm: thickness,
    creep_factor: thickness > 0 ? parsedFactor : undefined,
    fold_line: printFoldLineSelect.value as FoldLineStyle,
  };
}

function updatePrintGuide(samplePlan: JournalPlan | null): void {
  const fullOrSample = lastFullPlan ?? samplePlan;
  if (fullOrSample) {
    const maxSheets = Math.max(1, Math.ceil(flattenLogicalPages(fullOrSample).length / 4));
    printSigSheetsInput.max = String(maxSheets);
    printSigRow.title = `Sheets per sewn signature / booklet (0 = all ${maxSheets} sheets in 1 booklet, max ${maxSheets})`;
  }
  const opts = getPrintOptions();
  const isPrint = opts.mode !== "digital";
  const isSig = opts.mode === "signatures";
  const hasCreep = isSig && (opts.paper_thickness_mm ?? 0) > 0;
  printOptsEl.classList.toggle("hidden", !isPrint);
  printSigRow.classList.toggle("hidden", !isSig);
  printCreepRow.classList.toggle("hidden", !isSig);
  printCreepFactorRow.classList.toggle("hidden", !hasCreep);
  printFoldRow.classList.toggle("hidden", !isSig);
  if (!isPrint) return;

  let settingSummary = `${opts.sheet.toUpperCase()} · 100% Actual Size (no Fit-to-Page)`;
  let sigInfo = "";
  let creepNote = "";
  if (samplePlan) {
    try {
      const imp = imposeJournalPlan(samplePlan, opts).imposition;
      if (imp) {
        const flipLabel = imp.duplex_flip === "long-edge" ? "Flip on LONG edge" : "Flip on SHORT edge";
        settingSummary = `<b>${imp.sheet_name.toUpperCase()} ${imp.orientation}</b> · <b>100% Actual Size</b> · Double-sided: <b>${flipLabel}</b>`;
        if (imp.mode === "signatures") {
          sigInfo = ` (${imp.signature_count} sig${imp.signature_count > 1 ? "s" : ""}, ${imp.sheets.length / 2} sheets in preview)`;
          if (imp.max_spine_gap_mm > 0) {
            creepNote = ` Outer sheets add up to <b>+${imp.max_spine_gap_mm.toFixed(2)}mm</b> spine wrap so fore-edges line up flush.`;
          }
        }
      }
    } catch {
      // surfaced in error bar
    }
  }

  if (opts.mode === "signatures") {
    printGuideBody.innerHTML = `
      <div><strong>Printer settings:</strong> ${settingSummary}${sigInfo}</div>
      <ol>
        <li>Print at <b>100% / Actual Size</b> (never "Fit to page").</li>
        <li>Cut each sheet along the right &amp; bottom crop marks (2 cuts per sheet).${creepNote}</li>
        <li>Keep each signature's sheets stacked in order (check bottom labels: <i>Sheet 1, 2, 3…</i>) and fold in half along the spine guide.</li>
        <li>Sew signatures together (pamphlet stitch for 1 sig, kettle/French link stitch for multiple).</li>
      </ol>
      <div>Tutorial: <a href="https://www.youtube.com/results?search_query=single+signature+pamphlet+stitch+bookbinding+tutorial" target="_blank" rel="noopener">Pamphlet / Sewn Signatures</a> · <a href="https://en.wikipedia.org/wiki/Section_(bookbinding)" target="_blank" rel="noopener">Bookbinding Signatures</a></div>
    `;
  } else {
    printGuideBody.innerHTML = `
      <div><strong>Printer settings:</strong> ${settingSummary}</div>
      <ol>
        <li>Print at <b>100% / Actual Size</b> (back columns are auto-mirrored so front &amp; back align).</li>
        <li>Cut along the corner crop marks and punch for your binder.</li>
      </ol>
    `;
  }
}

function triggerPreview(): void {
  const source = editor.state.doc.toString();
  localStorage.setItem(STORAGE_KEY, source);

  let fullCfg: JournalConfig;
  try {
    fullCfg = parseEditorConfig(source);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showError(msg);
    setStatus("Config error", "err");
    return;
  }

  const fullPlan = buildJournalPlan(fullCfg);
  lastFullPlan = fullPlan;
  renderStructureList(fullPlan);
  renderIcsList();

  const isSample = scopeSelect.value === "sample";
  const rawPreviewPlan = isSample ? buildSamplePlan(fullCfg, fullPlan) : fullPlan;
  const printOpts = getPrintOptions();
  updatePrintGuide(rawPreviewPlan);

  let previewPlan = rawPreviewPlan;
  if (printOpts.mode !== "digital" && printPreviewImposedCheck.checked) {
    try {
      previewPlan = imposeJournalPlan(rawPreviewPlan, printOpts);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
      setStatus("Print error", "err");
      return;
    }
  }
  lastPreviewPlan = previewPlan;

  const id = nextReqId++;
  latestPreviewReqId = id;
  showError(null);
  setStatus("Compiling…");

  const req: WorkerRequest = {
    id,
    kind: "svg",
    planJson: JSON.stringify(previewPlan),
    fontUrls,
  };
  worker.postMessage(req);
}

function triggerPdfDownload(
  scope: "full" | "sample",
  btn: HTMLButtonElement,
  statusEl: HTMLSpanElement,
  defaultLabel: string,
): void {
  const source = editor.state.doc.toString();
  let fullCfg: JournalConfig;
  try {
    fullCfg = parseEditorConfig(source);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    setStatus("Config error", "err");
    return;
  }

  const fullPlan = buildJournalPlan(fullCfg);
  lastFullPlan = fullPlan;
  const basePlan = scope === "sample" ? buildSamplePlan(fullCfg, fullPlan) : fullPlan;
  const printOpts = getPrintOptions();
  let targetPlan: JournalPlan;
  try {
    targetPlan = imposeJournalPlan(basePlan, printOpts);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return;
  }

  const suffix = printOpts.mode === "digital" ? "" : `-${printOpts.mode}-${printOpts.sheet}`;
  const filename =
    scope === "sample"
      ? `journal-${fullCfg.calendar.year}-sample${suffix}.pdf`
      : `journal-${fullCfg.calendar.year}${suffix}.pdf`;

  const id = nextReqId++;
  pendingPdfReqId = id;
  pendingPdfTarget = { btn, statusEl, defaultLabel, filename };
  statusEl.textContent = "Building…";
  btn.disabled = true;

  const req: WorkerRequest = {
    id,
    kind: "pdf",
    planJson: JSON.stringify(targetPlan),
    fontUrls,
  };
  worker.postMessage(req);
}

function mountSeparatedPages(rawSvg: string): void {
  // Parse via HTML5 parser (typst.ts SVGs include inline scripts that strict image/svg+xml rejects).
  const host = document.createElement("div");
  host.innerHTML = rawSvg;
  const rootSvg = host.querySelector("svg");
  if (!rootSvg) {
    svgContainer.innerHTML = rawSvg;
    return;
  }

  const pageGroups = Array.from(rootSvg.querySelectorAll("g.typst-page"));
  if (pageGroups.length === 0) {
    svgContainer.innerHTML = rawSvg;
    return;
  }

  const svgNs = "http://www.w3.org/2000/svg";
  const frag = document.createDocumentFragment();

  // Keep shared <defs> and <style> once in a zero-size SVG so symbol IDs resolve cleanly.
  const sharedSvg = document.createElementNS(svgNs, "svg");
  sharedSvg.setAttribute("class", "typst-shared-defs");
  sharedSvg.setAttribute("width", "0");
  sharedSvg.setAttribute("height", "0");
  sharedSvg.setAttribute("aria-hidden", "true");
  for (const el of Array.from(rootSvg.children)) {
    const tag = el.tagName.toLowerCase();
    if (tag === "defs" || tag === "style") {
      sharedSvg.appendChild(el);
    }
  }
  frag.appendChild(sharedSvg);

  const fallbackW = Number(rootSvg.getAttribute("data-width") ?? rootSvg.getAttribute("width")) || 266.46;
  const fallbackH =
    (Number(rootSvg.getAttribute("data-height") ?? rootSvg.getAttribute("height")) || 532.91 * pageGroups.length) /
    pageGroups.length;

  const makePageSvg = (group: Element): SVGSVGElement => {
    const pw = Number(group.getAttribute("data-page-width")) || fallbackW;
    const ph = Number(group.getAttribute("data-page-height")) || fallbackH;
    const pageSvg = document.createElementNS(svgNs, "svg");
    pageSvg.setAttribute("class", "typst-doc page-sheet");
    pageSvg.setAttribute("viewBox", `0 0 ${pw} ${ph}`);
    pageSvg.dataset.baseW = String(pw);
    pageSvg.dataset.baseH = String(ph);
    group.removeAttribute("transform");
    pageSvg.appendChild(group);
    return pageSvg;
  };

  const bookMode =
    viewModeSelect.value === "book" &&
    lastPreviewPlan !== null &&
    !lastPreviewPlan.imposition &&
    lastPreviewPlan.paper.page_mode === "single";

  if (bookMode && lastPreviewPlan) {
    let cursor = 0;
    for (const unit of lastPreviewPlan.units) {
      if (cursor >= pageGroups.length) break;
      if (unit.kind === "spread" && cursor + 1 < pageGroups.length) {
        const card = document.createElement("div");
        card.className = "page-card";
        card.dataset.anchor = unit.anchor;
        const badge = document.createElement("div");
        badge.className = "page-label";
        badge.textContent = `Pages ${cursor + 1}–${cursor + 2} / ${pageGroups.length}${unit.bookmark ? ` · ${unit.bookmark}` : ""}`;
        const row = document.createElement("div");
        row.className = "spread-row";
        row.append(makePageSvg(pageGroups[cursor]!), makePageSvg(pageGroups[cursor + 1]!));
        card.append(badge, row);
        frag.appendChild(card);
        cursor += 2;
      } else {
        const card = document.createElement("div");
        card.className = "page-card";
        card.dataset.anchor = unit.anchor;
        const badge = document.createElement("div");
        badge.className = "page-label";
        badge.textContent = `Page ${cursor + 1} / ${pageGroups.length}${unit.bookmark ? ` · ${unit.bookmark}` : ""}`;
        card.append(badge, makePageSvg(pageGroups[cursor]!));
        frag.appendChild(card);
        cursor += 1;
      }
    }
    // Render any trailing pages if unit count differed
    while (cursor < pageGroups.length) {
      const card = document.createElement("div");
      card.className = "page-card";
      const badge = document.createElement("div");
      badge.className = "page-label";
      badge.textContent = `Page ${cursor + 1} / ${pageGroups.length}`;
      card.append(badge, makePageSvg(pageGroups[cursor]!));
      frag.appendChild(card);
      cursor += 1;
    }
  } else {
    // Map each single SVG page back to its unit anchor so Structure clicks work in 1-Page Stack too!
    const pageAnchors: Array<{ anchor: string; bookmark: string }> = [];
    if (lastPreviewPlan) {
      for (const u of lastPreviewPlan.units) {
        pageAnchors.push({ anchor: u.anchor, bookmark: u.bookmark });
        if (u.kind === "spread" && lastPreviewPlan.paper.page_mode === "single") {
          pageAnchors.push({ anchor: "", bookmark: u.bookmark });
        }
      }
    }
    pageGroups.forEach((group, idx) => {
      const card = document.createElement("div");
      card.className = "page-card";
      const meta = pageAnchors[idx];
      if (meta?.anchor) card.dataset.anchor = meta.anchor;
      const badge = document.createElement("div");
      badge.className = "page-label";
      badge.textContent = `Page ${idx + 1} / ${pageGroups.length}${meta?.bookmark ? ` · ${meta.bookmark}` : ""}`;
      card.append(badge, makePageSvg(group));
      frag.appendChild(card);
    });
  }

  svgContainer.innerHTML = "";
  svgContainer.appendChild(frag);
  applyZoom();

  if (pendingScrollAnchor) {
    const anchor = pendingScrollAnchor;
    pendingScrollAnchor = null;
    requestAnimationFrame(() => scrollToAnchor(anchor));
  }
}

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const res = event.data;

  if (res.kind === "error") {
    showError(res.message);
    setStatus("Typst error", "err");
    if (res.id === pendingPdfReqId && pendingPdfTarget) {
      pendingPdfTarget.statusEl.textContent = pendingPdfTarget.defaultLabel;
      pendingPdfTarget.btn.disabled = false;
      pendingPdfReqId = null;
      pendingPdfTarget = null;
    }
    return;
  }

  if (res.kind === "svg") {
    if (res.id !== latestPreviewReqId) return;
    lastRenderedSvg = res.svg;
    mountSeparatedPages(res.svg);
    showError(null);
    const scopeTag = scopeSelect.value === "sample" ? "sample" : "full";
    const totalUnits = lastFullPlan?.units.length ?? 0;
    const p = lastFullPlan?.paper;
    const imp = lastPreviewPlan?.imposition;
    pageMeta.textContent = imp
      ? `${imp.sheet_name.toUpperCase()} ${imp.orientation} · ${imp.sheets.length} sides (${imp.mode})`
      : p
        ? `${p.width_mm}×${p.height_mm}mm · ${p.page_mode} · ${totalUnits} units total`
        : "";
    setStatus(`Ready (${scopeTag}) · ${res.elapsedMs}ms`, "ok");
  } else if (res.kind === "pdf") {
    if (res.id !== pendingPdfReqId || !pendingPdfTarget) return;
    const tgt = pendingPdfTarget;
    pendingPdfReqId = null;
    pendingPdfTarget = null;
    tgt.statusEl.textContent = `${tgt.defaultLabel} (${res.elapsedMs}ms)`;
    tgt.btn.disabled = false;
    downloadBlob(new Blob([res.pdf as BlobPart], { type: "application/pdf" }), tgt.filename);
  }
};

const defaultYaml = PRESETS[defaultPresetKey] ?? fullPresetYaml;

// Populate any dev-only *.local.yaml options into the Preset dropdown
for (const key of Object.keys(PRESETS)) {
  if (!key.startsWith("local:")) continue;
  const name = key.slice("local:".length);
  const opt = document.createElement("option");
  opt.value = key;
  opt.textContent = `${name.charAt(0).toUpperCase() + name.slice(1)} (local)`;
  presetSelect.prepend(opt);
}
if (defaultPresetKey !== "full") {
  presetSelect.value = defaultPresetKey;
}

const initialYaml = (() => {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return defaultYaml;
  try {
    resolveConfig(parseYaml(saved, { merge: true }) as RawJournalConfig);
    return saved;
  } catch {
    return defaultYaml;
  }
})();

// Resizable left & right panes (persisted in localStorage; middle preview never resizes side panes)
(() => {
  const LAYOUT_KEY = "journalgen:layout:v1";
  const DEFAULT_LEFT = 420;
  const DEFAULT_RIGHT = 250;
  const workbench = document.querySelector<HTMLElement>(".workbench");
  const leftHandle = document.getElementById("resizer-left");
  const rightHandle = document.getElementById("resizer-right");
  if (!workbench || !leftHandle || !rightHandle) return;

  let leftW = DEFAULT_LEFT;
  let rightW = DEFAULT_RIGHT;
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as { left?: number; right?: number } | null;
    if (saved?.left && Number.isFinite(saved.left)) leftW = saved.left;
    if (saved?.right && Number.isFinite(saved.right)) rightW = saved.right;
  } catch {
    // ignore malformed saved layout
  }

  const applyWidths = (): void => {
    const maxSide = Math.max(240, window.innerWidth - 260);
    leftW = Math.max(220, Math.min(leftW, maxSide - rightW));
    rightW = Math.max(180, Math.min(rightW, maxSide - leftW));
    workbench.style.setProperty("--left-w", `${Math.round(leftW)}px`);
    workbench.style.setProperty("--right-w", `${Math.round(rightW)}px`);
  };

  const persistWidths = (): void => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ left: Math.round(leftW), right: Math.round(rightW) }));
  };

  const attachDrag = (handle: HTMLElement, side: "left" | "right"): void => {
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.classList.add("dragging");
      document.body.classList.add("is-resizing");
      const startX = e.clientX;
      const startLeft = leftW;
      const startRight = rightW;

      const onMove = (ev: MouseEvent): void => {
        const dx = ev.clientX - startX;
        if (side === "left") leftW = startLeft + dx;
        else rightW = startRight - dx;
        applyWidths();
      };
      const onUp = (): void => {
        handle.classList.remove("dragging");
        document.body.classList.remove("is-resizing");
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        persistWidths();
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    handle.addEventListener("dblclick", () => {
      if (side === "left") leftW = DEFAULT_LEFT;
      else rightW = DEFAULT_RIGHT;
      applyWidths();
      persistWidths();
    });
  };

  applyWidths();
  attachDrag(leftHandle, "left");
  attachDrag(rightHandle, "right");
  window.addEventListener("resize", applyWidths);
})();

const editor = new EditorView({
  doc: initialYaml,
  parent: document.getElementById("editor-host")!,
  extensions: [
    basicSetup,
    yaml(),
    indentUnit.of("  "),
    oneDark,
    keymap.of([
      indentWithTab,
      {
        key: "Mod-Enter",
        run: () => {
          triggerPreview();
          return true;
        },
      },
    ]),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged || !autoToggle.checked) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => triggerPreview(), 350);
    }),
  ],
});

// Populate click-to-insert Block Palette (preserves current line indentation!)
for (const item of BLOCK_SNIPPETS) {
  const btn = document.createElement("button");
  btn.className = "block-chip";
  btn.textContent = `+ ${item.label}`;
  btn.title = item.title;
  btn.addEventListener("click", () => {
    const pos = editor.state.selection.main.head;
    const line = editor.state.doc.lineAt(pos);
    const indent = /^(\s*)/.exec(line.text)?.[1] ?? "";
    const indented = item.snippet
      .split("\n")
      .map((l) => (l.length > 0 ? indent + l : l))
      .join("\n");
    const insertAt = line.to;
    const prefix = line.text.trim().length > 0 ? "\n" : "";
    editor.dispatch({
      changes: { from: insertAt, to: insertAt, insert: prefix + indented },
      selection: { anchor: insertAt + prefix.length + indented.length },
    });
    editor.focus();
  });
  blockPalette.appendChild(btn);
}

function loadPreset(key: string): void {
  const doc = PRESETS[key] ?? fullPresetYaml;
  // Print & Creep Test (A4) is already laid out directly on A4 sheets, so don't double-impose it.
  if (key === "grid-fit" && printModeSelect.value !== "digital") {
    printModeSelect.value = "digital";
  }
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: doc },
  });
  triggerPreview();
}

presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
resetBtn.addEventListener("click", () => loadPreset(presetSelect.value));
scopeSelect.addEventListener("change", () => triggerPreview());
generateBtn.addEventListener("click", () => triggerPreview());

zoomInBtn.addEventListener("click", () => {
  zoom = Math.min(3.0, Number((zoom + 0.15).toFixed(2)));
  applyZoom();
});
zoomOutBtn.addEventListener("click", () => {
  zoom = Math.max(0.4, Number((zoom - 0.15).toFixed(2)));
  applyZoom();
});
zoomResetBtn.addEventListener("click", () => {
  zoom = 1;
  applyZoom();
});
viewModeSelect.addEventListener("change", () => {
  if (lastRenderedSvg) mountSeparatedPages(lastRenderedSvg);
});

previewStage.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.1 : -0.1;
    zoom = Math.min(3.0, Math.max(0.4, Number((zoom + step).toFixed(2))));
    applyZoom();
  },
  { passive: false },
);

dlPdfBtn.addEventListener("click", () =>
  triggerPdfDownload("full", dlPdfBtn, dlPdfStatus, "Full PDF ↓"),
);
dlSamplePdfBtn.addEventListener("click", () =>
  triggerPdfDownload("sample", dlSamplePdfBtn, dlSamplePdfStatus, "1st Month ↓"),
);

for (const el of [
  printModeSelect,
  printSheetSelect,
  printSigSheetsInput,
  printPaperThicknessSelect,
  printCreepFactorInput,
  printFoldLineSelect,
  printCropCheck,
  printPreviewImposedCheck,
]) {
  el.addEventListener("change", () => triggerPreview());
}

const downloadYaml = () => {
  const blob = new Blob([editor.state.doc.toString()], { type: "text/yaml;charset=utf-8" });
  downloadBlob(blob, "journal-config.yaml");
};
dlYamlBtn.addEventListener("click", downloadYaml);
downloadYamlIcon.addEventListener("click", downloadYaml);

const setAiGuideOpen = (open: boolean): void => {
  aiGuideWrap.classList.toggle("open", open);
  aiGuideToggleBtn.setAttribute("aria-expanded", String(open));
};

aiGuideToggleBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  setAiGuideOpen(!aiGuideWrap.classList.contains("open"));
});

aiGuideCloseBtn.addEventListener("click", () => setAiGuideOpen(false));

document.addEventListener("click", (e) => {
  if (!aiGuideWrap.classList.contains("open")) return;
  if (!aiGuideWrap.contains(e.target as Node)) setAiGuideOpen(false);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && aiGuideWrap.classList.contains("open")) setAiGuideOpen(false);
});

copyAiGuideBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(aiGuideMd);
    copyAiGuideStatus.textContent = "Copied AI Guide ✓";
    window.setTimeout(() => {
      copyAiGuideStatus.textContent = "Copy AI Guide ⎘";
    }, 1800);
  } catch {
    downloadBlob(new Blob([aiGuideMd], { type: "text/markdown;charset=utf-8" }), "AI_GUIDE.md");
  }
});

const DEFAULT_PROD_MCP_API_URL = "https://journal-grid-mcp.khemi.workers.dev";

const MCP_API_BASE = (() => {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("api")?.trim();
  if (fromQuery) return fromQuery.replace(/\/+$/, "");
  const fromEnv = (import.meta.env.VITE_MCP_API_URL as string | undefined)?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  if (import.meta.env.DEV) return "http://127.0.0.1:8787";
  return DEFAULT_PROD_MCP_API_URL;
})();

const MCP_ENDPOINT_URL = `${MCP_API_BASE || DEFAULT_PROD_MCP_API_URL}/mcp`;
mcpEndpointCode.textContent = MCP_ENDPOINT_URL;

copyMcpUrlBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(MCP_ENDPOINT_URL);
    copyMcpUrlStatus.textContent = "Copied ✓";
    window.setTimeout(() => {
      copyMcpUrlStatus.textContent = "Copy MCP URL ⎘";
    }, 1800);
  } catch {
    errorBar.textContent = `Copy failed — MCP URL: ${MCP_ENDPOINT_URL}`;
    errorBar.classList.remove("hidden");
  }
});

async function loadSharedConfigFromUrl(): Promise<boolean> {
  const id = new URLSearchParams(window.location.search).get("id")?.trim().toLowerCase();
  if (!id) return false;
  if (!/^[a-z0-9]{6,16}$/.test(id)) {
    errorBar.textContent = `Invalid shared config ID "${id}".`;
    errorBar.classList.remove("hidden");
    return false;
  }
  if (!MCP_API_BASE) {
    errorBar.textContent = `Cannot load shared config "${id}": Worker API URL is not configured.`;
    errorBar.classList.remove("hidden");
    return false;
  }

  setStatus(`Loading shared config ${id}…`, "busy");
  try {
    const res = await fetch(`${MCP_API_BASE}/api/configs/${encodeURIComponent(id)}`);
    if (!res.ok) {
      throw new Error(res.status === 404 ? "config not found or expired" : `HTTP ${res.status}`);
    }
    const yamlText = await res.text();
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: yamlText },
    });
    localStorage.setItem(STORAGE_KEY, yamlText);
    // List the shared config as a preset so the dropdown is accurate and Reset returns to it.
    PRESETS.shared = yamlText;
    presetSelect.prepend(new Option(`Shared design (${id})`, "shared"));
    presetSelect.value = "shared";
    errorBar.classList.add("hidden");
    triggerPreview();
    return true;
  } catch (err) {
    errorBar.textContent = `Could not load shared config "${id}": ${err instanceof Error ? err.message : String(err)}`;
    errorBar.classList.remove("hidden");
    return false;
  }
}

shareConfigBtn.addEventListener("click", async () => {
  if (!MCP_API_BASE) {
    errorBar.textContent =
      "Share ID requires the JournalGrid Worker API (not configured yet on this build).";
    errorBar.classList.remove("hidden");
    return;
  }

  shareConfigBtn.disabled = true;
  shareConfigStatus.textContent = "Saving…";
  try {
    const res = await fetch(`${MCP_API_BASE}/api/configs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yaml: editor.state.doc.toString() }),
    });
    const data = (await res.json()) as { ok: boolean; id?: string; error?: string };
    if (!res.ok || !data.ok || !data.id) {
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("id", data.id);
    window.history.replaceState(null, "", nextUrl.toString());
    errorBar.classList.add("hidden");
    try {
      await navigator.clipboard.writeText(data.id);
      shareConfigStatus.textContent = `ID: ${data.id} ✓`;
    } catch {
      shareConfigStatus.textContent = `ID: ${data.id}`;
    }
    window.setTimeout(() => {
      shareConfigStatus.textContent = "Share ID";
    }, 3000);
  } catch (err) {
    errorBar.textContent = `Share ID failed: ${err instanceof Error ? err.message : String(err)}`;
    errorBar.classList.remove("hidden");
    shareConfigStatus.textContent = "Share ID";
  } finally {
    shareConfigBtn.disabled = false;
  }
});

icsUrlAddBtn.addEventListener("click", () => addIcsUrlToYaml(icsUrlInput.value));
icsUrlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addIcsUrlToYaml(icsUrlInput.value);
  }
});

icsInput.addEventListener("change", async () => {
  const files = Array.from(icsInput.files ?? []);
  for (const file of files) {
    const text = await file.text();
    const events = parseIcsEvents(text);
    const swatch = CALENDAR_SWATCHES[importedCalendars.length % CALENDAR_SWATCHES.length]!;
    const cleanName = file.name.replace(/\.ics$/i, "");
    importedCalendars.push({
      name: cleanName,
      bg_color: swatch.hex,
      events,
    });
  }
  icsInput.value = "";
  renderIcsList();
  triggerPreview();
});

renderIcsList();
applyZoom();
void loadSharedConfigFromUrl().then((loaded) => {
  if (!loaded) triggerPreview();
});
