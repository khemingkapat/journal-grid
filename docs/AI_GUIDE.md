# JournalGrid — v2 Pure Parameterized Tabular YAML Specification (AI Assistant Guide)

> **How to use this file:** Paste this document into your AI assistant (Claude, ChatGPT, Gemini, etc.) or MCP client, then describe the journal you want (weekly planner, 5-year journal, habit tracker, custom paper size, colors, `.ics` calendars). Paste the generated YAML into the **JournalGrid** web workbench to preview and export to **GoodNotes PDF** or **A4/A3/Letter Sewn & Loose-Leaf Print PDF**.

---

## 1. Core Principle: Pure Parameterized Tabular Engine

Every layout, calendar widget, and page is built from **4 orthogonal primitives** with **zero hidden magic**:

```
Scalars & Pure Functions  ──▶  numbers, strings, bools, KV maps, UTC calendar functions
Parameterized Table       ──▶  Cell ⇄ Table (rows × columns, binding r & c per cell)
Data-Driven Page Stream   ──▶  pages[] (repeat: <int expr>, binding i, emitting page or left/right)
Explicit Components       ──▶  components: { name: { params, let, body } } called via use: / with:
```

### Universal Rules
1. **No ambient variables:** `day`, `month`, `year` do **not** magically exist. Every variable comes from:
   - `vars:` / `calendar:` / `theme:` (top-level config & KV lookup maps)
   - `params:` (explicitly declared component inputs, accessed as `params.<name>`)
   - `let:` (local bindings evaluated sequentially in declaration order)
   - Loop indices: **`i`** (in `repeat`), **`r`** and **`c`** (in parameterized `table.cell`)
2. **Expressions use `{{ ... }}`:**
   - A standalone `"{{ expr }}"` returns its **typed value** (`number`, `boolean`, `string`, `null`, `array`).
   - Embedded `"W{{ wnum }} · {{ wrange }}"` interpolates values to string.
   - Operators: `+ - * / %`, `== != < <= > >=`, `&& || !`, unary `-`, `(...)`, dot access (`a.b`), bracket indexing (`a[i]`), lazy `if(cond, thenExpr, elseExpr)`.
3. **Flush `[0, 1]` Alignment (`x_align`, `y_align`):**
   - `0` = flush start (left/top), `0.5` = center, `1` = flush end (right/bottom).
4. **Child-Owned `margin`:**
   - Number in `mm` (`2`), length string (`"2mm"`, `"1.5pt"`), or `{ top, right, bottom, left, x, y, inner, outer }`. Never leaks into nested tables.
5. **Top-Down Style Inheritance:**
   - `Table ──▶ Column (including parent groups) ──▶ Row ──▶ Cell Override (col.rows[rowId]) ──▶ TextItem`.
6. **Borders (`border:`):**
   - Shorthands: `none`, `thin`, `thick`, `dotted`, `dashed`.
   - Per-side object: `{ top, right, bottom, left }` where each side is a shorthand or `{ style: none|solid|dashed|dotted, weight: "0.9pt"|thin|thick, color }`.
