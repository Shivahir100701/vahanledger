import React, { useEffect } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  useApiLoadingStatus,
} from '@vis.gl/react-google-maps';
import { triggerGmpQuotaExceeded } from '../../lib/maps-quota';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

const LIBRARIES: string[] = ['marker', 'routes', 'places'];

function MapsApiStatusMonitor({
  children,
  compact = false,
}: {
  children: React.ReactNode;
  compact?: boolean;
}) {
  const status = useApiLoadingStatus();

  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE) {
      triggerGmpQuotaExceeded();
    }
  }, [status]);

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    if (compact) return null;
    return (
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 text-xs text-slate-700 dark:text-slate-300 space-y-2">
        <div className="font-semibold text-red-700 dark:text-red-400 text-sm">
          Google Maps could not be loaded
        </div>
        <p className="text-slate-600 dark:text-slate-400">
          Please check your network connection or Google Maps Platform API key configuration and quota limits.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}

export function GoogleMapsShell({
  children,
  compact = false,
}: {
  children: React.ReactNode;
  compact?: boolean;
}) {
  if (!MAPS_API_KEY.trim()) {
    if (compact) return null;
    return (
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
        <div className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
          Google Maps API key not configured
        </div>
        <p className="text-slate-500 dark:text-slate-400">
          Set <code className="font-mono text-slate-800 dark:text-slate-200">VITE_GOOGLE_MAPS_API_KEY</code> in your environment configuration to display interactive route maps and place search.
        </p>
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      language="en"
      region="IN"
      libraries={LIBRARIES}
    >
      <MapsApiStatusMonitor compact={compact}>{children}</MapsApiStatusMonitor>
    </APIProvider>
  );
}
