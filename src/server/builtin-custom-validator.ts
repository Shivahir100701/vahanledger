import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customers,
  dieselEntries,
  documents,
  drivers,
  formConfigs,
  freightRates,
  lrs,
  purchaseBills,
  referenceMasters,
  suppliers,
  vehicleExpenses,
  vehicles,
  vouchers,
} from '../db/schema.ts';
import {
  EntryLayoutConfig,
  ErpFormModuleKey,
  FieldAutoNumberConfig,
  isVisualHelperFieldType,
} from '../shared/form-config-types.ts';
import { buildDefaultTemplatesForModule } from '../shared/form-presets.ts';
import { resolveFieldDefaultValue } from '../shared/builtin-autofill.ts';
import {
  evaluateConditionalRules,
  recomputeBuiltinFormulas,
} from '../shared/formula-engine.ts';
import { getLookupOptionsForSource } from './custom-module-service.ts';

type TableWithCustomFields = {
  id: any;
  companyId: any;
  customFields: any;
};

function getTableForBuiltinModule(
  moduleKey: ErpFormModuleKey
): TableWithCustomFields | null {
  switch (moduleKey) {
    case 'loading':
    case 'lr_entry':
    case 'unloading':
      return lrs;
    case 'diesel_entry':
      return dieselEntries;
    case 'vehicle_expense':
      return vehicleExpenses;
    case 'purchase_bill':
      return purchaseBills;
    case 'voucher_entry':
      return vouchers;
    case 'chart_of_accounts':
      return accounts;
    case 'vehicle_master':
      return vehicles;
    case 'driver_master':
      return drivers;
    case 'customer_master':
      return customers;
    case 'consignor_consignee':
      return consignorsConsignees;
    case 'supplier_master':
      return suppliers;
    case 'freight_rates':
      return freightRates;
    case 'reference_masters':
      return referenceMasters;
    case 'billing':
    default:
      return null;
  }
}

export async function validateBuiltinCustomFields(params: {
  companyId: number;
  moduleKey: ErpFormModuleKey;
  mode: 'entry' | 'edit';
  rawCustomFields?: Record<string, unknown> | null;
  existingCustomFields?: Record<string, unknown> | null;
  standardValues?: Record<string, unknown> | null;
  excludeRecordId?: number;
}): Promise<
  | { valid: true; customFields: Record<string, unknown> }
  | { valid: false; error: string; statusCode: number }
