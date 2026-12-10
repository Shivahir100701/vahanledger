# Customization Studio & Developer Tools Guide (Phase 1, Phase 2 & Phase 3)

VahanLedger ERP combines **Form Configuration** and **Developer Tools** into a single Owner-only **Administration → Customization Studio** workspace. From this unified studio, the Company Owner can visually customize all 16 built-in ERP modules (forms, custom fields, Smart Auto-Fetch, list columns, print formats), build relational custom ERP modules with line-item child tables, configure enforceable approval workflows, run sandboxed no-code automations, and build transport-ready cross-module reports—without writing code or risking core accounting integrity.

---

## 1. Security & Access Governance

- **Company Owner Only**: `Administration → Customization Studio` is visible in the sidebar and accessible on `/api/dev-tools/*` **exclusively** for `company_owner` (or platform super-admins). Non-owner roles never see the menu item and receive `403 Forbidden` on any Studio API call.
- **Built-In ERP Protection**: Factory system templates (`isSystemPreset = true`) remain untouched. Built-in modules cannot be deleted, and core statutory/accounting fields (`LR Number`, `LR Date`, `Vehicle`, `Driver`, `Customer`, `Father's Name`, `Licence Number`, `Supplier`, totals) remain locked against hiding or disabling `Required`.
- **Multi-Company Tenant Isolation**: Every built-in customization draft/version, custom module, lookup query, Auto-Fetch resolver query (`GET /api/form-configs/resolve-autofetch`), attachment, employee permission row, and record is scoped strictly to `companyId`. Company A changes never affect Company B.
- **Column Layout Protection**: Only the Company Owner can save or reset company-wide table column visibility/order.
- **Audit Logging**: Draft saves, publishes, rollbacks, factory resets, custom module/table/field changes, record CRUD, and permission updates are recorded in `audit_logs` with Before/After diffs.

---

## 2. Unified Zoho-Style Visual Editor & Smart Auto-Fetch (`ERP Forms & Fields`)

Inside **Administration → Customization Studio → ERP Forms & Fields**, the Company Owner can customize all **16 built-in ERP modules** (`Loading Register`, `Unloading & POD`, `Lorry Receipt / Bilty`, `Billing & Freight Invoices`, `Diesel Register`, `Vehicle Expense`, `Purchase Bills`, `Double-Entry Vouchers`, `Chart of Accounts`, `Vehicles`, `Drivers`, `Customers`, `Consignors & Consignees`, `Suppliers`, `Freight Rates`, `Reference Masters`) through a clean 5-tab layout (`Form Layout`, `List Columns`, `Print Format`, `Rules & Auto-Fetch`, `Live Preview`):

- **Visual 2-Column Canvas & Docked Field Properties Panel**:
  - Click any field on the compact 2-column drag-and-drop canvas to edit its label, placeholder, width, visibility (`Form`, `List Table`, `Print / PDF`), validation (`Mandatory`, `Read-Only`, `Unique`), formula, or inline **Auto-Fetch Value** rules on the right.
  - Click **`+ Add Field`** to pick from popular field types (or expand all 23 types including `lookup`, `formula`, `autonumber`, `attachment`, and visual helpers). New custom fields are immediately added to Entry, Edit, List Columns, and Print Format, and go live instantly across the ERP on 1-click **Save & Publish**.
- **Effortless Smart Auto-Fetch (Masters + Recent Transaction Lookups)**:
  - Turn on **Auto-Fetch Value** right inside any field's Properties Panel (or manage all rules under **Rules & Auto-Fetch**).
  - Supports both **Master Lookups** (`Vehicles`, `Drivers`, `Customers`, `Consignors/Consignees`, `Suppliers`) and **Recent Transaction Lookups** (`Most Recent LR of this Vehicle`, `Most Recent Diesel Entry of this Vehicle`, `Most Recent LR of this Driver`, `Most Recent LR of this Customer/Consignor/Consignee`) resolved securely server-side via `GET /api/form-configs/resolve-autofetch`.
  - **Example (Diesel & Fuel Entry → Auto-Fetch LR No.)**: Open `Diesel & Fuel Entry`, click `+ Add Field` → create `"LR No."` (Short Text) → enable **Auto-Fetch Value** on the right → When `Vehicle / Tanker` changes → Fetch from `Most Recent LR of this Vehicle (LR Entry)` → Value to copy: `LR No.` → click **Save & Publish**. Selecting a vehicle in Diesel & Fuel Entry automatically fills `"LR No."` (remains manually editable) and saves to the register and printouts.
