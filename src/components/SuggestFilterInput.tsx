import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

export interface SuggestItem {
  value: string;
  label: string;
  subLabel?: string;
}

/**
 * Reusable 2-character live suggestion filter input for master registers & search bars.
 * Shows live suggestions once 2 characters are typed; supports ArrowUp/ArrowDown, Enter, and Tab.
 */
export function SuggestFilterInput({
  value,
  onChange,
  suggestions,
  placeholder = 'Type 2+ chars to filter...',
  className = '',
}: {
  value: string;
  onChange: (val: string) => void;
  suggestions: Array<string | SuggestItem>;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);

  const normalized = useMemo<SuggestItem[]>(() => {
    const seen = new Set<string>();
    const out: SuggestItem[] = [];
    for (const item of suggestions) {
      const obj: SuggestItem =
        typeof item === 'string' ? { value: item, label: item } : item;
      const key = `${obj.value.toLowerCase()}|${obj.label.toLowerCase()}`;
      if (!obj.value.trim() || seen.has(key)) continue;
      seen.add(key);
      out.push(obj);
    }
    return out;
  }, [suggestions]);

  const trimmed = value.trim();
  const matches = useMemo(() => {
    if (trimmed.length < 2) return [];
    const q = trimmed.toLowerCase();
    return normalized
      .filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.value.toLowerCase().includes(q) ||
          (s.subLabel && s.subLabel.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [normalized, trimmed]);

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
    if (matches.length > 0 && trimmed.length >= 2) {
      setActiveIdx(0);
    } else {
      setActiveIdx(-1);
    }
  }, [matches.length, trimmed]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || matches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && activeIdx >= 0 && matches[activeIdx]) {
      e.preventDefault();
      onChange(matches[activeIdx].value);
      setOpen(false);
    } else if (e.key === 'Tab') {
      if (!e.shiftKey && activeIdx >= 0 && matches[activeIdx]) {
        onChange(matches[activeIdx].value);
      }
      setOpen(false);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="w-full pl-8 pr-7 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            setOpen(false);
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          aria-label="Clear filter"
        >
          <X className="w-3 h-3" />
        </button>
      )}
      {open && trimmed.length >= 2 && matches.length > 0 && (
        <div className="absolute left-0 right-0 mt-1 z-40 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
          <div className="px-2.5 py-1 text-[10px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-100 dark:border-slate-800 flex justify-between">
            <span>Suggestions ({matches.length})</span>
            <span>Enter / Tab to pick</span>
          </div>
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {matches.map((item, idx) => (
              <button
                key={`${item.value}-${idx}`}
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onChange(item.value);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer ${
                  idx === activeIdx
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100'
                    : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="font-medium truncate">{item.label}</span>
                {item.subLabel && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate shrink-0">
                    {item.subLabel}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