> {
  const {
    companyId,
    moduleKey,
    mode,
    rawCustomFields,
    existingCustomFields,
    standardValues,
    excludeRecordId,
  } = params;

  const rows = await db
    .select({
      isActive: formConfigs.isActive,
      templateKey: formConfigs.templateKey,
      syncEditWithEntry: formConfigs.syncEditWithEntry,
      entryConfig: formConfigs.entryConfig,
      editConfig: formConfigs.editConfig,
    })
    .from(formConfigs)
    .where(and(eq(formConfigs.companyId, companyId), eq(formConfigs.moduleKey, moduleKey)))
    .orderBy(desc(formConfigs.isActive), asc(formConfigs.id));

  const activeRow =
    rows.find((r) => r.isActive) ||
    rows.find((r) => r.templateKey === 'current') ||
    rows[0];

  const fallback = buildDefaultTemplatesForModule(moduleKey)[0];
  const entryCfg = ((activeRow?.entryConfig as unknown as EntryLayoutConfig) ||
    fallback.entryConfig) as EntryLayoutConfig;
  const editCfg =
    activeRow?.syncEditWithEntry === false
      ? ((activeRow.editConfig as unknown as EntryLayoutConfig) || entryCfg)
      : entryCfg;
  const targetCfg = mode === 'edit' ? editCfg : entryCfg;

  const merged: Record<string, unknown> = {
    ...(existingCustomFields || {}),
    ...(rawCustomFields || {}),
  };

  const evalSnapshot: Record<string, unknown> = {
    ...(standardValues || {}),
    ...merged,
  };

  // Evaluate IF/THEN conditional rules across standard + custom fields
  const condResult = evaluateConditionalRules(
    targetCfg.conditionalRules,
    evalSnapshot,
    targetCfg.fields || []
  );

  // Apply dynamic set_value targets that belong to custom fields (when field wasn't locked-blocked)
  for (const [k, v] of Object.entries(condResult.setValues)) {
    if (k.startsWith('cf_')) {
      merged[k] = v;
      evalSnapshot[k] = v;
    }
  }

  // Enforce block_save rules
  if (condResult.blockingErrors.length > 0) {
    return {
      valid: false,
      error: condResult.blockingErrors[0].message,
      statusCode: 400,
    };
  }

  // Also check dynamic required overrides on standard fields if standardValues were supplied
  if (standardValues) {
    for (const f of targetCfg.fields || []) {
      if (f.isCustom || f.key.startsWith('cf_')) continue;
      if (isVisualHelperFieldType(f.fieldType)) continue;
      const isHidden =
        !f.lockedVisible &&
        (condResult.hiddenFields.has(f.key) || (!f.visible && !condResult.shownFields.has(f.key)));
      if (isHidden) continue;

      const isRequired =
        Boolean(f.lockedRequired) ||
        condResult.requiredFields.has(f.key) ||
        (f.required && !condResult.optionalFields.has(f.key));

      if (isRequired && !f.lockedRequired) {
        const val = standardValues[f.key];
        const strVal = val === undefined || val === null ? '' : String(val).trim();
        if (!strVal) {
          return {
            valid: false,
            error: `"${f.label}" is required.`,
            statusCode: 400,
          };
        }
      }
    }
  }

  const customFieldDefs = (targetCfg.fields || []).filter(
    (f) => f.isCustom || f.key.startsWith('cf_')
  );

  const entityTable = getTableForBuiltinModule(moduleKey);
  let cachedCompanyCustomRows: Array<{ id: number; customFields: Record<string, unknown> }> | null =
    null;

  async function loadCompanyCustomRows() {
    if (cachedCompanyCustomRows !== null) return cachedCompanyCustomRows;
    if (!entityTable) {
      cachedCompanyCustomRows = [];
      return cachedCompanyCustomRows;
    }
    const baseWhere =
      excludeRecordId !== undefined
        ? and(eq(entityTable.companyId, companyId), ne(entityTable.id, excludeRecordId))
        : eq(entityTable.companyId, companyId);
    const list: Array<{ id: unknown; customFields: unknown }> = await db
      .select({ id: entityTable.id, customFields: entityTable.customFields })
      .from(entityTable as any)
      .where(baseWhere);
    cachedCompanyCustomRows = list.map((r) => ({
      id: Number(r.id),
      customFields: ((r.customFields as Record<string, unknown>) || {}),
    }));
    return cachedCompanyCustomRows;
  }

  const lookupOptionsCache = new Map<
    string,
    Map<string, { value: string; label: string; subLabel?: string }>
  >();

  for (const field of customFieldDefs) {
    if (isVisualHelperFieldType(field.fieldType) || field.fieldType === 'formula') {
      continue;
    }

    const isVisibleByCondition =
      Boolean(field.lockedVisible) ||
      (!condResult.hiddenFields.has(field.key) &&
        (field.visible || condResult.shownFields.has(field.key)));

    const isRequired =
      Boolean(field.lockedRequired) ||
      condResult.requiredFields.has(field.key) ||
      (field.required && !condResult.optionalFields.has(field.key));

    let rawVal = merged[field.key];

    if (field.fieldType === 'autonumber') {
      const existingStr =
        rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();
      if (existingStr) {
        merged[field.key] = existingStr;
      } else if (mode === 'entry') {
        const cfg: Partial<FieldAutoNumberConfig> = field.autoNumberConfig || {};
        const prefix = (cfg.prefix || 'REF').trim().toUpperCase();
        const startNum = Math.max(1, Number(cfg.startNumber || 1));
        const padding = Math.min(8, Math.max(1, Number(cfg.padding || 4)));
        const existingRows = await loadCompanyCustomRows();
        let maxSeq = startNum - 1;
        for (const r of existingRows) {
          const prev = String(r.customFields?.[field.key] || '');
          const m = prev.match(/(\d+)$/);
          if (m) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
          }
        }
        const nextNum = Math.max(startNum, maxSeq + 1);
        merged[field.key] = `${prefix}-${String(nextNum).padStart(padding, '0')}`;
      }
      evalSnapshot[field.key] = merged[field.key];
      continue;
    }

    if ((rawVal === undefined || rawVal === null || rawVal === '') && mode === 'entry') {
      const def = resolveFieldDefaultValue(field.defaultValue, field.fieldType);
      if (def !== undefined && def !== '') {
        rawVal = def;
        merged[field.key] = def;
      }
    }

    if (field.fieldType === 'checkbox') {
      const boolVal =
        rawVal === true ||
        rawVal === 'true' ||
        rawVal === '1' ||
        rawVal === 1 ||
        rawVal === 'yes';
      if (isVisibleByCondition && isRequired && !boolVal) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be checked.`,
          statusCode: 400,
        };
      }
      merged[field.key] = boolVal;
      evalSnapshot[field.key] = boolVal;
      continue;
    }

    if (field.fieldType === 'multiselect') {
      const arr = Array.isArray(rawVal)
        ? rawVal.map((x) => String(x).trim()).filter(Boolean)
        : typeof rawVal === 'string' && rawVal.trim()
          ? rawVal.split(',').map((x) => x.trim()).filter(Boolean)
          : [];
      if (isVisibleByCondition && isRequired && arr.length === 0) {
        return {
          valid: false,
          error: `Select at least one option for custom field "${field.label}".`,
          statusCode: 400,
        };
      }
      merged[field.key] = arr;
      evalSnapshot[field.key] = arr;
      continue;
    }

    if (field.fieldType === 'attachment') {
      if (rawVal === undefined || rawVal === null || rawVal === '') {
        if (isVisibleByCondition && isRequired) {
          return {
            valid: false,
            error: `Attachment "${field.label}" is required.`,
            statusCode: 400,
          };
        }
        if (Object.prototype.hasOwnProperty.call(merged, field.key)) {
          merged[field.key] = '';
        }
        continue;
      }

      const docId =
        typeof rawVal === 'object' && rawVal !== null
          ? Number((rawVal as { docId?: unknown; id?: unknown }).docId ?? (rawVal as { id?: unknown }).id)
          : Number(rawVal);

      if (!Number.isInteger(docId) || docId <= 0) {
        return {
          valid: false,
          error: `Invalid attachment reference for "${field.label}".`,
          statusCode: 400,
        };
      }

      const [docRow] = await db
        .select({
          id: documents.id,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
        })
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.companyId, companyId)))
        .limit(1);

      if (!docRow) {
        return {
          valid: false,
          error: `Attached document for "${field.label}" does not belong to this company.`,
          statusCode: 403,
        };
      }

      merged[field.key] = {
        docId: docRow.id,
        fileName: docRow.fileName,
        mimeType: docRow.mimeType,
        sizeBytes: docRow.sizeBytes,
      };
      evalSnapshot[field.key] = docRow.fileName;
      continue;
    }

    const strVal =
      rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();

    if (isVisibleByCondition && isRequired && !strVal) {
      return {
        valid: false,
        error: `Custom field "${field.label}" is required.`,
        statusCode: 400,
      };
    }

    if (!strVal) {
      if (Object.prototype.hasOwnProperty.call(merged, field.key)) {
        merged[field.key] = '';
      }
      if (field.fieldType === 'lookup') {
        delete merged[`${field.key}__label`];
      }
      evalSnapshot[field.key] = '';
      continue;
    }

    if (
      field.fieldType === 'number' ||
      field.fieldType === 'decimal' ||
      field.fieldType === 'currency' ||
      field.fieldType === 'percentage'
    ) {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid number.`,
          statusCode: 400,
        };
      }
      merged[field.key] =
        field.fieldType === 'number' ? parsed : Number(parsed.toFixed(2));
    } else if (field.fieldType === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid YYYY-MM-DD date.`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (field.fieldType === 'time') {
      if (!/^\d{2}:\d{2}(:\d{2})?$/.test(strVal)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid HH:MM time.`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (field.fieldType === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(strVal)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid email address.`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (field.fieldType === 'phone') {
      const digits = strVal.replace(/[\s\-+()]/g, '');
      if (!/^\d{6,15}$/.test(digits)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid phone number.`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (field.fieldType === 'url') {
      if (!/^https?:\/\/\S+$/i.test(strVal) && !/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(strVal)) {
        return {
          valid: false,
          error: `Custom field "${field.label}" must be a valid web link (URL).`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (
      (field.fieldType === 'select' ||
        field.fieldType === 'searchable_select' ||
        field.fieldType === 'radio') &&
      Array.isArray(field.options) &&
      field.options.length > 0
    ) {
      if (!field.options.includes(strVal)) {
        return {
          valid: false,
          error: `Invalid option "${strVal}" for custom field "${field.label}".`,
          statusCode: 400,
        };
      }
      merged[field.key] = strVal;
    } else if (field.fieldType === 'lookup') {
      const sourceKey = field.lookupConfig?.targetSource;
      if (!sourceKey) {
        return {
          valid: false,
          error: `Lookup source is not configured for "${field.label}".`,
          statusCode: 400,
        };
      }
      const cacheKey = `${sourceKey}::${field.lookupConfig?.displayField || ''}`;
      if (!lookupOptionsCache.has(cacheKey)) {
        const opts = await getLookupOptionsForSource(
          companyId,
          sourceKey,
          field.lookupConfig?.displayField
        );
        lookupOptionsCache.set(
          cacheKey,
          new Map(opts.map((o) => [o.value, { value: o.value, label: o.label, subLabel: o.subLabel }]))
        );
      }
      const matched = lookupOptionsCache.get(cacheKey)!.get(strVal);
      if (!matched) {
        return {
          valid: false,
          error: `Selected "${field.label}" record does not belong to this company.`,
          statusCode: 403,
        };
      }
      merged[field.key] = strVal;
      merged[`${field.key}__label`] = matched.label;
    } else {
      merged[field.key] = strVal;
    }

    evalSnapshot[field.key] = merged[field.key];
  }

  // Enforce unique custom fields within the same company
  const uniqueCustomFields = customFieldDefs.filter(
    (f) =>
      f.unique &&
      !isVisualHelperFieldType(f.fieldType) &&
      f.fieldType !== 'formula' &&
      f.fieldType !== 'checkbox' &&
      f.fieldType !== 'attachment'
  );
  if (uniqueCustomFields.length > 0 && entityTable) {
    const existingRows = await loadCompanyCustomRows();
    for (const uf of uniqueCustomFields) {
      const candidateRaw = merged[uf.key];
      const candidateStr =
        candidateRaw === undefined || candidateRaw === null ? '' : String(candidateRaw).trim();
      if (!candidateStr) continue;
      const candidateLower = candidateStr.toLowerCase();
      const clash = existingRows.find((r) => {
        const other = r.customFields?.[uf.key];
        const otherStr = other === undefined || other === null ? '' : String(other).trim();
        return otherStr !== '' && otherStr.toLowerCase() === candidateLower;
      });
      if (clash) {
        return {
          valid: false,
          error: `Duplicate value "${candidateStr}" for "${uf.label}" — this field must be unique.`,
          statusCode: 409,
        };
      }
    }
  }

  // Recompute formula custom fields server-side so calculated values stay tamper-proof
  const formulaComputed = recomputeBuiltinFormulas({
    fields: targetCfg.fields || [],
    standardValues: standardValues || {},
    customFields: merged,
  });
  Object.assign(merged, formulaComputed.customFieldsPatch);

  return { valid: true, customFields: merged };
}