- **Visual Formulas, IF/THEN Rules & Live Preview Sandbox**:
  - Configure safe AST formulas (`IF`, `ROUND`, `ABS`, `MIN`, `MAX`, `COALESCE`, `FLOOR`, `CEIL`) and `IF / THEN` conditional rules (`Show`, `Hide`, `Require`, `Optional`, `Lock`, `Unlock`, `Set Value`, `Warn`, `Block Save`).
  - Test custom fields, formulas, and live Vehicle/Party Auto-Fetch inside the **Live Preview** tab with real company records before publishing.
  - Use **History** for 1-click rollback to any previously published version, **AI Assist** for natural-language field/rule creation, and **Reset** to restore Factory System Defaults safely.

---

## 3. Custom Module Builder & Visual Designer (Phase 1 + Phase 2 + Intelligent Upgrade)

From **Developer Tools → Custom Modules**, the Company Owner can:

- **Create Blank Module** or launch from **4 Transport Starter Templates**:
  1. `Tyre Management` (`TYR`) — Linked to Vehicles & Suppliers, auto-filling Vehicle Type & Assigned Driver.
  2. `Trip Advances` (`ADV`) — Linked to Lorry Receipts (LR), auto-filling Vehicle No., Driver Name, and Customer.
  3. `FASTag Log` (`FTG`) — Linked to Vehicles, auto-filling FASTag Wallet / Tag ID.
  4. `Maintenance Register` (`MNT`) — Linked to Vehicles & Workshops/Suppliers, auto-filling Vehicle Type & Driver.
- **Full Field Library**:
  - Supports all core data types (`text`, `textarea`, `number`, `decimal`, `currency`, `percentage`, `date`, `time`, `datetime`, `select`, `multiselect`, `radio`, `checkbox`, `lookup`, `formula`, `autonumber`, `phone`, `email`, `url`, `attachment`) plus visual helpers (`section_header`, `divider`, `info_note`).
- **Duplicate Prevention (`isUnique`)**:
  - Mark text/number/date fields as unique within active company records; duplicate submissions are blocked cleanly with `409 Conflict`.
- **Conditional Visibility Rules (`visibilityRules`)**:
  - Show or hide fields dynamically based on `ALL` / `ANY` conditions (`equals`, `not_equals`, `contains`, `is_empty`, `is_not_empty`, `gt`, `lt`). Hidden required fields are bypassed automatically in both UI and server validation.
- **Safe Historical Archiving**:
  - Removing a field that has existing record values archives it (`status = 'archived'`) and preserves historical data in read-only context.

---

## 4. Child Tables & Safe Formula Engine (Phase 2)

- **Repeatable Child Tables (`custom_module_child_tables`, `custom_module_child_rows`)**:
  - Design sub-entry line-item grids with configurable `minRows` / `maxRows`, Entry Form / Print visibility, column types (`text`, `number`, `decimal`, `currency`, `date`, `select`, `lookup`, `formula`), and automatic **Footer Sums (`sumInFooter`)**.
  - Child tables render interactively during Entry/Edit, read-only in Detail View, and formatted cleanly in Print Preview and generated PDFs.
- **AST-Based Safe Formula Engine (`src/shared/formula-engine.ts`)**:
  - Strictly parses arithmetic (`+`, `-`, `*`, `/`, `%`), comparisons, logical operators (`AND`/`&&`, `OR`/`||`, `NOT`), scalar functions (`ROUND`, `ABS`, `MIN`, `MAX`, `IF`, `COALESCE`, `FLOOR`, `CEIL`), and child table rollups (`SUM(table.col)`, `AVG(table.col)`, `COUNT(table.col)` / `COUNT(table)`, `MIN(table.col)`, `MAX(table.col)`) without `eval`, `new Function`, or raw SQL.
  - Circular formula dependencies are detected and rejected (`400`) when saving schemas.
  - Formulas calculate live in the browser UI and are **recomputed authoritatively server-side** on every save.

---

## 5. Attachments, Lookups & Granular Permissions

- **File Attachments (`attachment`)**:
  - Accepts PNG, JPEG, WebP images and PDF files up to 4 MB stored tenant-isolated in `custom_module_attachments`.
  - List tables, CSV exports, Detail View, and Print/PDF display human-readable filenames (never raw attachment IDs) with in-app image/PDF preview & download.
- **Cross-Module Lookups (`lookup`) & Referential Integrity**:
  - Link fields or child table columns to built-in modules or other custom modules with human-readable labels, Auto-Fill rules, and `409 Conflict` deletion protection.
