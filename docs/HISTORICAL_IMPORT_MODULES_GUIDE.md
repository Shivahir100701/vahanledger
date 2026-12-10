# VahanLedger ERP — Saved Freight Bills, Shortage Tolerance, Driver Salary & Owner Statements Guide

This guide documents the 4 ERP modules added to prepare VahanLedger for complete historical legacy ERP data imports while preserving strict multi-company tenant isolation, RBAC permissions, and audit logging.

---

## 1. Saved Freight Bills Register (Including Detention & Fix Bills)

**Navigation:** `Finance & Accounting → Bills & Freight Invoices Register`

### Purpose
Provides a persistent, searchable, editable, and printable Freight Billing Register where every customer bill is saved in PostgreSQL (rather than preview-only), with multi-FY unique numbering (`company_id, financial_year, bill_number`) so multi-year legacy ERP backups import without number collisions.

### Supported Bill Types
- **Trip Bill (Tax Invoice)** (`trip_tax_invoice`): Links one or more LR / Loading entries with GST (CGST+SGST or IGST). Automatically marks linked LRs as `billed` and prevents double-billing the same LR across saved bills.
- **Trip Bill (Bill of Supply)** (`trip_bill_of_supply`): Exempt / RCM freight bill linked to one or more LRs with 0% GST.
- **Detention Bill (Supplementary)** (`detention_bill`): Vehicle-wise detention billing (`Vehicle`, `Detention Days`, `Rate ₹/Day`, `Amount`, `Remarks`).
- **Fix / Monthly Hire Bill** (`fix_monthly_hire`): Vehicle-wise fixed contract hire billing (`Vehicle`, `From Date`, `Upto Date`, `Fixed Amount`, `Particulars`).

### Stored Fields & Print Formats
- **Header:** Bill No (auto-series or manual for historical import), Financial Year, Bill Date, Customer, From/Upto Date, Bill Type, Print Format (`Regular`, `Shortage`, `Detention`, `Fix`), GST Mode (`CGST_SGST`, `IGST`, `Exempt`), Total Trips, Total Freight, Taxable Value, GST %, CGST, SGST, IGST, Round-off (auto or manual), Final Bill Amount, Indian Rupees **Amount in Words**, Payment Status (`Unpaid`, `Partial`, `Paid`), and Remarks.
- **Actions:** Search, filter by Financial Year / Bill Type / Payment Status, Create, Edit, Delete (reverts linked LR `billingStatus` back to `unbilled`), CSV Export, and Print / Save PDF in all 4 formats.

### Tables & API Endpoints
- **Tables:** `freight_bills`, `freight_bill_items`
- **API:** `GET/POST/PUT/DELETE /api/accounting/freight-bills`
- **RBAC:** `finance.view` (read), `finance.write` (create/edit/delete)

---

## 2. Shortage Tolerance & Rate Master (with Unloading Integration)

**Navigation:** `Masters → Other Masters & Freight Rates → Shortage Tolerance Master`

### Purpose
Defines allowable transit shortage rules and excess recovery rates per Party (or All Parties default), route, product, and effective date (WEF), tracked separately for **Party**, **Transporter**, and **Driver**.

### Rule Fields
- **Scope:** Party / Customer (optional — blank applies as a default rule for all parties), From Station, To Station, Product, Effective Date (WEF), Tolerance Type (`Quantity (MT)` or `Percentage (%)`), Status (`active` / `inactive`).
- **3-Tier Recovery Terms:** Separate `Max Allowed Limit`, `Shortage Rate (₹/MT)`, and `Remarks` for:
  1. **Party / Customer**
  2. **Transporter / Vehicle Owner**
  3. **Driver**

### Unloading & Shortage Entry Integration
- During **Live Operations → Record Unloading**, VahanLedger automatically matches the most specific active rule (`Party + From + To + Product` with latest `WEF <= Unloading Date`, falling back to `All Parties`).
- Displays a live **Shortage Tolerance & Excess Recovery Preview** inside the Unloading modal before saving.
- On save (`PATCH /api/operations/lrs/:id/unload`), persists `shortage_rule_id` and the computed excess tonnage & ₹ recovery amounts for Party, Transporter, and Driver directly onto `lrs`.

