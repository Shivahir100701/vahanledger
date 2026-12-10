# Vehicle Loan Master & Automated Auto-Debit EMI Accounting Engine Guide

## Overview
VahanLedger ERP Phase 2 introduces full end-to-end **Vehicle Loan Management** and an **Automated Auto-Debit EMI Accounting Engine** backed by PostgreSQL (`vehicle_loans` and `vehicle_loan_emis`) and integrated directly with **Double-Entry Accounting**, **Company Bank Accounts**, **Vehicle-Wise P&L**, **Bank Reconciliation (BRS)**, and the **Owner Dashboard**.

---

## 1. Vehicle Master → "Loan" Tab
Open **Vehicles Master** and click the **Loan (Bank)** quick icon on any vehicle row (or click **Edit → Loan** tab).

### Live Top Summary Bar
Displays real-time aggregates across the vehicle's loans:
- **Total Loan Amount (₹)**
- **Total EMIs Paid** (installment count & cumulative ₹ paid across auto-posted, manually paid, and historical EMIs)
- **Remaining Principal / Balance (₹)**
- **Next EMI Due Date** (plus next EMI amount and overdue indicator if applicable)

### Loan Configuration Fields
Each vehicle supports one or more loans/finances:
- **Financier / Bank Name** (e.g., HDFC Bank, Sundaram Finance, Cholamandalam, Kotak Mahindra)
- **Loan Account / Agreement No.**
- **Total Loan Amount (₹)**, **Annual Interest Rate (%)**, **Loan Tenure (Months)**
- **Monthly EMI Amount (₹)** — auto-calculated using standard reducing-balance amortization, editable if the financier specifies a rounded EMI
- **EMI Start Date** & **Auto-Debit Day of Month (1–31)** (clamps automatically to the last day of shorter months such as February 28/29) — **EMI End Date** auto-computes from Start Date + Tenure
- **Linked Company Bank Account** — chosen directly from ERP Bank/Cash Accounts (`accounts` table)
- **Loan Status** (`Active`, `Closed`, `Foreclosed`)
- **Enable Auto-Debit EMI** toggle (`ON` / `OFF`)
- **Notes** and **Sanction Letter PDF / Image Upload** (stored persistently in PostgreSQL `documents`, with inline preview, download, replace, and delete)

---

## 2. Automatic Monthly EMI Schedule & Historical EMIs
When a loan is created or edited, VahanLedger generates and saves the full month-by-month EMI schedule (`#1` through `#N`) with principal/interest split:
- **Editing an existing loan** updates only unpaid/upcoming installments while preserving every already posted (`auto_posted`, `manually_paid`) or `historical_paid` installment untouched.
- **Historical EMIs (Pre-ERP Payments)**:
  - During loan creation, enter **Past EMIs Already Paid Before ERP** to mark installments `1..K` as **Already Paid (Historical)** without debiting the company bank account.
  - On any existing loan, mark individual past rows or use **Mark All Past as Historical** at any time.

### Installment Statuses
| Status | Meaning |
| --- | --- |
| `Upcoming` | Future due date, not yet paid |
| `Due Today` | Scheduled for today, pending posting |
| `Overdue` | Past due date, not yet posted (e.g., Auto-Debit paused or manually reversed) |
| `Auto-Posted` | Automatically posted by the Auto-Debit EMI Engine |
| `Manually Paid` | Posted via the **Post EMI Now** button |
| `Already Paid (Historical)` | Pre-ERP installment recorded for balance tracking (no bank debit) |

---

## 3. Automated Auto-Debit EMI Accounting Engine

### When It Runs
1. **Server Startup & Periodic Background Schedule**: Runs shortly after server start and every 30 minutes across all active companies.
2. **Safe Catch-Up on Login & Page Load**: Automatically runs on `/api/me`, Dashboard load (`/api/dashboard` & `/api/vehicle-loans/dashboard-summary`), and when opening any Vehicle Loan tab. If the system was closed on the EMI due date, the engine catches up and posts the EMI accurately using its original `due_date`.
3. **Manual Trigger**: Owners/Accountants can also click **Run Auto-Debit Check** inside the Loan tab.

### What Happens When an EMI Posts
For every `Active` loan with `auto_debit_enabled = true`, any installment with `due_date <= today`, `status = 'upcoming'`, `voucher_id IS NULL`, and `auto_debit_suppressed = false` atomically executes inside a single PostgreSQL transaction:
1. **Ensures Ledger Exists**: Finds or creates system ledger **`5008 — Vehicle Loan / EMI Expense`** (`Expense / DirectExpense`).
2. **Creates Balanced Payment Voucher**:
   - Voucher Date = **EMI Due Date** (or custom payment date for manual posting)
   - Narration = `Auto-Debit EMI #<N> - <Vehicle No.> - <Financier Name> Loan`
   - **Dr** `5008 - Vehicle Loan / EMI Expense` = `EMI Amount`
   - **Cr** `<Linked Company Bank Account>` = `EMI Amount`
   - Immediately deducts the linked bank account's book balance across **Bank Ledger**, **Daybook**, **Trial Balance**, **Balance Sheet**, and **Bank Reconciliation (BRS)**.
