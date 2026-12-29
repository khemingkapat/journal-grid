// Universal Tabular Engine for Typst (shared identically by CLI and browser typst.ts).
// Renders the entire journal from 3 primitives: Cell, Table, TextItem.

#let make-theme(t) = (
  font: (t.font_family, "Noto Sans Thai"), // Thai letters fall back to the second font
  ink: rgb(t.ink),
  muted: rgb(t.muted),
  accent: rgb(t.accent),
  sat: rgb(t.saturday_accent),
  grid: rgb(t.grid_line),
  rule: rgb(t.rule_line),
  surface: rgb(t.surface),
  weekend: rgb(t.weekend_tint),
)

#let pdf-anchor(anchor-name, bookmark-title, level: 1, enabled: true) = {
  let target = if enabled and bookmark-title != "" {
    hide(heading(level: level, outlined: false, bookmarked: true)[#bookmark-title])
  } else {
    box(width: 0pt, height: 0pt)
  }
  place(top + left, [#target #label(anchor-name)])
}

#let nav-link(target-anchor, body, enabled: true) = {
  if enabled and target-anchor != none and target-anchor != "" {
    link(label(target-anchor), body)
  } else {
    body
  }
}

#let draw-pattern(spacing-mm: 3.55, style: "square", th: none) = {
  let step = spacing-mm * 1mm
  if style == "square" {
    tiling(size: (step, step), {
      place(bottom + left, line(length: step, stroke: 0.4pt + th.grid))
      place(top + right, line(start: (0pt, 0pt), end: (0pt, step), stroke: 0.4pt + th.grid))
    })
  } else if style == "lined" {
    tiling(size: (step, step), {
      place(bottom + left, line(length: step, stroke: 0.42pt + th.grid))
    })
  } else if style == "dot" {
    tiling(size: (step, step), {
      place(center + horizon, circle(radius: 0.65pt, fill: th.muted))
    })
  } else {
    none
  }
}

// Circular 1..4-slice pie badge for .ics events — auto-clamped to cell bounds so it never clips.
#let render-day-circle(day-text, fs, colors, txt-clr, max-d: none) = {
  let raw-d = fs * 1.75
  let d = if max-d != none { calc.min(raw-d, max-d) } else { raw-d }
  let text-fs = calc.min(fs * 0.9, d * 0.62)
  let n = colors.len()

  box(width: d, height: d, radius: 50%, clip: true, {
    if n == 0 {
      // Transparent reserved slot so non-circled and circled numbers share the exact same box & baseline!
    } else if n == 1 {
      place(top + left, rect(width: d, height: d, fill: rgb(colors.at(0)), stroke: none))
    } else if n == 2 {
      place(top + left, rect(width: d / 2, height: d, fill: rgb(colors.at(0)), stroke: none))
      place(top + left, dx: d / 2, rect(width: d / 2, height: d, fill: rgb(colors.at(1)), stroke: none))
    } else if n == 3 {
      let r = d / 2
      let far = d * 2
      for idx in range(0, 3) {
        let a0 = (-90 + idx * 120) * 1deg
        let a1 = (-90 + (idx + 1) * 120) * 1deg
        let p1 = (r + far * calc.cos(a0), r + far * calc.sin(a0))
        let p2 = (r + far * calc.cos(a1), r + far * calc.sin(a1))
        place(top + left, polygon(fill: rgb(colors.at(idx)), stroke: none, (r, r), p1, p2))
      }
    } else {
      place(top + left, rect(width: d / 2, height: d / 2, fill: rgb(colors.at(0)), stroke: none))
      place(top + left, dx: d / 2, rect(width: d / 2, height: d / 2, fill: rgb(colors.at(1)), stroke: none))
      place(top + left, dy: d / 2, rect(width: d / 2, height: d / 2, fill: rgb(colors.at(2)), stroke: none))
      place(top + left, dx: d / 2, dy: d / 2, rect(width: d / 2, height: d / 2, fill: rgb(colors.at(3)), stroke: none))
    }
    place(center + horizon, text(size: text-fs, weight: "bold", fill: txt-clr)[#day-text])
  })
}

#let resolve-tracks(tracks, total) = {
  let fixed = 0pt
  let fr-sum = 0.0
  for t in tracks {
    if t.unit == "mm" {
      fixed += t.value * 1mm
    } else {
      fr-sum += t.value
    }
  }
  let rem = calc.max(0pt, total - fixed)
  let unit-fr = if fr-sum > 0 { rem / fr-sum } else { 0pt }

  let sizes = ()
  let offsets = (0pt,)
  let acc = 0pt
  for t in tracks {
    let s = if t.unit == "mm" { t.value * 1mm } else { t.value * unit-fr }
    sizes.push(s)
    acc += s
    offsets.push(acc)
  }
  (sizes: sizes, offsets: offsets)
}

#let edge-stroke(edge, th) = {
  if edge.style == "none" or edge.weight_pt <= 0 { return none }
  let clr = if edge.color != none {
    rgb(edge.color)
  } else if edge.weight_pt >= 0.7 {
    th.ink
  } else {
    th.grid
  }
  let w = edge.weight_pt * 1pt
  if edge.style == "dashed" {
    (paint: clr, thickness: w, dash: "dashed")
  } else if edge.style == "dotted" {
    (paint: clr, thickness: w, dash: "dotted")
  } else {
    w + clr
  }
}

