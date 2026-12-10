import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Download,
  FileText,
  Info,
  Lock,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  EntryLayoutConfig,
  ErpFormModuleKey,
  FormFieldConfig,
  FormSectionConfig,
  isVisualHelperFieldType,
} from '../shared/form-config-types';
import {
  applyBuiltinAutoFillRules,
  resolveFieldDefaultValue,
} from '../shared/builtin-autofill';
import {
  evaluateConditionalRules,
  recomputeBuiltinFormulas,
} from '../shared/formula-engine';
import { SearchableSelect, SelectOption } from './SearchableSelect';

const COL_SPAN_CLASS: Record<number, string> = {
  2: 'col-span-12 sm:col-span-6 md:col-span-2',
  3: 'col-span-12 sm:col-span-6 md:col-span-3',
  4: 'col-span-12 sm:col-span-6 md:col-span-4',
  6: 'col-span-12 md:col-span-6',
  8: 'col-span-12 md:col-span-8',
  9: 'col-span-12 md:col-span-9',
  12: 'col-span-12',
};

const ALIGN_CLASS: Record<string, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

const SPACING_GAP_CLASS: Record<string, string> = {
  compact: 'gap-2',
  normal: 'gap-3.5',
  relaxed: 'gap-5',
};

interface LookupOptionWithFields extends SelectOption {
  fields?: Record<string, unknown>;
}

export interface DynamicFieldRenderContext {
  field: FormFieldConfig;
  inputClassName: string;
  compact: boolean;
  style: React.CSSProperties;
  disabled?: boolean;
  required?: boolean;
}

export interface DynamicFieldsGridProps {
  config: EntryLayoutConfig;
  moduleKey?: ErpFormModuleKey;
  customFields?: Record<string, unknown>;
  standardValues?: Record<string, unknown>;
  onCustomFieldChange?: (key: string, value: unknown) => void;
  onStandardFieldChange?: (key: string, value: unknown) => void;
  onBatchValuesChange?: (patch: {
    standardPatch?: Record<string, string>;
    customPatch?: Record<string, unknown>;
  }) => void;
  onValidationStateChange?: (state: { warnings: string[]; blockErrors: string[] }) => void;
  renderField: (ctx: DynamicFieldRenderContext) => React.ReactNode;
  readOnlyPreview?: boolean;
}

const DEFAULT_AUTOFETCH_SOURCE_BY_TRIGGER: Record<string, string> = {
  vehicleId: 'vehicles',
  assignedVehicleId: 'vehicles',
  driverId: 'drivers',
  customerId: 'customers',
  billingPartyId: 'customers',
  linkedCustomerId: 'customers',
  consignorId: 'consignors_consignees',
  consigneeId: 'consignors_consignees',
  supplierId: 'suppliers',
  pumpSupplierId: 'suppliers',
};

