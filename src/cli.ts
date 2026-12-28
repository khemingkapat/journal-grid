import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { parseIcsEvents } from "./ics.js";
import {
  DEFAULT_CREEP_FACTOR,
  imposeJournalPlan,
  type FoldLineStyle,
  type PrintMode,
  type SheetSizeName,
} from "./impose.js";
import { buildJournalPlan } from "./planner.js";
import { type RawJournalConfig, resolveConfig } from "./schema.js";

interface CliArgs {
  configPath: string;
  outPath: string;
  planOnly: boolean;
  pngDir: string | null;
  icsPaths: string[];
  printMode: PrintMode;
  sheet: SheetSizeName;
  sheetsPerSig: number;
  cropMarks: boolean;
  paperThicknessMm: number;
  creepFactor: number;
  foldLine: FoldLineStyle;
}

function parseArgs(argv: string[]): CliArgs {
  let configPath = "presets/weekly-slim.yaml";
  let outPath = "out/journal.pdf";
  let planOnly = false;
  let pngDir: string | null = null;
  const icsPaths: string[] = [];
  let printMode: PrintMode = "digital";
  let sheet: SheetSizeName = "a4";
  let sheetsPerSig = 4;
  let cropMarks = true;
  let paperThicknessMm = 0;
  let creepFactor = DEFAULT_CREEP_FACTOR;
  let foldLine: FoldLineStyle = "inside-ticks";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--config" || arg === "-c") {
      configPath = argv[++i] ?? configPath;
    } else if (arg === "--out" || arg === "-o") {
      outPath = argv[++i] ?? outPath;
    } else if (arg === "--plan-only") {
      planOnly = true;
    } else if (arg === "--png-dir") {
      pngDir = argv[++i] ?? null;
    } else if (arg === "--ics") {
      const p = argv[++i];
      if (p) icsPaths.push(p);
    } else if (arg === "--print") {
      const m = argv[++i] as PrintMode | undefined;
      if (m === "digital" || m === "signatures" || m === "loose-leaf") printMode = m;
      else throw new Error(`Invalid --print mode "${String(m)}". Expected: digital, signatures, loose-leaf.`);
    } else if (arg === "--sheet") {
      const s = argv[++i] as SheetSizeName | undefined;
      if (s === "a4" || s === "a3" || s === "letter") sheet = s;
      else throw new Error(`Invalid --sheet "${String(s)}". Expected: a4, a3, letter.`);
    } else if (arg === "--sheets-per-sig") {
      sheetsPerSig = Number(argv[++i] ?? "4");
    } else if (arg === "--paper-thickness") {
      paperThicknessMm = Number(argv[++i] ?? "0");
      if (!Number.isFinite(paperThicknessMm) || paperThicknessMm < 0) {
        throw new Error(`Invalid --paper-thickness "${String(paperThicknessMm)}". Expected a non-negative number in mm.`);
      }
    } else if (arg === "--creep-factor") {
      const raw = argv[++i];
      creepFactor = Number(raw);
      if (!Number.isFinite(creepFactor) || creepFactor <= 0) {
        throw new Error(`Invalid --creep-factor "${String(raw)}". Expected a positive float (e.g. 3.14 or 2.5).`);
      }
    } else if (arg === "--fold-line") {
      const f = argv[++i] as FoldLineStyle | undefined;
      if (f === "inside-ticks" || f === "outside-ticks" || f === "dashed" || f === "none") foldLine = f;
      else throw new Error(`Invalid --fold-line "${String(f)}". Expected: inside-ticks, dashed, outside-ticks, none.`);
    } else if (arg === "--no-crop-marks") {
      cropMarks = false;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: journal-cli [options]
  -c, --config <path>         Path to journal YAML or JSON config (default: presets/weekly-slim.yaml)
  -o, --out <path>            Output PDF path (default: out/journal.pdf)
      --ics <path>            Import holidays/events from a .ics file (repeatable)
      --print <mode>          Export mode: digital (default) | signatures | loose-leaf
      --sheet <size>          Printer sheet: a4 (default) | a3 | letter
      --sheets-per-sig <n>    Sheets per sewn signature (default: 4 = 16p; 0 = single booklet)
      --paper-thickness <mm>  Single-sheet thickness for outer spine creep (default: 0; e.g. 0.10 for 80gsm)
      --creep-factor <n>      Creep multiplier > 0 (default: 3.14159 = pi; e.g. 2.5 for tighter crease)
      --fold-line <style>     Spine fold guide: inside-ticks (default) | dashed | outside-ticks | none
      --no-crop-marks         Disable corner crop marks in print modes
      --plan-only             Write resolved plan JSON without compiling PDF
      --png-dir <dir>         Also render PNG previews via pdftoppm into <dir>`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { configPath, outPath, planOnly, pngDir, icsPaths, printMode, sheet, sheetsPerSig, cropMarks, paperThicknessMm, creepFactor, foldLine };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

  const absConfig = path.resolve(process.cwd(), args.configPath);
  const absOut = path.resolve(process.cwd(), args.outPath);
  mkdirSync(path.dirname(absOut), { recursive: true });

  const rawText = readFileSync(absConfig, "utf8");
  const rawParsed = (
    /\.json$/i.test(absConfig) ? JSON.parse(rawText) : parseYaml(rawText, { merge: true })
  ) as RawJournalConfig;
  const config = resolveConfig(rawParsed);

  for (const src of config.calendar.ics) {
    const resp = await fetch(src.url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch .ics "${src.name}" (${src.url}): HTTP ${resp.status}`);
    }
    const text = await resp.text();
    const evs = parseIcsEvents(text, src.bg_color);
    config.calendar.events.push(...evs);
    config.calendar.calendars.push({
      name: src.name,
      bg_color: src.bg_color,
      text_color: config.theme.ink,
    });
  }

  for (const icsPath of args.icsPaths) {
    const icsText = readFileSync(path.resolve(process.cwd(), icsPath), "utf8");
    const name = path.basename(icsPath, path.extname(icsPath));
    config.calendar.events.push(...parseIcsEvents(icsText, "#FDE2D8"));
    config.calendar.calendars.push({
      name,
      bg_color: "#FDE2D8",
      text_color: config.theme.ink,
    });
  }
  const rawPlan = buildJournalPlan(config);
  if (rawPlan.warnings && rawPlan.warnings.length > 0) {
    for (const w of rawPlan.warnings) {
      console.warn(`[warn:${w.code}] ${w.message}`);
    }
  }
  const plan = imposeJournalPlan(rawPlan, {
    mode: args.printMode,
    sheet: args.sheet,
    sheets_per_signature: args.sheetsPerSig,
    crop_marks: args.cropMarks,
    paper_thickness_mm: args.paperThicknessMm,
    creep_factor: args.creepFactor,
    fold_line: args.foldLine,
  });

  // Always stage plan.json inside repoRoot/out/.plans so --out outside repoRoot never escapes Typst --root.
  const plansDir = path.join(repoRoot, "out", ".plans");
  mkdirSync(plansDir, { recursive: true });
  const baseName = path.basename(absOut, path.extname(absOut));
  const planPath = path.join(plansDir, `${baseName}.plan.json`);
  writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf8");

  if (args.planOnly) {
    console.log(`Wrote plan (${plan.units.length} units) -> ${planPath}`);
    return;
  }

  const relPlanFromRoot = "/" + path.relative(repoRoot, planPath).split(path.sep).join("/");
  const mainTyp = path.join(repoRoot, "templates", "main.typ");
  const fontsDir = path.join(repoRoot, "assets", "fonts");

  const startMs = Date.now();
  execFileSync(
    "typst",
    [
      "compile",
      "--root",
      repoRoot,
      "--font-path",
      fontsDir,
      "--ignore-system-fonts",
      "--input",
      `plan=${relPlanFromRoot}`,
      mainTyp,
      absOut,
    ],
    { stdio: "inherit" },
  );
  const elapsedMs = Date.now() - startMs;
  console.log(
    `Generated ${absOut} (${plan.units.length} units, ${config.paper.width_mm}x${config.paper.height_mm}mm, mode=${config.paper.page_mode}) in ${elapsedMs}ms`,
  );

  if (args.pngDir) {
    const absPngDir = path.resolve(process.cwd(), args.pngDir);
    mkdirSync(absPngDir, { recursive: true });
    const prefix = path.join(absPngDir, baseName);
    execFileSync("pdftoppm", ["-png", "-r", "150", absOut, prefix], { stdio: "inherit" });
    console.log(`Rendered PNG previews -> ${absPngDir}`);
  }
}

void main();
