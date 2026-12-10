import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { MapPin, RefreshCw, X } from 'lucide-react';
import { useAutocompleteSuggestions } from './useAutocompleteSuggestions';
import { notifyIfMapsQuotaError } from '../../lib/maps-quota';

export interface SelectedPlaceValue {
  label: string;
  formattedAddress?: string;
  location?: google.maps.LatLngLiteral;
}

interface PlaceAutocompleteInputProps {
  value: string;
  onValueChange: (val: string) => void;
  onPlaceSelect: (selected: SelectedPlaceValue) => void;
  placeholder?: string;
  label?: string;
  /** Optional ERP Station/Terminal master names shown at top of dropdown for 1-click selection */
  erpOptions?: string[];
  compact?: boolean;
}

const INDIA_AUTOCOMPLETE_OPTS: Partial<google.maps.places.AutocompleteRequest> = {
  includedRegionCodes: ['in'],
  region: 'IN',
  language: 'en',
};

export function PlaceAutocompleteInput({
  value,
  onValueChange,
  onPlaceSelect,
  placeholder = 'Search city, port, yard, or industrial area...',
  label,
  erpOptions = [],
  compact = false,
}: PlaceAutocompleteInputProps) {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState(value);
  const [open, setOpen] = useState(false);
  const [fetchingDetails, setFetchingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQueryText(value);
  }, [value]);

  const filteredErpOptions = React.useMemo(() => {
    if (!erpOptions.length) return [];
    const q = queryText.trim().toLowerCase();
    const filtered = q
      ? erpOptions.filter((name) => name.toLowerCase().includes(q))
      : erpOptions;
    return filtered.slice(0, 8);
  }, [erpOptions, queryText]);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    open ? queryText : '',
    INDIA_AUTOCOMPLETE_OPTS
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      const pred = suggestion.placePrediction;
      const fallbackText = pred.text.text;
      const place = pred.toPlace();

      try {
        setFetchingDetails(true);
        setDetailsError(null);
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });
        const displayLabel =
          place.displayName || place.formattedAddress || fallbackText;
        const loc = place.location
          ? { lat: place.location.lat(), lng: place.location.lng() }
          : undefined;
        setQueryText(displayLabel);
        onValueChange(displayLabel);
        onPlaceSelect({
          label: displayLabel,
          formattedAddress: place.formattedAddress || undefined,
          location: loc,
        });
        setOpen(false);
        resetSession();
      } catch (err: unknown) {
        notifyIfMapsQuotaError(err);
        setDetailsError('Could not load coordinates for this place.');
      } finally {
        setFetchingDetails(false);
      }
    },
    [placesLib, onPlaceSelect, onValueChange, resetSession]
  );

  return (
    <div ref={wrapperRef} className="relative">
      {label && (
        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
          {label}
        </label>
      )}
      <div className="relative">
        <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={queryText}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const next = e.target.value;
            setQueryText(next);
            onValueChange(next);
            setDetailsError(null);
            setOpen(true);
          }}
          placeholder={placeholder}
          className={`w-full pl-8 pr-7 ${
            compact ? 'py-1.5' : 'py-2'
          } text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600`}
        />
        {queryText && (
          <button
            type="button"
            onClick={() => {
              setQueryText('');
              onValueChange('');
              setDetailsError(null);
              resetSession();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Clear location"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {(error || detailsError) && (
        <div
          role="alert"
          className="mt-1 flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded px-2 py-1"
        >
          <span>{detailsError || 'Location suggestions unavailable.'}</span>
          {error && (
            <button
              type="button"
              onClick={retry}
              className="inline-flex items-center gap-1 font-semibold text-amber-950 dark:text-amber-200 hover:underline shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {open &&
        (filteredErpOptions.length > 0 || isLoading || fetchingDetails || suggestions.length > 0) && (
          <div className="absolute left-0 right-0 mt-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg z-40 max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filteredErpOptions.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                  ERP Station / Terminal Master
                </div>
                {filteredErpOptions.map((opt) => (
                  <button
                    key={`erp-${opt}`}
                    type="button"
                    onClick={() => {
                      setQueryText(opt);
                      onValueChange(opt);
                      onPlaceSelect({ label: opt });
                      setOpen(false);
                      resetSession();
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2 cursor-pointer"
                  >
                    <MapPin className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                      {opt}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {(isLoading || fetchingDetails || suggestions.length > 0) && (
              <div>
                {filteredErpOptions.length > 0 && (
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                    Google Maps (India)
                  </div>
                )}
                {(isLoading || fetchingDetails) && suggestions.length === 0 && (
                  <div className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Searching locations...
                  </div>
                )}
                {suggestions.map((suggestion) => {
                  const pred = suggestion.placePrediction;
                  if (!pred) return null;
                  return (
                    <button
                      key={pred.placeId || pred.text.text}
                      type="button"
                      onClick={() => {
                        void handleSelectSuggestion(suggestion);
                      }}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-start gap-2 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-200 leading-snug">
                        {pred.text.text}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
    </div>
  );
}
