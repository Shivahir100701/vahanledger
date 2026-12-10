# VahanLedger ERP — Advanced Loading Register & LR Management Guide

This guide documents the upgraded **Operations → LR, Loading & Unloading Register** across all four operational capabilities while preserving 100% compatibility with existing LR Entry (`PhysicalLrSheet`), Unloading & Shortage Reconciliation, AI OCR Scanning, Billing, Accounting, Form Configuration, and Developer Tools.

---

## 1. Loading Register Dashboard, Filters & Automated LR Integrity Checks

### Clickable KPI Summary Strip
Located at the top of the Loading Register, every card displays live tenant-scoped figures and acts as a quick filter toggle:
- **Total LRs & Net Weight (MT)**: Total consignments and loaded tonnage for the active company.
- **Pending Unloading / In-Transit**: Count and pending tonnage of trips not yet unloaded (clicking toggles `Unloading = Pending`).
- **Unbilled LRs**: Total unbilled count & freight value with a breakdown by vehicle ownership bucket (**Own**, **Attached**, **Market / Hired**).
- **Unreturned POD**: Count of LRs whose physical Proof of Delivery (POD) has not been returned (`pod_status = 'unreturned'`).
- **Integrity Checks Flagged**: Count of LRs with automated validation alerts (clicking filters to flagged rows only).

### Search, Collapsible Advanced Filters & Multi-Column Sorting
- **Instant Search** across LR Number, Vehicle Number, Driver Name, Consignor, Consignee, Billing Customer, Stations, Product, Vessel, FO, Tank, BE, PO, and Branch.
- **Collapsible Advanced Filters**: Financial Year (April–March Indian FY), Date Range (`From` / `To`), Branch, Vehicle, Ownership Type (`Owned` / `Attached` / `Market`), Vehicle Owner, Driver, Billing Customer, Consignor, Consignee, Loading Station, Destination Station, Product, Unloading Status, Billing Status, POD Status (`Unreturned` / `Returned`), Attachments (`Has Attachments` / `Missing Attachments`), Integrity Flagged Only, and Vessel / FO / Tank / BE search.
- Active filters render as interactive removable chips with a **Clear All** reset button.
- **High-Density Readable Table**: Zero raw internal IDs, `tabular-nums` alignment, clickable sorting headers, persistent **Columns** visibility via `ListColumnCustomizer`, visible **Totals Footer** (Loaded Net MT, Unloaded MT, Shortage MT, Total Freight, GST), and server-side pagination (`25` / `50` / `100` rows per page).

### Automated LR Integrity Engine
Every LR is checked automatically for:
- Missing or zero Net Weight (`MISSING_WEIGHT`)
- Missing/invalid Freight Rate or Total Freight (`MISSING_FREIGHT`)
- Gross/Tare/Net weight arithmetic mismatch (`WEIGHT_MISMATCH`)
- Unloaded Net Weight exceeding Loaded Net Weight or unrecorded unloading date (`UNLOADING_MISMATCH`)
- Missing Consignor or Consignee linkage (`MISSING_PARTY`)
- Duplicate LR Number within the same company (`DUPLICATE_LR`)
- Unreturned POD on already unloaded trips (`POD_PENDING`)

Click the alert icon in the **Integrity** column to inspect the exact reason(s) for that row.

---

## 2. Bulk Selection & Safe Transactional "Bulk Apply All"

Select one or more LRs using row checkboxes (or the header select-all checkbox) to reveal the sticky **Bulk Action Bar**:
- **Bulk Apply All** (`POST /api/operations/lrs/bulk-apply`):
  - Update multiple LRs at once for **POD Status & POD Returned Date**, **Branch**, **Freight Rate** (automatically recalculating `totalFreight` and `gstAmount` on the server), **Billing Customer**, **Consignor**, **Consignee**, **Vehicle** (with automatic Driver-on-Date lookup), **Product**, **Loading/Destination Stations**, **LR Date** (recomputing Financial Year), or **Billing Status**.
  - **Mandatory Dry-Run Preview**: Preview eligible vs. blocked rows and before/after freight impact before committing.
  - **Built-in Protection Guards**:
    - Records `Pending Approval` are strictly locked.
    - `Billed` / `Paid` LRs lock commercial/financial fields by default (allowing only operational POD / Branch updates) unless an authorized Finance user (`finance.write`) explicitly enables Finance Override.
    - All foreign-key master IDs are verified against the active company tenant before executing inside a single atomic PostgreSQL transaction.
    - Every committed batch writes a detailed `BULK_UPDATE` entry to **Audit Logs**.

