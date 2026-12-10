# VahanLedger ERP — Legacy ERP SQL Backup Importer Guide

The **Legacy ERP SQL Backup Importer** enables migrating 100% of historical transport data from legacy MySQL `.sql` backup dumps (such as *Shree Rameshwar Transline* legacy ERP backups) safely into the currently active VahanLedger company workspace while preserving strict multi-tenant company isolation, RBAC access controls, and double-entry/relational integrity.

**Navigation:** `Administration → Company Profile & Settings → Legacy ERP SQL Backup Importer` (located alongside `Complete Company Backup & Recovery`)  
**Required Permission:** `company.manage` (Owner / Admin roles with Company Settings access)

---

## 1. Upload & Dry-Run Preview (Zero Database Writes)

1. Upload any legacy MySQL `.sql` dump file (`<= 60 MB`). Binary/NUL payloads are rejected safely, and uploaded SQL is **never executed** against PostgreSQL — it is parsed deterministically in TypeScript (`src/server/legacy-sql-parser.ts`).
2. **MySQL Parser Capabilities:**
   - Parses `CREATE TABLE` column schemas alongside both explicit-column and columnless `INSERT` / `REPLACE INTO ... VALUES (...)` multi-row statements.
   - Cleanly handles multi-line addresses/remarks, MySQL backslash escapes (`\'`, `\"`, `\\`, `\n`, `\r`, `\t`), doubled quotes (`''`), charset prefixes (`_utf8mb4'...'`), `NULL` values, invalid legacy dates (`0000-00-00`), and `DD/MM/YYYY` or `YYYY-MM-DD` dates.
3. Click **Dry-Run Preview** (`POST /api/companies/legacy-sql-import/preview`) to inspect before writing anything:
   - Record counts across every VahanLedger module category
   - Table-by-table SQL mapping summary (`Detected Table → VahanLedger Target`)
   - Duplicate estimates matched against the active company (`LR No`, `Bill No + FY`, `Voucher No`, `Vehicle No`, `Customer Name`, `DL No`, `Statement No + FY`, etc.)
   - Pre-import warnings (skipped empty tables, unmapped tables, or missing Trip/Master links)

---

## 2. Import Mode Selection (Merge vs. Clear & Fresh Import)

After previewing the uploaded `.sql` file (`POST /api/companies/legacy-sql-import/preview`), select one of two modes:

### Mode A — Merge / Skip Duplicates (Incremental Import)
- Keeps existing active company data intact.
- Choose **Skip Duplicates** (default, preserves existing records untouched) or **Update Existing** (updates matched records in place).

### Mode B — Clear All Existing Company Data & Fresh Import (Recommended for Clean Migration)
Designed to cleanly wipe test/dummy records from the currently active company and import 100% of the uploaded `.sql` backup from scratch inside a single atomic PostgreSQL transaction.

**Built-In Safety Guarantees:**
1. **Pre-Clear SQL Validation:** The uploaded `.sql` file is parsed and validated *before* any deletion runs. If the file is binary, empty, fails to parse, or contains zero recognized VahanLedger/legacy ERP tables, **zero existing data is cleared**.
2. **Double-Confirmation Gate:** Requires both checking the explicit acknowledgment box and typing `CLEAR` (enforced in both UI and server API) before execution can begin.
3. **Strict Single-Company Isolation:** All `DELETE` and `INSERT` statements are scoped strictly to `WHERE company_id = <activeCompanyId>`. Data belonging to any other company is never touched.
4. **Never Deleted:**
   - User login accounts (`users`) and RBAC role assignments (`user_company_roles`)
   - Company Profile, GSTIN, Branding & Settings (`companies`, `workflow_configs`)
   - Saved Developer Tools, Form Configurations, Custom Modules & Records (`form_configs`, `custom_modules*`, `builtin_module_custom_*`, `approval_rules`, `automation_rules`)
   - Saved Custom Reports (`saved_reports`) and Route Benchmarks (`route_benchmarks`)
   - System Vehicle Types, GST Rates, and system Chart of Accounts structure (system account opening balances are reset to `0.00` while custom ledgers are wiped)
   - Immutable Audit Logs (`audit_logs`)

### Dependency-Ordered Execution Steps

1. **Validating SQL...** — Parses and validates `.sql` tables and row structures before touching the database.
2. **Clearing existing company data...** *(Mode B only)* — Removes operational & master records in foreign-key-safe order: Owner Statements, Driver Salary Settlements, Freight Bills & Items, Purchase Bills, Accounting Vouchers & Lines, Diesel Entries, Vehicle Expenses, LRs, Freight/Salary Rates, Shortage Tolerance Rules, Driver Assignments, Vehicle Documents, Consignors/Consignees, Drivers, Vehicles, Vehicle Owners, Customers, Suppliers/Pumps, Stations, Products, Terminals, Tanks, operational attachments, and custom ledger accounts; resets system account opening balances to `0.00` and resets LR/Invoice/Purchase sequence counters prior to fresh import.
3. **Importing Masters...** — Stations, Products, Terminals, Tanks (`reference_masters`), Vehicles, Customers, Consignors/Consignees/Ship-To, Drivers (with Father's Name, DOB, DL, Hazardous & Ch Licence expiries), Vehicle Owners, Fuel Pumps/Cards, Banks, Cash, and Expense Accounts.
4. **Importing Rates, Rules & Core Operations...** — Billing Freight Rates, Shortage Tolerance Rules, Vehicle Salary Rates, and Loading / LR / Unloading entries (`tblloadingentry` → `lrs`).
5. **Importing Operations & Finance...** — Diesel Issue Slips (`lr_id`, `lr_number`), Payment Entries (`vehicle_expenses` linked to Vehicle & LR + balanced double-entry `vouchers`), Saved Freight Bills & Detention/Fix line items, Driver Salary Settlements, and Vehicle Owner Statements.

---

## 3. Live Progress Stream, Final Verification Report & Auto-Refresh

- Streams live progress (`Accept: application/x-ndjson`) across all stages (`Validating SQL...` → `Clearing existing company data...` → `Importing Masters...` → `Importing Rates, Rules & Core Operations...` → `Importing Operations & Finance...`).
- Displays a complete **Final Verification Report** showing:
  - Exact count of old records cleared per module (Mode B)
  - Exact `Found`, `Imported`, `Updated`, `Skipped`, and `Failed` counts per module
  - Plain-English failure reasons for any skipped/failed rows
- Automatically refreshes `AuthContext` (`refreshWorkspace`) and notifies Dashboard & register views so freshly imported data appears immediately, while logging `LEGACY_SQL_FRESH_IMPORT` / `LEGACY_SQL_IMPORT` to Company Audit Logs.
- **Trip Bachat & Dashboard Integration:** `computeTripMetricsForLr` prioritizes direct `lr_id` and `lr_number` links on imported `diesel_entries` and `vehicle_expenses` so Dashboard KPIs, LR Register, Diesel Register, Vehicle Expenses, Bills Register, and Trip Bachat reports reflect 100% of imported trips accurately.

