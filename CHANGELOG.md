# Changelog

All notable UI, entry form, print format, and functional updates to VahanLedger ERP are documented in this file.

## [2026-12-10] — Production Backend Hardening, Double-Entry Accounting Sync, OSM/OSRM Routing, Pluggable Connectors & Unified Trip Reconciliation

### Fixed & Hardened (Phase 1)
- **Atomic LR Auto-Increment (`src/server/routes-ops.ts`)**: Locked `companies` row (`FOR UPDATE`) inside the LR creation transaction so `lr_next_number` increments reliably on every creation without race-condition collisions.
- **Automatic Vehicle Idle Reset (`src/server/routes-ops.ts`)**: Unloading or deleting an LR now automatically resets `vehicles.status` back to `'idle'` inside the same transaction whenever no other pending trip exists for that vehicle.
- **Scoped PostgreSQL Unique Constraints (`src/db/schema.ts`)**: Added `company_id`-scoped partial unique indexes on Customer GSTIN, Supplier GSTIN, Vehicle Owner PAN, Diesel Slip/Invoice Number, FASTag/BPCL `external_txn_id`, Purchase Bill Vendor Bill No, Freight Bill LR Items, and Owner Statement LR Trips.
- **Transactional Double-Entry Accounting Integration (`src/server/accounting-engine.ts`, `routes-ops.ts`, `routes-new-modules.ts`, `src/db/erp-repo.ts`)**:
  - Auto-resolves intra-state (`CGST_SGST`) vs. inter-state (`IGST`) GST from Company & Customer GSTIN/State on Freight Billing and atomically posts balanced Sales vouchers while incrementing `invoice_next_number` and updating `lrs.billing_status`.
  - Automatically posts/updates/deletes balanced double-entry vouchers for Diesel Entries, Vehicle Expenses, Driver Salary Settlements (enforcing `require_unloading_before_driver_salary` when enabled), and Vehicle Owner Statements (marking linked LRs `'settled'`).
  - Added `ledgerPnL` and `accountingReconciliation` summary to Owner Dashboard analytics so Dashboard and Accounting P&L stay consistent.
- **RBAC, Workflow Gates & Unlimited TallyPrime XML Export (`server.ts`, `routes-accounting.ts`, `AccountingView.tsx`)**:
  - Added `requirePermission('ai.use')` to `/api/ai/ocr/learn-mapping`.
  - Enforced `immutable_posted_vouchers` (with new `POST /api/accounting/vouchers/:id/reverse` reversal workflow) and `net_weight_or_gross_tare` unloading gate when enabled.
  - Replaced client-side 200-voucher truncated Tally XML generator with server-side `GET /api/accounting/tally-export` supporting unlimited vouchers cleanly.

### Added (Phases 2–5)
- **OpenStreetMap + OSRM Routing & Cached Geocoding (`src/server/osm-routing-service.ts`, `src/server/routes-osm-routing.ts`, `geocoding_cache`)**:
  - Indian location geocoding cached in PostgreSQL (`geocoding_cache`) to minimize external calls.
  - Multi-stop distance and polyline calculation using strictly env-configured `OSRM_BASE_URL` (never hardcoding the public demo server) with planned route persistence (`planned_km`, `planned_waypoints`, `planned_polyline`, `planned_route_summary`) on `lrs`.
- **Pluggable Integration Connectors (`src/server/connectors/*`, `src/server/routes-integrations.ts`, `IntegrationsHubView.tsx`)**:
  - **GPS Telematics Connector**: Adapter interface with live positions, route history, loading/unloading geofence waiting time, daily km rollups (`gps_positions`, `gps_daily_rollups`), safe background polling scheduler, and explicit `MOCK` mode.
  - **HDFC Bank Corporate FASTag Connector**: mTLS-ready corporate adapter shell + working `.xlsx`/`.csv` statement importer with idempotent `external_txn_id` duplicate prevention and downloadable template.
  - **BPCL SmartFleet Connector**: API/SFTP-ready adapter shell + working `.xlsx`/`.csv` MIS importer with duplicate prevention and automatic Diesel Voucher creation.
- **Unified Trip Reconciliation & Anomaly Engine (`src/server/reconciliation-engine.ts`, `src/server/routes-reconciliation.ts`, `TripReconciliationView.tsx`)**:
  - Confidence-scored auto-matching (Vehicle + Timestamp Window + GPS Proximity): High confidence (≥80%) auto-links and posts expenses/diesel + balanced vouchers; Medium/Low routes to a **Manual Verification Queue**.
  - Per-trip & per-vehicle profitability (Planned vs. GPS km, Diesel, km/L, FASTag Tolls, Cost/km, Net Profit) and persisted anomaly alerts (`excess_km`, `route_deviation`, `duplicate_entry`, `toll_gps_mismatch`, `fuel_exceeds_tank`, `abnormal_mileage_drop`).
- **Structured Logging, Expanded Backups & Documentation**:
  - Added secret-redacting structured JSON logger (`src/server/logger.ts`), expanded `/api/companies/backup/export` with all new tables (stripping secrets), and added `docs/WINDOWS_SETUP_AND_OPERATIONS.md` and `docs/INTEGRATIONS_RECONCILIATION_AND_OSRM_GUIDE.md`.

## [2026-12-10] — Transport Operations Upgrade: Trip-Wise Settlement, Driver Payouts & e-Way Bill Validity Alerts

### Added & Upgraded
- **Trip-Wise Settlement & Profitability (`Live Operations → Trip Settlement`, `src/server/routes-trip-settlement.ts`, `TripSettlementPanel.tsx`)**:
  - Added optional **Link to LR / Trip** selection when creating/editing Diesel Entries and Vehicle Expenses (with `LR #...` register badges) plus interactive checkbox linking/unlinking inside the Trip Settlement modal.
  - Calculates live trip profitability (`Freight − Diesel − Vehicle Expenses − Driver Trip Bhatta − Shortage Deduction = Net Trip Profit / Loss & Margin %`), tracks `Pending` / `Settled` status and settlement date, and provides a printable/PDF **Trip Settlement Summary Sheet**.
- **Driver Salary, Bhatta & Advance Settlement (`Drivers Master → Driver Settlement & Payout`, `driver_advances`, `DriverSalaryModule.tsx`, `src/server/routes-new-modules.ts`)**:
  - Added a dedicated **Driver Cash Advances & Deductions** ledger that stays synchronized with `drivers.advanceBalance`.
  - Upgraded Driver Settlements with **Auto-Pull Trips, Salary, Bhatta & Advances** across `Per Trip`, `Per KM`, `Per Day` (preserving Vehicle Salary Rate Master), and `Fixed Monthly` pay structures.
  - Added **Mark Paid** payout workflow (`Cash | Bank | UPI | NEFT | Cheque` + date & reference) that atomically marks recovered advances as settled and updates driver advance balances, plus a comprehensive printable/PDF **Driver Settlement Slip**.
