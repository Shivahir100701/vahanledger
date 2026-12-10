# Transport Operations Upgrade Guide: Trip Settlement, Driver Payouts & e-Way Bill Tracking

This guide covers three operational workflows integrated into VahanLedger ERP:

1. **Trip-Wise Settlement & Profitability** (Live Operations)
2. **Driver Salary, Bhatta & Advance Settlement** (Drivers Master)
3. **e-Way Bill Validity Tracking & Dashboard Alerts** (LR Register & Owner Dashboard)

---

## 1. Trip-Wise Settlement & Profitability

**Where to find it:** `Live Operations → Trip Settlement`

### How It Works
- **Link Diesel & Vehicle Expenses to an LR / Trip:**
  - Optional **Link to LR / Trip** selector is available when creating or editing Diesel Entries and Vehicle Expenses (with `LR #...` badges shown in both registers).
  - You can also link or unlink diesel entries and vehicle expenses directly inside the **Trip Settlement** modal using checkboxes (defaults to the LR's vehicle, with an option to view unlinked entries across all vehicles).
- **Profitability Equation:**
  - `Total Freight Earned (LR)`
  - `− Linked Diesel Cost`
  - `− Linked Vehicle / Trip Expenses` (tolls, border, loading/unloading, etc.)
  - `− Driver Trip Bhatta / Trip Salary`
  - `− Shortage Deduction` (auto-suggests rule-based shortage deduction when applicable)
  - `= Net Trip Profit / Loss` and `Profit Margin %`
- **Status & Office Records:**
  - Save as **Pending** (draft) or **Save & Mark Settled** with settlement date and notes.
  - Click the **Print** icon on any row or inside the settlement workspace to open a formatted **Trip Settlement Summary Sheet** for printing or PDF export.

### Backend Endpoints
- `GET /api/operations/trip-settlements` (`operations.view`) — Lists all LRs with aggregated linked diesel, expenses, bhatta, shortage, net profit, margin %, and KPI totals.
- `GET /api/operations/trip-settlements/:lrId` (`operations.view`) — Returns linked and available unlinked diesel & expense entries plus rule-based shortage suggestion.
- `POST /api/operations/trip-settlements/:lrId/settle` (`operations.write`) — Transactionally updates LR settlement fields and links/unlinks chosen diesel & expense entries with cross-LR conflict protection.

---

## 2. Driver Salary, Bhatta & Advance Settlement

**Where to find it:** `Drivers Master → Driver Settlement & Payout` (Vehicle Salary Rate Master remains preserved in its dedicated sub-tab).

### How It Works
- **Cash Advances & Deductions Ledger:**
  - Click **Record Advance / Deduction** to log cash advances (*kharchi*) or deductions for any driver (`Cash | Bank | UPI | NEFT | Cheque`).
  - Recording a cash advance automatically increments the driver's **Advance Balance** in `Drivers Master`.
  - Toggle **Advances Ledger** to inspect open or recovered entries and delete open entries if needed.
- **Auto-Pull Settlement Calculation:**
  - Click **New Driver Settlement**, choose Driver + Period (`From` → `Upto`), and click **Auto-Pull Trips, Salary, Bhatta & Advances**.
  - Automatically pulls:
    - Completed trips/LRs driven in the period (with optional toggle to include in-transit LRs).
    - Base salary computed from the driver's configured pay basis (`Per Trip`, `Per KM`, `Per Day` via Vehicle Salary Rate Master, or `Fixed Monthly`).
    - Total **Trip Bhatta** from the driver's LRs (editable per trip or in summary).
    - Open cash advances and deductions for recovery.
  - **Payout Formula:** `Gross Payable (Base Salary + Trip Bhatta) − Cash Advances Recovered − Other Deductions = Net Payable to Driver`.
- **Mark as Paid & Atomic Balance Sync:**
  - Unpaid settlements display a **Mark Paid** button to record Payment Date, Mode (`Cash | Bank | UPI | NEFT | Cheque`), and Reference/UTR.
  - Marking a settlement as paid atomically marks included advances as `Recovered` and reduces `drivers.advanceBalance` (with double-pay protection returning HTTP `409`).
  - Deleting a paid settlement safely re-opens its linked advances and restores the driver's `advanceBalance`.
- **Printable Driver Settlement Slip:**
  - Click the **Eye** icon on any settlement row to view or print/save PDF of the full Driver Settlement Slip (trip-wise LR breakdown, vehicle duty days, advances recovered, net payable in words, payment status, and signature blocks).

### Backend Endpoints
- `GET /api/masters/driver-advances` (`masters.view`)
- `POST /api/masters/driver-advances` (`masters.write`)
- `DELETE /api/masters/driver-advances/:id` (`masters.delete`)
- `GET /api/masters/driver-salary-settlements/preview` (`masters.view`)
- `GET/POST/PUT/DELETE /api/masters/driver-salary-settlements` (`masters.view` / `masters.write` / `masters.delete`)
- `POST /api/masters/driver-salary-settlements/:id/mark-paid` (`masters.write`)

---

## 3. e-Way Bill Validity Tracking & Dashboard Alerts

**Where to find it:** `Live Operations → LR & Loading` (Create/Edit LR, LR Details, LR Register) and `Owner Dashboard`.

### How It Works
- **Optional LR Fields:**
  - Every LR supports optional **e-Way Bill Number**, **e-Way Bill Date**, and **e-Way Bill Valid Until (Date & Time)** in both the physical LR entry layout and dynamic form layout. Existing LRs without e-Way Bill data remain unaffected.
- **Color-Coded Validity Badges (In-Transit LRs):**
  - **Green (`EWB Valid`)** — More than 24 hours remaining.
  - **Amber (`EWB Xh left`)** — 24 hours or less remaining.
  - **Red (`EWB Expired`)** — Valid-until timestamp has passed while unloading is still pending.
  - Once unloading is completed, expiry alerts automatically clear.
- **Owner Dashboard Alert Card:**
  - The **e-Way Bill Validity Alerts** widget highlights active in-transit LRs that have expired or are expiring within 24 hours, with one-click **Extend / Update** navigation directly to edit the LR.

---

## Database Schema Summary

- **`lrs` (nullable/defaulted extensions):** `eway_bill_number`, `eway_bill_date`, `eway_bill_valid_until`, `trip_settlement_status` (default `'pending'`), `trip_settled_date`, `trip_driver_bhatta`, `trip_shortage_deduction`, `trip_settlement_notes`, `trip_settled_by`, `trip_settled_at`.
- **`driver_salary_settlements` (backward-compatible extensions):** `salary_type`, `salary_rate`, `total_trips`, `total_km`, `base_salary_amount`, `total_trip_bhatta`, `gross_payable`, `total_advances_deducted`, `total_other_deductions`, `net_payable`, `payment_status`, `payment_date`, `trip_breakdown` (`jsonb`), `advance_breakdown` (`jsonb`).
- **`driver_advances` (new table):** `id`, `company_id`, `driver_id`, `lr_id`, `entry_date`, `entry_type`, `amount`, `payment_mode`, `reference_number`, `remarks`, `settlement_id`, `status`, `created_by`, `created_at`, `updated_at`.
