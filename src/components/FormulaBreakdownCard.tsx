import React from 'react';
import { Calculator } from 'lucide-react';

export interface FormulaStepItem {
  label: string;
  expression?: string;
  value: string;
  highlight?: boolean;
}

/**
 * Visible Formula Breakdown panel (Step 2 Universal UI Standard).
 * Shows exact inputs, mathematical formula, and calculated result in aligned tabular figures
 * so operators never face black-box freight, shortage, advance, salary, GST, or TDS math.
 */
export function FormulaBreakdownCard({
  title,
  formulaSummary,
  steps,
  finalLabel,
  finalValue,
  note,
}: {
  title: string;
  formulaSummary?: string;
  steps: FormulaStepItem[];
  finalLabel: string;
  finalValue: string;
  note?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Calculator className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300 truncate">
            {title}
          </span>
        </div>
        {formulaSummary && (
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {formulaSummary}
          </span>
        )}
      </div>

      <div className="space-y-1 text-xs">
        {steps.map((step, i) => (
          <div
            key={`${step.label}-${i}`}
            className="flex items-baseline justify-between gap-3 py-0.5"
          >
            <div className="min-w-0 flex items-baseline gap-2">
              <span className="text-slate-600 dark:text-slate-400">{step.label}</span>
              {step.expression && (
                <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 truncate">
                  ({step.expression})
                </span>
              )}
            </div>
            <span
              className={`font-mono tabular-nums shrink-0 ${
                step.highlight
                  ? 'font-semibold text-blue-700 dark:text-blue-300'
                  : 'text-slate-800 dark:text-slate-200'
              }`}
            >
              {step.value}
            </span>
          </div>
        ))}
      </div>

      <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-baseline justify-between gap-3">
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {finalLabel}
        </span>
        <span className="text-sm font-mono font-bold tabular-nums text-slate-950 dark:text-white">
          {finalValue}
        </span>
      </div>

      {note && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {note}
        </p>
      )}
    </div>
  );
}