---

## 3. Excel (`.xlsx`) & CSV Export + Guided Bulk LR Import

### Export Filtered or Selected LRs (`POST /api/operations/lrs/export`)
- **Excel (`.xlsx`)** via `ExcelJS`: Styled navy header row, auto-filter, formatted numeric weight/currency columns, summary totals row, human-readable master labels (zero raw internal IDs), and active Form Configuration custom fields (`cf_*`).
- **CSV (`.csv`)**: UTF-8 BOM encoded for clean Excel opening.
- Both formats neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`) to prevent CSV/Excel formula injection.

### Guided Import LRs (`GET /api/operations/lrs/import/template`, `POST /api/operations/lrs/import/preview`, `POST /api/operations/lrs/import/commit`)
1. **Download Template**: Generates a ready-to-use `.xlsx` or `.csv` file pre-populated with a sample row from the company's real masters plus an **Instructions** worksheet.
2. **Upload & Validate Preview**: Accepts `.xlsx` or `.csv` files (up to 5 MB / 500 rows), auto-maps common header aliases, matches Vehicle, Driver, Billing Customer, Consignor, Consignee, Stations, and Products against live company masters (highlighting valid rows in green, warnings in amber, and errors in red), and flags duplicate LR numbers or missing required values row-by-row.
3. **Transactional Commit**: Inserts all valid rows in one atomic PostgreSQL transaction, applies active custom-field defaults, updates vehicle statuses, and records a `BULK_IMPORT` audit log entry.

---

## 4. Batch LR Printing, Barcode List, Attachments Drawer & Multi-LR ZIP Download

- **Batch Print LRs & Multi-Page PDF**: Print or download a single combined multi-page PDF of all selected LRs (`downloadBatchLrsPdf`) using the company's active `PhysicalLrSheet` / `DynamicPrintDocument` layout, configured custom fields (`cf_*`), and cloud branding (logo & authorised signature), with one LR per page (`page-break-after: always`) and copy selector (`Consignor` / `Consignee` / `Driver` / `Transporter`).
- **Barcode List**: Generates a clean, printable A4 physical file and POD tracking sheet displaying **Code128B SVG barcodes** and **QR codes** alongside LR No., Loading Date, Vehicle No., Consignor / Consignee, From → To Station, Product, Net Weight, and POD status.
- **Per-LR Attachments Drawer** (`GET/POST/DELETE /api/operations/lrs/:id/attachments`): Click any row's attachment badge to preview (inline image/PDF), upload (PNG, JPEG, WebP, PDF up to 4 MB across POD, Loading/Unloading Weighment Slips, LR Scan, Gate Pass), or remove documents—strictly scoped to the active company and `operations.write` permission.
- **Download Attachments (ZIP)** (`POST /api/operations/lrs/attachments/zip`): Packages all attached documents for selected LRs on the server into an organized `.zip` archive grouped by LR Number (`LR_<LR_NUMBER>/01_<filename>`) with a `manifest.txt` summary, returning a clear notice if none of the selected LRs have uploaded files.

---

## 5. Auto Round-Trip KM & Direct "View on Map / Trip Budget" Deep-Link

- **Round-Trip KM Column (`roundTripKm`)**: Automatically computes and displays each LR's **Total Round-Trip KM** with a compact `L <loaded> + R <return>` breakdown and detailed route tooltip (`Terminal/From Station → Consignee/To Station → Return Station`).
- **Fast Caching (`POST /api/route-intel/batch-lr-km`)**: Deduplicates unique routes per page, resolves exact coordinates/addresses from Terminals, Stations, and Consignees masters, and persists results to both `route_intelligence_cache` and `lrs` (`loaded_km`, `return_km`, `total_round_trip_km`, `estimated_trip_hours`) so repeated loads are instant.
- **View on Map / Trip Budget**: Every LR row (and the LR Detail header) includes a one-click map action button that opens that exact LR pre-loaded inside **Route & Fleet Map** with its route corridor, vehicle mileage, diesel estimate, toll plazas, freight revenue, and **Planned vs. Actual Leak Detector**.