7. **Grid Patterns & Honest Pitch (`pattern`, `spacing_mm`, `pattern_fit`):**
   - `pattern`: `square` | `dot` | `lined` | `blank`
   - `spacing_mm`: global `grid.spacing_mm` or overridden per cell (e.g. `pattern: lined`, `spacing_mm: 6`).
   - `pattern_fit`:
     - `tile` *(default)* — raw edge-to-edge tiling from `(0, 0)` (emits a `grid_remainder` warning in `plan.warnings[]` if cell dimensions aren't divisible by `spacing_mm`).
     - `snap` — draws only whole squares/dots/lines at exact `spacing_mm`, centered cleanly inside the cell.
     - `center` — edge-to-edge tiling with symmetric half-slivers on opposite edges.
   - Never stretches `spacing_mm`. You can also size tracks explicitly with expressions like `"{{ 9 * grid.spacing_mm }}mm"`.

---

## 2. Top-Level YAML Structure

```yaml
vars:                        # Optional user-defined constants/arrays/maps
  year: 2027

calendar:
  start_date: "2027-01-01"   # Optional YYYY-MM-DD (or set year: 2027)
  end_date: "2027-12-31"
  week_start: monday         # monday | sunday
  month_names: { 1: January, 2: February, ..., 12: December } # optional defaults
  month_short: { 1: Jan, 2: Feb, ..., 12: Dec }
  day_short:   { 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 5: Fri, 6: Sat }
  weekend_days: [0, 6]
  ics:                       # Optional public .ics URLs
    - name: Holidays
      url: "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics"
      bg_color: "#FDE2D8"    # Pastel hex only (cannot match ink / accent / saturday_accent)

paper:
  preset: slim-tall          # slim-tall (94x188mm) | b6-slim (105x176mm) | a5 (148x210mm) | custom
  # width_mm / height_mm / margins_mm: { top, bottom, inner, outer }
  page_mode: single          # single | spread

grid:
  style: square              # square | dot | lined | blank
  spacing_mm: 3.55
  pattern_fit: tile          # tile | snap | center

theme:
  ink: "#262626"
  muted: "#7A7770"
  accent: "#B84A39"          # Sunday / primary accent
  saturday_accent: "#466982"
  grid_line: "#C9C4BA"
  rule_line: "#B0AAA0"
  surface: "#FFFFFF"
  weekend_tint: "#F7F5F0"

goodnotes:
  hyperlinks: true
  bookmarks: true

components:                  # Explicit parameterized components (can override std.* too!)
  # ...

pages:                       # Ordered list of pages, spreads, and repeat loops
  # ...
```

---

## 3. Built-In Standard Library (`std/components.yaml`)

All standard widgets are written in plain v2 YAML in `std/components.yaml` and auto-loaded into `components`. You can call them directly with `use:` / `with:`, inspect them, or override/fork them in your own `components:`:

| Component | Key Params | Purpose |
|---|---|---|
| `std.page_header` | `title` *(req)*, `right_text=""`, `right_link=""`, `right_color="muted"`, `height="9mm"`, `border_bottom="thin"` | Standard page header bar with optional right nav link |
| `std.weekday_header` | `col_start=0`, `col_end=7`, `chars=2`, `font_size=4.5`, `font_weight="regular"`, `text_color="muted"` | 1-row weekday header (supports split spreads like `0..4` / `4..7`) |
| `std.month_matrix` | `year` *(req)*, `month` *(req)*, `row_start=0`, `row_end=6`, `col_start=0`, `col_end=7`, `font_size=4.9`, `highlight_week=false`, `week_year=0`, `week_month=0`, `week_index=-1`, `shade_weekends=false`, `show_events=false`, `cell_border="none"` | Pure 6×7 (or sliced) calendar grid with `.ics` badges & events |
| `std.mini_cal` | `year` *(req)*, `month` *(req)*, `highlight_week=false`, `week_year=0`, `week_month=0`, `week_index=-1`, `link_to=""` | Compact mini-calendar (`month_short year` + `std.weekday_header` + `std.month_matrix`) |
| `std.calendar_legend` | *(none)* | 1-row `.ics` calendar color dot legend |

---

## 4. Pure Built-In Functions

### Calendar & Date Math (Pure UTC)
- `days_in_month(y, m)` → `28..31`
- `first_weekday_col(y, m)` → `0..6` (column index of the 1st of the month, respecting `week_start`)
- `is_valid_date(y, m, d)` → `bool` (handles leap years like Feb 29)
- `weekday(y, m, d)` → `0..6` (`0=Sun..6=Sat`) or `-1` if invalid
- `weekday_col(c)` → `0..6` weekday at column `c` (`0..6`), respecting `week_start`
- `is_weekend(dow)` → `bool`
- `iso_date(y, m, d)` → `"YYYY-MM-DD"` (or `""` if invalid)
- `cal_day_month(i)` / `cal_day_of_month(i)` → month (`1..12`) and day (`1..31`) for 366-day year-agnostic loops (`i = 0..365`, includes Feb 29 — ideal for multi-year journals)

### Date Range & Week Queries
- `months_in_range()` → count of months spanning `start_date..end_date`
- `range_month_year(i)` / `range_month_num(i)` → year / month (`1..12`) of `i`-th month
- `weeks_in_month(y, m)` / `weeks_in_range()` → week counts
- `week_day_year(y, m, w, d)` / `week_day_month(y, m, w, d)` / `week_day_num(y, m, w, d)` → date of day `d` (`0..6`) in 0-based week `w` of `(y, m)`
- `week_range_label(y, m, w)` → e.g. `"Jan 4 – 10"`
- `week_num(y, m, w)` / `iso_week(y, m, w)` → `1..53`
- `week_start_iso(y, m, w)` → `"YYYY-MM-DD"`
- `is_day_in_week(y, m, d, wy, wm, w)` → `bool`
- `date_range_label()` → formatted range string

### `.ics` Events & Utilities
- `events_text(y, m, d)` → `" · "`-joined labels (or `""`)
- `has_events(y, m, d)` → `bool`
- `badge_colors(y, m, d)` → array of up to 4 hex colors (pass to `TextItem.badge_colors` with `badge: true`)
- `calendars_count()`, `calendar_name(i)`, `calendar_color(i)`
- Utilities: `if(cond, a, b)`, `slice(s, start, end?)`, `upper(s)`, `lower(s)`, `pad2(n)`, `len(x)`, `min(a, b)`, `max(a, b)`, `floor(n)`, `ceil(n)`, `str(x)`, `num(x)`

---

## 5. Parameterized Tables, Components & Pages

### Matrix Table (`cell:` template with `{ r, c }`)
```yaml
table:
  rows: 6
  columns: 2
  cell:
    let:
      month: "{{ c * 6 + r + 1 }}"   # column-major (use r * 2 + c + 1 for row-major)
    margin: 1.5mm
    use: std.mini_cal
    with:
      year: "{{ vars.year }}"
      month: "{{ month }}"
```

### Structured Table with Repeated Rows & Grouped Columns (Habit Tracker)
```yaml
table:
  rows:
    - id: group_header
      height: 3mm
      font_weight: bold
      border: { bottom: thick }
    - id: col_header
      height: 10mm
      rotate: -90
      border: { bottom: thin }
    - repeat: "{{ days_in_month(params.year, params.month) }}"
      let:
        d: "{{ i + 1 }}"
        dow: "{{ weekday(params.year, params.month, d) }}"
      bg_color: "{{ if(is_weekend(dow), theme.weekend_tint, null) }}"
  columns:
    day:
      width: 8mm
      texts:
        - text: "{{ d }} {{ slice(calendar.day_short[dow], 0, 3) }}"
      rows:
        group_header: { texts: [] }
        col_header:   { texts: [{ text: "DAY", rotate: 0 }] }
    good_habits:
      border: { right: thick }
      rows: { group_header: { text: "GOOD HABITS" } }
      columns:
        sleep:    { width: 2, rows: { col_header: { text: "Sleep", rotate: 0 } } }
        exercise: { rows: { col_header: { text: "Exercise" } } }
```

### Components (Cell/Table OR Page/Spread)
Components have **isolated scope** — they only see `vars`, `calendar`, `theme`, their declared `params`, and their own `let:`:
```yaml
components:
  cover_page:
    params:
      year: required
      title: "Weekly Journal"
    name: Cover
    anchor: cover
    page:
      texts:
        - text: "{{ params.year }}"
          x_align: 0
          y_align: 0.35
          font_size: 32
          font_weight: bold
          text_color: accent
        - text: "{{ params.title }}"
          x_align: 0
          y_align: 0.48
          font_size: 16
          font_weight: bold
```

### Pages Stream (`repeat`, `items`, `anchor`, `link_to`)
```yaml
pages:
  - use: cover_page
    with: { year: "{{ vars.year }}" }

  - repeat: "{{ months_in_range() }}"
    let:
      my: "{{ range_month_year(i) }}"
      mm: "{{ range_month_num(i) }}"
      m_anchor: "{{ 'month-' + my + '-' + pad2(mm) }}"
    items:
      - name: "{{ calendar.month_names[mm] }} {{ my }}"
        anchor: "{{ m_anchor }}"
        page:
          use: std.month_matrix
          with: { year: "{{ my }}", month: "{{ mm }}", show_events: true, cell_border: thin }
```

---

## 6. Validation Rules & Pitfalls to Avoid
- **No legacy v1 keywords:** Do **not** use `fill:`, `slice:`, `day_cell:`, `month_cell:`, `days_of_month`, `days_of_week`, `repeat: monthly`, or `repeat: weekly`. Use `std.*` components and integer/expression `repeat:`.
- **Every variable must be declared:** Never write bare `{{day}}`, `{{month_name}}`, or `{{year}}` without binding them via `vars`, `params`, `let`, or loop indices `i`/`r`/`c`.
- **Only use `badge: true` on short 1–2 digit day numbers** (e.g. `1..31`), never on 4-digit years or `1 Fri` strings.
- **Colors:** 6-digit hex (`"#B84A39"`) or theme tokens (`ink`, `muted`, `accent`, `saturday_accent`, `grid_line`, `rule_line`, `surface`, `weekend_tint`). `.ics` `bg_color` must be pastel and cannot match `ink`, `accent`, or `saturday_accent`.
- **Grid remainder warnings:** Check `plan.warnings[]` — if a patterned cell reports a `grid_remainder`, either size its tracks in multiples of `grid.spacing_mm` or set `pattern_fit: center` or `pattern_fit: snap`.
- **Always use multi-line block YAML** for readability.

---

## 7. Printing, Sewn Signatures & Calibration (Outside YAML)
Print imposition is configured at export time in the workbench **Outputs & Print** panel (or CLI flags), **never** inside YAML:
- **Modes:** `Digital (GoodNotes)` · `Sewn Signatures` (folded booklets, 4–16 sheets/sig or 1 full booklet) · `Loose-leaf (Cut)`.
- **Outer Spine-Wrap Creep (`Paper (Creep)`):** In `Sewn Signatures` mode, selecting paper weight (`70–120 gsm`) adds `π × k × caliper` extra spine width to outer sheets so every page keeps 100% width and nested fore-edges line up flush without burying margins into the spine.
- **Fold guide:** `Inside ticks` (default — survives 2-cut trimming), `Full dashed line`, `Outside ticks`, or `None`.
- **Personal Print & Creep Test:** Before printing a full journal, recommend the `grid-fit-demo` preset (2 A4 sheets total, printed in Digital mode at 100% Actual Size) to test `3.14× (π)` vs `2.50×` creep, grid spacing/fit, line weights, and typography on the user's real printer and paper. You can also adapt its `vars.sheets`, `vars.caliper_mm`, and `vars.factors` for custom paper weights or thicker booklets.
