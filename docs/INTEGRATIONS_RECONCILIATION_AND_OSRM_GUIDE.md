# Integrations, OSRM Routing & Unified Trip Reconciliation Guide

This guide documents the production backend architecture for OpenStreetMap/OSRM routing, pluggable external integrations (GPS, HDFC Corporate FASTag, BPCL SmartFleet), and the Unified Trip Reconciliation & Anomaly Engine.

---

## 1. Core ERP & Double-Entry Accounting Consistency

- **Atomic LR Numbering (`POST /api/operations/lrs`):** Uses a PostgreSQL row-level `FOR UPDATE` lock on `companies` to increment `lr_next_number` reliably without collisions.
- **Automatic Vehicle Idle Reset (`PATCH /api/operations/lrs/:id/unload`, `DELETE /api/operations/lrs/:id`):** Resets `vehicles.status` back to `'idle'` inside the same database transaction whenever no other uncompleted trip exists for that vehicle.
- **Scoped Database Unique Constraints:** Enforced at PostgreSQL index level (scoped by `company_id`) on Customer GSTIN, Supplier GSTIN, Vehicle Owner PAN, Diesel Slip/Invoice Number, FASTag/BPCL `external_txn_id`, Purchase Bill Vendor Bill No, Freight Bill LR Items, and Owner Statement LR Trips.
- **Automatic Double-Entry Accounting (`src/server/accounting-engine.ts`):**
  - **Customer Freight Bills:** Auto-resolves intra-state (`CGST_SGST`) vs. inter-state (`IGST`) from Company & Customer GSTIN/State, increments `invoice_next_number`, updates `lrs.billing_status`, and posts balanced Sales vouchers (`Dr Customer Receivable / Cr Freight Income + Output CGST/SGST/IGST`).
  - **Diesel & Vehicle Expenses (Manual + Reconciled FASTag/BPCL):** Atomically posts balanced Payment/Journal vouchers linked via `voucher_id`.
  - **Driver Salary Settlements:** Enforces `require_unloading_before_driver_salary` workflow gate rule when enabled and posts balanced payroll/bhatta/advance recovery vouchers.
  - **Vehicle Owner Statements:** Marks linked LRs `'settled'` and posts balanced Fleet Hire / 194C TDS / Commission / Recovery vouchers.
- **TallyPrime XML Export (`GET /api/accounting/tally-export`):** Streams all posted vouchers directly from PostgreSQL without any 200-voucher or 500-voucher cap.

---

## 2. OpenStreetMap + OSRM Routing & Cached Geocoding (`/api/osm-routing/*`)

- **Cached India Geocoding (`GET /api/osm-routing/geocode?q=...`):** Checks PostgreSQL `geocoding_cache` first (incrementing `hit_count`), falls back to India-scoped OSM Nominatim (`countrycodes=in`), and includes a curated Indian logistics hub coordinate catalog tagged explicitly when offline.
- **Multi-Stop OSRM Routing (`POST /api/osm-routing/route`):** Reads `OSRM_BASE_URL` strictly from backend `.env` (never hardcodes the public demo server for production). If `OSRM_BASE_URL` is unset, returns an explicitly labeled `haversine_road_estimate` (1.24x highway factor) with encoded polyline.
- **Persist Planned Route on LR (`PATCH /api/osm-routing/lrs/:id/planned-route`):** Stores `planned_km`, `planned_waypoints`, `planned_polyline`, and `planned_route_summary` directly on `lrs`.

---

## 3. Pluggable Integration Connectors (`/api/integrations/*`)

All credentials, API keys, and SSL certificates live strictly in backend `.env` or AES-256-GCM encrypted server storage (`INTEGRATION_ENCRYPTION_KEY`) and are never exposed to the browser.

### A. GPS Provider Connector (`src/server/connectors/gps-connector.ts`)
- **Adapter Interface (`GpsProviderAdapter`):** Supports live positions, route history, start/stop events, loading/unloading geofence waiting minutes, and daily km rollups (`gps_positions`, `gps_daily_rollups`).
- **Explicit `MOCK` Mode:** Simulates full geofence + highway trip telemetry along an LR's planned route (including optional route deviation injection for testing anomalies).
- **Safe Background Polling:** Concurrency-locked scheduler (`startGpsPollingScheduler`) respecting `GPS_POLLING_ENABLED` and per-company `polling_interval_sec`.

### B. HDFC Bank Corporate FASTag (`src/server/connectors/hdfc-fastag-connector.ts`)
- **Live Adapter Shell (`HdfcCorporateApiAdapter`):** Prepared for CA-signed mTLS certificates (`HDFC_FASTAG_CERT_PATH`, `HDFC_FASTAG_KEY_PATH`, `HDFC_FASTAG_CA_PATH`), static IP whitelisting, and encrypted payload handling once HDFC corporate onboarding completes.
- **Working Excel/CSV Importer (`POST /api/integrations/fastag/import`):** Parses `.xlsx` and `.csv` statements (Vehicle No, Tag ID, Toll Plaza, Timestamp, Amount, Transaction ID, Lane), blocks duplicates via unique `(company_id, external_txn_id)`, and runs the Auto-Matching Engine.

### C. BPCL SmartFleet MIS (`src/server/connectors/bpcl-smartfleet-connector.ts`)
- **Live Adapter Shell (`BpclSmartFleetApiAdapter`):** Prepared for BPCL SmartFleet API/SFTP credentials once onboarded.
- **Working Excel/CSV Importer (`POST /api/integrations/bpcl/import`):** Parses `.xlsx` and `.csv` MIS reports (Vehicle No, Driver, Card No, Litres, Rate, Total Amount, Fuel Station, Timestamp, Invoice/Txn ID), blocks duplicates, and auto-creates verified Diesel Vouchers + balanced accounting entries.

---

## 4. Unified Trip Reconciliation & Anomaly Engine (`/api/reconciliation/*`)

1. **Confidence-Scored Auto-Matching:**
   - Evaluates **Vehicle Number** + **Trip Timestamp Window** + **GPS Route Proximity** (when GPS pings or planned waypoints exist).
   - **High Confidence (≥ 80%):** Automatically links to the Trip/LR and Vehicle, creates the verified Expense/Diesel record, and posts a balanced double-entry accounting voucher inside the same transaction.
   - **Medium / Low Confidence (< 80%):** Routes to the **Manual Verification Queue** (`GET /api/reconciliation/overview`, `POST /api/reconciliation/queue/:source/:id/resolve`) for explicit user confirmation or rejection — never silently misassigns.
2. **Per-Trip & Per-Vehicle Profitability:** Computes Planned vs. Actual GPS km, Diesel Litres & Cost, Mileage (km/L), FASTag Toll Cost, Other Expenses, Total Operating Cost, Cost/km, and Net Trip Profit.
3. **Persisted Anomaly Flags (`trip_anomalies`):**
   - `excess_km`: Actual GPS km exceeds planned km by >15%.
   - `route_deviation`: GPS position deviates >25 km off planned route corridor.
   - `duplicate_entry`: Identical vehicle + amount + plaza/station within 30 minutes across distinct transaction IDs.
   - `toll_gps_mismatch`: FASTag toll plaza >40 km from vehicle GPS position within ±2 hours.
   - `fuel_exceeds_tank`: Single fuel fill exceeds vehicle `tank_capacity_litres`.
   - `abnormal_mileage_drop`: Trip km/L drops >25% below vehicle benchmark.
