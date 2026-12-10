# MASTER IMPLEMENTATION PROMPT — VAHANLEDGER PRODUCTION TRANSPORT & ACCOUNTING ERP

## CRITICAL OPERATING RULES (READ FIRST)
1. **DO NOT BUILD A PROTOTYPE OR DEMO.** Deliver a **100% fully functional, production-ready Transport Management and Accounting ERP** ready for daily use by a running transport company in Gandhidham, Gujarat. Every screen, button, calculation, OCR flow, Excel import/export, approval gate, report, and double-entry accounting posting must work end-to-end with real PostgreSQL persistence, database migrations, server-side validations, database transactions with rollback on errors, and audit history. Never use dummy data, placeholder screens, or fake success alerts.
2. **INSPECT EXISTING CODE FIRST — UPGRADE, DO NOT REBUILD.** Inspect my existing VahanLedger codebase, database schema, backend routes, frontend components, and `ERP_MASTER_DOCUMENTATION/` files first. Preserve all working functionality, existing records, multi-tenant architecture, Firebase authentication, Form Configuration engine, Purchase Bills auto-journal, and AI OCR foundation. Apply clean database migrations without destroying existing data.
3. **BEST-IN-CLASS OFFICE UI/UX.** Deliver a clean, modern, uncluttered, visually structured UI that is responsive on desktop and mobile and optimized for fast transport office operations (keyboard-first entry, crisp tables, clear status badges, instant search, live formula explanations, proper loading indicators, and honest error handling).
4. **CONFIGURABLE BUSINESS RULES — NO HARDCODED ASSUMPTIONS.** Never invent station advance amounts, freight rates, shortage rates, or static product percentages (all product mix figures must come dynamically from real LR data). Keep configurable defaults for Freight GST (`18%`), Non-GST Transport Billing, Market Vehicle Bhada Challan TDS (`2%`), Driver Delay Allowance / Bhatha (`₹400/day`), Billing Cycles (`10`, `20`, `30`), and Direct vs. Indirect Expense categories.
5. **UPDATE DOCUMENTATION AFTER VERIFICATION.** After implementing and passing all 7 end-to-end test scenarios, update the relevant files in `ERP_MASTER_DOCUMENTATION/` and record the release in `CHANGELOG.md`.

---

## STEP 1: FIX EXISTING VERIFIED BUGS & CONTROLS IN VAHANLEDGER
Before adding new modules, inspect and fix these issues in the existing project:
1. **LR Auto-Numbering:** Fix LR creation so auto-generated LR numbers increment properly while still supporting manual unique LR numbers with strict duplicate blocking.
2. **Vehicle Status Lifecycle:** Expand own-vehicle statuses to reflect actual transport stages: `available`, `at_kandla`, `loaded`, `in_transit`, `at_destination`, `returning`, `under_maintenance`, `inactive`. Automatically update status during planning, loading, unloading, and maintenance so vehicles are never left stuck as `running` after unloading.
3. **Role-Based Workspaces & Security:** Filter sidebar menus and actions according to each user's actual RBAC permissions across roles (Owner, Port Employee, Office Employee, Workshop Operator, Accounts Employee, Maintenance Staff). Add proper permission protection to the OCR mapping learning endpoint.
4. **Real Backend Workflow Enforcement:** Make workflow approval rules and validation gates actually enforce on the backend (not informational UI toggles).
5. **Deep-Linking & Full Exports:** Ensure global search and drill-down links open the exact target record across all modules. Remove any silent 200-voucher limit from TallyPrime XML export so the full selected period exports accurately.
6. **Dynamic GST State Split:** Compute Output GST as CGST + SGST (intrastate) or IGST (interstate) automatically by comparing Company GSTIN state code vs. Party GSTIN state code, and respect Non-GST party settings.
7. **Single Reconciled Ledger:** Connect all operational financial modules to the double-entry General Ledger so Owner Dashboards and Accounting Financial Statements match to the rupee.

---