#let draw-border-edges(x, y, w, h, b, heavy-pass, th) = {
  let matches(edge) = {
    if edge.style == "none" or edge.weight_pt <= 0 { false }
    else if heavy-pass { edge.weight_pt >= 0.7 }
    else { edge.weight_pt < 0.7 }
  }
  if matches(b.top) {
    place(top + left, dx: x, dy: y, line(start: (0pt, 0pt), end: (w, 0pt), stroke: edge-stroke(b.top, th)))
  }
  if matches(b.bottom) {
    place(top + left, dx: x, dy: y + h, line(start: (0pt, 0pt), end: (w, 0pt), stroke: edge-stroke(b.bottom, th)))
  }
  if matches(b.left) {
    place(top + left, dx: x, dy: y, line(start: (0pt, 0pt), end: (0pt, h), stroke: edge-stroke(b.left, th)))
  }
  if matches(b.right) {
    place(top + left, dx: x + w, dy: y, line(start: (0pt, 0pt), end: (0pt, h), stroke: edge-stroke(b.right, th)))
  }
}

#let build-text-body(item, links, max-badge-d: none) = {
  let weight = item.at("font_weight", default: "regular")
  let style = item.at("font_style", default: "normal")
  let base-clr = rgb(item.text_color)
  let clr = if item.opacity < 1 { base-clr.transparentize((1 - item.opacity) * 100%) } else { base-clr }
  let fs = item.font_size * 1pt

  let core = if item.at("badge_slot", default: false) or item.badge_colors.len() > 0 {
    render-day-circle(item.text, fs, item.badge_colors, clr, max-d: max-badge-d)
  } else {
    let t = text(size: fs, weight: weight, style: style, fill: clr)[#item.text]
    let maybe-rot = if item.rotate != 0 {
      rotate(item.rotate * 1deg, reflow: true, t)
    } else {
      t
    }
    if item.at("dot_color", default: none) != none {
      box({
        box(baseline: 12%, circle(radius: 2.2pt, fill: rgb(item.dot_color)))
        h(2.8pt)
        maybe-rot
      })
    } else if item.bg_color != none {
      box(
        fill: rgb(item.bg_color),
        radius: 1.8pt,
        inset: (x: 2.5pt, y: 0.9pt),
        maybe-rot,
      )
    } else {
      maybe-rot
    }
  }

  nav-link(item.link_anchor, core, enabled: links)
}

// Single recursive renderer for Cell, Table, and TextItem.
#let render-cell-bg(node, w, h, th) = {
  box(width: w, height: h, clip: true, {
    if node.bg_color != none {
      place(top + left, rect(width: w, height: h, fill: rgb(node.bg_color), stroke: none))
    }
    if node.pattern != none and node.pattern != "blank" {
      let step = node.spacing_mm * 1mm
      let pat = draw-pattern(spacing-mm: node.spacing_mm, style: node.pattern, th: th)
      let fit = node.at("pattern_fit", default: "tile")
      if pat != none and step > 0pt {
        if fit == "snap" {
          let full-cols = calc.floor(w / step)
          let full-rows = calc.floor(h / step)
          let sw = if node.pattern == "lined" { w } else { full-cols * step }
          let sh = full-rows * step
          let dx = if node.pattern == "lined" { 0pt } else { (w - sw) / 2 }
          let dy = (h - sh) / 2
          if sw > 0pt and sh > 0pt {
            let box-stroke = if node.pattern == "square" {
              0.4pt + th.grid
            } else {
              none
            }
            place(top + left, dx: dx, dy: dy, rect(width: sw, height: sh, fill: pat, stroke: box-stroke))
          }
        } else if fit == "center" {
          let full-cols = calc.floor(w / step)
          let full-rows = calc.floor(h / step)
          let rem-x = w - full-cols * step
          let rem-y = h - full-rows * step
          let dx = if node.pattern == "lined" { 0pt } else { (rem-x / 2) - step }
          let dy = (rem-y / 2) - step
          let rw = if node.pattern == "lined" { w } else { w + 2 * step }
          let rh = h + 2 * step
          place(top + left, dx: dx, dy: dy, rect(width: rw, height: rh, fill: pat, stroke: none))
        } else {
          place(top + left, rect(width: w, height: h, fill: pat, stroke: none))
        }
      }
    }
  })
}