export function DynamicFieldsGrid({
  config,
  moduleKey,
  customFields = {},
  standardValues = {},
  onCustomFieldChange,
  onStandardFieldChange,
  onBatchValuesChange,
  onValidationStateChange,
  renderField,
  readOnlyPreview = false,
}: DynamicFieldsGridProps) {
  const variant = config.formStyleVariant;
  const isMatrix = variant === 'legacy_matrix';
  const isSectioned = variant === 'sectioned_modal';

  const [lookupOptionsByCacheKey, setLookupOptionsByCacheKey] = useState<
    Record<string, LookupOptionWithFields[]>
  >({});
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [autoFilledNotes, setAutoFilledNotes] = useState<Record<string, string>>({});
  const lastSetValueSigRef = useRef<string>('');
  const lastValidationSigRef = useRef<string>('');
  const prevTriggerValuesRef = useRef<Record<string, string>>({});
  const triggersInitializedRef = useRef(false);
  const autoFetchSeqRef = useRef(0);
  const latestValuesRef = useRef({ standardValues, customFields });
  latestValuesRef.current = { standardValues, customFields };

  // Combined live state for formulas and conditional rules
  const combinedValues = useMemo<Record<string, unknown>>(
    () => ({
      ...standardValues,
      ...customFields,
    }),
    [standardValues, customFields]
  );

  // Universal Live Auto-Fetch Watcher for Standard Trigger Fields (Master + Recent Transaction Lookups)
  const enabledStandardAutoFillRules = useMemo(
    () =>
      (config.autoFillRules || []).filter(
        (r) =>
          r &&
          r.enabled !== false &&
          r.triggerField &&
          !r.triggerField.startsWith('cf_') &&
          r.sourceProperty &&
          r.targetFieldKey
      ),
    [config.autoFillRules]
  );

  const watchedTriggerSignature = useMemo(() => {
    const keys = Array.from(new Set(enabledStandardAutoFillRules.map((r) => r.triggerField))).sort();
    return keys
      .map((k) => {
        const raw = standardValues[k];
        return `${k}=${raw === null || raw === undefined ? '' : String(raw).trim()}`;
      })
      .join('|');
  }, [enabledStandardAutoFillRules, standardValues]);

  useEffect(() => {
    if (readOnlyPreview || enabledStandardAutoFillRules.length === 0) return;

    const triggerKeys = Array.from(
      new Set(enabledStandardAutoFillRules.map((r) => r.triggerField))
    );

    if (!triggersInitializedRef.current) {
      const initSnap: Record<string, string> = {};
      for (const k of triggerKeys) {
        const raw = standardValues[k];
        initSnap[k] = raw === null || raw === undefined ? '' : String(raw).trim();
      }
      prevTriggerValuesRef.current = initSnap;
      triggersInitializedRef.current = true;
      return;
    }

    const changedTriggers: Array<{ triggerField: string; value: string }> = [];
    for (const k of triggerKeys) {
      const raw = standardValues[k];
      const curr = raw === null || raw === undefined ? '' : String(raw).trim();
      const prev = prevTriggerValuesRef.current[k] ?? '';
      if (curr !== prev) {
        prevTriggerValuesRef.current[k] = curr;
        if (curr) {
          changedTriggers.push({ triggerField: k, value: curr });
        }
      }
    }

    if (changedTriggers.length === 0) return;

    const seq = ++autoFetchSeqRef.current;

    void (async () => {
      for (const item of changedTriggers) {
        const rulesForTrigger = enabledStandardAutoFillRules.filter(
          (r) => r.triggerField === item.triggerField
        );
        const bySource = new Map<string, typeof rulesForTrigger>();
        for (const r of rulesForTrigger) {
          const src =
            (r.lookupSource || r.sourceModule || '').trim() ||
            DEFAULT_AUTOFETCH_SOURCE_BY_TRIGGER[item.triggerField] ||
            '';
          if (!src) continue;
          const bucket = bySource.get(src) || [];
          bucket.push(r);
          bySource.set(src, bucket);
        }

        for (const [sourceKey, rulesForSource] of bySource.entries()) {
          try {
            const resp = await apiRequest<{
              found: boolean;
              sourceLabel?: string;
              record: Record<string, unknown> | null;
            }>(
              `/api/form-configs/resolve-autofetch?source=${encodeURIComponent(
                sourceKey
              )}&value=${encodeURIComponent(item.value)}`
            );
            if (seq !== autoFetchSeqRef.current) return;
            if (!resp?.found || !resp.record) continue;

            const { standardValues: latestStd, customFields: latestCf } = latestValuesRef.current;
            const applied = applyBuiltinAutoFillRules({
              rules: rulesForSource,
              triggerField: item.triggerField,
              sourceRecord: resp.record,
              currentFormValues: latestStd,
              currentCustomFields: latestCf,
              lookupSource: sourceKey,
            });

            const hasStd = Object.keys(applied.formPatch).length > 0;
            const hasCf = Object.keys(applied.customFieldsPatch).length > 0;
            if (!hasStd && !hasCf) continue;

            if (onBatchValuesChange) {
              onBatchValuesChange({
                ...(hasStd ? { standardPatch: applied.formPatch } : {}),
                ...(hasCf ? { customPatch: applied.customFieldsPatch } : {}),
              });
            } else {
              for (const [k, v] of Object.entries(applied.customFieldsPatch)) {
                onCustomFieldChange?.(k, v);
              }
              for (const [k, v] of Object.entries(applied.formPatch)) {
                onStandardFieldChange?.(k, v);
              }
            }

            if (applied.appliedTargets.length > 0) {
              const sourceCaption = resp.sourceLabel
                ? `Auto-filled from ${resp.sourceLabel}`
                : 'Auto-filled';
              setAutoFilledNotes((prev) => {
                const next = { ...prev };
                for (const t of applied.appliedTargets) {
                  next[t] = sourceCaption;
                }
                return next;
              });
            }
          } catch {
            // Non-fatal: user can still fill manually
          }
        }
      }
    })();
  }, [
    watchedTriggerSignature,
    enabledStandardAutoFillRules,
    onBatchValuesChange,
    onCustomFieldChange,
    onStandardFieldChange,
    readOnlyPreview,
    standardValues,
  ]);

  // Apply defaults for new custom fields on entry
  useEffect(() => {
    if (readOnlyPreview) return;
    const missingPatch: Record<string, unknown> = {};
    let hasMissing = false;
    for (const field of config.fields) {
      if (!field.isCustom || !field.visible) continue;
      if (
        isVisualHelperFieldType(field.fieldType) ||
        field.fieldType === 'formula' ||
        field.fieldType === 'autonumber'
      ) {
        continue;
      }
      if (customFields[field.key] !== undefined) continue;
      const resolved = resolveFieldDefaultValue(field.defaultValue, field.fieldType);
      if (resolved !== undefined) {
        missingPatch[field.key] = resolved;
        hasMissing = true;
      }
    }
    if (!hasMissing) return;
    if (onBatchValuesChange) {
      onBatchValuesChange({ customPatch: missingPatch });
    } else if (onCustomFieldChange) {
      for (const [k, v] of Object.entries(missingPatch)) {
        onCustomFieldChange(k, v);
      }
    }
  }, [config.fields, customFields, onCustomFieldChange, onBatchValuesChange, readOnlyPreview]);

  // Load lookup options for any visible custom lookup fields
  const lookupCacheKeysNeeded = useMemo(() => {
    const keys: Array<{ cacheKey: string; source: string; displayField: string }> = [];
    const seen = new Set<string>();
    for (const f of config.fields) {
      if (!f.isCustom || f.fieldType !== 'lookup') continue;
      const src = f.lookupConfig?.targetSource;
      if (!src) continue;
      const disp = f.lookupConfig?.displayField || '';
      const cacheKey = `${src}::${disp}`;
      if (!seen.has(cacheKey)) {
        seen.add(cacheKey);
        keys.push({ cacheKey, source: src, displayField: disp });
      }
    }
    return keys;
  }, [config.fields]);

  useEffect(() => {
    let active = true;
    for (const item of lookupCacheKeysNeeded) {
      if (lookupOptionsByCacheKey[item.cacheKey]) continue;
      const qs = item.displayField
        ? `?displayField=${encodeURIComponent(item.displayField)}`
        : '';
      apiRequest<LookupOptionWithFields[]>(
        `/api/form-configs/lookup-options/${encodeURIComponent(item.source)}${qs}`
      )
        .then((opts) => {
          if (!active) return;
          setLookupOptionsByCacheKey((prev) => ({
            ...prev,
            [item.cacheKey]: Array.isArray(opts) ? opts : [],
          }));
        })
        .catch(() => {
          if (!active) return;
          setLookupOptionsByCacheKey((prev) => ({
            ...prev,
            [item.cacheKey]: [],
          }));
        });
    }
    return () => {
      active = false;
    };
  }, [lookupCacheKeysNeeded, lookupOptionsByCacheKey]);

  // Evaluate IF / THEN conditional rules live
  const condEval = useMemo(
    () => evaluateConditionalRules(config.conditionalRules, combinedValues, config.fields || []),
    [config.conditionalRules, combinedValues, config.fields]
  );

  // Recompute formula fields live
  const formulaRes = useMemo(
    () =>
      recomputeBuiltinFormulas({
        fields: config.fields || [],
        standardValues,
        customFields,
      }),
    [config.fields, standardValues, customFields]
  );

  const warningMessages = useMemo(
    () => condEval.warnings.map((w) => w.message),
    [condEval.warnings]
  );
  const blockErrorMessages = useMemo(
    () => condEval.blockingErrors.map((b) => b.message),
    [condEval.blockingErrors]
  );

  // Sync changed formula custom field values upstream
  useEffect(() => {
    if (readOnlyPreview) return;
    const customPatch = formulaRes.customFieldsPatch;
    const standardPatch = formulaRes.standardPatch;
    const hasCustom = Object.keys(customPatch).length > 0;
    const hasStd = Object.keys(standardPatch).length > 0;
    if (!hasCustom && !hasStd) return;

    if (onBatchValuesChange) {
      onBatchValuesChange({
        ...(hasStd ? { standardPatch } : {}),
        ...(hasCustom ? { customPatch } : {}),
      });
    } else {
      for (const [k, v] of Object.entries(customPatch)) {
        onCustomFieldChange?.(k, v);
      }
      for (const [k, v] of Object.entries(standardPatch)) {
        onStandardFieldChange?.(k, v);
      }
    }
  }, [
    formulaRes,
    onBatchValuesChange,
    onCustomFieldChange,
    onStandardFieldChange,
    readOnlyPreview,
  ]);

  // Sync conditional set_value actions cleanly without infinite loops
  useEffect(() => {
    if (readOnlyPreview) return;
    const entries = Object.entries(condEval.setValues);
    if (entries.length === 0) {
      lastSetValueSigRef.current = '';
      return;
    }
    const sig = JSON.stringify(entries);
    if (sig === lastSetValueSigRef.current) return;

    const standardPatch: Record<string, string> = {};
    const customPatch: Record<string, unknown> = {};
    let any = false;
    for (const [key, val] of entries) {
      if (key.startsWith('cf_')) {
        if (String(customFields[key] ?? '') !== String(val ?? '')) {
          customPatch[key] = val;
          any = true;
        }
      } else {
        if (String(standardValues[key] ?? '') !== String(val ?? '')) {
          standardPatch[key] = val;
          any = true;
        }
      }
    }
    lastSetValueSigRef.current = sig;
    if (!any) return;

    if (onBatchValuesChange) {
      onBatchValuesChange({ standardPatch, customPatch });
    } else {
      for (const [k, v] of Object.entries(customPatch)) {
        onCustomFieldChange?.(k, v);
      }
      for (const [k, v] of Object.entries(standardPatch)) {
        onStandardFieldChange?.(k, v);
      }
    }
  }, [
    condEval.setValues,
    customFields,
    standardValues,
    onBatchValuesChange,
    onCustomFieldChange,
    onStandardFieldChange,
    readOnlyPreview,
  ]);

  // Notify parent of conditional warnings / block errors
  useEffect(() => {
    if (!onValidationStateChange) return;
    const sig = JSON.stringify({
      w: warningMessages,
      e: blockErrorMessages,
    });
    if (sig === lastValidationSigRef.current) return;
    lastValidationSigRef.current = sig;
    onValidationStateChange({
      warnings: warningMessages,
      blockErrors: blockErrorMessages,
    });
  }, [warningMessages, blockErrorMessages, onValidationStateChange]);

  const applyCustomChange = (key: string, value: unknown) => {
    setAutoFilledNotes((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (onBatchValuesChange) {
      onBatchValuesChange({ customPatch: { [key]: value } });
    } else {
      onCustomFieldChange?.(key, value);
    }
  };

  const handleCustomLookupChange = (field: FormFieldConfig, val: string) => {
    const src = field.lookupConfig?.targetSource || '';
    const disp = field.lookupConfig?.displayField || '';
    const opts = lookupOptionsByCacheKey[`${src}::${disp}`] || [];
    const selected = opts.find((o) => o.value === val);

    const customPatch: Record<string, unknown> = {
      [field.key]: val,
      [`${field.key}__label`]: selected?.label || '',
    };
    let standardPatch: Record<string, string> = {};

    if (selected) {
      // Combine global autoFillRules on this trigger + per-field lookupConfig autoFillRules
      const combinedRules = [
        ...(config.autoFillRules || []),
        ...((field.lookupConfig?.autoFillRules || []).map((r, idx) => ({
          id: `field_lu_${field.key}_${idx}`,
          enabled: true,
          triggerField: field.key,
          sourceProperty: r.sourceField,
          targetFieldKey: r.targetFieldKey,
          mode: r.mode || (r.overwriteExisting ? 'always_overwrite' : 'only_when_empty'),
        }))),
      ];
      const sourceObj: Record<string, unknown> = {
        ...(selected.fields || {}),
        id: selected.value,
        label: selected.label,
        subLabel: selected.subLabel,
      };
      const applied = applyBuiltinAutoFillRules({
        rules: combinedRules,
        triggerField: field.key,
        sourceRecord: sourceObj,
        currentFormValues: standardValues,
        currentCustomFields: { ...customFields, ...customPatch },
      });
      Object.assign(customPatch, applied.customFieldsPatch);
      standardPatch = applied.formPatch;
    }

    if (onBatchValuesChange) {
      onBatchValuesChange({ standardPatch, customPatch });
    } else {
      for (const [k, v] of Object.entries(customPatch)) {
        onCustomFieldChange?.(k, v);
      }
      for (const [k, v] of Object.entries(standardPatch)) {
        onStandardFieldChange?.(k, v);
      }
    }
  };

  const handleAttachmentUpload = async (field: FormFieldConfig, file: File | null) => {
    if (!file) return;
    setUploadError(null);
    if (file.size > 4 * 1024 * 1024) {
      setUploadError(`"${file.name}" exceeds the 4 MB attachment limit.`);
      return;
    }
    try {
      setUploadingKey(field.key);
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      const saved = await apiRequest<{
        docId: number;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
      }>('/api/form-configs/attachments', {
        method: 'POST',
        body: {
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
          moduleKey,
        },
      });
      applyCustomChange(field.key, saved);
    } catch (err: any) {
      setUploadError(err?.message || 'Failed to upload attachment.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleAttachmentDownload = async (docId: number, fallbackName: string) => {
    try {
      const res = await apiRequest<{ fileName: string; dataBase64: string }>(
        `/api/form-configs/attachments/${docId}`
      );
      const link = document.createElement('a');
      link.href = res.dataBase64;
      link.download = res.fileName || fallbackName || 'attachment';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err: any) {
      setUploadError(err?.message || 'Failed to download attachment.');
    }
  };

  const visibleSections = [...config.sections]
    .filter((s) => s.visible)
    .sort((a, b) => a.order - b.order);

  const renderCustomControl = (
    field: FormFieldConfig,
    inputBase: string,
    fieldStyle: React.CSSProperties,
    effectiveRequired: boolean,
    effectiveLocked: boolean
  ): React.ReactNode => {
    const rawVal = customFields[field.key];
    const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal);
    const disabled = readOnlyPreview || effectiveLocked || Boolean(field.readOnly);

    if (field.fieldType === 'section_header') {
      return (
        <div className="pt-1 pb-0.5 border-b border-slate-200 dark:border-slate-800">
          <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">{field.label}</h4>
          {field.helpText && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{field.helpText}</p>
          )}
        </div>
      );
    }

    if (field.fieldType === 'divider') {
      return <hr className="border-slate-200 dark:border-slate-800 my-1" />;
    }

    if (field.fieldType === 'info_note') {
      return (
        <div className="flex items-start gap-2 rounded-md border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs text-blue-900 dark:text-blue-200">
          <Info className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">{field.label}</div>
            {(field.defaultValue || field.helpText) && (
              <div className="text-[11px] text-blue-800 dark:text-blue-300 mt-0.5">
                {field.defaultValue || field.helpText}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (field.fieldType === 'textarea') {
      return (
        <textarea
          required={effectiveRequired}
          readOnly={disabled}
          value={strVal}
          onChange={(e) => applyCustomChange(field.key, e.target.value)}
          placeholder={field.placeholder || field.label}
          style={fieldStyle}
          className={`${inputBase} ${disabled ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`}
        />
      );
    }

    if (field.fieldType === 'select') {
      return (
        <select
          required={effectiveRequired}
          disabled={disabled}
          value={strVal}
          onChange={(e) => applyCustomChange(field.key, e.target.value)}
          style={fieldStyle}
          className={`${inputBase} ${disabled ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`}
        >
          <option value="">Select {field.label}...</option>
          {(field.options || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (field.fieldType === 'searchable_select') {
      const opts: SelectOption[] = (field.options || []).map((o) => ({ value: o, label: o }));
      return (
        <SearchableSelect
          options={opts}
          value={strVal}
          onChange={(val) => applyCustomChange(field.key, val)}
          placeholder={field.placeholder || `Select ${field.label}...`}
          compact={isMatrix}
          required={effectiveRequired}
          disabled={disabled}
        />
      );
    }

    if (field.fieldType === 'multiselect') {
      const selectedArr = Array.isArray(rawVal)
        ? rawVal.map((x) => String(x))
        : strVal
          ? strVal.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      return (
        <div className="flex flex-wrap gap-1.5 p-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          {(field.options || []).length === 0 ? (
            <span className="text-[11px] text-slate-400 dark:text-slate-500">No options configured</span>
          ) : (
            (field.options || []).map((opt) => {
              const checked = selectedArr.includes(opt);
              return (
                <label
                  key={opt}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                    checked
                      ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                  } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? Array.from(new Set([...selectedArr, opt]))
                        : selectedArr.filter((x) => x !== opt);
                      applyCustomChange(field.key, next);
                    }}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
                  />
                  <span>{opt}</span>
                </label>
              );
            })
          )}
        </div>
      );
    }

    if (field.fieldType === 'radio') {
      return (
        <div className="flex flex-wrap gap-3 py-1">
          {(field.options || []).map((opt) => (
            <label
              key={opt}
              className={`inline-flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200 ${
                disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="radio"
                name={`cf_radio_${field.key}`}
                value={opt}
                disabled={disabled}
                required={effectiveRequired}
                checked={strVal === opt}
                onChange={() => applyCustomChange(field.key, opt)}
                className="text-blue-700"
              />
              <span>{opt}</span>
            </label>
          ))}
        </div>
      );
    }

    if (field.fieldType === 'checkbox') {
      const checked =
        rawVal === true || rawVal === 'true' || rawVal === '1' || rawVal === 1 || rawVal === 'yes';
      return (
        <label
          className={`inline-flex items-center gap-2 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 ${
            disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          <input
            type="checkbox"
            disabled={disabled}
            required={effectiveRequired}
            checked={checked}
            onChange={(e) => applyCustomChange(field.key, e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-600 text-blue-700 w-4 h-4"
          />
          <span>{field.placeholder || field.label}</span>
        </label>
      );
    }

    if (field.fieldType === 'lookup') {
      const src = field.lookupConfig?.targetSource || '';
      const disp = field.lookupConfig?.displayField || '';
      const opts = lookupOptionsByCacheKey[`${src}::${disp}`] || [];
      return (
        <SearchableSelect
          options={opts}
          value={strVal}
          onChange={(val) => handleCustomLookupChange(field, val)}
          placeholder={field.placeholder || `Select ${field.label}...`}
          compact={isMatrix}
          required={effectiveRequired}
          disabled={disabled}
        />
      );
    }

    if (field.fieldType === 'formula') {
      const computedVal = Object.prototype.hasOwnProperty.call(
        formulaRes.customFieldsPatch,
        field.key
      )
        ? formulaRes.customFieldsPatch[field.key]
        : rawVal;
      const displayVal =
        computedVal === undefined || computedVal === null || computedVal === ''
          ? '0'
          : String(computedVal);
      return (
        <div className="relative">
          <input
            type="text"
            readOnly
            value={displayVal}
            title={field.formulaExpression ? `Formula: ${field.formulaExpression}` : undefined}
            style={fieldStyle}
            className={`${inputBase} bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 font-mono font-semibold tabular-nums pr-7`}
          />
          <Lock className="w-3 h-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>
      );
    }

    if (field.fieldType === 'autonumber') {
      const prefix = field.autoNumberConfig?.prefix || 'REF';
      const pad = Math.max(1, Number(field.autoNumberConfig?.padding || 4));
      const start = Math.max(1, Number(field.autoNumberConfig?.startNumber || 1));
      const previewSeq = `${prefix}-${String(start).padStart(pad, '0')}`;
      return (
        <input
          type="text"
          readOnly
          value={strVal}
          placeholder={strVal ? strVal : `Auto (${previewSeq})`}
          style={fieldStyle}
          className={`${inputBase} bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 font-mono tabular-nums`}
        />
      );
    }

    if (field.fieldType === 'attachment') {
      const attObj =
        rawVal && typeof rawVal === 'object'
          ? (rawVal as { docId?: number; fileName?: string; sizeBytes?: number })
          : null;
      const docId = attObj?.docId ? Number(attObj.docId) : Number(rawVal) || 0;
      const fileName = attObj?.fileName || (docId ? `Document #${docId}` : '');

      return (
        <div className="flex flex-wrap items-center gap-2 p-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          {docId > 0 ? (
            <>
              <div className="flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200 min-w-0 flex-1">
                <FileText className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                <span className="truncate font-medium">{fileName}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleAttachmentDownload(docId, fileName)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>View</span>
              </button>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => applyCustomChange(field.key, '')}
                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  title="Remove attachment"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          ) : (
            <label
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 ${
                disabled || uploadingKey === field.key ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingKey === field.key ? 'Uploading...' : 'Attach File / Image'}</span>
              <input
                type="file"
                disabled={disabled || uploadingKey === field.key}
                onChange={(e) => void handleAttachmentUpload(field, e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          )}
        </div>
      );
    }

    if (field.fieldType === 'currency') {
      return (
        <div className="relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            ₹
          </span>
          <input
            type="number"
            step="0.01"
            required={effectiveRequired}
            readOnly={disabled}
            value={strVal}
            onChange={(e) => applyCustomChange(field.key, e.target.value)}
            placeholder={field.placeholder || '0.00'}
            style={fieldStyle}
            className={`${inputBase} pl-6 tabular-nums ${disabled ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`}
          />
        </div>
      );
    }

    if (field.fieldType === 'percentage') {
      return (
        <div className="relative">
          <input
            type="number"
            step="0.01"
            required={effectiveRequired}
            readOnly={disabled}
            value={strVal}
            onChange={(e) => applyCustomChange(field.key, e.target.value)}
            placeholder={field.placeholder || '0'}
            style={fieldStyle}
            className={`${inputBase} pr-6 tabular-nums ${disabled ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`}
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            %
          </span>
        </div>
      );
    }

    const htmlInputType =
      field.fieldType === 'number' || field.fieldType === 'decimal'
        ? 'number'
        : field.fieldType === 'date'
        ? 'date'
        : field.fieldType === 'time'
        ? 'time'
        : field.fieldType === 'datetime'
        ? 'datetime-local'
        : field.fieldType === 'email'
        ? 'email'
        : field.fieldType === 'phone'
        ? 'tel'
        : field.fieldType === 'url'
        ? 'url'
        : 'text';

    return (
      <input
        type={htmlInputType}
        step={
          field.fieldType === 'decimal'
            ? '0.01'
            : field.fieldType === 'number'
            ? 'any'
            : undefined
        }
        required={effectiveRequired}
        readOnly={disabled}
        value={strVal}
        onChange={(e) => applyCustomChange(field.key, e.target.value)}
        placeholder={field.placeholder || field.label}
        style={fieldStyle}
        className={`${inputBase} ${
          field.fieldType === 'number' || field.fieldType === 'decimal' ? 'tabular-nums' : ''
        } ${disabled ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`}
      />
    );
  };

  const renderSection = (section: FormSectionConfig) => {
    const sectionFields = [...config.fields]
      .filter((f) => {
        if (f.sectionId !== section.id) return false;
        if (f.lockedVisible) return true;
        if (condEval.hiddenFields.has(f.key)) return false;
        if (condEval.shownFields.has(f.key)) return true;
        return f.visible;
      })
      .sort((a, b) => a.order - b.order);

    if (sectionFields.length === 0) return null;

    const containerClass = isSectioned
      ? 'rounded-lg border border-blue-200 dark:border-blue-800/70 bg-white dark:bg-slate-900 overflow-visible shadow-xs'
      : isMatrix
      ? 'border border-slate-400 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900 p-2.5 overflow-visible'
      : 'rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 overflow-visible';

    const headerClass = isSectioned
      ? 'px-3.5 py-2 bg-slate-900 dark:bg-slate-950 text-white text-xs font-bold uppercase tracking-wide rounded-t-md flex items-center justify-between border-b border-transparent dark:border-slate-800'
      : isMatrix
      ? 'text-[11px] font-extrabold uppercase tracking-wider text-slate-900 dark:text-slate-100 border-b border-slate-300 dark:border-slate-700 pb-1 mb-2'
      : 'text-xs font-semibold text-slate-800 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-1.5 mb-3';

    const bodyPadding = isSectioned ? 'p-3.5' : '';
    const gapClass = isMatrix ? 'gap-2' : SPACING_GAP_CLASS[section.spacing] || 'gap-3.5';

    return (
      <div key={section.id} className={containerClass}>
        <div className={headerClass}>{section.title}</div>
        <div className={`${bodyPadding} grid grid-cols-12 ${gapClass}`}>
          {sectionFields.map((field) => {
            const spanClass = COL_SPAN_CLASS[field.colSpan] || 'col-span-12 md:col-span-6';
            const alignClass = ALIGN_CLASS[field.align] || 'text-left';
            const inputBase = isMatrix
              ? `w-full px-2 py-1 text-xs border border-slate-400 dark:border-slate-700 rounded-none bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-slate-400 ${alignClass}`
              : `w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 ${alignClass}`;

            const fieldStyle: React.CSSProperties = field.minHeightPx
              ? { minHeight: `${field.minHeightPx}px` }
              : {};

            const labelClass = isMatrix
              ? 'block text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-0.5 truncate'
              : 'block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1 truncate';

            const effectiveRequired =
              Boolean(field.lockedRequired) ||
              condEval.requiredFields.has(field.key) ||
              (field.required && !condEval.optionalFields.has(field.key));

            const effectiveLocked =
              (condEval.lockedFields.has(field.key) && !condEval.unlockedFields.has(field.key)) ||
              Boolean(field.readOnly);

            const isCustomField = Boolean(field.isCustom || field.key.startsWith('cf_'));

            if (isCustomField && isVisualHelperFieldType(field.fieldType)) {
              return (
                <div key={field.key} className={spanClass}>
                  {renderCustomControl(field, inputBase, fieldStyle, false, false)}
                </div>
              );
            }

            let control: React.ReactNode = null;
            if (isCustomField) {
              control = renderCustomControl(
                field,
                inputBase,
                fieldStyle,
                effectiveRequired,
                effectiveLocked
              );
            } else {
              const effField: FormFieldConfig = {
                ...field,
                required: effectiveRequired,
                readOnly: effectiveLocked,
              };
              control = renderField({
                field: effField,
                inputClassName: `${inputBase} ${effectiveLocked ? 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400' : ''}`,
                compact: isMatrix,
                style: fieldStyle,
                disabled: effectiveLocked,
                required: effectiveRequired,
              });
            }

            if (control === null || control === undefined) return null;

            return (
              <div key={field.key} className={spanClass}>
                {field.fieldType !== 'checkbox' && (
                  <label className={`${labelClass} ${alignClass}`}>
                    {field.label}
                    {effectiveRequired && <span className="text-red-600 dark:text-red-400 ml-0.5">*</span>}
                  </label>
                )}
                {control}
                {autoFilledNotes[field.key] && (
                  <p className="mt-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400 leading-tight">
                    {autoFilledNotes[field.key]} (editable)
                  </p>
                )}
                {field.helpText && (
                  <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                    {field.helpText}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className={isMatrix ? 'space-y-2.5' : 'space-y-4'}>
      {uploadError && (
        <div className="px-3 py-2 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {warningMessages.length > 0 && (
        <div className="space-y-1">
          {warningMessages.map((msg, idx) => (
            <div
              key={idx}
              className="px-3 py-2 rounded-md border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {blockErrorMessages.length > 0 && (
        <div className="space-y-1">
          {blockErrorMessages.map((msg, idx) => (
            <div
              key={idx}
              className="px-3 py-2 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-300 flex items-center gap-2"
            >
              <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {visibleSections.map(renderSection)}
    </div>
  );
}