## STEP 2: UNIVERSAL HIGH-SPEED DATA ENTRY & UI STANDARDS
Apply across every form, dropdown, and filter in the ERP:
1. **Direct-Type Dropdowns:** Clicking or tabbing into any dropdown allows immediate typing and live filtering without pressing Enter first.
2. **Natural Tab Navigation:** Pressing `Tab` selects/commits and moves smoothly to the next input field without extra clicks or Enter presses.
3. **2-Character Filter Suggestions:** Every search and filter field displays live suggestions as soon as the user types 2 characters.
4. **Visible Formula Breakdowns:** Show clear calculation breakdowns on screen whenever freight, shortage, driver advance, bhatha, salary allocation, GST, TDS, or driver settlement closing balance is computed.
5. **Strict Feedback:** Show accurate loading states, validation messages, and confirmation prompts. Never display a success message unless the database transaction actually succeeded.

---

## STEP 3: COMPLETE INTEGRATED BUSINESS MODULES (ANCHORED ON UNIQUE LR NUMBER)

### Module 1: Core Masters & Configurable Rule Masters
Enhance existing Masters (preventing duplicates across all masters) and add these dedicated rule masters:
1. **Party / Customer Master:**
   - Support **Regular Freight Parties** (e.g., Indian Synthetic — Panipat, Bhanshali — Satnoor, Bhanshali — Abu Road) AND **Other Transport Companies** (for Non-GST transport billing and/or market vehicle hiring).
   - Add **GST Applicability setting** per party (and in Form Configuration): `Taxable GST (Default 18%)`, `Non-GST / Exempt (Other Transport Billing)`, or custom configured tax rule.
   - Add **GSTIN-Based Party Creation:** Enter a 15-character GSTIN to retrieve Legal Name, Trade Name, Status, Address, State, and State Code via a configurable authorized GST lookup provider (or compliant user-assisted verification without bypassing CAPTCHA/security controls). Always display an editable preview for operator confirmation before saving.
2. **Freight Rate Master (Dedicated Master):**
   - Configure rates by **Party + Route/Destination + Product** with **Effective Date ranges** (so future rate revisions never alter historical LRs or invoices).
   - Support all party-specific billing bases:
     - **Loading Weight (per MT)**
     - **Unloading Weight (per MT)**
     - **Fixed Amount (per trip)**
     - **Lower of Loading / Unloading Weight**
   - Include configured **Detention Rates** and agreed additional charges.
3. **Shortage Policy Master (Dedicated Master):**
   - Configure shortage rules by **Party + Product** (with Effective Dates) because every party and product has completely different terms:
     - Permitted/Allowed Shortage (fixed quantity in kg/MT or percentage)
     - Deduction Applicability & Condition
     - **Shortage Deduction Rate** (per MT / per kg / material value rate)
     - Calculation Method, Approval Rules, and Agreement Remarks
4. **Station-Wise Driver Advance Master:**
   - Maintain destination/route-wise cash advance rules (destination, route, expected journey days, advance amount/rate, special adjustments). Leave initial rates blank for our office to populate—never invent default amounts.
5. **Route Benchmark Days Master (For Monthly Salary Allocation):**
   - Maintain standard trip benchmark days per destination/route (example: **Panipat = 6 days**), used to allocate fixed monthly vehicle driver salary accurately to each LR.
6. **Vehicle Salary Rate Master:**
   - Maintain fixed monthly driver salary rates by **Vehicle Type / Vehicle** (with effective dates, e.g., ₹25,000/month) for accurate driver settlement and monthly vehicle costing.
7. **Vehicle & Driver Master:**
   - Clearly categorize vehicles as **Own Fleet** vs. **Market / Hired Vehicle** (linking hired vehicles to their Transport Vendor).
   - Always include **Driver's Father Name (S/o)** with Driver Name.
   - Track Vehicle Compliance Documents (RC, Insurance, PUC, Permit, Fitness, Tax, Calibration, Hazmat) with expiry alerts and Driver-Vehicle Assignment History.
   - Provide one-click **Excel Export (.xlsx) of Vehicle-Driver details including Assignment Date**.