- **e-Way Bill Validity Tracking & Alerts (`OperationsView.tsx`, `LoadingRegisterPanel.tsx`, `DashboardView.tsx`, `src/db/erp-repo.ts`)**:
  - Added optional **e-Way Bill Number**, **e-Way Bill Date**, and **e-Way Bill Valid Until (Date & Time)** fields to LR create/edit forms and LR details without affecting legacy LRs.
  - Added color-coded validity badges (Green >24h, Amber ≤24h, Red expired) in the LR Register for active in-transit trips and an **e-Way Bill Validity Alerts** card on the Owner Dashboard with one-click navigation to update/extend.
- **Documentation**:
  - Added `docs/OPERATIONS_SETTLEMENTS_AND_EWAYBILL_GUIDE.md`.

## [2026-12-09] — Route & Map Upgrades: LR Auto-Fill, Unlimited Multi-Stop Routes & Resilient Automatic Toll Fetching

### Added & Fixed
- **Automatic From & To Location Fill on LR Selection (`RouteMapView`, `src/shared/route-planner-types.ts`, `/api/route-intel/lr-actuals/:lrId`)**:
  - Selecting any LR in the Route & Map screen (or clicking **View on Map / Trip Budget** from the LR List) automatically populates its Loading Origin (`From`) and Unloading Destination (`To`) into the Route Stops sequence and plots the route immediately without manual re-typing.
  - Reliably resolves short or informal Indian transport hub names (e.g., `Kandla`, `Padana`, `Bhatinda`, `Panipat`, `Changodar`, `Ahemdabad`) within India via curated logistics aliases (`buildReliableIndiaQuery`) plus a one-time Google Places India text fallback (`Place.searchByText`).
  - Resolves imported legacy numeric station/terminal IDs stored on historical LRs via Reference Masters (`resolveMasterLocationName`) without altering saved LR records.
  - Switching between LRs cleanly updates route stops, map polylines, vehicle mileage, freight, and actuals comparison.
- **Unlimited Multi-Station / Multi-Stop Route Builder (`RouteDisplayOverlay`, `RouteMapView`, `PlaceAutocompleteInput`, `TripBudgetToolsPanel`)**:
  - Added an interactive **Route Stops** sequence builder supporting unlimited stops (e.g., `Kandla → Panipat → Bhatinda → Padana → Kandla`).
  - Supports **Add Station / Stop**, inserting stops anywhere (`+`), one-click **Return to Origin**, reordering stops (`↑`/`↓`), removing stops (`×`), per-leg **Loaded / Empty** toggles (accurate mixed fuel calculation & map styling), and picking from **ERP Station / Terminal Masters** or **Google Places (India)** in the same input.
  - Upgraded `RouteDisplayOverlay` to batch and chunk unlimited stops automatically via Google Maps Routes API, render numbered `AdvancedMarker` pins (`1`, `2`, `3`, ...), distinguish solid blue loaded legs from dashed amber empty return legs, and display per-leg plus combined total distance & driving time.
  - Updated WhatsApp Trip Summary and Printable Dispatch Sheet to include full multi-stop itineraries and leg breakdowns.
- **Fixed Automatic Toll Fetching & Multi-Stop Toll Calculation (`/api/route-intel/ai-tolls-and-intel`, `RouteMapView`)**:
  - Fixed root causes of automatic toll lookup failures: removed unsupported Gemini 4 `temperature` parameter, widened input validation, and implemented a 3-tier fallback pipeline (Live Google Search grounding → structured `gemini-4-hydrogen` JSON → `gemini-3.5-flash-lite` JSON) so quota limits on live web search seamlessly fall back to structured NHAI toll estimates instead of throwing errors.
  - Added full multi-stop leg-by-leg NHAI toll plaza lookup and multi-stop verified route caching (`POST /api/route-intel/cache`), tagging each plaza with its journey leg (`Leg 1`, `Leg 2`, ...) and summing total trip toll cleanly.
  - Added graceful unavailability handling: if external toll lookup is unavailable, the UI displays a clear amber notice with a **Retry Lookup** button while keeping manual FASTag toll entry and verified saving fully functional.
- **Documentation**:
  - Updated `docs/ROUTE_BUDGET_AND_MILEAGE_GUIDE.md`.

## [2026-12-09] — Phase 2: Vehicle Loan Master & Automated Auto-Debit EMI Accounting Engine

### Added & Changed
- **Vehicle Master → "Loan" Tab (`vehicle_loans`, `vehicle_loan_emis`, `VehicleLoansTab`, `VehiclesMasterView`, `/api/vehicle-loans/*`)**:
  - Added a dedicated **Loan** tab inside every Vehicle's edit drawer (plus a quick-access Loan icon button on each Vehicle row) supporting multiple loans/finances per vehicle with full PostgreSQL persistence.
  - Captures Financier/Bank Name, Loan Account/Agreement No., Total Loan Amount (₹), Interest Rate (%), Loan Tenure (Months), Monthly EMI Amount (₹, auto-calculated with manual override), EMI Start Date, EMI End Date, Auto-Debit Day of Month (1–31), Linked Company Bank Account (from ERP Bank Accounts), Loan Status (`Active` / `Closed` / `Foreclosed`), **Enable Auto-Debit EMI** toggle, Notes, and optional **Sanction Letter PDF/Image Upload** with inline preview, download, and delete.
  - Displays a live top KPI strip summarizing **Total Loan Amount**, **Total EMIs Paid (count & ₹)**, **Remaining Principal / Balance**, and **Next EMI Due Date**.
- **Automatic Monthly EMI Schedule & Historical EMI Onboarding (`src/server/vehicle-loan-engine.ts`, `src/shared/vehicle-loans-types.ts`)**:
  - Automatically generates and persists a complete month-by-month amortized EMI schedule on loan creation/update while preserving any already posted or paid installments during edits.
  - Supports marking pre-ERP past installments as **Already Paid (Historical)** (during initial onboarding or later via single-row / bulk button) without debiting the company bank account.
  - Tracks live statuses (`Upcoming`, `Due Today`, `Overdue`, `Auto-Posted`, `Manually Paid`, `Already Paid (Historical)`), Posted Date, and clickable Accounting Voucher links (`EMI-...`).