- **Per-Employee RBAC Matrix**:
  - Seven independent flags per employee in the active company:
    `canView`, `canCreate`, `canEdit`, `canDelete`, `canPrint`, `canExport`, and `canUploadAttachments`.

---

## 6. Enforceable Approval Workflows & Approver Inbox (Phase 3)

Inside **Developer Tools → Approvals**, the Company Owner can configure enforceable approval gates (`approval_rules`, `approval_requests`):

- **Supported Targets**:
  - Any active **Custom Module**.
  - Optional built-in ERP gates: **Vehicle Expenses** (high-value expense gate) and **Lorry Receipts / Freight Trips** (high-value freight gate).
- **Trigger Conditions**:
  - **Always require approval**, or **Conditional rules** matching `ALL` / `ANY` field conditions (e.g., `Total Amount > 50000`).
- **Approver Assignment**:
  - Assign approval authority to a specific **Company Role** (e.g., `company_owner`, `accountant`, `fleet_manager`) or a specific **Employee / User** within the same company.
- **Record Locking & Approver Inbox**:
  - Triggered records automatically transition to `Pending Approval` and are locked server-side (`423 Locked`) and in the UI against editing, archiving, or deletion until decided.
  - Authorized approvers review pending requests in **Overview → Approver Inbox** (with live pending badge counts and header Notification Bell alerts) and **Approve** or **Reject** with an optional note.
  - Unauthorized users attempting to decide a request receive `403 Forbidden`. Every approval trigger, approval, and rejection is logged in `audit_logs`.

---

## 7. Controlled No-Code Automation (Strictly Sandboxed) (Phase 3)

Inside **Developer Tools → Automations**, the Company Owner can configure simple **When → If → Then** automation rules (`automation_rules`) on **Custom Modules**:

- **Triggers (`WHEN`)**: `on_create`, `on_update`, `on_status_changed`, and `on_approved`.
- **Optional Conditions (`IF`)**: `ALL` / `ANY` safe field comparisons (`=`, `≠`, `>`, `≥`, `<`, `≤`, `contains`, `is_empty`, `is_not_empty`).
- **Approved Safe Actions (`THEN`)**:
  1. `update_self_field` — Update a field on the triggering custom record (recomputing dependent formulas).
  2. `update_parent_custom_field` — Update a field on a linked parent Custom Module record.
  3. `create_custom_record` — Create a follow-up record in another Custom Module with auto-numbering and mapped fields.
  4. `create_notification` — Send an in-app alert (`in_app_notifications`) to a company role or user.
- **Safety Guardrails**:
  - Zero JavaScript evaluation, zero arbitrary code, zero raw SQL.
  - Hard-blocked from mutating built-in double-entry accounting vouchers, ledgers, purchase bills, or LR freight/GST calculations.
  - Built-in **loop & recursion guard**: maximum chain depth of `3`, visited `(ruleId, moduleKey, recordId)` cycle tracking, and a hard cap of `10` actions per trigger chain. Every execution or loop-guard skip is logged in `audit_logs`.

---

## 8. Transport-Ready Custom Report Studio, Route Benchmarks, AI Report Generator & Dashboard Pinning

Available in **Developer Tools → Reports** (for Company Owners to build, customize, and pin reports), **Overview → Cross-Module Reports** (for all permitted employees), and **Masters → Other Masters → Route Benchmarks**:

- **Route Benchmark Master (`route_benchmarks`, `OtherMastersView`)**:
  - Define company-isolated standard routes (`From Station`, `To Station`, optional `Vehicle Type / Category`, `Ideal Fuel Qty (Ltrs)`, `Ideal Fastag Amount (₹)`, optional `Distance (KM)`, and `Remarks`).
  - Automatically matches exact `From + To + Vehicle Type` first, falling back to generic `From + To` benchmarks, and cleanly displays `"Not Set"` with a one-click prompt to add missing routes when a benchmark is not yet configured.
- **Upgraded Flexible Column Builder (`CrossModuleReportsView`, `ReportResultViewer`)**:
  - **Row-by-Row Column Controls**: Rename column titles, drag-and-drop reorder columns, choose **Field**, **Combine 2 Fields** (`Field 1 / Field 2` with custom separator), **Formula Column** (safe AST math), or **Sr No**, and configure **Print Width %**, alignment, and **Printable** toggles.
  - **Smart Multi-Step Transport Chains**: Enable `Previous LR (Same Vehicle)`, `Linked Trip Fuel, Fastag & Expenses` (for Current or Previous LR), and `Route Benchmark Master Lookup` alongside visual joins across built-in and Custom Modules—zero raw SQL.
  - **Conditional Highlighting (Red / Green / Amber / Blue)**: Highlight cells or full rows by comparing any column against either a fixed threshold OR another column (e.g. `Total Fuel (L) > Ideal Fuel Qty (L)` in **Red** as an alert, `<= Ideal Fuel Qty (L)` in **Green**).
  - **Automatic KPI Summary Strip, WhatsApp Summary & Full Exports**: Displays 3–4 executive KPI cards above the table, one-click **Copy WhatsApp Summary** for management groups, formatted **Excel (`.xlsx`)** export with Red/Green cell styling & totals, print-ready **PDF**, **Print**, and **CSV** export—plus Save, Edit, Duplicate, and Delete template actions.