#let render-node(kind, node, w, h, th, links, draw-bg: true) = {
  if kind == "cell" {
    box(width: w, height: h, {
      if draw-bg {
        place(top + left, render-cell-bg(node, w, h, th))
      }
      for ch in node.children {
        if ch.kind == "text" {
          let m = ch.margin
          let ml = m.left * 1mm
          let mr = m.right * 1mm
          let mt = m.top * 1mm
          let mb = m.bottom * 1mm
          let iw = calc.max(0pt, w - ml - mr)
          let ih = calc.max(0pt, h - mt - mb)
          let max-badge-d = calc.max(2pt, calc.min(iw, ih) * 0.96)
          let body = build-text-body(ch, links, max-badge-d: max-badge-d)
          context {
            let sz = measure(body)
            let dx = ml + ch.x_align * (iw - sz.width)
            let dy = mt + ch.y_align * (ih - sz.height)
            // Keep unconstrained single-line width so text overflows cleanly into adjacent cells instead of wrapping/clipping.
            place(top + left, dx: dx, dy: dy, box(width: sz.width + 0.5pt, body))
          }
        } else if ch.kind == "shape" {
          let m = ch.margin
          let ml = m.left * 1mm
          let mr = m.right * 1mm
          let mt = m.top * 1mm
          let mb = m.bottom * 1mm
          let iw = calc.max(0pt, w - ml - mr)
          let ih = calc.max(0pt, h - mt - mb)
          let sw = ch.width_mm * 1mm
          let sh = ch.height_mm * 1mm
          let dx = ml + ch.x_align * (iw - sw)
          let dy = mt + ch.y_align * (ih - sh)
          let fill-c = if ch.fill_color != none { rgb(ch.fill_color) } else { none }
          let stroke-s = if ch.stroke_color != none { (ch.stroke_width_mm * 1mm) + rgb(ch.stroke_color) } else { none }
          let shp = if ch.shape == "circle" {
            ellipse(width: sw, height: sh, fill: fill-c, stroke: stroke-s)
          } else {
            rect(width: sw, height: sh, radius: ch.radius_mm * 1mm, fill: fill-c, stroke: stroke-s)
          }
          place(top + left, dx: dx, dy: dy, shp)
        } else if ch.kind == "table" {
          let m = ch.margin
          let ml = m.left * 1mm
          let mr = m.right * 1mm
          let mt = m.top * 1mm
          let mb = m.bottom * 1mm
          let iw = calc.max(0pt, w - ml - mr)
          let ih = calc.max(0pt, h - mt - mb)
          let tw = if ch.width.unit == "mm" { ch.width.value * 1mm } else { iw * (ch.width.value / 100.0) }
          let th-dim = if ch.height.unit == "mm" { ch.height.value * 1mm } else { ih * (ch.height.value / 100.0) }
          let dx = ml + ch.x_align * (iw - tw)
          let dy = mt + ch.y_align * (ih - th-dim)
          place(top + left, dx: dx, dy: dy, render-node("table", ch, tw, th-dim, th, links))
        }
      }
    })
  } else if kind == "table" {
    let cols = resolve-tracks(node.col_tracks, w)
    let rows = resolve-tracks(node.row_tracks, h)
    let col-count = node.col_tracks.len()
    let row-count = node.row_tracks.len()

    // Compute exact bounding boxes for every cell (respecting col_span and row_span)
    let placements = ()
    for r in range(0, row-count) {
      let row-cells = node.cells.at(r)
      let c-cursor = 0
      for cell in row-cells {
        if c-cursor >= col-count { break }
        let c-end = calc.min(col-count, c-cursor + cell.col_span)
        let r-end = calc.min(row-count, r + cell.row_span)
        let cx = cols.offsets.at(c-cursor)
        let cy = rows.offsets.at(r)
        let cw = cols.offsets.at(c-end) - cx
        let ch = rows.offsets.at(r-end) - cy
        placements.push((x: cx, y: cy, w: cw, h: ch, cell: cell))
        c-cursor = c-end
      }
    }

    box(width: w, height: h, {
      if node.bg_color != none {
        place(top + left, rect(width: w, height: h, fill: rgb(node.bg_color), stroke: none))
      }
      // Pass 1a: all cell backgrounds & patterns first (so overflowing text is never hidden by adjacent cell fills)
      for p in placements {
        place(top + left, dx: p.x, dy: p.y, render-cell-bg(p.cell, p.w, p.h, th))
      }
      // Pass 1b: all cell contents & nested tables
      for p in placements {
        place(top + left, dx: p.x, dy: p.y, render-node("cell", p.cell, p.w, p.h, th, links, draw-bg: false))
      }
      // Pass 2: light borders (< 0.7pt: thin, dotted, light dashed)
      for p in placements {
        draw-border-edges(p.x, p.y, p.w, p.h, p.cell.border, false, th)
      }
      // Pass 3: heavy borders (>= 0.7pt: thick solid, thick dashed, etc.) on top
      for p in placements {
        draw-border-edges(p.x, p.y, p.w, p.h, p.cell.border, true, th)
      }
    })
  }
}