- **Real Automated Auto-Debit EMI Accounting Engine (`runAutoDebitCatchupForCompany`, `startVehicleLoanAutoDebitScheduler`)**:
  - Runs automatically on server startup, on a background 30-minute timer, and as a safe catch-up check on user login (`/api/me`), Dashboard load, and Loan workspace access so due EMIs are never missed even if the system was closed on the due date.
  - Posts a real balanced double-entry Payment Voucher on each installment's due date: **Dr `5008 - Vehicle Loan / EMI Expense`** (auto-created if missing), **Cr Linked Company Bank Account**, deducting the bank balance across Bank Ledger, Trial Balance, Daybook, and Bank Reconciliation (BRS).
  - Tags the exact Vehicle Number in narration (e.g., `"Auto-Debit EMI #5 - GJ-12-BX-8771 - HDFC Bank Loan"`) and creates a linked `vehicle_expenses` record (`category: 'Vehicle Loan EMI'`) so EMI outflows flow automatically into **Vehicle-Wise Monthly P&L** and **Vehicle Cost Reports**.
  - Enforces strict multi-layer duplicate protection via PostgreSQL row-level `FOR UPDATE` locks, unique `(company_id, loan_id, installment_number)` index, `voucher_id IS NULL` verification, and per-company concurrency mutex.
  - Provides manual controls: **Post EMI Now**, **Pause / Resume Auto-Debit**, **Close / Reopen Loan**, **Run Auto-Debit Check**, and safe **Reverse / Undo** (blocked if bank-reconciled in BRS; atomically deletes voucher & vehicle expense, restores bank balance, and suppresses immediate scheduler re-posting).
- **Owner Dashboard, Voucher Deep-Link & Vehicle-Wise P&L (`DashboardView`, `AccountingView`, `src/db/erp-repo.ts`)**:
  - Added an **Upcoming & Due Vehicle EMIs** card on the Owner Dashboard displaying **This Month EMI Outflow** (Paid vs. Remaining + progress bar), **Bank Balance Needed (Next 7 Days)** vs. live book balance with low-balance alerts, and upcoming/overdue installments with one-click **Open Loan** navigation.
  - Added a dedicated **Loan EMI** column in **Vehicle-Wise Profitability Comparison (P&L)** separating `'Vehicle Loan EMI'` from other vehicle expenses without double-counting.
  - Clicking any posted EMI voucher badge in a vehicle's EMI Schedule opens **Accounting → Daybook** directly to that voucher's detail modal.
- **Documentation**:
  - Added `docs/VEHICLE_LOAN_EMI_ENGINE_GUIDE.md`.

## [2026-12-09] — Phase 1: Vehicle Document Expiry Master, Real PDF Storage/Viewer, Live Dashboard Alerts & Expiry Report

### Added & Changed
- **Configurable Vehicle Document Type Master (`vehicle_document_types`, `/api/vehicle-docs/types`, `VehicleDocTypesModal`, `VehiclesMasterView`)**:
  - Auto-populates 11 default tanker/transport compliance document types per company if missing: **PUC**, **National Permit**, **Gujarat Permit**, **Insurance**, **Fitness**, **Fire Certificate**, **Form 9 Explosive**, **Rule 18**, **Rule 19**, **Deepak Suraksha**, and **Calibration**.
  - Supports adding custom document types, renaming existing labels (syncing cleanly to saved vehicle documents), and activating/deactivating types directly from **Vehicles Master → Document Types**.
- **Vehicle Master → "Docs. Expiry" Tab (`VehicleDocsExpiryTab`, `VehiclesMasterView`, `GET/PUT /api/vehicle-docs/vehicles/:vehicleId`)**:
  - Added a **Docs. Expiry** tab inside each vehicle's Edit drawer (and a quick-access row icon button in Vehicles Master) displaying all active document types with editable **Document Name**, **Agency**, **Renewal Amount (₹)**, **Start Date**, **Expiry Date**, **Expiry KM**, **Expiry Hours**, **Document Description**, and **Attached File (PDF/Image)**.
  - Live visual status highlighting: **light red** for expired documents (`daysRemaining < 0`) and **light amber** for documents expiring within 30 days (`0–30 days`).
  - Added persistent **Insurance Details** section below the table (**Insurance Type**, **IDV Insurance**, **Insurance Policy No.**, **Insurance Company**) stored on `vehicles`, while syncing key Insurance/Fitness/Permit/PUC expiry dates back to the vehicle profile.
- **Persistent PDF / Image Upload, Inline Viewer & Download (`documents`, `POST /api/vehicle-docs/vehicles/:vehicleId/files`, `GET/DELETE /api/vehicle-docs/files/:docId`, `VehicleDocPreviewModal`)**:
  - Real PostgreSQL-backed file storage surviving page refreshes and sessions, with MIME allowlist (`PDF`, `PNG`, `JPEG`, `WebP`), magic-byte verification, filename sanitization, and 8 MB file-size validation.
  - Supports **Upload**, inline **View / Preview** (`<iframe>` PDF viewer / `<img>` preview), **Download**, **Replace**, and **Delete** for every Docs. Expiry row and for **General Vehicle Documents** (RC Book, Calibration Chart, FASTag, Finance NOC, etc.).
- **Live Owner Dashboard Vehicle Document Expiry Alert Widget (`DashboardView`, `GET /api/vehicle-docs/dashboard-alerts`)**:
  - Replaced the static summary box with a live **Vehicle Document Expiry Alerts** widget showing exact clickable counts for **Expired Documents (Red)**, **Expiring in 15 Days (Orange)**, and **Expiring in 30 Days (Amber)**, plus a compact urgent list with inline PDF preview, one-click **"Renew / Open"** deep-linking straight to that vehicle's **Docs. Expiry** tab, and a **"Expiry Report"** shortcut while preserving Driver Licence (DL) alerts.
- **Vehicle Document Expiry Report (`VehicleDocExpiryReportPanel`, `CrossModuleReportsView`, `GET /api/vehicle-docs/report`)**:
  - Added a dedicated **Vehicle Document Expiry Report** tab inside **Reports & Analytics** displaying Vehicle No., Document Name, Agency, Start Date, Expiry Date, Days Remaining / Overdue, Renewal Amount, Status (`Expired` / `Expiring Soon` / `Valid`), and quick **View PDF / Download / Renew** actions.
  - Includes working filters for **Search**, **Vehicle**, **Document Type**, and **Status**, plus **CSV Export** (formula-safe UTF-8), **Download PDF** (`jsPDF` landscape table), and **Print**.
- **Documentation**:
  - Added `docs/VEHICLE_DOCUMENT_EXPIRY_GUIDE.md`.

## [2026-12-09] — Round-Trip Distance, Loaded/Empty Mileage, NHAI Tolls, Auto-KM in LR List & Trip Budget System

### Added & Changed
- **Round-Trip ("Back to Station") Route Planning (`RouteMapView`, `RouteDisplayOverlay`)**:
  - Upgraded **Route & Fleet Map** with default **Back to Station (Round-Trip)** planning alongside **Custom Return Station**, **Backload Return**, and **One-Way** modes.
  - Displays **Loaded Onward KM & Drive Time**, **Empty/Backload Return KM & Drive Time**, and **Total Round-Trip KM & Total Time** with optional manual KM overrides and dual-leg map visualization (solid blue loaded onward polyline + dashed amber/emerald return polyline + A/B/C markers).
