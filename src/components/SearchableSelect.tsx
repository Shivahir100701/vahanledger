import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

function normAlpha(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Select or type 2+ chars...',
  compact = false,
  required = false,
  allowEmpty = true,
  allowCustom = false,
  disabled = false,
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  compact?: boolean;
  required?: boolean;
  allowEmpty?: boolean;
  allowCustom?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const trimmedQuery = query.trim();
  const isAutoFiltering = trimmedQuery.length >= 2;

  const filtered = useMemo(() => {
    if (!isAutoFiltering) return options.slice(0, 60);
    const qLower = trimmedQuery.toLowerCase();
    const qAlpha = normAlpha(trimmedQuery);
    return options
      .filter((o) => {
        const hay = `${o.label} ${o.subLabel || ''} ${o.value}`.toLowerCase();
        if (hay.includes(qLower)) return true;
        if (qAlpha.length >= 2 && normAlpha(hay).includes(qAlpha)) return true;
        return false;
      })
      .slice(0, 80);
  }, [options, trimmedQuery, isAutoFiltering]);

  const exactCustomMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    return options.some(
      (o) =>
        o.label.toLowerCase() === trimmedQuery.toLowerCase() ||
        o.value.toLowerCase() === trimmedQuery.toLowerCase()
    );
  }, [options, trimmedQuery]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (open) {
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [trimmedQuery]);

  const selectOption = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((idx) => Math.min(idx + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((idx) => Math.max(idx - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[activeIdx]) {
        selectOption(filtered[activeIdx].value);
      } else if (allowCustom && trimmedQuery) {
        selectOption(trimmedQuery);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const displayLabel = selected ? selected.label : allowCustom && value ? value : '';

  return (
    <div ref={wrapRef} className="relative">
      {required && (
        <input
          tabIndex={-1}
          value={value}
          onChange={() => {}}
          required
          aria-hidden="true"
          className="sr-only"
        />
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 text-left rounded-md border bg-white transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100 cursor-pointer ${
          open ? 'border-blue-600 ring-2 ring-blue-100' : 'border-slate-300 hover:border-slate-400'
        } ${compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'}`}
      >
        <span className={`truncate ${displayLabel ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
          {displayLabel || placeholder}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {allowEmpty && Boolean(value) && !disabled && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  onChange('');
                }
              }}
              className="p-0.5 text-slate-400 hover:text-slate-700"
              title="Clear selection"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180 text-blue-600' : ''}`}
          />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1 z-50 bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden min-w-[220px]">
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Type 2+ chars to auto-filter..."
                className="w-full pl-8 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] px-0.5">
              {trimmedQuery.length === 1 ? (
                <span className="text-amber-700 font-medium">
                  Type 1 more character to auto-filter ({options.length} total)
                </span>
              ) : isAutoFiltering ? (
                <span className="text-blue-700 font-medium">
                  Showing {filtered.length} filtered match{filtered.length === 1 ? '' : 'es'}
                </span>
              ) : (
                <span className="text-slate-500">
                  Auto-filters after 2 characters · {options.length} available
                </span>
              )}
              <span className="text-slate-400 hidden sm:inline">↑↓ Enter</span>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            {allowCustom && trimmedQuery.length >= 2 && !exactCustomMatch && (
              <button
                type="button"
                onClick={() => selectOption(trimmedQuery)}
                className="w-full text-left px-3 py-2 text-xs bg-blue-50/60 hover:bg-blue-100/70 text-blue-800 flex items-center gap-1.5 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Use custom value: &ldquo;{trimmedQuery}&rdquo;</span>
              </button>
            )}

            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">
                No matching records found for &ldquo;{trimmedQuery}&rdquo;
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => selectOption(opt.value)}
                    className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-900'
                        : isActive
                        ? 'bg-slate-100/80 text-slate-900'
                        : 'text-slate-800 hover:bg-blue-50/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{opt.label}</div>
                      {opt.subLabel && (
                        <div className="text-[11px] text-slate-500 truncate">{opt.subLabel}</div>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
