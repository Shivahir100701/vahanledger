import {
  BuiltinAutoFillRule,
  FormFieldConfig,
  isVisualHelperFieldType,
} from './form-config-types';

export function resolveFieldDefaultValue(
  defaultValue: string | null | undefined,
  fieldType: string
): string | boolean | undefined {
  if (defaultValue === null || defaultValue === undefined) return undefined;
  const trimmed = String(defaultValue).trim();
  if (!trimmed) return undefined;

  const lower = trimmed.toLowerCase();
  if (fieldType === 'date' && lower === 'today') {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (fieldType === 'datetime' && (lower === 'now' || lower === 'today')) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${d}T${hh}:${mm}`;
  }
  if (fieldType === 'time' && lower === 'now') {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
  if (fieldType === 'checkbox') {
    return lower === 'true' || lower === 'yes' || lower === '1';
  }
  return trimmed;
}

export function collectMissingCustomFieldDefaults(
  fields: FormFieldConfig[],
  currentCustomFields: Record<string, unknown>
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  let hasAny = false;
  for (const field of fields) {
    if (!field.isCustom || !field.visible) continue;
    if (isVisualHelperFieldType(field.fieldType)) continue;
    if (field.fieldType === 'formula' || field.fieldType === 'autonumber') continue;
    if (currentCustomFields[field.key] !== undefined) continue;
    const resolved = resolveFieldDefaultValue(field.defaultValue, field.fieldType);
    if (resolved !== undefined) {
      patch[field.key] = resolved;
      hasAny = true;
    }
  }
  return hasAny ? patch : null;
}

function readSourceProperty(
  sourceRecord: Record<string, unknown>,
  sourceProperty: string
): unknown {
  const prop = (sourceProperty || '').trim();
  if (!prop) return undefined;

  // Support dot notation like customFields.cf_zone or fields.mobile
  if (prop.includes('.')) {
    const parts = prop.split('.');
    let curr: unknown = sourceRecord;
    for (const p of parts) {
      if (curr && typeof curr === 'object') {
        curr = (curr as Record<string, unknown>)[p];
      } else {
        curr = undefined;
        break;
      }
    }
    if (curr !== undefined && curr !== null && String(curr).trim() !== '') {
      return curr;
    }
  }

  if (sourceRecord[prop] !== undefined && sourceRecord[prop] !== null) {
    return sourceRecord[prop];
  }

  const nestedFields = sourceRecord.fields as Record<string, unknown> | undefined;
  if (nestedFields && nestedFields[prop] !== undefined && nestedFields[prop] !== null) {
    return nestedFields[prop];
  }

  const cf = sourceRecord.customFields as Record<string, unknown> | undefined;
  if (cf && cf[prop] !== undefined && cf[prop] !== null) {
    return cf[prop];
  }

  return undefined;
}

export function isRecentTransactionLookupSource(sourceKey?: string | null): boolean {
  return Boolean(sourceKey && sourceKey.startsWith('most_recent_'));
}

export function applyBuiltinAutoFillRules(params: {
  rules: BuiltinAutoFillRule[] | undefined | null;
  triggerField: string;
  sourceRecord: Record<string, unknown> | null | undefined;
  currentFormValues?: Record<string, unknown>;
  currentCustomFields?: Record<string, unknown>;
  lookupSource?: string;
}): {
  formPatch: Record<string, string>;
  customFieldsPatch: Record<string, unknown>;
  appliedTargets: string[];
} {
  const {
    rules,
    triggerField,
    sourceRecord,
    currentFormValues = {},
    currentCustomFields = {},
    lookupSource,
  } = params;

  const formPatch: Record<string, string> = {};
  const customFieldsPatch: Record<string, unknown> = {};
  const appliedTargets: string[] = [];

  if (!rules || !Array.isArray(rules) || rules.length === 0 || !sourceRecord) {
    return { formPatch, customFieldsPatch, appliedTargets };
  }

  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    if (rule.triggerField !== triggerField) continue;

    const ruleSource = (rule.lookupSource || rule.sourceModule || '').trim();
    const ruleIsRecent =
      rule.lookupKind === 'recent_transaction' || isRecentTransactionLookupSource(ruleSource);

    if (lookupSource) {
      // Explicit source resolution pass (e.g. async resolver for a specific master or recent transaction source)
      if (ruleSource && ruleSource !== lookupSource) continue;
      if (!ruleSource && isRecentTransactionLookupSource(lookupSource)) continue;
    } else if (ruleIsRecent) {
      // Local synchronous master handlers must NOT evaluate recent-transaction rules against master records
      continue;
    }

    const rawVal = readSourceProperty(sourceRecord, rule.sourceProperty);
    if (rawVal === null || rawVal === undefined) continue;
    const strVal = Array.isArray(rawVal)
      ? rawVal.join(', ')
      : typeof rawVal === 'object'
        ? JSON.stringify(rawVal)
        : String(rawVal).trim();
    if (!strVal) continue;

    const target = (rule.targetFieldKey || '').trim();
    if (!target) continue;

    const isCustomTarget = target.startsWith('cf_');
    const existingVal = isCustomTarget ? currentCustomFields[target] : currentFormValues[target];
    const hasExisting =
      existingVal !== undefined && existingVal !== null && String(existingVal).trim() !== '';

    const shouldOverwrite =
      rule.mode === 'always_overwrite' ||
      (rule.mode !== 'only_when_empty' && Boolean(rule.overwriteExisting));

    if (hasExisting && !shouldOverwrite) {
      continue;
    }

    if (isCustomTarget) {
      customFieldsPatch[target] = Array.isArray(rawVal) || typeof rawVal === 'boolean' ? rawVal : strVal;
    } else {
      formPatch[target] = strVal;
    }
    appliedTargets.push(target);
  }

  return { formPatch, customFieldsPatch, appliedTargets };
}