- **Loaded & Empty Vehicle Mileage Master + AI Fuel Calculator (`VehiclesMasterView`, `OtherMastersView`, `routes-route-intel.ts`)**:
  - Added **Loaded Mileage (KM/L)**, **Empty Mileage (KM/L)**, and **Axle / NHAI Toll Category** (`LCV`, `2-Axle`, `3-Axle`, `4–6 Axle / 14-Tyre`, `MAV 7+ Axle`) to **Vehicles Master** (and default values on **Vehicle Type** reference master).
  - Auto-loads saved mileage in Route & Fleet Map, displays actual **ERP Historical Average KM/L** from diesel & odometer records, and includes **AI Auto-Fetch / Estimate** (`POST /api/route-intel/ai-mileage`) plus full Loaded + Empty Return Diesel Litres & Cost (₹) calculations using the company's latest diesel entry rate, live regional rates, or manual rate.
- **NHAI Toll Plazas & Verified Route Caching (`route_intelligence_cache`, `POST /api/route-intel/ai-tolls-and-intel`, `POST /api/route-intel/cache`)**:
  - Fetches major Indian highway toll plazas (with one-way, 24-hour FASTag return, and round-trip fees by axle category) via live Google Search–grounded Gemini intelligence, allows manual FASTag overrides, and saves verified route distances & tolls to PostgreSQL with optional one-click sync to **Route Benchmarks Master**.
- **Smart Terminal / Station / Consignee Location Mapping & Auto-KM in LR List (`CustomersMasterView`, `OtherMastersView`, `LoadingRegisterPanel`, `POST /api/route-intel/batch-lr-km`, `POST /api/route-intel/resolve-location`)**:
  - Added optional **Map Address**, **Landmark**, **Latitude**, **Longitude**, and **AI Location Lookup** to Stations, Terminals, and Consignors/Consignees so corridors resolve exact points (e.g., *Aegis Vopak Terminal, Kandla* → Consignee plant → *Kandla*).
  - Automatically computes, caches, and displays **Total Round-Trip KM** (`Loaded + Return` breakdown & tooltip) directly on each row of the **LR List**, plus a dedicated **"View on Map / Trip Budget"** action button opening that LR pre-loaded inside Route & Fleet Map.
- **Owner Trip Budget & Decision Tools (`TripBudgetToolsPanel`, `GET /api/route-intel/lr-actuals/:lrId`)**:
  - **Complete Trip Budget & Profit Calculator**: Diesel + Toll + Driver Salary/Bata + Misc vs. Freight Revenue → Total Trip Budget, Expected Net Profit, Margin %, Cost/KM, and Break-Even Freight.
  - **Freight Rate Quoting Tool ("Decide Rate Before Booking")**: Suggests Recommended Quote Rate (₹/MT & Flat Trip) for a target margin % and checks party offered rates against break-even.
  - **Live Highway, Weather & Diesel Intelligence**: Major highways (NH numbers), traffic/weather summaries, heavy-vehicle no-entry advisories, and en-route State/District diesel prices vs. company pump rate with one-click rate apply and grounding citations.
  - **Planned Budget vs. Actual Expense Leak Detector**: Compares planned diesel & toll budget against actual ERP diesel slips and FASTag/vehicle expenses for linked LRs and flags fuel/toll overruns.
  - **One-Click Driver / Supervisor Sheet**: Copy formatted WhatsApp Trip Budget Summary or Print clean Trip Budget Dispatch Sheet.
- **Documentation**:
  - Added `docs/ROUTE_BUDGET_AND_MILEAGE_GUIDE.md` and updated `docs/LOADING_REGISTER_LR_MANAGEMENT_GUIDE.md`.

## [2026-12-08] — Safe "Clear All Existing Data & Fresh Import" Mode in Legacy SQL Importer

### Added & Changed
- **Two-Mode Import Workflow (`LegacySqlImporterPanel`, `routes-legacy-import.ts`)**:
  - Added clear **Mode A (Merge / Skip Duplicates)** vs. **Mode B (Clear All Existing Company Data & Fresh Import)** selection after Dry-Run `.sql` Preview, along with live active-company record counts showing what will be cleared.
  - Added mandatory double-confirmation safety gate for Mode B (acknowledgment checkbox + typing `CLEAR`, enforced in both UI and server API).
- **Pre-Clear SQL Validation & Tenant-Isolated Atomic Wipe (`src/server/legacy-sql-importer.ts`, `src/server/routes-accounting.ts`)**:
  - Validates and parses the `.sql` file *before* clearing any records; invalid, binary, empty, or unmapped `.sql` files abort cleanly with zero data loss.
  - Clears all operational, financial, rate/rule, and master records strictly for the active `companyId` in FK-safe dependency order inside a single PostgreSQL transaction (while preserving user logins, RBAC roles, Company Profile & Settings, Developer Tools, Form Configurations, Custom Reports, Route Benchmarks, and all other companies).
  - Preserves required system default Chart of Accounts (`is_system = true`) with opening balances reset to `0.00` (and seeds clean zero-balance defaults if absent), removes custom/sample ledgers, resets sequence counters prior to fresh import, and imports 100% of the `.sql` dump in dependency order.
- **5-Stage Live Progress & Verification Summary**:
  - Streams live progress (`Validating SQL...` → `Clearing existing company data...` → `Importing Masters...` → `Importing Rates, Rules & Core Operations...` → `Importing Operations & Finance...`), reports exact cleared and freshly imported counts per module plus plain-English row failure details, logs `LEGACY_SQL_FRESH_IMPORT` to Audit Logs, and refreshes the Dashboard & registers automatically.
- **Documentation**:
  - Updated `docs/LEGACY_SQL_IMPORTER_GUIDE.md`.

## [2026-12-08] — Legacy ERP SQL Backup Importer (Safe Multi-Step MySQL `.sql` Migration Tool)

### Added & Changed
- **Legacy ERP SQL Backup Importer UI (`LegacySqlImporterPanel`, `CompanySettingsView`)**:
  - Added **Legacy ERP SQL Backup Importer** inside **Administration → Company Profile & Settings** alongside Backup & Recovery.
  - Supports `.sql` upload, **Dry-Run Preview** (zero DB writes showing category counts, detected table mappings, duplicate estimates, and warnings), choice of **Skip Duplicates** vs **Update Existing**, optional **Strict All-or-Nothing Rollback**, live 4-step progress indicator (NDJSON streaming), and a detailed final **Import Results Report** (Imported / Updated / Skipped / Failed + plain-English row failure reasons) with quick navigation to Dashboard, LR Register, Diesel Register, and Bills Register.
- **Deterministic MySQL Dump Parser (`src/server/legacy-sql-parser.ts`)**:
  - Safely parses `CREATE TABLE` + `INSERT`/`REPLACE INTO` statements in TypeScript (never executing uploaded SQL directly), accurately handling multi-line addresses/notes, escaped quotes (`\'`, `''`, `\\`), `NULL` values, legacy `0000-00-00` / `DD/MM/YYYY` dates, charset prefixes, and columnless `INSERT` statements.
