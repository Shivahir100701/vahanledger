# Developer Tools & Custom Modules Guide (Phase 1 MVP)

VahanLedger ERP includes an Owner-only **Administration → Developer Tools** workspace that allows the Company Owner to create custom ERP registers, design dynamic forms, link records across built-in and custom modules with automatic field mapping, and control per-employee permissions without modifying code or endangering built-in ERP modules.

---

## 1. Security & Access Governance

- **Company Owner Only**: `Administration → Developer Tools` is visible in the sidebar and accessible on `/api/dev-tools/*` **exclusively** for `company_owner` (or platform super-admins). Non-owner roles (`super_erp_expert`, `dispatcher`, `accountant`, `fleet_manager`, `central_billing_specialist`, `viewer`) never see the menu item and receive `403 Forbidden` on any Developer Tools API call.
- **Built-In ERP Protection**: Built-in modules (Loading Register, Unloading, LR Entry, Billing, Diesel, Expenses, Vehicles, Drivers, Customers, Suppliers, Accounting) cannot be renamed, altered, or deleted from Developer Tools.
- **Multi-Company Tenant Isolation**: Every custom module, field definition, lookup query, employee permission row, and record is scoped strictly to `companyId`. One transport company cannot view, query, or reference another company's custom modules or records.
- **Column Layout Protection**: Only the Company Owner can save or reset company-wide table column visibility/order (`PUT /api/custom-modules/:moduleKey/list-config`).
- **Audit Logging**: Module creation, updates, archiving, duplication, blueprint imports, field changes, record CRUD, and permission updates are recorded in `audit_logs` with Before/After diffs.

---

## 2. Custom Module Builder

From **Developer Tools → Modules**, the Company Owner can:

- **Create Blank Module** or launch from **4 Transport Starter Templates**:
  1. `Tyre Management` (`TYR`) — Linked to Vehicles & Suppliers, auto-filling Vehicle Type & Assigned Driver.
  2. `Trip Advances` (`ADV`) — Linked to Lorry Receipts (LR), auto-filling Vehicle No., Driver Name, and Customer.
  3. `FASTag Log` (`FTG`) — Linked to Vehicles, auto-filling FASTag Wallet / Tag ID.
  4. `Maintenance Register` (`MNT`) — Linked to Vehicles & Workshops/Suppliers, auto-filling Vehicle Type & Driver.
- **Configure Identity & Behavior**: Module Name, Plural Name, Description, Icon, Sidebar Placement Group (`Custom Modules`, `Live Operations`, `Master Management`, `Finance & Accounting`, `Overview`, `Administration`), Auto-Numbering Prefix + Next Sequence (e.g., `TYR-0001`), and Status (`active`, `inactive`, `archived`).
- **Lifecycle Actions**: Duplicate module structure (fields & layout), Activate/Deactivate, Archive module (preserves all records safely), and Export/Import Blueprint JSON (`vahanledger-custom-module-v1`).

---

## 3. Visual Field Designer & Safe Field Archiving

Supports 10 field types:

- `text`, `textarea`, `number`, `decimal`, `currency`, `date`, `datetime`, `select`, `checkbox`, `lookup`

For each field, configure:
- Label, Placeholder, Default Value, Required/Optional toggle
- Grid Width (`3`, `4`, `6`, `8`, or `12` columns out of 12) and Alignment (`left`, `center`, `right`)
- Visibility toggles: `Show in Entry Form`, `Show in List Table`, `Show in Print / PDF`, `Show in CSV Export`
- Ordering (Move Up / Move Down)
- **Safe Field Archiving**: Removing a field that already has saved historical record values archives the field (`status = 'archived'`) instead of deleting stored data. Historical values remain preserved in PostgreSQL and visible as read-only context on existing records.

---

## 4. Data Mapper, Lookups & Referential Integrity

- **Module Linkages (`lookup`)**: Link any custom field to built-in ERP modules (`vehicles`, `drivers`, `customers`, `consignors_consignees`, `suppliers`, `lrs`, `diesel_entries`, `accounts`) or another active Custom Module (`custom:<moduleKey>`).
- **Readable Display Column**: Choose which business column displays in dropdowns, list tables, detail views, Print/PDF documents, and CSV exports (e.g., Vehicle Registration No., Driver Name, Customer Name, LR Number). Raw internal IDs are never shown.
- **Auto-Fill Rules**: Map source fields from the selected lookup record into target fields on the form (for example, choosing a Vehicle automatically populates `Vehicle Type` and `Assigned Driver`). Values remain editable before saving.
- **Referential Integrity Protection**: Deleting a linked built-in record (Customer, Party, Supplier, Vehicle, Driver, LR, Diesel Entry) or a linked Custom Module record is blocked with `409 Conflict` whenever active/archived custom module records reference it.

---

## 5. Granular Per-Employee Permissions

Under **Developer Tools → Employee Access**, the Company Owner configures six independent flags per employee in the active company:

- `canView` — Shows the module in the employee's sidebar and enables reading records
- `canCreate` — Enables adding new records
- `canEdit` — Enables editing and archiving/restoring records
- `canDelete` — Enables permanent deletion (subject to referential integrity checks)
- `canPrint` — Enables Print Preview & PDF download
- `canExport` — Enables human-readable CSV export
