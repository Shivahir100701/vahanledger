# LR / Bilty Entry Form & Print Format Design Guide

## Overview
`PhysicalLrSheet` (`src/components/PhysicalLrSheet.tsx`) powers both the **New / Edit Lorry Receipt (LR Entry)** modal (`mode="edit"`) and the **Physical LR Print / Preview** document (`mode="print"` via `DynamicPrintDocument`), as well as the live preview in **Settings → Form Configuration**. Both modes share identical grid geometry, field ordering, and Form Configuration visibility/label hooks.

## Visual Hierarchy Principles
1. **Data Over Labels**:
   - **Field Labels**: Muted steel-slate (`text-slate-500`), lighter weight (`font-medium`), `10.5px` uppercase with wide tracking, seated inside a softly tinted label column (`#f4f7fb`).
   - **Entered / Printed Values**: High-contrast deep charcoal ink (`text-slate-950`), `font-semibold` / `font-bold`, `13px`–`13.5px` typography so party names, stations, material, tanker number, and weighment figures are immediately scannable.
   - **Empty Placeholders**: Ultra-subtle `slate-300` placeholders so blank optional references (`Tank No.`, `Vessel Name`, `B/E. No.`, `F.O. No.`, `D.O. No.`) recede behind filled values.
2. **Tabular Numeric Alignment**:
   - `Gross Wt.`, `Tare Wt.`, `Net Wt.`, and `Freight / Value of Goods` enforce `font-mono tabular-nums` right-aligned formatting for vertical decimal alignment (`0.000` MT and `₹` currency).
   - `L.R. No.` renders inside a framed crimson reference badge (`rose-700` bold monospace on `rose-50/45` with `rose-300` border) in both entry and print modes.
3. **Letterhead & Grid Framing**:
   - **Header Band**: Soft `#f3f6fc` → `#ffffff` gradient band with a `3px` navy top border, framed `SHR >>` monogram emblem (or uploaded company logo), flanked contractor subtitle rules, and structured GST/PAN strip.
   - **Grid Contrast**: Rich navy outer structural frames (`#1e3a6e` by default, or customized `printConfig.borderColor` in print mode) paired with soft `slate-200` inner hairlines and crisp white data cells.
4. **Controls & Keyboard Ergonomics**:
   - `SearchableSelect` supports `variant="bilty"` for clean hairline borders, minimal chevron/clear icons, and subtle aligned Quick Add (`+`) buttons (`tabIndex={-1}`, `.no-print`).
   - Tab navigation, 2-character auto-filtering, AI OCR Auto-Fill, Consignor-to-Billing-Customer auto-mapping, and Driver Master date-range lookup remain intact.

## Print & Preview Compatibility
- `mode="print"` never renders interactive controls or `.no-print` Quick Add buttons.
- Honors `PrintLayoutConfig` settings (`borderColor`, `accentColor`, `fontFamily`, `fontSizePt`, `paddingPx`, `showLogo`, `showJurisdictionHeader`, `showReceiverSign`, `showSignature`, `headerSubtitle`, `footerNote`) configured in **Settings → Form Configuration**.
- **Batch Print LRs & Multi-Page PDF**: `LrBatchPrintAndQrModal` reuses `DynamicPrintDocument` / `PhysicalLrSheet` (one LR per page with copy type selector) and `downloadBatchLrsPdf` (`src/lib/loading-pdf.ts`), rendering custom fields and cloud company logo/signature across every page.
- **Barcode List**: Renders printable Code128B SVG barcodes and QR codes (`src/lib/lr-barcode.ts`) paired with LR No., Date, Vehicle, Consignor/Consignee, Route, and Net Weight for physical file and POD tracking.