// Renders trim crop marks only on edges that sit inside the physical sheet (skipping flush 0mm paper edges).
#let draw-crop-marks(x, y, w, h, sw, sh, th) = {
  let off = 1.5mm
  let len = 5mm
  let st = 0.35pt + th.muted
  let has-left = x > 0.5mm
  let has-top = y > 0.5mm
  let has-right = (x + w) < (sw - 0.5mm)
  let has-bottom = (y + h) < (sh - 0.5mm)

  if has-left {
    if has-top {
      place(top + left, dx: x - off - len, dy: y, line(length: len, stroke: st))
      place(top + left, dx: x, dy: y - off - len, line(start: (0pt, 0pt), end: (0pt, len), stroke: st))
    } else {
      place(top + left, dx: x, dy: 0pt, line(start: (0pt, 0pt), end: (0pt, 8.5mm), stroke: st))
    }
    if has-bottom {
      place(top + left, dx: x - off - len, dy: y + h, line(length: len, stroke: st))
      place(top + left, dx: x, dy: y + h + off, line(start: (0pt, 0pt), end: (0pt, len), stroke: st))
    } else {
      place(top + left, dx: x, dy: sh - 8.5mm, line(start: (0pt, 0pt), end: (0pt, 8.5mm), stroke: st))
    }
  }
  if has-right {
    if has-top {
      place(top + left, dx: x + w + off, dy: y, line(length: len, stroke: st))
      place(top + left, dx: x + w, dy: y - off - len, line(start: (0pt, 0pt), end: (0pt, len), stroke: st))
    } else {
      place(top + left, dx: x + w, dy: 0pt, line(start: (0pt, 0pt), end: (0pt, 8.5mm), stroke: st))
    }
    if has-bottom {
      place(top + left, dx: x + w + off, dy: y + h, line(length: len, stroke: st))
      place(top + left, dx: x + w, dy: y + h + off, line(start: (0pt, 0pt), end: (0pt, len), stroke: st))
    } else {
      place(top + left, dx: x + w, dy: sh - 8.5mm, line(start: (0pt, 0pt), end: (0pt, 8.5mm), stroke: st))
    }
  }
  if has-bottom and not has-left {
    place(top + left, dx: 0pt, dy: y + h, line(length: 3.5mm, stroke: st))
  }
  if has-bottom and not has-right {
    place(top + left, dx: sw - 3.5mm, dy: y + h, line(length: 3.5mm, stroke: st))
  }
}

