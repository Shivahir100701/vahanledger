# Vehicle Document Expiry Master, PDF Storage & Compliance Reporting Guide

## Overview

Phase 1 of VahanLedger ERP's Fleet Compliance suite adds end-to-end **Vehicle Document Expiry Tracking**, **Persistent PDF/Image Storage & Inline Preview**, **Live Owner Dashboard Expiry Alerts**, and a filterable **Vehicle Document Expiry Report** backed by Cloud SQL PostgreSQL.

---

## 1. Configurable Vehicle Document Type Master

Every company is automatically seeded with **11 default tanker/transport compliance document types** on first load (idempotent per company via unique `(company_id, code)` index):

1. **PUC**
2. **National Permit**
3. **Gujarat Permit**
4. **Insurance**
5. **Fitness**
6. **Fire Certificate**
7. **Form 9 Explosive**
8. **Rule 18**
9. **Rule 19**
10. **Deepak Suraksha**
11. **Calibration**

### Managing Custom Document Types
- Open **Masters → Vehicles Master → Document Types** (`VehicleDocTypesModal`).
- **Add** new custom document types (e.g., *State Excise Permit*, *PESO Tank Calibration*).
- **Rename** existing document types (automatically syncs display labels on linked `vehicle_documents` rows).
- **Deactivate / Reactivate** types so only relevant compliance rows appear on the vehicle **Docs. Expiry** tab without deleting historical records.

---

## 2. Vehicle Master → "Docs. Expiry" Tab

Open any vehicle from **Vehicles Master** (either click the teal **Docs. Expiry** icon on the row or open **Edit Vehicle → Docs. Expiry** tab):

### Editable Document Table
All active document types for the company are listed in a single editable grid with columns:
- **Document Name**
- **Agency** (RTO, PESO, Insurer, Calibration Agency, etc.)
- **Renewal Amount (₹)**
- **Start Date**
- **Expiry Date**
- **Expiry KM**
- **Expiry Hours**
- **Document Description**
- **Attached File (PDF / Image)**

### Live Row Highlighting
- **Expired (`daysRemaining < 0`)**: Light red row tint + red `Expired Xd` indicator.
- **Expiring Soon (`0–30 days`)**: Light amber row tint + amber `Due Xd` indicator.
- **Valid (`> 30 days`)**: Clean standard row with green `Xd left` indicator.

### Insurance Details Section
Saved directly per vehicle below the document grid:
- **Insurance Type** (e.g., Comprehensive, Third Party, Self, Zero Depreciation, Commercial Tanker Package)
- **IDV Insurance**
- **Insurance Policy No.**
- **Insurance Company**

Clicking **Update / Save** commits all document rows and Insurance Details in a single PostgreSQL transaction, syncs key summary dates (`insuranceExpiry`, `fitnessExpiry`, `permitExpiry`, `pucExpiry`) back to `vehicles`, and records an audit trail entry.

---

## 3. Persistent PDF / Image Upload, Inline Viewer & Download

Uploaded files are stored persistently in PostgreSQL (`documents` table) scoped strictly to the active `company_id`:
- **Supported Types**: `application/pdf`, `image/png`, `image/jpeg`, `image/webp` (validated by both MIME allowlist and decoded binary magic bytes, up to 8 MB per file).
- **Per-Document Attachments**: Upload, Preview inline (Blob-backed `<iframe>` for PDFs and `<img>` for images), Download, Replace (automatically cleans up the superseded file), or Delete directly from each Docs. Expiry row.
- **General Vehicle Documents**: Dedicated section on the Docs. Expiry tab for uploading and previewing RC Book, Tanker Calibration Chart, Chassis/Invoice Copy, FASTag Document, Finance NOC, and other general vehicle files.

---

## 4. Owner Dashboard — Live Vehicle Document Expiry Alerts

The Owner Dashboard (`DashboardView`) queries `/api/vehicle-docs/dashboard-alerts` live from saved PostgreSQL dates and displays:
- **Expired** (Red): Overdue documents (`< 0 days`)
- **In 15 Days** (Orange): Documents due in `0–15 days`
- **In 30 Days** (Amber): Documents due in `16–30 days`
- Clicking any counter filters the urgent list in place.
- Each urgent row provides an inline **View PDF** icon (when attached) and a one-click **Renew / Open** button that deep-links directly to that vehicle's **Docs. Expiry** tab.
- Existing **Driver Licence (DL) Alerts** are preserved beneath the vehicle watchlist.

---

## 5. Reports & Analytics — Vehicle Document Expiry Report

Available under **Reports & Analytics → Vehicle Doc Expiry Report** (and via the Dashboard **Expiry Report** shortcut):
- **Columns**: Vehicle No., Document Name, Agency, Start Date, Expiry Date, Days Remaining / Overdue, Renewal Amount (₹), Status (`Expired` / `Expiring Soon` / `Valid`), and quick **View PDF / Download / Renew** actions.
- **Filters**: Live search, **Vehicle**, **Document Type**, and **Status** (plus clickable summary cards).
- **Exports**:
  - **Export CSV**: Formula-neutralized UTF-8 CSV download.
  - **Download PDF**: Landscape `jsPDF` compliance table with company header, status highlighting, and total renewal spend.
  - **Print**: Clean print layout hiding navigation and filter chrome.

---

## 6. Database & API Reference

### Schema (`src/db/schema.ts`)
- `vehicle_document_types`: Company-scoped configurable document type master.
- `vehicle_documents`: Extended with `document_type_id`, `document_name`, `expiry_km`, `expiry_hours`, and `attachment_doc_id` (FK → `documents.id`).
- `vehicles`: Extended with `insurance_type`, `idv_insurance`, `insurance_policy_number`, and `insurance_company`.

### API Endpoints (`/api/vehicle-docs/*`)
- `GET /api/vehicle-docs/types` — List company document types (auto-seeding the 11 defaults if absent).
- `POST /api/vehicle-docs/types` — Create a custom document type.
- `PUT /api/vehicle-docs/types/:id` — Rename, reorder, or toggle active status.
- `GET /api/vehicle-docs/vehicles/:vehicleId` — Load full Docs. Expiry table, Insurance Details, and General Vehicle Files.
- `PUT /api/vehicle-docs/vehicles/:vehicleId` — Save all Docs. Expiry rows and Insurance Details transactionally.
- `POST /api/vehicle-docs/vehicles/:vehicleId/files` — Upload and persist a real PDF/image file.
- `GET /api/vehicle-docs/files/:docId` — Fetch a stored PDF/image (strict tenant + permission checks).
- `DELETE /api/vehicle-docs/files/:docId` — Delete a stored file and unlink it from `vehicle_documents`.
- `GET /api/vehicle-docs/dashboard-alerts` — Live Expired / 15-day / 30-day alert counts and urgent list.
- `GET /api/vehicle-docs/report` — Full fleet compliance report dataset with summary totals.
