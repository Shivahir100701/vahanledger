import React from 'react';
import {
  EntryLayoutConfig,
  FormFieldConfig,
  FormSectionConfig,
} from '../shared/form-config-types';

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

export interface DynamicFieldRenderContext {
  field: FormFieldConfig;
  inputClassName: string;
  compact: boolean;
  style: React.CSSProperties;
}

export interface DynamicFieldsGridProps {
  config: EntryLayoutConfig;
  customFields?: Record<string, unknown>;
  onCustomFieldChange?: (key: string, value: unknown) => void;
  renderField: (ctx: DynamicFieldRenderContext) => React.ReactNode;
  readOnlyPreview?: boolean;
}

export function DynamicFieldsGrid({
  config,
  customFields = {},
  onCustomFieldChange,
  renderField,
  readOnlyPreview = false,
}: DynamicFieldsGridProps) {
  const variant = config.formStyleVariant;
  const isMatrix = variant === 'legacy_matrix';
  const isSectioned = variant === 'sectioned_modal';

  const visibleSections = [...config.sections]
    .filter((s) => s.visible)
    .sort((a, b) => a.order - b.order);

  const renderSection = (section: FormSectionConfig) => {
    const sectionFields = [...config.fields]
      .filter((f) => f.visible && f.sectionId === section.id)
      .sort((a, b) => a.order - b.order);

    if (sectionFields.length === 0) return null;

    const containerClass = isSectioned
      ? 'rounded-lg border border-blue-200 bg-white overflow-visible shadow-xs'
      : isMatrix
      ? 'border border-slate-400 bg-slate-50/60 p-2.5 overflow-visible'
      : 'rounded-lg border border-slate-200 bg-white p-3.5 overflow-visible';

    const headerClass = isSectioned
      ? 'px-3.5 py-2 bg-slate-900 text-white text-xs font-bold uppercase tracking-wide rounded-t-md flex items-center justify-between'
      : isMatrix
      ? 'text-[11px] font-extrabold uppercase tracking-wider text-slate-900 border-b border-slate-300 pb-1 mb-2'
      : 'text-xs font-semibold text-slate-800 border-b border-slate-100 pb-1.5 mb-3';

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
              ? `w-full px-2 py-1 text-xs border border-slate-400 rounded-none bg-white focus:outline-none focus:ring-1 focus:ring-slate-900 ${alignClass}`
              : `w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 ${alignClass}`;

            const fieldStyle: React.CSSProperties = field.minHeightPx
              ? { minHeight: `${field.minHeightPx}px` }
              : {};

            const labelClass = isMatrix
              ? 'block text-[10px] font-bold uppercase tracking-wider text-slate-700 mb-0.5 truncate'
              : 'block text-[11px] font-semibold text-slate-700 mb-1 truncate';

            let control: React.ReactNode = null;
            if (field.isCustom) {
              const rawVal = customFields[field.key] ?? '';
              const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal);

              if (field.fieldType === 'textarea') {
                control = (
                  <textarea
                    required={field.required}
                    readOnly={readOnlyPreview}
                    value={strVal}
                    onChange={(e) => onCustomFieldChange?.(field.key, e.target.value)}
                    placeholder={field.placeholder || field.label}
                    style={fieldStyle}
                    className={inputBase}
                  />
                );
              } else if (field.fieldType === 'select') {
                control = (
                  <select
                    required={field.required}
                    disabled={readOnlyPreview}
                    value={strVal}
                    onChange={(e) => onCustomFieldChange?.(field.key, e.target.value)}
                    style={fieldStyle}
                    className={inputBase}
                  >
                    <option value="">Select {field.label}...</option>
                    {(field.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                );
              } else {
                control = (
                  <input
                    type={
                      field.fieldType === 'number'
                        ? 'number'
                        : field.fieldType === 'date'
                        ? 'date'
                        : 'text'
                    }
                    step={field.fieldType === 'number' ? 'any' : undefined}
                    required={field.required}
                    readOnly={readOnlyPreview || field.readOnly}
                    value={strVal}
                    onChange={(e) => onCustomFieldChange?.(field.key, e.target.value)}
                    placeholder={field.placeholder || field.label}
                    style={fieldStyle}
                    className={inputBase}
                  />
                );
              }
            } else {
              control = renderField({
                field,
                inputClassName: inputBase,
                compact: isMatrix,
                style: fieldStyle,
              });
            }

            if (control === null || control === undefined) return null;

            return (
              <div key={field.key} className={spanClass}>
                <label className={`${labelClass} ${alignClass}`}>
                  {field.label}
                  {field.required && <span className="text-red-600 ml-0.5">*</span>}
                </label>
                {control}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return <div className={isMatrix ? 'space-y-2.5' : 'space-y-4'}>{visibleSections.map(renderSection)}</div>;
}
