import type { JournalPlan, ResolvedCell } from "./planner.js";
import { NO_BORDER_EDGE } from "./schema.js";

export type PrintMode = "digital" | "signatures" | "loose-leaf";
export type SheetSizeName = "a4" | "a3" | "letter";
export type FoldLineStyle = "inside-ticks" | "outside-ticks" | "dashed" | "none";

export const DEFAULT_CREEP_FACTOR = Math.PI;

export interface PrintOptions {
  mode: PrintMode;
  sheet: SheetSizeName;
  sheets_per_signature: number; // 0 = all pages in 1 single booklet; typical sewn = 4 (16p)
  crop_marks: boolean;
  paper_thickness_mm?: number; // single-sheet caliper in mm (0 = off; e.g. 0.10 for 80gsm)
  creep_factor?: number; // spine-wrap multiplier (> 0; default Math.PI for hand-folded, ~2.5 for tighter crease)
  fold_line?: FoldLineStyle; // default: "inside-ticks"
}

export interface ImposedSlot {
  x_mm: number;
  y_mm: number;
  width_mm: number;
  height_mm: number;
  page_num: number; // 1-indexed logical page number (0 = blank pad)
  page: ResolvedCell;
}

export interface ImposedSheet {
  sheet_label: string;
  fold_x_mm: number | null;
  spine_gap_mm: number;
  crop_box: { x_mm: number; y_mm: number; width_mm: number; height_mm: number } | null;
  slots: ImposedSlot[];
}