8. **Chart of Accounts & Company Business Rules:**
   - Tag every expense account as **Direct Operating** or **Indirect Overhead** (configurable).
   - Central settings for default Freight GST (`18%`), Market Vehicle Bhada Challan TDS (`2%`), Delay Allowance / Bhatha (`₹400/day`), Billing Cycle Dates (`10`, `20`, `30`), and Remaining Vehicle Salary Adjustment Mode (`Keep on Vehicle Monthly P&L` / `Adjust by Average` / `Adjust by LR Receive Date`).

---

### Module 2: Party Order Management & Vehicle Planning Board
- **Party Orders:** Record Party, Order Date, Order Number, Loading Location (e.g., Kandla Port), Destination, Product, Ordered Quantity (MT), Delivery Deadline, Freight Rate & Rate Type, Remarks, and Attached Documents.
- **Automatic Tonnage Rollups:** Automatically track `Ordered MT`, `Planned Vehicle MT`, `Actual Loaded MT`, `Delivered MT`, `Pending MT`, and `Order Status` (e.g., 200 MT order with five 40 MT loaded trucks automatically updates completion).
- **Manual Dispatch Planning Board With Recommendations:** Let the owner manually assign **Own Fleet vehicles** OR **Hired Market Vehicles** to pending orders while displaying helpful recommendations based on vehicle availability, returning status, location/GPS, capacity, driver availability, and maintenance status.
- **Conflict Prevention:** Prevent assigning the same vehicle or driver to overlapping active trips without an explicit authorized override and logged reason.

---

