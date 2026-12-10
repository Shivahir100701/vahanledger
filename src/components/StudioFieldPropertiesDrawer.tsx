import React, { useMemo } from 'react';
import {
  Calculator,
  Eye,
  EyeOff,
  Lock,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BUILTIN_FIELD_LIBRARY_META,
  BuiltinAutoFillRule,
  BuiltinAutoFillSourceOption,
  BuiltinAutoFillTriggerMeta,
  BuiltinConditionalRule,
  ErpFormModuleKey,
  FieldAlignment,
  FormFieldConfig,
  FormSectionConfig,
  isVisualHelperFieldType,
} from '../shared/form-config-types';
import { LookupSourceOptionMeta } from '../shared/dev-tools-types';
import {
  isCalculatedEntryField,
  isCoreProtectedEntryField,
  isCoreRequiredEntryField,
} from '../shared/form-presets';
import { validateBuiltinFormulas } from '../shared/formula-engine';

interface StudioFieldPropertiesDrawerProps {
  moduleKey: ErpFormModuleKey;
  field: FormFieldConfig | null;
  allFields: FormFieldConfig[];
  sections: FormSectionConfig[];
  autoFillTriggers: BuiltinAutoFillTriggerMeta[];
  autoFillRules: BuiltinAutoFillRule[];
  conditionalRules: BuiltinConditionalRule[];
  lookupSources: LookupSourceOptionMeta[];
  showInList: boolean;
  showInPrint: boolean;
  supportsPrintPdf: boolean;
  onUpdateField: (fieldKey: string, patch: Partial<FormFieldConfig>) => void;
  onToggleListVisibility: (fieldKey: string, visible: boolean) => void;
  onTogglePrintVisibility: (fieldKey: string, visible: boolean) => void;
  onSetFieldAutoFill: (fieldKey: string, rule: BuiltinAutoFillRule | null) => void;
  onDeleteField: (fieldKey: string) => void;
  onOpenRulesTab: () => void;
  onClose: () => void;
}

function getSourcesForTrigger(
  trigger: BuiltinAutoFillTriggerMeta
): BuiltinAutoFillSourceOption[] {
  if (trigger.sources && trigger.sources.length > 0) {
    return trigger.sources;
  }
  return [
    {
      sourceKey: trigger.sourceModuleKey || trigger.triggerField,
      label: trigger.sourceModuleLabel || trigger.triggerLabel,
      kind: 'master',
      sourceProperties: trigger.sourceProperties || [],
    },
  ];
}

function isChoiceType(t: string): boolean {
  return t === 'select' || t === 'searchable_select' || t === 'multiselect' || t === 'radio';
}

