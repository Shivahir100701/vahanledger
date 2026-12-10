import React, { useMemo, useState } from 'react';
import {
  AlignLeft,
  Calculator,
  Calendar,
  CheckSquare,
  Clock,
  FileText,
  Hash,
  IndianRupee,
  Info,
  Link2,
  List,
  Mail,
  Minus,
  Paperclip,
  Percent,
  Phone,
  Plus,
  Type,
  X,
} from 'lucide-react';
import {
  BUILTIN_FIELD_LIBRARY_META,
  FieldInputType,
  FormSectionConfig,
  isVisualHelperFieldType,
} from '../shared/form-config-types';
import { LookupSourceOptionMeta } from '../shared/dev-tools-types';

export interface NewStudioFieldPayload {
  label: string;
  fieldType: FieldInputType;
  sectionId: string;
  colSpan: 4 | 6 | 12;
  required: boolean;
  placeholder?: string;
  options?: string[];
  lookupTargetSource?: string;
  lookupDisplayField?: string;
  formulaExpression?: string;
  autoPrefix?: string;
}

interface StudioAddFieldModalProps {
  open: boolean;
  sections: FormSectionConfig[];
  defaultSectionId?: string;
  lookupSources: LookupSourceOptionMeta[];
  modulePrefix: string;
  onClose: () => void;
  onAdd: (payload: NewStudioFieldPayload) => void;
}

const POPULAR_FIELD_TYPES: FieldInputType[] = [
  'text',
  'number',
  'decimal',
  'currency',
  'select',
  'date',
  'checkbox',
  'lookup',
  'formula',
  'textarea',
  'phone',
  'attachment',
];

function getFieldTypeIcon(type: FieldInputType) {
  switch (type) {
    case 'text':
      return Type;
    case 'textarea':
      return AlignLeft;
    case 'number':
    case 'decimal':
    case 'autonumber':
      return Hash;
    case 'currency':
      return IndianRupee;
    case 'percentage':
      return Percent;
    case 'date':
    case 'datetime':
      return Calendar;
    case 'time':
      return Clock;
    case 'select':
    case 'searchable_select':
    case 'multiselect':
    case 'radio':
      return List;
    case 'checkbox':
      return CheckSquare;
    case 'lookup':
      return Link2;
    case 'formula':
      return Calculator;
    case 'phone':
      return Phone;
    case 'email':
      return Mail;
    case 'attachment':
      return Paperclip;
    case 'section_header':
      return FileText;
    case 'divider':
      return Minus;
    case 'info_note':
      return Info;
    default:
      return Type;
  }
}