#let emit-imposed-sheet(imp, sheet, th) = {
  let sw = imp.sheet_width_mm * 1mm
  let sh = imp.sheet_height_mm * 1mm
  page(
    width: sw,
    height: sh,
    fill: th.surface,
    margin: 0pt,
    context {
      box(width: sw, height: sh, {
        for slot in sheet.slots {
          let sx = slot.x_mm * 1mm
          let sy = slot.y_mm * 1mm
          let slot-w = slot.width_mm * 1mm
          let slot-h = slot.height_mm * 1mm
          place(top + left, dx: sx, dy: sy, render-node("cell", slot.page, slot-w, slot-h, th, false))
          if imp.crop_marks and imp.mode == "loose-leaf" {
            draw-crop-marks(sx, sy, slot-w, slot-h, sw, sh, th)
          }
        }
        if imp.crop_marks and imp.mode == "signatures" and sheet.crop_box != none {
          let cb = sheet.crop_box
          draw-crop-marks(cb.x_mm * 1mm, cb.y_mm * 1mm, cb.width_mm * 1mm, cb.height_mm * 1mm, sw, sh, th)
        }
        let fold-mode = imp.at("fold_line", default: "inside-ticks")
        if sheet.fold_x_mm != none and sheet.crop_box != none and fold-mode != "none" {
          let fx = sheet.fold_x_mm * 1mm
          let cy = sheet.crop_box.y_mm * 1mm
          let ch = sheet.crop_box.height_mm * 1mm
          let fold-st = (paint: th.muted, thickness: 0.35pt, dash: "dashed")
          if fold-mode == "inside-ticks" {
            // Dashed ticks inside the top & bottom spine margins (8.5mm clears typical 4-5mm printer margins!)
            let tick-len = 8.5mm
            place(top + left, dx: fx, dy: cy, line(start: (0pt, 0pt), end: (0pt, tick-len), stroke: fold-st))
            place(top + left, dx: fx, dy: cy + ch - tick-len, line(start: (0pt, 0pt), end: (0pt, tick-len), stroke: fold-st))
          } else if fold-mode == "dashed" {
            // Full-height light dashed crease guide along the spine
            let full-st = (paint: th.grid, thickness: 0.35pt, dash: "dashed")
            place(top + left, dx: fx, dy: cy, line(start: (0pt, 0pt), end: (0pt, ch), stroke: full-st))
          } else if fold-mode == "outside-ticks" {
            // Outside-trim spine ticks (top inside if flush, bottom outside in trim margin)
            if cy > 2mm {
              place(top + left, dx: fx, dy: cy - 6mm, line(start: (0pt, 0pt), end: (0pt, 4.5mm), stroke: fold-st))
            } else {
              place(top + left, dx: fx, dy: 0pt, line(start: (0pt, 0pt), end: (0pt, 3.5mm), stroke: fold-st))
            }
            if (cy + ch) < (sh - 2mm) {
              place(top + left, dx: fx, dy: cy + ch + 1.5mm, line(start: (0pt, 0pt), end: (0pt, 5mm), stroke: fold-st))
            }
          }
        }
        // Subtle sheet label, drawn only when the bottom trim strip is tall enough to hold it.
        let trim-h = if sheet.crop_box != none {
          sh - (sheet.crop_box.y_mm + sheet.crop_box.height_mm) * 1mm
        } else { 0mm }
        if sheet.sheet_label != "" and trim-h >= 7mm {
          place(
            bottom + center,
            dy: -4mm,
            text(size: 5.5pt, fill: th.muted)[#sheet.sheet_label],
          )
        }
      })
    },
  )
}

#let emit-single-page(paper, th, body) = {
  let w = paper.width_mm * 1mm
  let h = paper.height_mm * 1mm
  page(
    width: w,
    height: h,
    fill: th.surface,
    margin: 0pt,
    context { body },
  )
}

#let emit-spread(paper, th, left-body, right-body) = {
  let w = paper.width_mm * 1mm
  let h = paper.height_mm * 1mm

  if paper.page_mode == "spread" {
    page(
      width: w * 2,
      height: h,
      fill: th.surface,
      margin: 0pt,
      context {
        box(width: w * 2, height: h, {
          place(top + left, left-body)
          place(top + left, dx: w, right-body)
          place(
            top + left,
            dx: w,
            line(start: (0pt, 0pt), end: (0pt, h), stroke: (paint: th.grid, thickness: 0.4pt, dash: "dashed")),
          )
        })
      },
    )
  } else {
    emit-single-page(paper, th, left-body)
    emit-single-page(paper, th, right-body)
  }
}