### Module 3: Loading Register (LR / Bilty), Intelligent OCR & LR 360° Detail Page
- **Remove GST Rate from Loading Register:** Do not show or calculate GST inside the Loading Register (GST belongs strictly on Freight Billing).
- **Complete Loading Register Fields:** Unique LR Number, LR Date, Linked Order & Plan, Ownership Type (`Own Vehicle` vs. `Market / Hired Vehicle`), Vehicle, Market Transport Vendor (if hired), Driver, Consignor, Consignee, Billing Customer / Freight Party, Product, Loading Location, Unloading Location, Loading Weight, Relevant Freight Rate, Vessel Number, FO Number, Tank Number, BE Number, Additional Document Details, Loading Status, Attached Photos/Documents, and Remarks.
- **Context-Aware Loading Register OCR:** Upload a loading-register photo/document to extract fields by printed title, label, position, and surrounding context (LR #, Date, Vehicle, Consignor, Consignee, Product, Vessel, FO, Tank, BE, Weight). Match parties, vehicles, and products against Masters using intelligent approximate matching (e.g., matching "Krishmuh Life Science P. Ltd." to the official Party Master name). If a match is uncertain, highlight it and ask the operator to select—**never silently save an unreliable match**. Show a complete editable preview requiring operator approval before saving. Upon approval, auto-populate the Consignor as the default Billing Customer per configured rule.
- **Unified LR 360° Detail Page:** Clicking any LR opens one complete workspace showing: Order info, Own vs. Market Vehicle details, Driver, Loading & Unloading weights, Shortage calculation & 100% driver recovery status, All Documents (previewable), Allocated Diesel (Workshop + BPCL), Allocated FASTag Tolls, Trip Advance, Driver On-Road Bills & Bhatha, Allocated Driver Salary (or Market Vehicle Bhada Challan), Maintenance/Other Direct Expenses, Freight Invoice & Courier Tracking, Payment Collection Status, Accounting Vouchers, and Live LR Profit & Loss.

---

### Module 4: Gandhidham Office Driver Trip Advance, On-Road Bills & Bhatha (TRIP EXPENSE RULES)
Follow these exact accounting rules for Own Fleet trips:
1. **Trip Advance (Cash at Gandhidham):**
   - Office verifies the LR, reviews pending trip items, calculates the trip advance from the **Station-Wise Advance Master** (showing the calculation before payout), and records Driver, Vehicle, LR #, Date, Destination, Amount, Payment Mode, Cash/Bank Account, Paid By, Approved By, Remarks, and Printable Voucher #.
   - **CRITICAL ACCOUNTING RULE:** Trip advance (covering normal food and routine journey expenses) **always goes directly against Trip Expense (LR Expense)**—it is **NOT** deducted from the driver's fixed salary account. Do not book normal food/journey expenses again separately unless an explicitly approved extra bill exists.
2. **Driver On-Road Bills (Reimbursements — Tyre, Puncture, Servicing, Washing, Approved Route Repairs):**
   - Record bills submitted by the driver during the trip or when reporting for the next trip.
   - Preserve three separate dates: **Original Bill Date**, **Allocated LR**, and **Reimbursement Payment Date**.
   - **CRITICAL ACCOUNTING RULE:** On-road bills always go directly against **Trip Expense (LR Expense)** and are reimbursed to the driver—they are **NOT** deducted from or mixed into the driver's fixed salary settlement calculation.
3. **Delay Allowance (Bhatha — Default ₹400/day, Configurable):**
   - Record LR #, Driver, Eligible Delay Days, Configured Daily Rate (`₹400/day`), Total Allowance, Delay Reason, Approval, and Payment/Pending status.
   - **CRITICAL ACCOUNTING RULE:** Bhatha always goes directly against **Trip Expense (LR Expense)** and is paid to the driver (usually on the next trip)—it is **NOT** deducted from driver salary.

---

### Module 5: Workshop Diesel, BPCL Fleet Card & Cross-Cycle LR Fuel Allocation (MANDATORY RULE)
Model the exact fuel cycle with zero confusion between operational dates and accounting LR allocation:
- **Track 4 Distinct Fields on Every Fuel Record:**
  1. Actual Transaction Date & Time
  2. Actual Vehicle
  3. Active Operational Trip (if any)
  4. **Accounting Assigned LR (`assignedLrId`)**
- **Workshop Full-Tank Fuel Entry (Mobile-Friendly + Photo/OCR):** Fast mobile screen for workshop staff to enter Fuel Voucher #, Date & Time, Vehicle, Current LR, Litres, Rate, Amount, Pump/Workshop Name, Payment Mode, Paid By, Operator, Odometer, Fuel Meter Reading, Receipt Photo (with OCR assist), and Remarks. Requires office validation before posting to accounts.
- **BPCL Fleet Card Fuel Module:** Support Manual Entry, Excel Import, and an API-ready connector configuration (when authorized API credentials are provided). Capture Vehicle, Date, Litres, Rate, Amount, Pump/Dealer, Card/Payment Reference, Odometer, Assigned LR, and Import Source. Prevent duplicate imports and route unmatched entries to a Fuel Exception Queue.
- **MANDATORY CROSS-CYCLE FUEL ALLOCATION RULE (EXACT TEST CASE):**
  - Example: Vehicle loads on `01-12-2026` from Kandla to Panipat under `LR 01-12`.
  - The full-tank diesel filled at our workshop **before** departing on `LR 01-12` belongs to the **previous LR** (NOT `01-12`).
  - Outbound BPCL diesel (`330 L`) + Return BPCL diesel (`100 L`) + Next workshop full tank after next loading (`300 L`) = **`730 Litres` allocated to `LR 01-12`**.
  - Auto-suggest the correct LR based on the vehicle's trip sequence with a visible explanation, require operator review/approval before locking, enforce a hard constraint so no fuel transaction can ever be allocated to multiple LRs, and maintain full audit history.

---

### Module 6: HDFC Corporate Wallet FASTag & Toll Management
- Support **Excel Import** (primary) and a configurable **Authorized HDFC Corporate API Connector** (activates only when authorized credentials exist).
- Record Corporate Wallet Reference, Transaction ID, Date & Time, Vehicle Registration #, FASTag ID, Toll Plaza, Location, Deducted Amount, Status, Assigned LR, Import Date, and Import Source.
- **Strict Duplicate Prevention:** Block duplicate provider Transaction IDs automatically and log rejected duplicates.
- **Trip-Cycle LR Allocation & Exception Queue:** Allocate tolls using the vehicle's actual trip cycle (not whichever LR happens to be active on the import date). Route unmatched/ambiguous tolls to an Exception Queue showing Suggested LR, Reason, Vehicle Trip Timeline, Manual LR Selector, and Audited Override History.
- **FASTag Reconciliation Report:** Total tolls, Vehicle-wise tolls, LR-wise tolls, Unmatched transactions, Rejected duplicates, and Import mismatches.

---

### Module 7: Unloading, Party/Product Shortage Policies, 100% Driver Recovery & Controlled Post-Billing Corrections
- **Direct Unloading Entry:** Allow direct entry of **Unloading Net Weight** (or Gross/Tare), Unloading Date, Unloading Location, Weighbridge Slip attachment, and Remarks.
- **Automatic Shortage Evaluation (Party + Product Policy):** Automatically compute `Actual Shortage`, fetch the active **Shortage Policy Master** rule for that Party + Product, and display `Allowed Shortage`, `Chargeable Shortage`, `Shortage Rate`, and `Total Shortage Deduction Amount`.
- **MANDATORY 100% DRIVER SHORTAGE RECOVERY CONTROL:**
  - Whenever a party deducts chargeable shortage on an own-fleet LR, **100% of that deduction must automatically create a linked Driver Shortage Deduction** against that LR's driver for their settlement statement.
  - Provide a **Shortage Recovery Verification Control / Alert** that flags any LR where a party shortage deduction exists without a matching 100% driver (or market vendor) shortage recovery entry—guaranteeing zero unrecovered shortage leakage.
- **Controlled Post-Billing Unloading Weight Revision:** Allow authorized correction of unloading weight even after an invoice is generated, **without silently overwriting the posted invoice**. Automatically calculate the freight, shortage, driver recovery, and GST impact and generate a traceable **Credit Note / Debit Note** with full audit log (user, timestamp, old value, new value, reason, approver).

---

### Module 8: Driver Salary Settlement & Monthly Vehicle Salary Allocation
Implement the exact Driver Settlement and Salary Allocation rules:
1. **Driver Settlement Statement (Every ~2–3 Months, Calculated Monthly Against Vehicle):**
   - **Hard Validation Gate:** Block salary/settlement generation if any LR completed by the driver in the settlement period is missing its unloading weight or fails validation.
   - **Exact Statement Structure:**
     - **Opening Balance (`Opn.`)**
     - **Credits:** Total Fixed Salary based on **Vehicle Type Salary Rate Master × Exact Days Worked** (e.g., 3 months × ₹25,000/month = `₹75,000 Credit`) + Other Approved Salary Credits (if any).
     - **Debits:**
       - **100% Chargeable Shortage Deductions** (calculated per Party + Product + Shortage Rate across the driver's trips, e.g., 2 shortage trips = `₹20,000 Debit`)
       - **Penalties & Challans** (e.g., `₹5,000 Debit`)
       - Other Explicit Salary Debits / Personal Salary Loans (strictly separate from Trip Advance, Bhatha, and On-Road Bills, which are trip expenses and NEVER deducted here)
       - Salary Payments Made
     - **Net Payable / Closing Balance:** Example: `₹75,000 − ₹20,000 − ₹5,000 = ₹50,000 Net Payable`.
   - Every deduction and credit line must trace to its exact LR #, Vehicle #, and Voucher #. Include Approval Workflow, Printable Settlement Voucher, and strict protection against silently clearing prior balances.
2. **Monthly Fixed Salary Allocation to LRs & Vehicles:**
   - For every own-fleet LR, automatically allocate driver salary using the **Route Benchmark Days Master**:
     `LR Allocated Salary = (Vehicle Monthly Driver Salary ÷ 30) × Route Benchmark Days`
     *(Example: ₹25,000 ÷ 30 × 6 days for Panipat = ₹5,000 allocated to that LR).*
   - **Remaining Monthly Salary Days:** Any remaining days in the month not absorbed by trip benchmarks are charged directly to the **Vehicle's Monthly P&L** (with a configurable setting to adjust/absorb remaining vehicle salary via average or LR receive date so total monthly vehicle salary reconciles 100% with zero over- or under-allocation).

---

### Module 9: Hired / Market Vehicle Operations & Freight Bhada Challan (2% TDS)
Build complete support for hiring outside transport vehicles to fulfill customer orders:
- When a customer order is fulfilled using a **Market / Hired Vehicle** from another transport company:
  - Link the LR to both the **Billing Customer** (who pays us freight) and the **Market Transport Vendor** (whose truck carried the cargo).
  - Exclude market vehicles from company fixed driver salary, workshop diesel/maintenance cycles unless explicitly billed/deducted back.
- **Freight Bhada Challan (Market Truck Hire Settlement):**
  - Generate a formal, printable **Freight Bhada Challan** for the outside transport vendor linked to the LR containing:
    - Challan #, Date, Linked LR #, Vehicle #, Market Transport Vendor (with PAN/GST details), Route, Product, Loading & Unloading Weight
    - Agreed Hire Freight (per MT or Fixed)
    - Loading/Unloading/Detention additions (if any)
    - Hire Advance paid to market truck/vendor
    - **100% Shortage Deduction** (if party deducted shortage on that market truck's LR)
    - **Automatic 2% TDS Deduction** (configurable rate, default `2%` on gross hire freight, with option to apply exemption/0% only with documented transporter declaration/approval)
    - **Net Balance Payable to Market Transport Vendor**
  - Auto-post balanced double-entry accounting:
    - `Dr Market Vehicle Hire Freight Expense (tagged to LR)`
    - `Cr Market Transport Vendor Payable`
    - `Cr TDS Payable — 2% Freight Hire` (for the 2% TDS deducted)
  - Track Vendor Payable Ledger, Balance Payments, TDS Payable Summary, and exact **LR Profit & Loss** (`Customer Freight Income − Market Vehicle Hire Cost − Other Direct LR Costs`).

---

### Module 10: Freight Billing (10th / 20th / 30th), Non-GST Transport Bills, Courier Tracking & Payment Reconciliation
Replace the existing client-side invoice preview with a full persisted Billing & Accounts Receivable system:
- **Freight Billing Wizard (10th, 20th, 30th Cycles):**
  - Filter eligible unbilled LRs by Billing Cycle, LR Date Range, and Party.
  - Automatically fetch each LR's **Freight Rate Master** basis (`Loading Weight`, `Unloading Weight`, or `Fixed Amount`), historical effective rate, **Shortage Policy** deductions, and **Detention Bills**.
  - **Configurable GST & Non-GST Billing:** Apply configured **18% GST** (auto-splitting CGST+SGST vs. IGST by state) for taxable parties, and generate clean **Non-GST Freight Invoices** automatically when billing other transport parties configured as Non-GST in Party Master or Form Configuration.
  - Lock billed LRs against duplicate invoicing; handle post-bill adjustments strictly via linked **Credit Notes / Debit Notes**.
- **Invoice PDF, Scanned LR Bundle & Hard-Copy Courier Tracking:** Generate print/PDF invoices with linked scanned LR copies attached, and track Courier Dispatch Date, Courier Company, Tracking/AWB Number, and Delivery Status.
- **Party Receivables & Payment Advisory Upload:**
  - Support partial payments, multiple receipts per invoice, and one receipt across multiple invoices (30–45 day terms), recording Bank Reference, TDS, and Deductions.
  - Allow uploading **Payment Advisory PDFs or Excel files** to auto-extract and suggest invoice matches, flagging mismatches, short payments, duplicates, and unallocated amounts.
  - **Never auto-close an invoice when received amount + TDS does not match its outstanding balance.** Log complete dispute/reconciliation resolution history. Provide Party Outstanding & Ageing Reports.

---

### Module 11: Supporting Integrated Modules & Accounting Controls
1. **Purchase Management (Enhanced):** Keep existing multi-line Purchase Bills & auto-journal; add **Purchase Returns**, optional Vehicle/LR allocation, and Vendor Outstanding/Ageing reports.
2. **Vehicle Maintenance & Workshop:** Build Maintenance Job Cards, Service History, Tyre Management & Replacement History, Battery History, Urea Expenses, Spare Parts, Workshop Labour, Preventive Maintenance Alerts, Vehicle Downtime, and Maintenance Cost by Vehicle & LR.
3. **Office Employee Salary:** Separate Employee Master, Attendance (where needed), Monthly Payroll, Advances, Deductions, Vouchers, and Reports—completely separated from Driver Salary.
4. **Company Indirect Expenses:** Record Rent, Electricity, Telephone, Office Supplies, Staff Expenses, Bank Charges, Professional Fees, and Overheads into Indirect COA accounts, with optional management-only allocation to vehicles/periods without altering posted vouchers.
5. **Double-Entry Controls & Audit:** Enforce balanced vouchers (`Debit = Credit`), unique voucher numbers, full source traceability (`Transaction Date`, `Posting Date`, `Original LR`, `Assigned LR`, `Party`, `Vehicle`, `Driver/Vendor`, `Category`, `Account`, `Created By`, `Approved By`, `Posting Status`), no silent edits of posted financial entries, **Period Closing & Authorized Reopening**, full Audit History (`User`, `Timestamp`, `Old Value`, `New Value`, `Reason`, `Approver`), Backup/Restore, and Exception Queues.

---

### Module 12: Management Dashboards, All 16 Profitability Reports & Resilient Integrations
- **Owner Operational & Financial Dashboards (100% Live Database Figures, Click-to-Drill-Down):**
  - *Operational:* Total Vehicles, Available, At Kandla, In Transit, At Destination, Returning, Under Maintenance, Delayed, Active Market Vehicles, Orders Received, Pending Order MT, Loaded MT, Delivered MT, Pending Delivery MT, LRs Today, Trips in Progress.
  - *Financial:* Freight Revenue Earned vs. Invoiced vs. Collected, Party Outstanding, Overdue Invoices, Unbilled LRs, Diesel Expense, FASTag Expense, Vehicle Maintenance, Market Vehicle Hire Cost & Payable, TDS Payable (2%), Trip Advance Expense, Driver Salary Settlement Outstanding, Monthly Direct Expenses, Monthly Indirect Expenses, Company P&L.
  - *Operational Alerts Strip:* Unassigned pending orders, overdue trips, missing unloading weights, missing LR docs, unbilled LRs, unallocated fuel/FASTag, **unrecovered party shortage deductions**, pending driver settlements, due/overdue invoices, payment mismatches, and expiring vehicle compliance/maintenance items.
- **All 16 Required Reports (Filterable by Date, Party, Vehicle, Driver, LR, Destination, Product, Own vs. Market Fleet; Exportable to Excel/PDF; 4-Level Drill-Down `Company P&L → Vehicle → LR 360° → Voucher & Document`):**
  1. Individual LR Profit & Loss
  2. Vehicle-wise Monthly P&L (showing LR-allocated salary + remaining unallocated vehicle salary)
  3. Driver-wise Expense & Settlement Report
  4. Party-wise Profitability Report
  5. Product-wise Profitability Report
  6. Destination-wise Profitability Report
  7. Monthly Company P&L
  8. Direct Expense Report
  9. Indirect Expense Report
  10. Fuel Cost per LR
  11. Toll Cost per LR
  12. Diesel Litres per Kilometre
  13. Fuel Cost per MT
  14. Freight Earnings per MT
  15. Vehicle-wise Earnings & Operating Cost
  16. Unbilled & Unsettled LR Report
  *(Plus: FASTag Reconciliation, BPCL Reconciliation, Market Vehicle Bhada Challan & 2% TDS Register, Party/Vendor Ageing, and Vehicle-Driver Assignment Excel Export).*
- **Integrations Settings Hub (Honest & Resilient):** Modular adapters for **Integle GPS** (live location, last ping, stoppage, idle time, route deviation, actual distance), **HDFC Corporate FASTag API**, **BPCL Fleet Card API**, and **Authorized GSTIN Lookup**. Never invent live API responses without valid credentials; the ERP must run seamlessly on manual entry/Excel import if any external integration is unconfigured or offline.

---

## STEP 4: MANDATORY END-TO-END ACCEPTANCE TESTING (VERIFY ALL 7 SCENARIOS)
Verify all 7 business scenarios end-to-end against real database records before completing:

- **Scenario A (Complete Kandla → Panipat Own-Fleet Trip, 730L Fuel Cycle & 6-Day Salary Benchmark):**
  1. Create a 200 MT order for *Indian Synthetic, Panipat* and assign vehicles on the Planning Board.
  2. Create `LR 01-12` at Kandla (no GST field on LR; OCR preview + consignor auto-billing rule).
  3. Record Gandhidham cash trip advance (`Trip Expense` against `LR 01-12`, NOT deducted from driver salary).
  4. Record initial workshop full-tank diesel → verify it allocates to the **previous LR**, NOT `01-12`.
  5. Record outbound BPCL diesel (`330 L`), import HDFC FASTag tolls, enter unloading net weight, calculate Party+Product shortage, and verify **100% shortage recovery** links automatically to the driver.
  6. Record return BPCL diesel (`100 L`), create next loading cycle, record next workshop full tank (`300 L`) → verify **`330 + 100 + 300 = 730 L`** allocates to `LR 01-12` with actual dates preserved and single-LR lock enforced.
  7. Record driver on-road tyre bill and delay bhatha (`₹400/day`) → verify both hit `LR 01-12` Trip Expense (NOT deducted from driver salary).
  8. Verify `LR 01-12` receives `(Vehicle Monthly Salary ÷ 30) × 6 days` Panipat benchmark salary, and remaining monthly days appear on the Vehicle's Monthly P&L.
  9. Generate Freight Invoice (10th/20th/30th cycle, 18% GST, scanned LR attached, courier tracked), upload payment advisory, reconcile any mismatch, and verify **LR P&L**, **Vehicle Monthly P&L**, and **Company P&L** reconcile exactly.
- **Scenario B (Exact Driver Salary Settlement Verification):**
  - Test a driver on a ₹25,000/month vehicle who works 3 months (`₹75,000 Credit`), incurs chargeable shortage across 2 trips totaling `₹20,000 Debit` (100% matched from party shortage deductions), plus `₹5,000` penalty (`₹5,000 Debit`), while also having trip advances, on-road tyre bills, and ₹400/day bhatha paid against his LRs.
  - Verify salary blocks if any unloading weight is missing; once entered, verify **Trip Advance, On-Road Bills, and Bhatha are NOT deducted from salary**, and the settlement produces the exact **`₹50,000` Net Payable** (`₹75,000 − ₹20,000 − ₹5,000`).
- **Scenario C (HDFC FASTag Excel Import & Reconciliation):** Multi-vehicle Excel upload verifying valid imports, duplicate Transaction ID rejection, missing vehicle exception queue, trip-cycle LR suggestions, audited manual overrides, and reconciliation totals.
- **Scenario D (Multi-LR Freight Billing & Non-GST Transport Bill):** Test generating (1) a multi-LR taxable 18% GST invoice mixing Loading Weight, Unloading Weight, Fixed Amount, Shortage, and Detention across CGST+SGST / IGST parties, AND (2) a **Non-GST Freight Bill** to another transport company configured as Non-GST. Verify duplicate billing block.
- **Scenario E (Post-Billing Unloading Weight Correction):** Revise an unloading weight after invoicing; verify the posted invoice is NOT silently modified, a traceable Credit/Debit Note is generated, and the 100% driver shortage recovery updates cleanly with audit trail.
- **Scenario F (Duplicate & Accuracy Controls):** Attempt duplicate LR #, double vehicle assignment, duplicate fuel voucher, duplicate FASTag import, double LR billing, and duplicate payment allocation; confirm all are blocked or routed to exception reports.
- **Scenario G (Market / Hired Vehicle Trip & Freight Bhada Challan with 2% TDS):**
  - Assign a hired market vehicle from another transport company to a customer order, create the LR, record unloading & shortage, generate the **Freight Bhada Challan** with automatic **2% TDS** deduction and 100% shortage recovery from the market vendor, generate the customer freight invoice, and verify: Vendor Payable Balance, 2% TDS Payable entry, and exact **LR Profit & Loss** (`Customer Freight − Market Hire Freight`).

---

## STEP 5: UPDATE DOCUMENTATION
After all modules are working and all 7 scenarios pass cleanly, update all relevant files in `ERP_MASTER_DOCUMENTATION/` (`ERP_MASTER_BLUEPRINT.md`, `DATABASE_SCHEMA.md`, `BUSINESS_WORKFLOWS.md`, `CALCULATION_LOGIC.md`, `MODULE_INVENTORY.md`, `API_AND_INTEGRATIONS.md`, `EXISTING_ISSUES.md`) and append a complete summary to `CHANGELOG.md`.