export function StudioAddFieldModal({
  open,
  sections,
  defaultSectionId,
  lookupSources,
  modulePrefix,
  onClose,
  onAdd,
}: StudioAddFieldModalProps) {
  const [label, setLabel] = useState('');
  const [fieldType, setFieldType] = useState<FieldInputType>('text');
  const [sectionId, setSectionId] = useState(defaultSectionId || sections[0]?.id || 'sec_main');
  const [colSpan, setColSpan] = useState<4 | 6 | 12>(6);
  const [required, setRequired] = useState(false);
  const [optionsText, setOptionsText] = useState('');
  const [lookupSource, setLookupSource] = useState<string>(
    lookupSources[0]?.sourceKey || 'vehicles'
  );
  const [lookupDisplayField, setLookupDisplayField] = useState<string>(
    lookupSources[0]?.displayFields[0]?.key || 'registrationNumber'
  );
  const [formulaExpression, setFormulaExpression] = useState('');
  const [autoPrefix, setAutoPrefix] = useState(modulePrefix || 'DOC');

  React.useEffect(() => {
    if (open && defaultSectionId) {
      setSectionId(defaultSectionId);
    }
  }, [open, defaultSectionId]);
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleTypes = useMemo(() => {
    if (showAllTypes) return BUILTIN_FIELD_LIBRARY_META;
    return POPULAR_FIELD_TYPES.map((t) =>
      BUILTIN_FIELD_LIBRARY_META.find((m) => m.type === t)
    ).filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [showAllTypes]);

  const selectedLookupMeta = lookupSources.find((s) => s.sourceKey === lookupSource);

  if (!open) return null;

  const isChoice =
    fieldType === 'select' ||
    fieldType === 'searchable_select' ||
    fieldType === 'multiselect' ||
    fieldType === 'radio';
  const isHelper = isVisualHelperFieldType(fieldType);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = label.trim();
    if (!trimmed) {
      setError('Please enter a field label (for example: LR No., Driver Bhatta, Seal No.).');
      return;
    }

    const parsedOptions = isChoice
      ? optionsText
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    if (isChoice && (!parsedOptions || parsedOptions.length === 0)) {
      setError('Please enter at least one dropdown option.');
      return;
    }

    if (fieldType === 'formula' && !formulaExpression.trim()) {
      setError('Please enter a formula expression (e.g. quantityLitres * ratePerLitre).');
      return;
    }

    onAdd({
      label: trimmed,
      fieldType,
      sectionId: sectionId || sections[0]?.id || 'sec_main',
      colSpan: isHelper ? 12 : colSpan,
      required: isHelper || fieldType === 'formula' || fieldType === 'autonumber' ? false : required,
      options: parsedOptions,
      lookupTargetSource: fieldType === 'lookup' ? lookupSource : undefined,
      lookupDisplayField: fieldType === 'lookup' ? lookupDisplayField : undefined,
      formulaExpression: fieldType === 'formula' ? formulaExpression.trim() : undefined,
      autoPrefix: fieldType === 'autonumber' ? autoPrefix.trim().toUpperCase() || 'DOC' : undefined,
    });

    // Reset for next open
    setLabel('');
    setFieldType('text');
    setRequired(false);
    setOptionsText('');
    setFormulaExpression('');
    setError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">Add New Field</h3>
            <p className="text-[11px] text-slate-500">
              Pick a field type and enter a label. You can configure Auto-Fetch immediately after adding.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Field Label & Quick Placement */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Field Label *
              </label>
              <input
                autoFocus
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. LR No., Seal No., Trip Advance..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Place in Section
              </label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Width
              </label>
              <select
                value={colSpan}
                onChange={(e) => setColSpan(Number(e.target.value) as 4 | 6 | 12)}
                className="w-full px-2 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value={6}>Half</option>
                <option value={12}>Full</option>
                <option value={4}>1/3</option>
              </select>
            </div>
          </div>

          {/* Field Type Palette */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Choose Field Type
              </span>
              <button
                type="button"
                onClick={() => setShowAllTypes((v) => !v)}
                className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                {showAllTypes ? 'Show Common Types' : `Show All (${BUILTIN_FIELD_LIBRARY_META.length}) Types`}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {visibleTypes.map((item) => {
                const Icon = getFieldTypeIcon(item.type);
                const active = fieldType === item.type;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => setFieldType(item.type)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-semibold truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Conditional inline fields by selected type */}
          {isChoice && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Options (comma or newline separated) *
              </label>
              <textarea
                rows={3}
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                placeholder={'Option A\nOption B\nOption C'}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              />
            </div>
          )}

          {fieldType === 'lookup' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Link to Module
                </label>
                <select
                  value={lookupSource}
                  onChange={(e) => {
                    const next = lookupSources.find((s) => s.sourceKey === e.target.value);
                    setLookupSource(e.target.value);
                    setLookupDisplayField(next?.displayFields[0]?.key || 'name');
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  {lookupSources.map((src) => (
                    <option key={src.sourceKey} value={src.sourceKey}>
                      {src.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Display Field
                </label>
                <select
                  value={lookupDisplayField}
                  onChange={(e) => setLookupDisplayField(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  {(selectedLookupMeta?.displayFields || []).map((df) => (
                    <option key={df.key} value={df.key}>
                      {df.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {fieldType === 'formula' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Formula Expression *
              </label>
              <input
                value={formulaExpression}
                onChange={(e) => setFormulaExpression(e.target.value)}
                placeholder="e.g. quantityLitres * ratePerLitre"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 bg-white"
              />
            </div>
          )}

          {fieldType === 'autonumber' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Prefix (e.g. DSL, LR, SLIP)
              </label>
              <input
                value={autoPrefix}
                onChange={(e) => setAutoPrefix(e.target.value)}
                className="w-40 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 bg-white uppercase"
              />
            </div>
          )}

          {!isHelper && fieldType !== 'formula' && fieldType !== 'autonumber' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={required}
                onChange={(e) => setRequired(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>Mark as Mandatory (Required)</span>
            </label>
          )}

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Field</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
