import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { REFERENCE_MASTER_TYPES, ReferenceMasterType } from '../shared/erp-types';

export type QuickAddMasterKind =
  | 'customer'
  | 'party'
  | 'supplier'
  | 'vehicle'
  | 'vehicle_owner'
  | 'driver'
  | 'reference'
  | 'account';

export interface QuickAddMasterModalProps {
  open: boolean;
  masterKind: QuickAddMasterKind;
  title?: string;
  initialSearchText?: string;
  defaultPartyType?: 'consignor' | 'consignee' | 'both';
  defaultSupplierType?:
    | 'fuel_pump'
    | 'workshop'
    | 'tyre_vendor'
    | 'spare_parts'
    | 'market_vehicle_owner'
    | 'other';
  defaultReferenceType?: ReferenceMasterType;
  defaultAccountGroup?: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
  defaultAccountSubType?: string;
  customers?: Array<{ id: number; customerName: string }>;
  vehicleTypes?: string[];
  onClose: () => void;
  onCreated: (createdRecord: any) => void;
}

const DEFAULT_SUBTYPE_BY_GROUP: Record<string, string> = {
  Asset: 'CurrentAsset',
  Liability: 'CurrentLiability',
  Equity: 'Capital',
  Income: 'DirectIncome',
  Expense: 'DirectExpense',
};

const DEFAULT_SIDE_BY_GROUP: Record<string, 'Dr' | 'Cr'> = {
  Asset: 'Dr',
  Expense: 'Dr',
  Liability: 'Cr',
  Equity: 'Cr',
  Income: 'Cr',
};

const TITLES: Record<QuickAddMasterKind, string> = {
  customer: 'Quick Add Customer',
  party: 'Quick Add Consignor / Consignee',
  supplier: 'Quick Add Supplier / Vendor',
  vehicle: 'Quick Add Vehicle / Tanker',
  vehicle_owner: 'Quick Add Vehicle Owner',
  driver: 'Quick Add Driver',
  reference: 'Quick Add Reference Master',
  account: 'Quick Add Ledger Account',
};