### Tables & API Endpoints
- **Tables:** `shortage_tolerance_rules` + 7 nullable evaluation columns on `lrs`
- **API:** `GET/POST/PUT/DELETE /api/masters/shortage-rules`, `GET /api/operations/shortage-rules`
- **RBAC:** `masters.view`, `masters.write`, `masters.delete` (`operations.view`/`write` during unloading)

---

## 3. Driver Salary Settlement & Vehicle Salary Rate Master

**Navigation:** `Masters → Drivers & Salary Management` (Sub-tabs: `Vehicle Salary Rate Master` & `Driver Salary Settlements`)

### 3A. Vehicle Salary Rate Master
- Define standard daily driver salary rates (`₹ / Day`) per vehicle with WEF effective date, status, and remarks.
- Supports search, edit, delete, and CSV export.

### 3B. Driver Salary Settlements
- Create, save, view, print, edit, and export driver salary settlements for any date range (`From Date` to `Upto Date`).
- **Vehicle-Wise Day Breakdown:** `Vehicle`, `From Date`, `Upto Date`, `Days` (auto-calculated inclusively & editable), `Daily Rate` (auto-populated from Vehicle Salary Rate Master & editable), `Amount`, and `Remarks`.
- **Auto-Fill Helper:** One-click **"Auto-Fill from Vehicle Assignments"** (`GET /api/masters/driver-salary-settlements/suggest`) computes vehicle-wise duty segments from `driver_vehicle_assignments` and active `vehicle_salary_rates`.
- **Totals & Payment Mode:** Stores `Total Payable Days`, `Total Amount`, `Payment Mode` (`Cash`, `Bank`, `Unpaid`), `Payment Reference`, and `Remarks`, with a printable **Driver Salary Settlement Slip**.

### Tables & API Endpoints
- **Tables:** `vehicle_salary_rates`, `driver_salary_settlements`, `driver_salary_settlement_lines`
- **API:** `GET/POST/PUT/DELETE /api/masters/vehicle-salary-rates`, `GET/POST/PUT/DELETE /api/masters/driver-salary-settlements`, `GET /api/masters/driver-salary-settlements/suggest`
- **RBAC:** `masters.view`, `masters.write`, `masters.delete`

---

## 4. Vehicle Owner Statements Register

**Navigation:** `Finance & Accounting → Owner Statements Register`

### Purpose
Manages attached and owned vehicle hire settlement statements with multi-FY unique numbering (`company_id, financial_year, statement_number`).

### Stored Fields & Workflow
- **Header & Optional Filters:** Statement No (auto or manual), Financial Year, Statement Date, Vehicle Owner, Date Range (`From Date`–`Upto Date`), optional `Filter Vehicle`, `From Station`, and `To Station`.
- **Trip Fetching Helper:** One-click **"Fetch Matching Trips & Diesel"** (`GET /api/accounting/owner-statements/suggest-trips`) gathers matching owner LRs (with transporter shortage deductions), owner default TDS %, and vehicle diesel totals in the date range. Manual trip rows can also be added for historical imports.
- **Deductions & Net Payable:** Tracks `Linked Trips`, `Gross Freight`, `Shortage Deduction`, `Advance Deduction`, `Diesel Deduction`, `TDS % & TDS Amount`, `Service Charge`, `Round-off`, `Net Payable Statement Amount`, `Payment Status`, and `Remarks`.
- **Actions:** Search, filter by Financial Year / Payment Status, Create, Edit, Delete, CSV Export, and Printable Owner Hire Statement.

### Tables & API Endpoints
- **Tables:** `owner_statements`, `owner_statement_trips`
- **API:** `GET/POST/PUT/DELETE /api/accounting/owner-statements`, `GET /api/accounting/owner-statements/suggest-trips`
- **RBAC:** `finance.view` (read), `finance.write` (create/edit/delete)

---

## 5. Multi-Company Isolation & Full Backup Export
- Every new table carries a mandatory `company_id` foreign key and every API route validates that all referenced `customerId`, `vehicleId`, `driverId`, `vehicleOwnerId`, and `lrId` values belong strictly to the active authenticated company tenant.
- All 8 new tables are automatically included in `GET /api/companies/backup/export` for full company-level backup snapshots.
