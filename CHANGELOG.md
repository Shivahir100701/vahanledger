# Changelog

All notable UI, entry form, print format, and functional updates to VahanLedger ERP are documented in this file.

## [2026-12-06] — Administration → Developer Tools (Phase 1 MVP: No-Code Custom ERP Modules)

### Added
- **Owner-Only Developer Tools Workspace (`Administration → Developer Tools`)**:
  - Restricted strictly to `company_owner` (and super-admin); hidden in the sidebar and blocked with `403` on backend APIs for all other roles while keeping built-in ERP modules 100% protected.
  - Added **Custom Module Builder** supporting blank modules plus 4 transport templates (**Tyre Management**, **Trip Advances**, **FASTag Log**, **Maintenance Register**), auto-numbering (`PREFIX-0001`), sidebar placement groups, status lifecycle (`active` / `inactive` / `archived`), Duplicate, and Blueprint JSON Export/Import (`vahanledger-custom-module-v1`).
- **Visual Field Designer & Safe Historical Archiving**:
  - Added PostgreSQL tables `custom_modules`, `custom_module_fields`, `custom_module_records`, and `custom_module_permissions`.
  - Supports 10 field types (`text`, `textarea`, `number`, `decimal`, `currency`, `date`, `datetime`, `select`, `checkbox`, `lookup`), 12-column width/alignment controls, entry/list/print/CSV visibility flags, and non-destructive field archiving when historical record data exists.
- **Data Mapper, Cross-Module Lookups & Referential Integrity**:
  - Added lookup linking to built-in ERP modules (`vehicles`, `drivers`, `customers`, `consignors_consignees`, `suppliers`, `lrs`, `diesel_entries`, `accounts`) and other Custom Modules (`custom:<moduleKey>`), configurable readable display columns, and instant **Auto-Fill Rules** on form selection.
  - Added `409 Conflict` referential integrity guards blocking deletion of linked built-in or custom records when dependent custom records exist.
- **Automatic Live Custom Module Runtime (`CustomModuleView`) & Per-Employee RBAC**:
  - Active custom modules appear dynamically in the sidebar for authorized employees with Search, Status filter, Owner-only Column customization, human-readable CSV export (`exportStructuredCsv`), Add/Edit forms, Detail modal, and Print/PDF generation (`DynamicPrintDocument` + `downloadDynamicModulePdf`).
  - Added per-employee `View`, `Create`, `Edit`, `Delete`, `Print`, and `Export` permission matrix enforced in both UI and Express APIs, plus Before/After `changes` diff inspection in Audit Logs.
- **Documentation**:
  - Added `docs/DEVELOPER_TOOLS_CUSTOM_MODULES_GUIDE.md`.

## [2026-12-06] — Human-Readable CSV Exports, 16-Module Form Config & Persistent List Customization

### Changed
- **Human-Readable CSV Exports Across All ERP Modules (`exportStructuredCsv`)**:
  - Replaced raw ID/camelCase exports across Operations (LR/Loading/Unloading, Diesel, Vehicle Expenses), Accounting (Freight Billing Summary, Purchase Bills, Day Book, Account Ledgers, Trial Balance, Bank Reconciliation), Masters (Vehicles, Drivers, Customers, Consignors/Consignees, Suppliers, Freight Rates, Reference Masters), Audit Logs, and Dashboard Profitability.
  - Resolved foreign keys (`vehicleId`, `driverId`, `customerId`, `consignorId`, `consigneeId`, `supplierId`, `expenseAccountId`, `assignedVehicleId`, `linkedCustomerId`) to readable names/numbers and respected active List Columns and active Form Configuration custom fields (`cf_*`).
- **Expanded Form Configuration to All 16 ERP Modules**:
  - Added full preset, custom-field persistence, and `DynamicFieldsGrid` wiring across `consignor_consignee`, `freight_rates`, `reference_masters`, `purchase_bill`, `voucher_entry`, and `chart_of_accounts` alongside all existing Operations, Billing, and Master modules.
- **Persistent List / Table Column Customization**:
  - Added `listConfig` schema/API persistence, `"List / Table Columns"` editor & live preview inside **Settings → Form Configuration**, and `<ListColumnCustomizer />` toolbars across every ERP register table with right-pinned action columns and locked core identifier protection.

## [2026-12-06] — Physical Lorry Receipt (LR) / Bilty Visual & Typographic Polish

### Changed
- **Data-First Visual Hierarchy (`PhysicalLrSheet` & `SearchableSelect` `"bilty"` variant)**:
  - Softened all field guide labels (`CONSIGNOR`, `CONSIGNEE`, `FROM`, `TO`, `PRODUCT`, `TANKER NO.`, `DRIVER NAME`, `GROSS WT.`, `TARE WT.`, `NET WT.`, `TANK No.`, `VESSEL NAME`, `B/E. NO.`, `F.O. NO.`, `D.O. NO.`, `VALUE OF GOODS`, `L.R. No.`, `Date`) to `10.5px` medium uppercase slate (`#64748b`) on a subtle `#f4f7fb` label column tint.
  - Elevated all entered/printed data values (party names, stations, product, tanker number, driver details, weights, freight amount, and dates) to high-contrast deep charcoal ink (`#020617`) with crisp semibold/bold typography (`13px`–`13.5px`).
  - Kept empty optional placeholders subtle (`slate-300`) so blank fields never visually compete with populated data.
- **Executive Letterhead & Bilty Grid Graphics**:
  - Added a subtle light-tinted top letterhead band (`#f3f6fc` → `#ffffff`) with a crisp navy top rule, refined double-framed company monogram insignia, parallel contractor header rules, and structured GST/PAN strip.
  - Framed `L.R. No.` as a high-contrast crimson reference badge (`rose-700` monospace inside a framed `rose-50/45` badge box) in both Edit and Print modes.
  - Separated outer navy frame borders (`#1e3a6e`) from soft inner grid hairlines (`slate-200`) and added smooth focus highlights on active edit inputs.
  - Polished the **Add & Edit Lorry Receipt (LR Entry)** modal desk backdrop (`#f4f7fb`), white header/footer bars, and secondary Billing Customer / Freight Rate section while preserving all existing layout positions, Quick Add (`+`) controls, AI OCR Auto-Fill, Driver Master date lookup, weight calculations, and Print/PDF workflows.
- **Documentation**:
  - Added `docs/LR_BILTY_UI_AND_PRINT_GUIDE.md` detailing LR/Bilty visual hierarchy, color palette, form controls, and print consistency rules.

## [2026-12-06] — Universal Quick Add (`+`) Controls Across ERP Masters
- Added portal-rendered `QuickAddMasterModal` (`z-[70]`) and permission-gated Quick Add (`+`) triggers across `SearchableSelect` dropdowns in Operations, Accounting, and Masters modules while preserving keyboard Tab navigation and print exclusion (`no-print`).