export function QuickAddMasterModal({
  open,
  masterKind,
  title,
  initialSearchText,
  defaultPartyType = 'both',
  defaultSupplierType = 'fuel_pump',
  defaultReferenceType = 'product',
  defaultAccountGroup = 'Expense',
  defaultAccountSubType,
  customers = [],
  vehicleTypes = [],
  onClose,
  onCreated,
}: QuickAddMasterModalProps) {
  const { erp } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  // Customer state
  const [custName, setCustName] = useState('');
  const [custCompany, setCustCompany] = useState('');
  const [custCompanyEdited, setCustCompanyEdited] = useState(false);
  const [custMobile, setCustMobile] = useState('');
  const [custGstin, setCustGstin] = useState('');
  const [custContact, setCustContact] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddress, setCustAddress] = useState('');

  // Party (Consignor / Consignee) state
  const [partyName, setPartyName] = useState('');
  const [partyType, setPartyType] = useState<'consignor' | 'consignee' | 'both'>(defaultPartyType);
  const [partyGstin, setPartyGstin] = useState('');
  const [partyCity, setPartyCity] = useState('');
  const [partyMobile, setPartyMobile] = useState('');
  const [partyLinkedCustomerId, setPartyLinkedCustomerId] = useState('');

  // Supplier state
  const [supName, setSupName] = useState('');
  const [supType, setSupType] = useState<
    'fuel_pump' | 'workshop' | 'tyre_vendor' | 'spare_parts' | 'market_vehicle_owner' | 'other'
  >(defaultSupplierType);
  const [supMobile, setSupMobile] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Vehicle state
  const [vehReg, setVehReg] = useState('');
  const [vehType, setVehType] = useState('12-Wheeler Tanker (25 KL)');
  const [vehOwner, setVehOwner] = useState('');
  const [vehOwnership, setVehOwnership] = useState<'owned' | 'attached' | 'market_hired'>('owned');
  const [vehFuel, setVehFuel] = useState<'diesel' | 'cng' | 'electric'>('diesel');
  const [vehCapacity, setVehCapacity] = useState('25');

  // Vehicle Owner state
  const [voName, setVoName] = useState('');
  const [voCompany, setVoCompany] = useState('');
  const [voOwnership, setVoOwnership] = useState<'owned' | 'group' | 'attached' | 'market'>('attached');
  const [voMobile, setVoMobile] = useState('');
  const [voPan, setVoPan] = useState('');
  const [voGstin, setVoGstin] = useState('');

  // Driver state
  const [drvName, setDrvName] = useState('');
  const [drvFather, setDrvFather] = useState('');
  const [drvMobile, setDrvMobile] = useState('');
  const [drvLicence, setDrvLicence] = useState('');
  const [drvSalaryType, setDrvSalaryType] = useState<
    'per_trip' | 'per_km' | 'per_day' | 'fixed_monthly' | 'custom'
  >('per_trip');
  const [drvSalaryRate, setDrvSalaryRate] = useState('0');

  // Reference Master state
  const [refType, setRefType] = useState<ReferenceMasterType>(defaultReferenceType);
  const [refName, setRefName] = useState('');
  const [refCode, setRefCode] = useState('');

  // Account Ledger state
  const [acctCode, setAcctCode] = useState('');
  const [acctName, setAcctName] = useState('');
  const [acctGroup, setAcctGroup] = useState<'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'>(
    defaultAccountGroup
  );
  const [acctSubType, setAcctSubType] = useState(
    defaultAccountSubType || DEFAULT_SUBTYPE_BY_GROUP[defaultAccountGroup] || 'DirectExpense'
  );
  const [acctOpeningBal, setAcctOpeningBal] = useState('0');
  const [acctOpeningSide, setAcctOpeningSide] = useState<'Dr' | 'Cr'>(
    DEFAULT_SIDE_BY_GROUP[defaultAccountGroup] || 'Dr'
  );

  // Reset form cleanly whenever modal opens or target kind/presets change
  useEffect(() => {
    if (!open) return;
    const seed = (initialSearchText || '').trim();
    setSaving(false);
    setError(null);

    // Customer
    setCustName(seed);
    setCustCompany(seed);
    setCustCompanyEdited(false);
    setCustMobile('');
    setCustGstin('');
    setCustContact('');
    setCustEmail('');
    setCustAddress('');

    // Party
    setPartyName(seed);
    setPartyType(defaultPartyType);
    setPartyGstin('');
    setPartyCity('');
    setPartyMobile('');
    setPartyLinkedCustomerId('');

    // Supplier
    setSupName(seed);
    setSupType(defaultSupplierType);
    setSupMobile('');
    setSupGstin('');
    setSupContact('');
    setSupAddress('');

    // Vehicle
    setVehReg(seed.toUpperCase());
    setVehType(vehicleTypes[0] || '12-Wheeler Tanker (25 KL)');
    setVehOwner(erp?.activeCompany.name || '');
    setVehOwnership('owned');
    setVehFuel('diesel');
    setVehCapacity('25');

    // Vehicle Owner
    setVoName(seed);
    setVoCompany('');
    setVoOwnership('attached');
    setVoMobile('');
    setVoPan('');
    setVoGstin('');

    // Driver
    setDrvName(seed);
    setDrvFather('');
    setDrvMobile('');
    setDrvLicence('');
    setDrvSalaryType('per_trip');
    setDrvSalaryRate('0');

    // Reference
    setRefType(defaultReferenceType);
    setRefName(seed);
    setRefCode('');

    // Account
    setAcctCode('');
    setAcctName(seed);
    setAcctGroup(defaultAccountGroup);
    setAcctSubType(
      defaultAccountSubType || DEFAULT_SUBTYPE_BY_GROUP[defaultAccountGroup] || 'DirectExpense'
    );
    setAcctOpeningBal('0');
    setAcctOpeningSide(DEFAULT_SIDE_BY_GROUP[defaultAccountGroup] || 'Dr');

    const timer = window.setTimeout(() => {
      firstInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [
    open,
    masterKind,
    initialSearchText,
    defaultPartyType,
    defaultSupplierType,
    defaultReferenceType,
    defaultAccountGroup,
    defaultAccountSubType,
    vehicleTypes,
    erp?.activeCompany.name,
  ]);

  // Escape closes ONLY this QuickAdd modal without propagating to underlying modals/drawers
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!saving) onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, saving, onClose]);

  if (!open) return null;

  const activeRefMeta = REFERENCE_MASTER_TYPES.find((t) => t.key === refType);
  const resolvedTitle =
    title ||
    (masterKind === 'party'
      ? defaultPartyType === 'consignor'
        ? 'Quick Add Consignor'
        : defaultPartyType === 'consignee'
        ? 'Quick Add Consignee'
        : TITLES.party
      : masterKind === 'reference' && activeRefMeta
      ? `Quick Add ${activeRefMeta.label}`
      : TITLES[masterKind]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (saving) return;

    setError(null);

    try {
      let endpoint = '';
      let payload: Record<string, any> = {};

      if (masterKind === 'customer') {
        const name = custName.trim();
        const company = (custCompany.trim() || name).trim();
        const mobile = custMobile.trim();
        if (name.length < 2) {
          setError('Customer name must be at least 2 characters.');
          return;
        }
        if (company.length < 2) {
          setError('Company name must be at least 2 characters.');
          return;
        }
        if (mobile.length < 7) {
          setError('Please enter a valid mobile number (min 7 digits).');
          return;
        }
        endpoint = '/api/masters/customers';
        payload = {
          customerName: name,
          companyName: company,
          mobile,
          gstin: custGstin.trim().toUpperCase() || null,
          contactPerson: custContact.trim() || null,
          email: custEmail.trim() || null,
          address: custAddress.trim() || null,
          billingAddress: custAddress.trim() || null,
          paymentTermsDays: 30,
          creditLimit: '0.00',
          openingBalance: '0.00',
          balanceType: 'dr',
          status: 'active',
        };
      } else if (masterKind === 'party') {
        const name = partyName.trim();
        if (name.length < 2) {
          setError('Consignor / Consignee name must be at least 2 characters.');
          return;
        }
        endpoint = '/api/masters/parties';
        payload = {
          name,
          partyType,
          gstin: partyGstin.trim().toUpperCase() || null,
          city: partyCity.trim() || null,
          mobile: partyMobile.trim() || null,
          linkedCustomerId: partyLinkedCustomerId ? Number(partyLinkedCustomerId) : null,
          billingMode: 'billed_to_customer',
          status: 'active',
        };
      } else if (masterKind === 'supplier') {
        const name = supName.trim();
        const mobile = supMobile.trim();
        if (name.length < 2) {
          setError('Supplier name must be at least 2 characters.');
          return;
        }
        if (mobile.length < 7) {
          setError('Please enter a valid supplier mobile number (min 7 digits).');
          return;
        }
        endpoint = '/api/masters/suppliers';
        payload = {
          supplierName: name,
          supplierType: supType,
          mobile,
          gstin: supGstin.trim().toUpperCase() || null,
          contactPerson: supContact.trim() || null,
          address: supAddress.trim() || null,
          paymentTermsDays: 15,
          openingBalance: '0.00',
          balanceType: 'cr',
          status: 'active',
        };
      } else if (masterKind === 'vehicle') {
        const reg = vehReg.trim().toUpperCase();
        const type = vehType.trim();
        const owner = vehOwner.trim();
        if (reg.length < 5) {
          setError('Vehicle registration number must be at least 5 characters.');
          return;
        }
        if (type.length < 2) {
          setError('Vehicle type is required.');
          return;
        }
        if (owner.length < 2) {
          setError('Owner name must be at least 2 characters.');
          return;
        }
        endpoint = '/api/masters/vehicles';
        payload = {
          registrationNumber: reg,
          vehicleType: type,
          ownerName: owner,
          ownershipType: vehOwnership,
          fuelType: vehFuel,
          capacityMt: Number(vehCapacity) || 0,
          status: 'idle',
        };
      } else if (masterKind === 'vehicle_owner') {
        const name = voName.trim();
        const mobile = voMobile.trim();
        if (name.length < 2) {
          setError('Vehicle owner name must be at least 2 characters.');
          return;
        }
        if (mobile.length < 7) {
          setError('Please enter a valid mobile number (min 7 digits).');
          return;
        }
        endpoint = '/api/masters/vehicle-owners';
        payload = {
          ownerName: name,
          companyName: voCompany.trim() || null,
          ownershipType: voOwnership,
          mobile,
          pan: voPan.trim().toUpperCase() || null,
          gstin: voGstin.trim().toUpperCase() || null,
          status: 'active',
        };
      } else if (masterKind === 'driver') {
        const name = drvName.trim();
        const father = drvFather.trim();
        const mobile = drvMobile.trim();
        const licence = drvLicence.trim().toUpperCase();
        if (name.length < 2) {
          setError('Driver full name must be at least 2 characters.');
          return;
        }
        if (father.length < 2) {
          setError("Father's name must be at least 2 characters.");
          return;
        }
        if (mobile.length < 7) {
          setError('Please enter a valid mobile number (min 7 digits).');
          return;
        }
        if (licence.length < 4) {
          setError('Driving licence number must be at least 4 characters.');
          return;
        }
        endpoint = '/api/masters/drivers';
        payload = {
          fullName: name,
          fatherName: father,
          mobile,
          licenceNumber: licence,
          salaryType: drvSalaryType,
          salaryRate: Number(drvSalaryRate) || 0,
          status: 'active',
        };
      } else if (masterKind === 'reference') {
        const name = refName.trim();
        if (!name) {
          setError('Name is required.');
          return;
        }
        endpoint = '/api/masters/references';
        payload = {
          masterType: refType,
          name,
          code: refCode.trim() || null,
          status: 'active',
        };
      } else if (masterKind === 'account') {
        const code = acctCode.trim().toUpperCase();
        const name = acctName.trim();
        const subType = acctSubType.trim();
        if (code.length < 2) {
          setError('Ledger code must be at least 2 characters.');
          return;
        }
        if (name.length < 2) {
          setError('Account name must be at least 2 characters.');
          return;
        }
        if (subType.length < 2) {
          setError('Sub-type is required.');
          return;
        }
        endpoint = '/api/accounting/accounts';
        payload = {
          code,
          accountName: name,
          accountGroup: acctGroup,
          subType,
          openingBalance: Math.max(0, Number(acctOpeningBal) || 0),
          openingSide: acctOpeningSide,
        };
      }

      setSaving(true);
      const created = await apiRequest(endpoint, { method: 'POST', body: payload });
      onCreated(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save record. Please verify details and try again.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto no-print"
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden my-auto"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-slate-900 dark:bg-slate-950 border-b border-slate-800 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--vl-accent)] text-white shrink-0">
              <Plus className="w-3.5 h-3.5" />
            </span>
            <h3 className="font-display text-sm font-bold truncate">{resolvedTitle}</h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1 text-slate-300 hover:text-white rounded cursor-pointer disabled:opacity-40"
            aria-label="Close Quick Add Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs text-slate-800 dark:text-slate-200 [&_input]:bg-white [&_input]:dark:bg-slate-950 [&_input]:text-slate-900 [&_input]:dark:text-slate-100 [&_input]:border-slate-300 [&_input]:dark:border-slate-700 [&_input]:placeholder:text-slate-400 [&_input]:dark:placeholder:text-slate-500 [&_select]:bg-white [&_select]:dark:bg-slate-950 [&_select]:text-slate-900 [&_select]:dark:text-slate-100 [&_select]:border-slate-300 [&_select]:dark:border-slate-700">
          {error && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 font-medium">
              {error}
            </div>
          )}

          {masterKind === 'customer' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Customer Name *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={custName}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustName(v);
                    if (!custCompanyEdited) setCustCompany(v);
                  }}
                  placeholder="e.g., Krishnaph Life Sciences Pvt Ltd"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Company / Billing Legal Name *</label>
                <input
                  required
                  value={custCompany}
                  onChange={(e) => {
                    setCustCompanyEdited(true);
                    setCustCompany(e.target.value);
                  }}
                  placeholder="Registered company name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile *</label>
                <input
                  required
                  value={custMobile}
                  onChange={(e) => setCustMobile(e.target.value)}
                  placeholder="9825012345"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GSTIN</label>
                <input
                  value={custGstin}
                  onChange={(e) => setCustGstin(e.target.value.toUpperCase())}
                  placeholder="24AABCU9603R1ZM"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Person</label>
                <input
                  value={custContact}
                  onChange={(e) => setCustContact(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Email</label>
                <input
                  type="email"
                  value={custEmail}
                  onChange={(e) => setCustEmail(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Billing Address</label>
                <input
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  placeholder="City / Industrial Estate / State"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          {masterKind === 'party' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Party Name *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  placeholder="Consignor or Consignee name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Party Role</label>
                <select
                  value={partyType}
                  onChange={(e) => setPartyType(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="consignor">Consignor (Sender)</option>
                  <option value="consignee">Consignee (Receiver)</option>
                  <option value="both">Both Consignor &amp; Consignee</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GSTIN</label>
                <input
                  value={partyGstin}
                  onChange={(e) => setPartyGstin(e.target.value.toUpperCase())}
                  placeholder="Optional 15-char GSTIN"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">City</label>
                <input
                  value={partyCity}
                  onChange={(e) => setPartyCity(e.target.value)}
                  placeholder="e.g., Gandhidham / Kandla"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile</label>
                <input
                  value={partyMobile}
                  onChange={(e) => setPartyMobile(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              {customers.length > 0 && (
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Linked Billing Customer (Optional)
                  </label>
                  <select
                    value={partyLinkedCustomerId}
                    onChange={(e) => setPartyLinkedCustomerId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Auto-match by Name / GSTIN or select later</option>
                    {customers.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.customerName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {masterKind === 'supplier' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Supplier / Pump Name *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="e.g., Reliance Fleet Pump / Workshop"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Supplier Type</label>
                <select
                  value={supType}
                  onChange={(e) => setSupType(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="fuel_pump">Fuel Pump</option>
                  <option value="workshop">Workshop / Garage</option>
                  <option value="tyre_vendor">Tyre Vendor</option>
                  <option value="spare_parts">Spare Parts Dealer</option>
                  <option value="market_vehicle_owner">Market Vehicle Owner</option>
                  <option value="other">Other Vendor</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile *</label>
                <input
                  required
                  value={supMobile}
                  onChange={(e) => setSupMobile(e.target.value)}
                  placeholder="9825012345"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GSTIN</label>
                <input
                  value={supGstin}
                  onChange={(e) => setSupGstin(e.target.value.toUpperCase())}
                  placeholder="Optional GSTIN"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Person</label>
                <input
                  value={supContact}
                  onChange={(e) => setSupContact(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Address</label>
                <input
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          {masterKind === 'vehicle' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Registration Number *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={vehReg}
                  onChange={(e) => setVehReg(e.target.value.toUpperCase())}
                  placeholder="GJ-12-BW-7751"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Vehicle Type *</label>
                <input
                  required
                  list="quick-add-vehicle-types"
                  value={vehType}
                  onChange={(e) => setVehType(e.target.value)}
                  placeholder="12-Wheeler Tanker (25 KL)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
                {vehicleTypes.length > 0 && (
                  <datalist id="quick-add-vehicle-types">
                    {vehicleTypes.map((vt) => (
                      <option key={vt} value={vt} />
                    ))}
                  </datalist>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Owner Name *</label>
                <input
                  required
                  value={vehOwner}
                  onChange={(e) => setVehOwner(e.target.value)}
                  placeholder="Company or attached owner name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Ownership</label>
                <select
                  value={vehOwnership}
                  onChange={(e) => setVehOwnership(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="owned">Company Owned</option>
                  <option value="attached">Attached Owner</option>
                  <option value="market_hired">Market Hired</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Fuel &amp; Capacity (MT)</label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={vehFuel}
                    onChange={(e) => setVehFuel(e.target.value as any)}
                    className="px-2 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="diesel">Diesel</option>
                    <option value="cng">CNG</option>
                    <option value="electric">Electric</option>
                  </select>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={vehCapacity}
                    onChange={(e) => setVehCapacity(e.target.value)}
                    placeholder="MT"
                    className="px-2 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          {masterKind === 'vehicle_owner' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Owner Name *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={voName}
                  onChange={(e) => setVoName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile *</label>
                <input
                  required
                  value={voMobile}
                  onChange={(e) => setVoMobile(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Ownership Type</label>
                <select
                  value={voOwnership}
                  onChange={(e) => setVoOwnership(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="attached">Attached</option>
                  <option value="market">Market</option>
                  <option value="owned">Owned</option>
                  <option value="group">Group</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Company Name</label>
                <input
                  value={voCompany}
                  onChange={(e) => setVoCompany(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">PAN / GSTIN</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={voPan}
                    onChange={(e) => setVoPan(e.target.value.toUpperCase())}
                    placeholder="PAN"
                    className="px-2 py-2 border border-slate-300 rounded-md font-mono uppercase"
                  />
                  <input
                    value={voGstin}
                    onChange={(e) => setVoGstin(e.target.value.toUpperCase())}
                    placeholder="GSTIN"
                    className="px-2 py-2 border border-slate-300 rounded-md font-mono uppercase"
                  />
                </div>
              </div>
            </div>
          )}

          {masterKind === 'driver' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Driver Full Name *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={drvName}
                  onChange={(e) => setDrvName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Father&apos;s Name *</label>
                <input
                  required
                  value={drvFather}
                  onChange={(e) => setDrvFather(e.target.value)}
                  placeholder="Mandatory for identity"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile *</label>
                <input
                  required
                  value={drvMobile}
                  onChange={(e) => setDrvMobile(e.target.value)}
                  placeholder="9825012345"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Driving Licence No *</label>
                <input
                  required
                  value={drvLicence}
                  onChange={(e) => setDrvLicence(e.target.value.toUpperCase())}
                  placeholder="GJ12 20180012345"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Salary Basis</label>
                <select
                  value={drvSalaryType}
                  onChange={(e) => setDrvSalaryType(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="per_trip">Per Trip</option>
                  <option value="per_km">Per KM</option>
                  <option value="per_day">Per Day</option>
                  <option value="fixed_monthly">Fixed Monthly</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Salary Rate (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={drvSalaryRate}
                  onChange={(e) => setDrvSalaryRate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
          )}

          {masterKind === 'reference' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Master Category</label>
                <select
                  value={refType}
                  onChange={(e) => setRefType(e.target.value as ReferenceMasterType)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {REFERENCE_MASTER_TYPES.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {activeRefMeta?.label || 'Entry'} Name *
                </label>
                <input
                  ref={firstInputRef}
                  required
                  value={refName}
                  onChange={(e) => setRefName(e.target.value)}
                  placeholder={`Enter ${activeRefMeta?.label.toLowerCase() || 'name'}...`}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {activeRefMeta?.codeLabel || 'Code'} (Optional)
                </label>
                <input
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value)}
                  placeholder="Optional code"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
          )}

          {masterKind === 'account' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Ledger Code *</label>
                <input
                  ref={firstInputRef}
                  required
                  value={acctCode}
                  onChange={(e) => setAcctCode(e.target.value.toUpperCase())}
                  placeholder="e.g., 5012"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Account Group *</label>
                <select
                  value={acctGroup}
                  onChange={(e) => {
                    const g = e.target.value as 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
                    setAcctGroup(g);
                    setAcctSubType(DEFAULT_SUBTYPE_BY_GROUP[g] || 'General');
                    setAcctOpeningSide(DEFAULT_SIDE_BY_GROUP[g] || 'Dr');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="Expense">Expense</option>
                  <option value="Income">Income</option>
                  <option value="Asset">Asset</option>
                  <option value="Liability">Liability</option>
                  <option value="Equity">Equity</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Account Name *</label>
                <input
                  required
                  value={acctName}
                  onChange={(e) => setAcctName(e.target.value)}
                  placeholder="e.g., Tanker Calibration & Cleaning"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Sub-Type *</label>
                <input
                  required
                  value={acctSubType}
                  onChange={(e) => setAcctSubType(e.target.value)}
                  placeholder="DirectExpense / Bank / Cash"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Opening Bal</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={acctOpeningBal}
                    onChange={(e) => setAcctOpeningBal(e.target.value)}
                    className="w-full px-2 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Side</label>
                  <select
                    value={acctOpeningSide}
                    onChange={(e) => setAcctOpeningSide(e.target.value as 'Dr' | 'Cr')}
                    className="w-full px-2 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--vl-accent)] hover:bg-[var(--vl-accent-hover)] text-white font-semibold cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save & Select'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