3. **Tags Vehicle Expense for P&L**:
   - Creates a linked `vehicle_expenses` entry (`category = 'Vehicle Loan EMI'`, `vehicle_id = <Vehicle>`, `amount = <EMI Amount>`, `voucher_id = <Voucher>`).
   - Automatically appears in **Vehicle-Wise Profitability Comparison (P&L)** and **Vehicle Cost Reports**.
4. **Updates Schedule & Audit Log**:
   - Marks the installment `auto_posted` (or `manually_paid`), links `voucher_id` / `voucher_number` / `vehicle_expense_id`, and writes an Audit Log entry.
   - Auto-closes the loan (`status = 'closed'`) once all installments are settled.

### Duplicate Posting Protection
An installment can **never** be posted twice:
- **Database Unique Constraint**: `veh_loan_emis_loan_inst_uidx (company_id, loan_id, installment_number)`.
- **Row-Level Lock**: `SELECT ... FROM vehicle_loan_emis WHERE id = $1 FOR UPDATE` inside a database transaction re-verifies `voucher_id IS NULL` and status before inserting any voucher.
- **In-Memory Company Mutex**: Concurrent logins, background sweeps, and manual clicks for the same company serialize safely.

### Manual Controls & Safe Reversal
- **Post EMI Now**: Immediately posts a specific upcoming/overdue installment (optional custom payment date & remarks).
- **Pause / Resume Auto-Debit**: Toggles `auto_debit_enabled` without deleting the schedule.
- **Close / Reopen Loan**: Marks a loan `closed` or `foreclosed` (automatically turns off Auto-Debit).
- **Reverse / Undo**:
  - Blocked automatically if the Payment Voucher has already been reconciled in **Bank Reconciliation (BRS)**.
  - Atomically deletes the Payment Voucher (and its ledger lines) + linked `vehicle_expenses` record, restores the bank account balance, resets the installment back to unpaid, and sets `auto_debit_suppressed = true` so the background scheduler will not immediately re-post the reversed EMI unless the user explicitly clicks **Post EMI Now**.

---

## 4. Owner Dashboard & Vehicle-Wise P&L Integration
- **Upcoming & Due Vehicle EMIs Card (Owner Dashboard)**:
  - **This Month EMI Outflow**: Scheduled total, Paid amount, Remaining amount, and live completion bar.
  - **Bank Balance Needed (Next 7 Days)**: Compares upcoming 7-day + overdue EMI commitments per linked bank account against each bank account's live ERP book balance, highlighting any potential shortfall.
  - **Upcoming / Overdue List**: Displays Vehicle No., Financier, Linked Bank Account, Due Date, EMI Amount, and a one-click **Open Loan** button jumping straight into that vehicle's **Loan** tab.
- **Vehicle-Wise Profitability (P&L)**:
  - Dedicated **Loan EMI** column separates `'Vehicle Loan EMI'` from Fuel, Driver Salary, and Other Vehicle Expenses with zero double-counting.
- **Voucher Deep-Link**:
  - Clicking any posted voucher link (`EMI-...`) in a vehicle's EMI Schedule opens **Accounting → Daybook** directly to that voucher's balanced ledger entry modal.

---

## 5. Database & API Reference
- **Tables**: `vehicle_loans`, `vehicle_loan_emis` (with FKs to `companies`, `vehicles`, `accounts`, `documents`, `vouchers`, `vehicle_expenses`).
- **Key Endpoints** (`/api/vehicle-loans/*`, all tenant-isolated & RBAC-protected):
  - `GET /api/vehicle-loans/dashboard-summary`
  - `GET /api/vehicle-loans/vehicles/:vehicleId`
  - `POST /api/vehicle-loans/vehicles/:vehicleId`
  - `PUT /api/vehicle-loans/:loanId`
  - `DELETE /api/vehicle-loans/:loanId`
  - `PATCH /api/vehicle-loans/:loanId/control` (pause/resume auto-debit, close/foreclose/reopen)
  - `POST /api/vehicle-loans/:loanId/mark-historical`
  - `POST /api/vehicle-loans/emis/:emiId/post`
  - `POST /api/vehicle-loans/emis/:emiId/reverse`
  - `POST /api/vehicle-loans/sync-auto-debit`
  - `POST /api/vehicle-loans/:loanId/sanction-letter`
  - `GET /api/vehicle-loans/files/:docId`
  - `DELETE /api/vehicle-loans/:loanId/sanction-letter`