export interface ImpositionPlan {
  mode: "signatures" | "loose-leaf";
  sheet_name: SheetSizeName;
  sheet_width_mm: number;
  sheet_height_mm: number;
  orientation: "portrait" | "landscape";
  duplex_flip: "long-edge" | "short-edge";
  crop_marks: boolean;
  fold_line: FoldLineStyle;
  paper_thickness_mm: number;
  creep_factor: number;
  max_spine_gap_mm: number;
  total_logical_pages: number;
  signature_count: number;
  sheets: ImposedSheet[];
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export const SHEET_DIMS_MM: Record<SheetSizeName, { width_mm: number; height_mm: number }> = {
  a4: { width_mm: 210, height_mm: 297 },
  a3: { width_mm: 297, height_mm: 420 },
  letter: { width_mm: 215.9, height_mm: 279.4 },
};

function blankPage(surface: string): ResolvedCell {
  return {
    col_span: 1,
    row_span: 1,
    bg_color: surface,
    pattern: null,
    pattern_fit: "tile",
    spacing_mm: 3.55,
    border: {
      top: { ...NO_BORDER_EDGE },
      right: { ...NO_BORDER_EDGE },
      bottom: { ...NO_BORDER_EDGE },
      left: { ...NO_BORDER_EDGE },
    },
    children: [],
  };
}

/**
 * Flattens JournalPlan units into sequential 1-indexed physical pages.
 * Ensures every facing 2-page spread (`left` + `right`)
 * starts on an EVEN page number (left = even, right = odd) by inserting a clean
 * blank page before any spread that would otherwise fall on an odd page.
 */
export function flattenLogicalPages(
  plan: JournalPlan,
): Array<{ pageNum: number; cell: ResolvedCell }> {
  const surface = plan.theme.surface;
  const pages: Array<{ pageNum: number; cell: ResolvedCell }> = [];

  for (const unit of plan.units) {
    if (unit.kind === "single") {
      pages.push({ pageNum: pages.length + 1, cell: unit.page ?? blankPage(surface) });
    } else {
      // In a physical book, facing spreads must start on an EVEN page (2-3, 4-5, 6-7...).
      // If `pages.length` is even right now, the next page is odd (1, 3, 5...) -> insert 1 blank page first.
      if (pages.length % 2 === 0) {
        pages.push({ pageNum: 0, cell: blankPage(surface) });
      }
      pages.push({ pageNum: pages.length + 1, cell: unit.left ?? blankPage(surface) });
      pages.push({ pageNum: pages.length + 1, cell: unit.right ?? blankPage(surface) });
    }
  }
  return pages;
}

function chooseSheetOrientation(
  folioW: number,
  folioH: number,
  sheet: SheetSizeName,
): { width_mm: number; height_mm: number; orientation: "portrait" | "landscape"; duplex_flip: "long-edge" | "short-edge" } {
  const base = SHEET_DIMS_MM[sheet];
  const fitsPortrait = folioW <= base.width_mm + 0.01 && folioH <= base.height_mm + 0.01;
  const fitsLandscape = folioW <= base.height_mm + 0.01 && folioH <= base.width_mm + 0.01;

  if (fitsPortrait && !fitsLandscape) {
    return { width_mm: base.width_mm, height_mm: base.height_mm, orientation: "portrait", duplex_flip: "long-edge" };
  }
  if (fitsLandscape && !fitsPortrait) {
    return { width_mm: base.height_mm, height_mm: base.width_mm, orientation: "landscape", duplex_flip: "short-edge" };
  }
  if (fitsPortrait && fitsLandscape) {
    // Pick the orientation with tighter trim waste (preferring portrait on tie for A4 printers)
    const portraitSlack = (base.width_mm - folioW) + (base.height_mm - folioH);
    const landscapeSlack = (base.height_mm - folioW) + (base.width_mm - folioH);
    if (landscapeSlack < portraitSlack - 5) {
      return { width_mm: base.height_mm, height_mm: base.width_mm, orientation: "landscape", duplex_flip: "short-edge" };
    }
    return { width_mm: base.width_mm, height_mm: base.height_mm, orientation: "portrait", duplex_flip: "long-edge" };
  }

  throw new Error(
    `Folded spread (${folioW}×${folioH}mm) is larger than ${sheet.toUpperCase()} (${base.width_mm}×${base.height_mm}mm). Choose A3 or a smaller paper size.`,
  );
}

/**
 * Produces an imposed copy of `JournalPlan` ready for Typst compilation on physical sheets.
 * Leaves the original `plan` untouched.
 */
export function imposeJournalPlan(plan: JournalPlan, opts: PrintOptions): JournalPlan {
  if (opts.mode === "digital") return plan;

  const pw = plan.paper.width_mm;
  const ph = plan.paper.height_mm;
  const surface = plan.theme.surface;

  if (opts.mode === "signatures") {
    const pages = flattenLogicalPages(plan);
    const paperThickness =
      opts.paper_thickness_mm !== undefined && Number.isFinite(opts.paper_thickness_mm) && opts.paper_thickness_mm > 0
        ? opts.paper_thickness_mm
        : 0;
    const creepFactor = opts.creep_factor === undefined ? DEFAULT_CREEP_FACTOR : opts.creep_factor;
    if (typeof creepFactor !== "number" || !Number.isFinite(creepFactor) || creepFactor <= 0) {
      throw new Error(
        `Invalid creep_factor ("${String(opts.creep_factor)}"). Expected a positive number (e.g. 3.14 for hand-folded, 2.5 for medium crease).`,
      );
    }
    const foldLine: FoldLineStyle = opts.fold_line ?? "inside-ticks";

    const rawSheetsPerSig = opts.sheets_per_signature;
    if (
      typeof rawSheetsPerSig !== "number" ||
      !Number.isFinite(rawSheetsPerSig) ||
      !Number.isInteger(rawSheetsPerSig) ||
      rawSheetsPerSig < 0
    ) {
      throw new Error(
        `Invalid sheets_per_signature ("${String(rawSheetsPerSig)}"). Expected an integer >= 0 (0 = single booklet).`,
      );
    }
    const totalPages = pages.length;
    const maxSheets = Math.max(1, Math.ceil(totalPages / 4));
    const sheetsPerSig = rawSheetsPerSig === 0 ? maxSheets : Math.min(rawSheetsPerSig, maxSheets);
    const pagesPerSig = sheetsPerSig * 4;
    const sigCount = Math.max(1, Math.ceil(totalPages / pagesPerSig));

    // Compute widest outer folio (including spine wrap allowance) so sheet orientation & bounds
    // are chosen consistently for every sheet in the document.
    let maxSheetsInAnySig = 1;
    for (let sig = 0; sig < sigCount; sig++) {
      const sliceLen = Math.min(pagesPerSig, Math.max(0, totalPages - sig * pagesPerSig));
      const actualSheets = Math.max(1, Math.ceil(sliceLen / 4));
      if (actualSheets > maxSheetsInAnySig) maxSheetsInAnySig = actualSheets;
    }
    const maxSpineGap = roundMm(creepFactor * (maxSheetsInAnySig - 1) * paperThickness);
    const maxFolioW = roundMm(pw * 2 + maxSpineGap);
    const folioH = ph;
    const sheetSpec = chooseSheetOrientation(maxFolioW, folioH, opts.sheet);

    const originY = 0;
    const sheets: ImposedSheet[] = [];

    for (let sig = 0; sig < sigCount; sig++) {
      const startIdx = sig * pagesPerSig;
      const slice = pages.slice(startIdx, startIdx + pagesPerSig);
      // Trim trailing empty sheets on the last signature while keeping multiple of 4
      const actualSheets = Math.max(1, Math.ceil(slice.length / 4));
      const m = actualSheets * 4;
      while (slice.length < m) {
        slice.push({ pageNum: 0, cell: blankPage(surface) });
      }

      for (let i = 0; i < actualSheets; i++) {
        // Outermost (i = 0) to innermost (i = actualSheets - 1) sheet in this signature:
        // Front: [m - 1 - 2*i  |  2*i]
        // Back:  [2*i + 1      |  m - 2 - 2*i]
        const frontLeft = slice[m - 1 - 2 * i]!;
        const frontRight = slice[2 * i]!;
        const backLeft = slice[2 * i + 1]!;
        const backRight = slice[m - 2 - 2 * i]!;

        // Spine wrap creep allowance: outer sheet wraps around `nestedInside` inner folded sheets
        // (default factor π ≈ 3.14 for a 180° hand-folded semicircular arc; ~2.5 for tighter crease),
        // keeping every page at 100% width while fore-edges align flush after folding.
        const nestedInside = actualSheets - 1 - i;
        const spineGap = roundMm(creepFactor * nestedInside * paperThickness);
        const folioW = roundMm(pw * 2 + spineGap);

        // Top-left aligned on Front (x = 0, y = 0) so only 2 straight cuts are needed
        // (bottom + right) and the leftover bottom strip stays intact for reuse!
        // On Back (duplex flip around vertical axis), mirror X to `sheetW - folioW`
        // so front & back register to 0.0mm.
        const frontOriginX = 0;
        const backOriginX = roundMm(sheetSpec.width_mm - folioW);
        const frontFoldX = roundMm(frontOriginX + pw + spineGap / 2);
        const backFoldX = roundMm(backOriginX + pw + spineGap / 2);
        const frontCropBox = { x_mm: frontOriginX, y_mm: originY, width_mm: folioW, height_mm: folioH };
        const backCropBox = { x_mm: backOriginX, y_mm: originY, width_mm: folioW, height_mm: folioH };

        const fmtP = (p: { pageNum: number }) => (p.pageNum > 0 ? `p.${p.pageNum}` : "blank");
        const sigTag = sigCount > 1 ? `Sig ${sig + 1}/${sigCount} · ` : "";
        const spineTag = spineGap > 0 ? ` · +${spineGap.toFixed(2)}mm spine` : "";

        sheets.push({
          sheet_label: `${sigTag}Sheet ${i + 1}/${actualSheets} Front (${fmtP(frontLeft)} | ${fmtP(frontRight)})${spineTag}`,
          fold_x_mm: frontFoldX,
          spine_gap_mm: spineGap,
          crop_box: frontCropBox,
          slots: [
            { x_mm: frontOriginX, y_mm: originY, width_mm: pw, height_mm: ph, page_num: frontLeft.pageNum, page: frontLeft.cell },
            { x_mm: roundMm(frontOriginX + pw + spineGap), y_mm: originY, width_mm: pw, height_mm: ph, page_num: frontRight.pageNum, page: frontRight.cell },
          ],
        });

        sheets.push({
          sheet_label: `${sigTag}Sheet ${i + 1}/${actualSheets} Back (${fmtP(backLeft)} | ${fmtP(backRight)})${spineTag}`,
          fold_x_mm: backFoldX,
          spine_gap_mm: spineGap,
          crop_box: backCropBox,
          slots: [
            { x_mm: backOriginX, y_mm: originY, width_mm: pw, height_mm: ph, page_num: backLeft.pageNum, page: backLeft.cell },
            { x_mm: roundMm(backOriginX + pw + spineGap), y_mm: originY, width_mm: pw, height_mm: ph, page_num: backRight.pageNum, page: backRight.cell },
          ],
        });
      }
    }

    return {
      ...plan,
      imposition: {
        mode: "signatures",
        sheet_name: opts.sheet,
        sheet_width_mm: sheetSpec.width_mm,
        sheet_height_mm: sheetSpec.height_mm,
        orientation: sheetSpec.orientation,
        duplex_flip: sheetSpec.duplex_flip,
        crop_marks: opts.crop_marks,
        fold_line: foldLine,
        paper_thickness_mm: paperThickness,
        creep_factor: creepFactor,
        max_spine_gap_mm: maxSpineGap,
        total_logical_pages: totalPages,
        signature_count: sigCount,
        sheets,
      },
    };
  }

  // Mode: "loose-leaf" — top-left aligned N-up packing (zero wasted top/left trim; duplex back mirrors X)
  const pages = flattenLogicalPages(plan);
  const base = SHEET_DIMS_MM[opts.sheet];
  const gapMm = 0;

  const packCount = (sw: number, sh: number): { cols: number; rows: number; total: number } => {
    const cols = Math.max(0, Math.floor((sw + 0.01) / pw));
    const rows = Math.max(0, Math.floor((sh + 0.01) / ph));
    return { cols, rows, total: cols * rows };
  };

  const pFit = packCount(base.width_mm, base.height_mm);
  const lFit = packCount(base.height_mm, base.width_mm);
  const useLandscape = lFit.total > pFit.total;
  const sw = useLandscape ? base.height_mm : base.width_mm;
  const sh = useLandscape ? base.width_mm : base.height_mm;
  const fit = useLandscape ? lFit : pFit;

  if (fit.total === 0) {
    throw new Error(
      `Page (${pw}×${ph}mm) does not fit on ${opts.sheet.toUpperCase()} (${base.width_mm}×${base.height_mm}mm).`,
    );
  }

  const gridW = fit.cols * pw + (fit.cols - 1) * gapMm;
  const gridH = fit.rows * ph + (fit.rows - 1) * gapMm;
  const frontOriginX = 0;
  const backOriginX = sw - gridW;
  const originY = 0;

  // Each physical duplex sheet carries 2 * fit.total pages (fit.total front + fit.total back, mirrored per column)
  const pagesPerDuplexSheet = fit.total * 2;
  const physicalSheetCount = Math.max(1, Math.ceil(pages.length / pagesPerDuplexSheet));
  const sheets: ImposedSheet[] = [];

  for (let s = 0; s < physicalSheetCount; s++) {
    const baseIdx = s * pagesPerDuplexSheet;
    const frontSlots: ImposedSlot[] = [];
    const backSlots: ImposedSlot[] = [];

    for (let r = 0; r < fit.rows; r++) {
      for (let c = 0; c < fit.cols; c++) {
        const slotIdx = r * fit.cols + c;
        const frontPage = pages[baseIdx + slotIdx * 2];
        const backPage = pages[baseIdx + slotIdx * 2 + 1];

        const fx = frontOriginX + c * (pw + gapMm);
        const fy = originY + r * (ph + gapMm);
        if (frontPage) {
          frontSlots.push({
            x_mm: fx,
            y_mm: fy,
            width_mm: pw,
            height_mm: ph,
            page_num: frontPage.pageNum,
            page: frontPage.cell,
          });
        }
        // Mirror column & originX on back side so front & back register to 0.0mm when flipped
        const mirrorC = fit.cols - 1 - c;
        const bx = backOriginX + mirrorC * (pw + gapMm);
        const by = fy;
        if (backPage) {
          backSlots.push({
            x_mm: bx,
            y_mm: by,
            width_mm: pw,
            height_mm: ph,
            page_num: backPage.pageNum,
            page: backPage.cell,
          });
        }
      }
    }

    sheets.push({
      sheet_label: `Sheet ${s + 1}/${physicalSheetCount} Front (Loose-leaf ${fit.cols}×${fit.rows})`,
      fold_x_mm: null,
      spine_gap_mm: 0,
      crop_box: { x_mm: frontOriginX, y_mm: originY, width_mm: gridW, height_mm: gridH },
      slots: frontSlots,
    });
    if (backSlots.length > 0) {
      sheets.push({
        sheet_label: `Sheet ${s + 1}/${physicalSheetCount} Back (Loose-leaf ${fit.cols}×${fit.rows})`,
        fold_x_mm: null,
        spine_gap_mm: 0,
        crop_box: { x_mm: backOriginX, y_mm: originY, width_mm: gridW, height_mm: gridH },
        slots: backSlots,
      });
    }
  }

  return {
    ...plan,
    imposition: {
      mode: "loose-leaf",
      sheet_name: opts.sheet,
      sheet_width_mm: sw,
      sheet_height_mm: sh,
      orientation: useLandscape ? "landscape" : "portrait",
      duplex_flip: useLandscape ? "short-edge" : "long-edge",
      crop_marks: opts.crop_marks,
      fold_line: "none",
      paper_thickness_mm: 0,
      creep_factor: 0,
      max_spine_gap_mm: 0,
      total_logical_pages: pages.length,
      signature_count: 0,
      sheets,
    },
  };
}