export function StudioFieldPropertiesDrawer({
  moduleKey,
  field,
  allFields,
  sections,
  autoFillTriggers,
  autoFillRules,
  conditionalRules,
  lookupSources,
  showInList,
  showInPrint,
  supportsPrintPdf,
  onUpdateField,
  onToggleListVisibility,
  onTogglePrintVisibility,
  onSetFieldAutoFill,
  onDeleteField,
  onOpenRulesTab,
  onClose,
}: StudioFieldPropertiesDrawerProps) {
  const fieldTypeLabel = useMemo(() => {
    if (!field) return '';
    return (
      BUILTIN_FIELD_LIBRARY_META.find((m) => m.type === field.fieldType)?.label ||
      field.fieldType
    );
  }, [field]);

  const activeAutoFillRule = useMemo(() => {
    if (!field) return null;
    return (
      autoFillRules.find((r) => r.targetFieldKey === field.key && r.enabled !== false) ||
      null
    );
  }, [autoFillRules, field]);

  const relatedConditionalCount = useMemo(() => {
    if (!field) return 0;
    return conditionalRules.filter(
      (r) =>
        r.conditions.some((c) => c.fieldKey === field.key) ||
        r.actions.some((a) => a.targetFieldKey === field.key)
    ).length;
  }, [conditionalRules, field]);

  const formulaValidation = useMemo(() => {
    if (!field || field.fieldType !== 'formula') return null;
    if (!field.formulaExpression?.trim()) return null;
    return validateBuiltinFormulas(allFields);
  }, [field, allFields]);

  if (!field) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 text-center space-y-2">
        <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
          <Sparkles className="w-4 h-4" />
        </div>
        <h3 className="text-xs font-semibold text-slate-800">Field Properties</h3>
        <p className="text-xs text-slate-500 leading-relaxed">
          Click any field on the form canvas to edit its label, width, validation, visibility, or{' '}
          <span className="font-semibold text-slate-700">Auto-Fetch Value</span>.
        </p>
      </div>
    );
  }

  const isCustom = Boolean(field.isCustom || field.key.startsWith('cf_'));
  const isVisual = isVisualHelperFieldType(field.fieldType);
  const isCoreVisible =
    Boolean(field.lockedVisible) || isCoreProtectedEntryField(moduleKey, field.key);
  const isCoreRequired =
    Boolean(field.lockedRequired) || isCoreRequiredEntryField(moduleKey, field.key);
  const isCalculated =
    field.fieldType === 'formula' ||
    field.fieldType === 'autonumber' ||
    isCalculatedEntryField(moduleKey, field.key);

  const canConfigureAutoFetch =
    !isVisual &&
    !isCalculated &&
    autoFillTriggers.some((t) => t.triggerField !== field.key);

  const availableTriggers = autoFillTriggers.filter((t) => t.triggerField !== field.key);

  const selectedTrigger =
    availableTriggers.find((t) => t.triggerField === activeAutoFillRule?.triggerField) ||
    availableTriggers[0] ||
    null;

  const triggerSources = selectedTrigger ? getSourcesForTrigger(selectedTrigger) : [];

  const selectedSource =
    triggerSources.find(
      (s) =>
        s.sourceKey === (activeAutoFillRule?.lookupSource || activeAutoFillRule?.sourceModule)
    ) ||
    triggerSources[0] ||
    null;

  const sourceProps = selectedSource?.sourceProperties || [];
  const selectedProp =
    sourceProps.find((p) => p.key === activeAutoFillRule?.sourceProperty) ||
    sourceProps[0] ||
    null;

  const handleToggleAutoFetch = (enabled: boolean) => {
    if (!enabled) {
      onSetFieldAutoFill(field.key, null);
      return;
    }
    const trig = availableTriggers[0];
    if (!trig) return;
    const sources = getSourcesForTrigger(trig);
    const firstSrc = sources[0];
    const firstProp = firstSrc?.sourceProperties[0];
    if (!firstSrc || !firstProp) return;

    onSetFieldAutoFill(field.key, {
      id: activeAutoFillRule?.id || `af_${field.key}_${Date.now().toString(36)}`,
      enabled: true,
      triggerField: trig.triggerField,
      sourceModule: firstSrc.sourceKey,
      lookupSource: firstSrc.sourceKey,
      lookupKind: firstSrc.kind,
      sourceProperty: firstProp.key,
      targetFieldKey: field.key,
      mode: 'always_overwrite',
      overwriteExisting: true,
    });
  };

  const handleChangeTrigger = (triggerField: string) => {
    const trig = availableTriggers.find((t) => t.triggerField === triggerField);
    if (!trig) return;
    const sources = getSourcesForTrigger(trig);
    const firstSrc = sources[0];
    const firstProp = firstSrc?.sourceProperties[0];
    if (!firstSrc || !firstProp) return;

    onSetFieldAutoFill(field.key, {
      id: activeAutoFillRule?.id || `af_${field.key}_${Date.now().toString(36)}`,
      enabled: true,
      triggerField: trig.triggerField,
      sourceModule: firstSrc.sourceKey,
      lookupSource: firstSrc.sourceKey,
      lookupKind: firstSrc.kind,
      sourceProperty: firstProp.key,
      targetFieldKey: field.key,
      mode: activeAutoFillRule?.mode || 'always_overwrite',
      overwriteExisting: (activeAutoFillRule?.mode || 'always_overwrite') === 'always_overwrite',
    });
  };

  const handleChangeSource = (sourceKey: string) => {
    if (!selectedTrigger) return;
    const src = triggerSources.find((s) => s.sourceKey === sourceKey);
    if (!src) return;
    const firstProp = src.sourceProperties[0];
    if (!firstProp) return;

    onSetFieldAutoFill(field.key, {
      id: activeAutoFillRule?.id || `af_${field.key}_${Date.now().toString(36)}`,
      enabled: true,
      triggerField: selectedTrigger.triggerField,
      sourceModule: src.sourceKey,
      lookupSource: src.sourceKey,
      lookupKind: src.kind,
      sourceProperty: firstProp.key,
      targetFieldKey: field.key,
      mode: activeAutoFillRule?.mode || 'always_overwrite',
      overwriteExisting: (activeAutoFillRule?.mode || 'always_overwrite') === 'always_overwrite',
    });
  };

  const handleChangeProperty = (propKey: string) => {
    if (!activeAutoFillRule) return;
    onSetFieldAutoFill(field.key, {
      ...activeAutoFillRule,
      sourceProperty: propKey,
    });
  };

  const handleChangeMode = (mode: 'only_when_empty' | 'always_overwrite') => {
    if (!activeAutoFillRule) return;
    onSetFieldAutoFill(field.key, {
      ...activeAutoFillRule,
      mode,
      overwriteExisting: mode === 'always_overwrite',
    });
  };

  const selectedLookupMeta =
    field.fieldType === 'lookup'
      ? lookupSources.find((s) => s.sourceKey === field.lookupConfig?.targetSource)
      : null;

  const numericFormulaFields = allFields.filter(
    (f) => f.key !== field.key && !isVisualHelperFieldType(f.fieldType)
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden sticky top-4">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {isCoreVisible && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
            <h3 className="text-xs font-bold text-slate-900 truncate">{field.label}</h3>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
            {fieldTypeLabel} · {isCustom ? 'Custom Field' : isCoreVisible ? 'Protected Core Field' : 'Standard Field'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
          title="Close properties"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Properties Body */}
      <div className="p-4 space-y-5 max-h-[calc(100vh-210px)] overflow-y-auto">
        {/* 1. Basic Settings */}
        <div className="space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Basic Settings
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Field Label
            </label>
            <input
              type="text"
              value={field.label}
              onChange={(e) => onUpdateField(field.key, { label: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {!isVisual && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Placeholder
              </label>
              <input
                type="text"
                value={field.placeholder || ''}
                onChange={(e) => onUpdateField(field.key, { placeholder: e.target.value })}
                placeholder={`Enter ${field.label}...`}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              {field.fieldType === 'info_note' ? 'Note Content' : 'Help Text'}
            </label>
            <input
              type="text"
              value={field.helpText || ''}
              onChange={(e) => onUpdateField(field.key, { helpText: e.target.value })}
              placeholder="Optional guidance shown below this field"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {/* Width & Section */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Section
              </label>
              <select
                value={field.sectionId}
                onChange={(e) => onUpdateField(field.key, { sectionId: e.target.value })}
                className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Field Width
              </label>
              <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                {[
                  { label: '1/3', span: 4 as const },
                  { label: 'Half', span: 6 as const },
                  { label: 'Full', span: 12 as const },
                ].map((opt) => (
                  <button
                    key={opt.span}
                    type="button"
                    onClick={() => onUpdateField(field.key, { colSpan: opt.span })}
                    className={`py-1 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                      field.colSpan === opt.span
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Default Value & Alignment */}
          {!isVisual && !isCalculated && field.fieldType !== 'attachment' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Default Value
                </label>
                <input
                  type="text"
                  value={field.defaultValue || ''}
                  onChange={(e) => onUpdateField(field.key, { defaultValue: e.target.value })}
                  placeholder={field.fieldType === 'date' ? 'e.g. today' : 'Optional'}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Alignment
                </label>
                <select
                  value={field.align}
                  onChange={(e) =>
                    onUpdateField(field.key, { align: e.target.value as FieldAlignment })
                  }
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </div>
            </div>
          )}

          {/* Choice Options */}
          {isCustom && isChoiceType(field.fieldType) && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Dropdown Options (one per line)
              </label>
              <textarea
                rows={4}
                value={(field.options || []).join('\n')}
                onChange={(e) =>
                  onUpdateField(field.key, {
                    options: e.target.value
                      .split(/\n/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder={'Option 1\nOption 2\nOption 3'}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          {/* Custom Lookup Source Config */}
          {isCustom && field.fieldType === 'lookup' && (
            <div className="space-y-2.5 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Lookup Source Module
                </label>
                <select
                  value={field.lookupConfig?.targetSource || 'vehicles'}
                  onChange={(e) => {
                    const nextSrc = lookupSources.find((s) => s.sourceKey === e.target.value);
                    onUpdateField(field.key, {
                      lookupConfig: {
                        targetSource: e.target.value,
                        displayField: nextSrc?.displayFields[0]?.key || 'name',
                      },
                    });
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
              {selectedLookupMeta && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Display Field
                  </label>
                  <select
                    value={
                      field.lookupConfig?.displayField ||
                      selectedLookupMeta.displayFields[0]?.key ||
                      ''
                    }
                    onChange={(e) =>
                      onUpdateField(field.key, {
                        lookupConfig: {
                          targetSource: selectedLookupMeta.sourceKey,
                          displayField: e.target.value,
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    {selectedLookupMeta.displayFields.map((df) => (
                      <option key={df.key} value={df.key}>
                        {df.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Formula Expression Editor */}
          {isCustom && field.fieldType === 'formula' && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <Calculator className="w-3.5 h-3.5 text-blue-700" />
                <span>Formula Expression</span>
              </div>
              <textarea
                rows={2}
                value={field.formulaExpression || ''}
                onChange={(e) =>
                  onUpdateField(field.key, { formulaExpression: e.target.value })
                }
                placeholder="e.g. quantityLitres * ratePerLitre"
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {formulaValidation && !formulaValidation.valid && (
                <p className="text-[11px] text-red-600">{formulaValidation.error}</p>
              )}
              <div className="flex flex-wrap gap-1">
                {numericFormulaFields.slice(0, 10).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() =>
                      onUpdateField(field.key, {
                        formulaExpression: `${field.formulaExpression ? `${field.formulaExpression} ` : ''}${f.key}`,
                      })
                    }
                    className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 cursor-pointer"
                  >
                    + {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 2. Smart Auto-Fetch Value (Directly Inside Field Properties!) */}
        {canConfigureAutoFetch && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Auto-Fetch Value</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Auto-fill from a master record or recent transaction.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(activeAutoFillRule)}
                onClick={() => handleToggleAutoFetch(!activeAutoFillRule)}
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
                  activeAutoFillRule ? 'bg-blue-700' : 'bg-slate-200'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform mt-0.5 ${
                    activeAutoFillRule ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {activeAutoFillRule && selectedTrigger && selectedSource && (
              <div className="space-y-2.5 rounded-lg bg-slate-50 border border-slate-200 p-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    When this field changes
                  </label>
                  <select
                    value={selectedTrigger.triggerField}
                    onChange={(e) => handleChangeTrigger(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {availableTriggers.map((t) => (
                      <option key={t.triggerField} value={t.triggerField}>
                        {t.triggerLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Fetch from
                  </label>
                  <select
                    value={selectedSource.sourceKey}
                    onChange={(e) => handleChangeSource(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {triggerSources.map((src) => (
                      <option key={src.sourceKey} value={src.sourceKey}>
                        {src.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Value to copy
                  </label>
                  <select
                    value={selectedProp?.key || activeAutoFillRule.sourceProperty}
                    onChange={(e) => handleChangeProperty(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {sourceProps.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Update behavior
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-white rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => handleChangeMode('always_overwrite')}
                      className={`py-1 px-2 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                        activeAutoFillRule.mode !== 'only_when_empty'
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Always update
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeMode('only_when_empty')}
                      className={`py-1 px-2 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                        activeAutoFillRule.mode === 'only_when_empty'
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Only if empty
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-slate-600 leading-relaxed pt-0.5">
                  Selecting <span className="font-semibold text-slate-800">{selectedTrigger.triggerLabel}</span>{' '}
                  will auto-fill <span className="font-semibold text-slate-800">{field.label}</span> with{' '}
                  <span className="font-semibold text-slate-800">{selectedProp?.label || activeAutoFillRule.sourceProperty}</span>{' '}
                  from <span className="font-semibold text-slate-800">{selectedSource.label}</span>. Users can still edit manually.
                </p>
              </div>
            )}
          </div>
        )}

        {/* 3. Visibility & Validation */}
        <div className="pt-4 border-t border-slate-200 space-y-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Visibility &amp; Validation
          </div>

          <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
            <span className="flex items-center gap-1.5">
              {field.visible ? <Eye className="w-3.5 h-3.5 text-slate-400" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
              <span>Show on Form</span>
            </span>
            {isCoreVisible ? (
              <span className="text-[11px] text-slate-400 font-medium">Locked</span>
            ) : (
              <input
                type="checkbox"
                checked={field.visible}
                onChange={(e) => onUpdateField(field.key, { visible: e.target.checked })}
                className="rounded border-slate-300 text-blue-700 cursor-pointer"
              />
            )}
          </label>

          {!isVisual && !isCalculated && (
            <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
              <span>Mandatory (Required)</span>
              {isCoreRequired ? (
                <span className="text-[11px] text-slate-400 font-medium">Locked</span>
              ) : (
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(e) => onUpdateField(field.key, { required: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700 cursor-pointer"
                />
              )}
            </label>
          )}

          {!isVisual && !isCalculated && (
            <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
              <span>Read-Only</span>
              <input
                type="checkbox"
                checked={Boolean(field.readOnly)}
                onChange={(e) => onUpdateField(field.key, { readOnly: e.target.checked })}
                className="rounded border-slate-300 text-blue-700 cursor-pointer"
              />
            </label>
          )}

          {isCustom && !isVisual && !isCalculated && field.fieldType !== 'checkbox' && field.fieldType !== 'attachment' && (
            <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
              <span>Unique Value (No Duplicates)</span>
              <input
                type="checkbox"
                checked={Boolean(field.unique)}
                onChange={(e) => onUpdateField(field.key, { unique: e.target.checked })}
                className="rounded border-slate-300 text-blue-700 cursor-pointer"
              />
            </label>
          )}

          {isCustom && !isVisual && (
            <>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                <span>Show in List / Register Table</span>
                <input
                  type="checkbox"
                  checked={showInList}
                  onChange={(e) => onToggleListVisibility(field.key, e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 cursor-pointer"
                />
              </label>

              {supportsPrintPdf && (
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Show in Print / PDF</span>
                  <input
                    type="checkbox"
                    checked={showInPrint}
                    onChange={(e) => onTogglePrintVisibility(field.key, e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 cursor-pointer"
                  />
                </label>
              )}
            </>
          )}
        </div>

        {/* 4. Conditional Rules Link */}
        {!isVisual && (
          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Conditional Rules
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {relatedConditionalCount > 0
                  ? `${relatedConditionalCount} active rule(s) reference this field.`
                  : 'Show/hide or require based on other fields.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenRulesTab}
              className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Rules
            </button>
          </div>
        )}

        {/* Delete Custom Field */}
        {isCustom && (
          <div className="pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => onDeleteField(field.key)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove Custom Field</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