- **Dependency-Ordered Transactional Import Engine (`src/server/legacy-sql-importer.ts`, `src/server/routes-legacy-import.ts`, `server.ts`)**:
  - Imports strictly into the active authenticated company (`req.companyId`, `company.manage` RBAC) inside an atomic PostgreSQL transaction with per-row `SAVEPOINT` error isolation:
    1. **Step 1 (Masters):** Stations, Products, Terminals, Tanks (`reference_masters`), plus unified `tblmainmaster` auto-splitting into Vehicles, Customers, Consignors/Consignees/Ship-To, Drivers (with Father's Name, DOB, DL, Hazardous Licence & Ch Licence expiries), Vehicle Owners, Fuel Pumps/Cards, and Banks/Expense Accounts.
    2. **Step 2 (Rates & Rules):** Billing Freight Rates, Shortage Tolerance Rules, and Vehicle Salary Rates.
    3. **Step 3 (Core Operations):** Loading / LR / Unloading entries (`tblloadingentry` → `lrs`) with full weights, Terminal/Tank/Vessel/BE/Gate Pass metadata, canonical `'completed'`/`'pending'` unloading status, shortages, and billing/statement status links.
    4. **Step 4 (Linked Trips, Fuel, Expenses & Finance):** Diesel Issue Slips (`tbldieselissueslipentry` preserving exact `lr_id` & `lr_number` links), Payment Entries (`tblpaymentsentry` routing Trip Advances/Bhatha/Repairing into LR-linked `vehicle_expenses` and Office/Workshop expenses into balanced double-entry `vouchers`), Saved Freight Bills & Detention/Fix line items (`tblbillsregister`, `tblbillsdetentiondetails`), Driver Salary Settlements (`tbldriversalarysettlement` & details), and Vehicle Owner Statements (`tblstatementsregister`).
- **Additive Schema & Trip Bachat Link Precision (`src/db/schema.ts`, `src/server/routes-reports.ts`)**:
  - Added additive nullable columns for customer `state`, driver `date_of_birth`, `hazardous_licence_number`, `hazardous_licence_expiry`, `ch_licence_number`, `ch_licence_expiry`, LR `ship_to_id`, `ship_to_name`, `statement_status`, and direct `lr_id`/`lr_number` links on `diesel_entries` and `vehicle_expenses`.
  - Updated `computeTripMetricsForLr` so Trip Bachat and Dashboard analytics directly honor imported `lr_id`/`lr_number` links on Diesel Slips and Vehicle Expenses.
- **Documentation**:
  - Added `docs/LEGACY_SQL_IMPORTER_GUIDE.md`.

## [2026-12-08] — Historical Import Readiness: 4 New ERP Modules (Saved Freight Bills Register, Shortage Tolerance Master, Driver Salary Settlements & Owner Statements Register)

### Added & Changed
- **Saved Freight Bills Register — Including Detention & Fix Bills (`freight_bills`, `freight_bill_items`, `/api/accounting/freight-bills`, `FreightBillsRegisterPanel`, `AccountingView`)**:
  - Added a persistent **Bills & Freight Invoices Register** tab under **Finance & Accounting** supporting **Trip Bills (Tax Invoice & Bill of Supply)** linked to one or more LRs, **Detention Bills** (vehicle-wise days × rate), and **Fix / Monthly Hire Bills** (vehicle-wise from/upto date & fixed amount).
  - Persists Bill No, Financial Year (unique per company + FY for multi-year legacy imports), Bill Date, Customer, Date Range, Bill Type, Print Format (`Regular`, `Shortage`, `Detention`, `Fix`), GST breakdown (`CGST`, `SGST`, `IGST`), Round-off, Final Bill Amount, Indian Rupees Amount in Words, and Payment Status, with search, edit, delete (transactional LR `billingStatus` sync), CSV export, and printable format preview.
- **Shortage Tolerance & Rate Master + Unloading Integration (`shortage_tolerance_rules`, `/api/masters/shortage-rules`, `/api/operations/shortage-rules`, `ShortageTolerancePanel`, `OtherMastersView`, `OperationsView`)**:
  - Added **Shortage Tolerance Master** under **Other Masters & Freight Rates** supporting rules by Party (or All Parties default), From Station, To Station, Product, WEF Effective Date, and Tolerance Type (`Quantity` or `Percentage`) with separate Max Allowed Limit, Shortage Rate, and Remarks for **Party**, **Transporter**, and **Driver**.
  - Integrated live excess shortage calculation & recovery preview directly into **Operations → Record Unloading** and persisted computed excess tonnage and recovery amounts onto `lrs`.
- **Driver Salary Settlement & Vehicle Salary Rate Master (`vehicle_salary_rates`, `driver_salary_settlements`, `driver_salary_settlement_lines`, `/api/masters/vehicle-salary-rates`, `/api/masters/driver-salary-settlements`, `DriverSalaryModule`, `DriversMasterView`)**:
  - Added **Vehicle Salary Rate Master** and **Driver Salary Settlements** sub-tabs under **Drivers & Salary Management**.
  - Supports vehicle-wise day breakdowns (Vehicle, From/Upto Date, Days, Daily Rate, Amount, Remarks), one-click Auto-Fill from `driver_vehicle_assignments` + active vehicle daily rates, Total Payable Days, Total Amount, Payment Mode (`Cash`, `Bank`, `Unpaid`), CSV export, and printable Salary Settlement Slips.
- **Vehicle Owner Statements Register (`owner_statements`, `owner_statement_trips`, `/api/accounting/owner-statements`, `OwnerStatementsPanel`, `AccountingView`)**:
  - Added **Owner Statements Register** under **Finance & Accounting** storing Statement No, Financial Year, Statement Date, Vehicle Owner, Date Range, optional Vehicle/Route filters, Linked Trips, Gross Freight, Shortage, Advance & Diesel Deductions, TDS % & TDS Amount, Service Charge, Round-off, and Net Payable Amount, with one-click trip & diesel fetching, printable Owner Hire Statements, and CSV export.
- **Company Isolation & Backup Export (`server.ts`)**:
  - Enforced strict `companyId` scoping, cross-tenant foreign-key verification, RBAC permission guards, and Audit Logging across all endpoints, and added all 8 new tables to `GET /api/companies/backup/export`.
- **Documentation**:
  - Added `docs/HISTORICAL_IMPORT_MODULES_GUIDE.md`.

## [2026-12-08] — "Edit with AI" Workflow for Saved Reports & Dashboard Pinned Widgets

### Added & Changed
- **"Edit with AI" Entry Points (`CrossModuleReportsView`, `PinnedDashboardReports`)**:
  - Added Owner-gated **Edit with AI** buttons directly on every Saved Report card, inside the Live Report Preview header (carrying over any unsaved Visual Column Builder tweaks), and on **Pinned Dashboard Report widgets** (both card header and expanded modal) to jump straight into AI editing for that report.
- **Surgical AI Editing of Existing Saved Reports (`POST /api/reports/ai-generate`, `src/server/ai-report-generator.ts`, `src/server/routes-reports.ts`, `src/shared/report-templates.ts`)**:
  - Pre-loads the complete saved report definition (`name`, `description`, `primaryModule`, `config`, `showOnDashboard`, `dashboardConfig`), displays a structured **Current Loaded Report Structure** summary and immediate live preview, and applies plain-English modifications surgically while preserving untouched columns, order, formulas, highlight rules, smart chains, and Dashboard pin state.
  - Added `driverMobile` (`Driver Mobile No.`) to LR and `prev_lr` report field catalogs and hardened `editingReportId` server-side `company_owner` + `companyId` authorization checks.
- **Clean In-Place Update, Save as Copy & Visual Builder Sync (`PUT /api/reports/saved/:id`, `POST /api/reports/saved`)**:
  - Added **Update Saved Report** (overwrites existing report cleanly without creating duplicates, preserves `dashboardOrder`, writes `UPDATE` audit logs, and immediately reflects on Dashboard if pinned) and **Save as Copy** (keeps original untouched) in both AI Edit mode and Visual Column Builder, with bidirectional sync between AI edits and the manual Visual Column Builder.
- **Documentation**:
  - Updated `docs/DEVELOPER_TOOLS_CUSTOM_MODULES_GUIDE.md`.

## [2026-12-08] — Unified Customization Studio (Zoho-Style Visual Editor) & Live Smart Auto-Fetch

### Added & Changed
- **Merged Form Configuration & Developer Tools into One Menu (`ErpLayout`, `App`, `CompanySettingsView`, `DeveloperToolsView`)**:
  - Consolidated overlapping **Form Configuration** and **Developer Tools** menus into a single Owner-only **Administration → Customization Studio** workspace (`ERP Forms & Fields`, `Custom Modules`, `Approvals`, `Automations`, `Custom Reports`), with transparent redirection of legacy `form_config` navigation links.
- **Zoho Creator / Zoho Books–Style Visual Form Editor (`ExistingModuleCustomizerPanel`, `StudioFieldPropertiesDrawer`, `StudioAddFieldModal`)**:
  - Replaced cluttered per-field expansion blocks with a compact 2-column drag-and-drop visual form canvas, a clean **`+ Add Field`** field-type palette modal, a docked right-side **Field Properties Panel** with inline **Auto-Fetch Value** toggles, a streamlined 5-tab bar (`Form Layout`, `List Columns`, `Print Format`, `Rules & Auto-Fetch`, `Live Preview`), and 1-click **Save & Publish** with immediate live `FormConfigContext` refresh.
- **Fixed Custom Field Propagation & Added Live Recent-Transaction Auto-Fetch (`GET /api/form-configs/resolve-autofetch`, `DynamicFieldsGrid`, `OperationsView`, `PhysicalLrSheet`, `src/shared/form-presets.ts`)**:
  - Added authenticated, company-isolated recent-transaction Auto-Fetch resolution (`most_recent_lr_by_vehicle`, `most_recent_diesel_by_vehicle`, `most_recent_lr_by_driver`, `most_recent_lr_by_customer`, `most_recent_lr_by_consignor`, `most_recent_lr_by_consignee`) alongside Master lookups.
  - Added race-safe live Auto-Fetch watching inside `DynamicFieldsGrid` with inline editable indicators so adding a field like `"LR No."` to **Diesel & Fuel Entry** automatically pulls the selected vehicle's latest LR number, remains manually editable, and persists across Entry, Edit, List, and Print views.
- **Documentation**:
  - Updated `docs/DEVELOPER_TOOLS_CUSTOM_MODULES_GUIDE.md`.

## [2026-12-08] — Transport-Ready Custom Report Studio, Route Benchmarks Master, AI Report Generator & Dashboard Pinning

### Added & Changed
- **Route Benchmark Master (`route_benchmarks`, `GET/POST/PUT/DELETE /api/masters/route-benchmarks`, `OtherMastersView`)**:
  - Added company-isolated **Route Benchmarks (Ideal Fuel & Fastag)** master under **Masters → Other Masters** with `From Station`, `To Station`, optional `Vehicle Type / Category`, `Ideal Fuel Qty (Ltrs)`, `Ideal Fastag Amount (₹)`, optional `Distance (KM)`, remarks, search, Quick Add Station, and CSV export.
  - Supports exact `From + To + Vehicle Type` matching with generic `From + To` fallback and graceful `"Not Set"` warnings with one-click navigation to configure missing benchmarks.
- **Upgraded Flexible Report Builder (`CrossModuleReportsView`, `ReportResultViewer`, `src/server/routes-reports.ts`, `src/shared/report-templates.ts`)**:
  - Added row-by-row Column Builder with drag-and-drop column reordering, custom column titles, **Combine 2 Fields** (`Field 1 / Field 2`), safe AST **Formula Columns**, `Sr No`, Print Width `%`, and `Printable` toggles.
  - Added Smart Multi-Step Transport Chains (`Previous LR for Vehicle`, `Linked Trip Fuel & Fastag`, `Route Benchmark Lookup`), IST Date Windows (`Today`, `Yesterday`, `Last 7 Days`, `Last 30 Days`, `This Month`, `Custom`), and **Conditional Highlighting** (Red/Green/Amber/Blue comparing against fixed values or another column).
  - Added automatic 3–4 card **KPI Summary Strip**, one-click **Copy WhatsApp Summary**, server-side formatted **Excel (`.xlsx`)** export (`POST /api/reports/export-xlsx` with Red/Green cell styling, totals footer, and formula-injection neutralization), print-ready **PDF** (`jsPDF`), **CSV**, and template Save/Edit/Duplicate/Delete.
  - Added **4 Transport Starter Templates**: *Daily Fuel & Fastag Audit*, *Vehicle-Wise Trip Bachat Summary*, *Pending Unloading / POD Register*, and *Party-Wise Billing Summary*.
- **AI Report Generator (`POST /api/reports/ai-generate`, `src/server/ai-report-generator.ts`)**:
  - Added **Generate with AI** workspace converting plain-English transport prompts into complete, executable multi-step report configurations with live preview, KPI strip, Red/Green highlights, plain-English explanations, 2–3 clickable follow-up suggestions, multi-turn chat refinement, and one-click loading into the Visual Builder or pinning to Dashboard.
- **One-Click Pin to Dashboard with Alerts & Drill-Down (`PinnedDashboardReports`, `ReportRecordDrilldownModal`, `GET /api/reports/dashboard-pinned`, `GET /api/reports/drilldown/:entityType/:id`)**:
  - Added `Show on Dashboard` pinning on `saved_reports` to display live auto-refreshing interactive audit widgets on the main **Dashboard** with Red/Green highlights, a one-click **"Show Only Alerts"** toggle, WhatsApp Summary copy, Excel/PDF export, full-screen Expand view, and **Click-to-Open Drill-Down** modals on LR No. & Vehicle No. cells showing linked Diesel slips, Fastag/expenses, and Route Benchmarks.
- **Documentation**:
  - Updated `docs/DEVELOPER_TOOLS_CUSTOM_MODULES_GUIDE.md`.

## [2026-12-08] — Intelligent Developer Tools Upgrade (Full 16-Module Coverage, 23 Field Types, Visual Formula & IF/THEN Rules, Auto-Fetch, Sandbox & Smart Rule Assistant)

### Added & Changed
- **Full Coverage Across All 16 Built-In ERP Modules + Custom Modules**:
  - Synchronized `MODULE_CORE_PROTECTIONS` and schema inspection (`src/server/builtin-schema.ts`) across all Operations (`loading`, `unloading`, `lr_entry`, `diesel_entry`, `vehicle_expense`), Finance (`billing`, `purchase_bill`, `voucher_entry`, `chart_of_accounts`), and Master (`vehicle_master`, `driver_master`, `customer_master`, `consignor_consignee`, `supplier_master`, `freight_rates`, `reference_masters`) modules plus `vehicle_owners` & `freight_rates` lookup sources.
  - Wired `DynamicFieldsGrid`, `PhysicalLrSheet`, `CustomModuleView`, `OperationsView`, `AccountingView`, and all Master views (`VehiclesMasterView`, `DriversMasterView`, `CustomersMasterView`, `SuppliersMasterView`, `OtherMastersView`) to run published formulas, auto-fetch rules, lookup `__label` tracking, and `IF/THEN` conditional validation consistently.
- **23-Type Field Library, Visual Helpers & Studio UX (`ExistingModuleCustomizerPanel`, `DeveloperToolsView`)**:
  - Expanded custom field support to 23 types (`decimal`, `currency`, `percentage`, `time`, `multiselect`, `radio`, `autonumber`, `phone`, `email`, `url`, `readonly`, `lookup`, `formula`, `attachment`, plus `section_header`, `divider`, and `info_note` visual helpers), Help Text, Read-Only, and Unique duplicate checks.
  - Added field search filtering, drag-and-drop field reordering, and one-click field duplication.
- **Universal Auto-Fetch, Visual Formula Builder & IF/THEN Conditional Rules (`src/shared/formula-engine.ts`, `src/shared/builtin-autofill.ts`, `src/server/builtin-custom-validator.ts`)**:
  - Upgraded Auto-Fetch with `only_when_empty` vs `always_overwrite` modes, per-rule `enabled` toggles, standard FK + custom `cf_*` lookup triggers, and automatic `${key}__label` readable persistence across List tables, Excel/CSV exports (`exportStructuredCsv`, `POST /api/operations/lrs/export`), and Print/PDF (`DynamicPrintDocument`, `PhysicalLrSheet`, `loading-pdf.ts`).
  - Added Visual Formula Builder with click-to-insert fields/functions, circular dependency detection, live browser recalculation, and authoritative server-side recomputation on save.
  - Added `IF/THEN` Conditional Rules (`ALL`/`ANY` criteria → `show`, `hide`, `require`, `optional`, `lock`, `unlock`, `set_value`, `warn`, `block_save`) enforced in both live forms and server validation.
- **Live Preview Sandbox & Smart Rule Assistant (`POST /api/dev-tools/smart-assistant`)**:
  - Added an interactive **Live Preview Sandbox** inside Existing Module Customizer backed by real sample records from the active company (`GET /api/form-configs/:moduleKey/sample-records`).
  - Added an Owner-only **Smart Rule Assistant** (`@google/genai` server-side) that turns plain-English instructions into reviewable, one-click-applicable field, formula, auto-fetch, and conditional rule drafts.
- **Documentation**:
  - Updated `docs/DEVELOPER_TOOLS_CUSTOM_MODULES_GUIDE.md`.

## [2026-12-07] — Advanced Loading Register & LR Management Upgrade (KPIs, Integrity Checks, Bulk Apply, Excel/CSV Import-Export, Batch Print/QR & Attachments ZIP)

### Added
- **Upgraded Loading Register & Automated LR Integrity Engine (`GET /api/operations/lrs/register`, `LoadingRegisterPanel`)**:
  - Added clickable **KPI Summary Strip** showing Total LRs & Loaded Tonnage (MT), Pending Unloading / In-Transit, Unbilled LRs with **Own / Attached / Market** breakdown, Unreturned POD count, and Integrity Checks Flagged count.
  - Added instant search, collapsible **Advanced Filters** (Indian FY, Date Range, Branch, Vehicle, Ownership Type, Vehicle Owner, Driver, Billing Customer, Consignor, Consignee, Stations, Product, Unloading/Billing/POD status, Attachments presence, Integrity flagged only, Vessel/FO/Tank/BE), interactive removable filter chips, multi-column sorting, persistent `ListColumnCustomizer` integration, visible **Totals Footer**, and server-side pagination (`25`/`50`/`100`).
  - Added automated server-side **LR Integrity Checks** flagging missing/zero weights, missing freight, weight mismatches, unloading anomalies, duplicate LR numbers, missing parties, and unreturned PODs on unloaded trips.
  - Added minimal non-destructive `lrs` columns (`pod_status`, `pod_returned_date`, `branch_name`, `financial_year`) synced to Cloud SQL while keeping all existing LR Entry (`PhysicalLrSheet`), Unloading, Billing, AI OCR, and Developer Tools workflows 100% backward-compatible.
- **Bulk Selection & Safe Transactional "Bulk Apply All" (`POST /api/operations/lrs/bulk-apply`, `LrBulkApplyModal`)**:
  - Added sticky **Bulk Action Bar** with dry-run preview showing eligible vs. blocked rows and before/after freight impact before commit.
  - Enforced server-side locks on `Pending Approval` records and commercial fields of `Billed`/`Paid` LRs (requiring explicit `finance.write` override), same-company FK ownership validation, automatic server-side freight/GST/FY recalculation, Driver-on-Date lookup on vehicle/date changes, atomic PostgreSQL transactions, and `BULK_UPDATE` Audit Log entries.
- **Excel (`.xlsx`) & CSV Export + Guided Bulk LR Import (`LrImportModal`)**:
  - Added server-side `.xlsx` (`ExcelJS`, formatted headers, auto-filter, numeric formats, totals row, active `cf_*` custom fields) and UTF-8 BOM `.csv` export with human-readable business labels (zero raw internal IDs) and formula-injection neutralization.
  - Added 3-step guided **Import LRs** workflow with live master-seeded `.xlsx`/`.csv` sample template download, upload & validation preview with auto-mapping and master matching, duplicate LR rejection, and atomic transactional commit (`BULK_IMPORT` Audit Log).
- **Batch LR Printing, Barcode List & Organized Attachments ZIP (`LrBatchPrintAndQrModal`, `LrAttachmentsDrawer`, `src/lib/loading-pdf.ts`, `src/lib/lr-barcode.ts`)**:
  - Added **Batch Print LRs** multi-page print & combined **Batch PDF** (`downloadBatchLrsPdf`) honoring active `PrintLayoutConfig` layouts, configured custom fields (`cf_*`), copy types, and cloud logo/signature branding.
  - Added **Barcode List** printable checklist displaying scannable **Code128B SVG barcodes** and **QR codes** with LR No., Loading Date, Vehicle No., Consignor/Consignee, From → To Station, Net Weight, and POD status.
  - Added per-LR multi-attachment preview/upload/delete drawer (`GET/POST/DELETE /api/operations/lrs/:id/attachments`) backed by `documents` and **Download Attachments (ZIP)** (`POST /api/operations/lrs/attachments/zip`, `JSZip`) grouped cleanly into `LR_<LR_NUMBER>/` folders with a `manifest.txt` summary and empty-attachment guard.
- **Documentation**:
  - Added `docs/LOADING_REGISTER_LR_MANAGEMENT_GUIDE.md` and updated `docs/LR_BILTY_UI_AND_PRINT_GUIDE.md`.


## [2026-12-07] — Administration → Developer Tools (Phase 3: Enforceable Approvals, Sandboxed Automations, Cross-Module Reports, Cloud Branding & Backup v2)

### Added
- **Enforceable Approval Workflows & Approver Inbox (`approval_rules`, `approval_requests`, `ApproverInboxView`)**:
  - Added **Developer Tools → Approvals** for Company Owners to configure always-on or conditional (`ALL`/`ANY`) approval rules on Custom Modules and built-in high-value Vehicle Expenses & LRs, assigning approvers by Role or specific Company User.
  - Triggered records automatically enter `Pending Approval`, locking editing, archiving, and deletion (`423 Locked` server-side + UI lock badges) until decided in **Overview → Approver Inbox** (with live pending badge counts, decision notes, strict approver authorization checks, and full audit logging).
- **Controlled No-Code Automation Engine (`automation_rules`, `in_app_notifications`, `AutomationRulesPanel`)**:
  - Added **Developer Tools → Automations** supporting `When` (`on_create`, `on_update`, `on_status_changed`, `on_approved`) → `If` (safe field conditions) → `Then` (`update_self_field`, `update_parent_custom_field`, `create_custom_record`, `create_notification`) strictly on Custom Modules.
  - Built-in loop & recursion guard (max depth 3, cycle visited-set tracking, max 10 actions/chain), permanent protection blocking core accounting vouchers/ledgers/purchase bills/LR freight, live header Notification Bell dropdown, and Audit Log execution traces.
- **Visual Cross-Module Report & Chart Builder (`saved_reports`, `CrossModuleReportsView`)**:
  - Added **Overview → Cross-Module Reports** and **Developer Tools → Reports** enabling visual joins across built-in ERP modules and Custom Modules via configured relationships with human-readable columns only, filters, grouping, Sum/Avg/Count/Min/Max aggregations, KPI summary totals, Recharts Bar/Line/Pie visualizations, and readable CSV export.
  - Enforces strict tenant isolation and server-side View RBAC across both primary and every joined module (`403` when any joined module is restricted).
- **Multi-Device Cloud Branding & Complete Company Backup v2**:
  - Persisted company branding assets (logo, letterheads, signatures, bank details) in PostgreSQL `companies.branding_assets` (`PUT /api/companies/:id/branding`) and hydrated automatically across all devices and print/PDF templates.
  - Upgraded Company Backup Export/Restore to `vahanledger-erp-backup-v2` including built-in ERP records, custom modules/fields/child tables/records/child rows (with safe ID remapping), form templates, built-in drafts/versions, approval & automation rules, saved reports, and cloud branding—strictly isolated per tenant.

## [2026-12-07] — Administration → Developer Tools (Phase 2: Existing Module Customizer, Child Tables, Formulas, Conditional Visibility & Attachments)

### Added
- **Existing Module Customizer (`Developer Tools → Existing Module Customizer`)**:
  - Added company-isolated, versioned **Draft → Live Compare Preview → Publish Live** customization across all 16 built-in ERP modules (`builtin_module_custom_drafts`, `builtin_module_custom_versions`) while preserving factory `isSystemPreset` templates untouched.
  - Supports adding `cf_*` custom fields, renaming labels, configuring placeholders and default values (including `today`), Entry/Edit sync toggles, field reordering, safe visibility/required adjustments with locked core-field enforcement, List Columns, Print/PDF formats, and **Built-In Auto-Fill Rules** wired into Operations, Accounting, and Masters forms.
  - Added 1-click **Version History & Rollback**, **Factory Reset**, and server-side custom-field validation (`validateBuiltinCustomFields`) across Masters, Operations, and Accounting routes.
- **Custom Modules v2 — Child Tables (`custom_module_child_tables`, `custom_module_child_rows`)**:
  - Added repeatable line-item child tables with `minRows`/`maxRows` limits, `text`/`number`/`decimal`/`currency`/`date`/`select`/`lookup`/`formula` columns, live footer sums (`sumInFooter`), interactive modal grid editing, Detail View rendering, and formatted Print/PDF output (`DynamicPrintDocument` & `downloadDynamicModulePdf`).
- **AST-Based Safe Formula Engine & Conditional Visibility (`src/shared/formula-engine.ts`)**:
  - Implemented zero-`eval` AST parser/evaluator supporting arithmetic, conditional logic (`IF`, `ROUND`, `ABS`, `MIN`, `MAX`, `COALESCE`, `FLOOR`, `CEIL`), row formulas, and parent rollups (`SUM`, `AVG`, `COUNT`, `MIN`, `MAX` over child tables), with circular dependency rejection (`400`) and authoritative server-side recomputation on save.
  - Added dynamic `ALL`/`ANY` **Conditional Visibility Rules** hiding dependent fields cleanly and bypassing hidden `Required` checks in both UI and server validation.
- **File Attachments, Unique Fields & Upload Permission Gate**:
  - Added `attachment` custom field type (`custom_module_attachments`) supporting PNG, JPEG, WebP, and PDF uploads up to 4 MB, in-app image/PDF preview & download, human-readable filename display across list/CSV/print views, and `canUploadAttachments` RBAC gating (`403` when denied).
  - Added case-insensitive `isUnique` duplicate prevention blocking conflicting active records with `409 Conflict`.

### Fixed
- Preserved camelCase word boundaries in `slugifyFieldKey` (`custom-module-service.ts`) so formula expressions referencing camelCase keys (such as `lineTotal` or `extraFee`) resolve accurately across client and server validation.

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