- **4 Ready-Made Transport Starter Templates**:
  1. `Daily Fuel & Fastag Audit` (Previous LR Fuel & Fastag vs. Route Benchmarks with Red/Green alerts)
  2. `Vehicle-Wise Trip Bachat Summary` (Freight vs. Fuel/Fastag/Expenses + Formula Bachat column)
  3. `Pending Unloading / POD Register` (Combined route & status tracking)
  4. `Party-Wise Billing Summary` (Grouped party freight & GST summary with Bar Chart)
- **AI Report Generator ("Generate with AI" & "Edit with AI", `POST /api/reports/ai-generate`, `PUT /api/reports/saved/:id`)**:
  - Describe any transport audit or financial report in plain English (including multi-step *"Today's Loading → Vehicle's Previous LR → Linked Fuel & Fastag → Compare against Route Benchmark Ideal Fuel → Highlight Red/Green & Pin to Dashboard"*).
  - Returns a live executable preview with KPI Strip, Red/Green highlights, a plain-English explanation, and 2–3 clickable refinement chips for multi-turn chat follow-ups.
  - **"Edit with AI" for Existing Saved Reports**: Authorized Company Owners can click **Edit with AI** directly from the **Saved Reports list**, the **Report Preview header**, or any **Pinned Dashboard Report widget** (card header or expanded modal). The saved report's complete configuration (columns, smart chains/joins, formulas, highlight rules, date window, and Dashboard pin status) and live preview load immediately into the AI editor so plain-English edit requests modify only what was asked while preserving all untouched structure intact.
  - **Clean Update, Save as Copy & Visual Builder Sync**: After previewing AI edits, click **Update Saved Report** to overwrite the existing saved report cleanly without duplicates (automatically updating the Dashboard widget if pinned and recording an `UPDATE` audit entry), **Save as Copy** to keep the original untouched, or **Tweak in Visual Builder** to adjust any column, formula, or highlight rule manually while staying synchronized with the same saved report.
- **One-Click Pin to Dashboard with Alerts & Click-to-Open Drill-Down (`PinnedDashboardReports`, `ReportRecordDrilldownModal`)**:
  - Toggle **Show on Dashboard** on any saved or AI-generated report to render live auto-refreshing interactive widgets directly on the main **Dashboard**.
  - Includes a one-click **"Show Only Alerts"** toggle per widget, WhatsApp Summary copy, Excel/PDF export, full-screen Expand view, **Edit with AI** shortcut (for Company Owners), and **Click-to-Open Drill-Down** on any **LR No.** or **Vehicle No.** to inspect linked Diesel slips, Fastag/trip expenses, and Route Benchmarks—plus jump directly to the full LR or Vehicle module.
- **Strict Permission & Tenant Enforcement**: Every report run, AI generation, AI saved-report edit (`editingReportId`), Excel export, Dashboard pinned widget, and drill-down enforces `companyId` isolation and server-side RBAC (`company_owner` for editing/saving; module View RBAC for running; `403 Forbidden` when restricted).

---

## 9. Multi-Device Cloud Branding & Complete Company Backup v2 (Phase 3)

- **Multi-Device Company Branding (`companies.branding_assets`)**:
  - Company logos, invoice/LR letterheads, footers, authorized stamps/signatures, and bank details are stored in PostgreSQL (`PUT /api/companies/:id/branding` and `PUT /api/companies/:id`) instead of browser-only `localStorage`.
  - All devices and browsers immediately load identical branding on built-in LRs, invoices, vouchers, and custom module prints/PDFs.
- **Complete Tenant-Isolated Backup & Restore (`vahanledger-erp-backup-v2`)**:
  - Export and restore from **Administration → Company Profile & Settings** now cover built-in ERP tables, custom modules, fields, child tables, custom records & child rows (with safe transactional ID remapping), form templates, built-in drafts & version snapshots, approval rules, automation rules, saved reports, and cloud branding assets—strictly isolated to the active company tenant.

