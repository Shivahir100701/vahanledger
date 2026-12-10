import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ThemeAccent = 'cobalt' | 'emerald' | 'indigo' | 'amber';
export type SidebarTheme = 'slate' | 'light' | 'tinted';
export type UiDensity = 'comfortable' | 'compact';

export interface ThemeSettings {
  mode: ThemeMode;
  accent: ThemeAccent;
  sidebar: SidebarTheme;
  density: UiDensity;
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  mode: 'light',
  accent: 'cobalt',
  sidebar: 'slate',
  density: 'comfortable',
};

export const THEME_ACCENT_OPTIONS: Array<{
  id: ThemeAccent;
  name: string;
  description: string;
  swatch: string;
  secondarySwatch: string;
}> = [
  {
    id: 'cobalt',
    name: 'Ocean Cobalt',
    description: 'Crisp enterprise blue on cool slate surfaces',
    swatch: '#1d4ed8',
    secondarySwatch: '#0f172a',
  },
  {
    id: 'emerald',
    name: 'Emerald Highway',
    description: 'Deep fleet green with calm neutral surfaces',
    swatch: '#047857',
    secondarySwatch: '#064e3b',
  },
  {
    id: 'indigo',
    name: 'Executive Indigo',
    description: 'Refined indigo highlights for financial clarity',
    swatch: '#4338ca',
    secondarySwatch: '#1e1b4b',
  },
  {
    id: 'amber',
    name: 'Sandstone Amber',
    description: 'Warm stone backdrop with rich highway amber',
    swatch: '#b45309',
    secondarySwatch: '#451a03',
  },
];

const STORAGE_KEY = 'vl_theme_settings';

interface ThemeContextValue {
  settings: ThemeSettings;
  resolvedDark: boolean;
  setMode: (mode: ThemeMode) => void;
  toggleLightDark: () => void;
  setAccent: (accent: ThemeAccent) => void;
  setSidebar: (sidebar: SidebarTheme) => void;
  setDensity: (density: UiDensity) => void;
  resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function loadStoredSettings(): ThemeSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_THEME_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ThemeSettings>;
    return {
      mode:
        parsed.mode === 'light' || parsed.mode === 'dark' || parsed.mode === 'system'
          ? parsed.mode
          : DEFAULT_THEME_SETTINGS.mode,
      accent:
        parsed.accent === 'cobalt' ||
        parsed.accent === 'emerald' ||
        parsed.accent === 'indigo' ||
        parsed.accent === 'amber'
          ? parsed.accent
          : DEFAULT_THEME_SETTINGS.accent,
      sidebar:
        parsed.sidebar === 'slate' || parsed.sidebar === 'light' || parsed.sidebar === 'tinted'
          ? parsed.sidebar
          : DEFAULT_THEME_SETTINGS.sidebar,
      density:
        parsed.density === 'comfortable' || parsed.density === 'compact'
          ? parsed.density
          : DEFAULT_THEME_SETTINGS.density,
    };
  } catch {
    return DEFAULT_THEME_SETTINGS;
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<ThemeSettings>(() => loadStoredSettings());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedDark =
    settings.mode === 'dark' || (settings.mode === 'system' && systemPrefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    root.dataset.accent = settings.accent;
    root.dataset.density = settings.density;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota issues
    }
  }, [settings, resolvedDark]);

  const setMode = useCallback((mode: ThemeMode) => {
    setSettings((prev) => ({ ...prev, mode }));
  }, []);

  const toggleLightDark = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      mode: prev.mode === 'dark' ? 'light' : 'dark',
    }));
  }, []);

  const setAccent = useCallback((accent: ThemeAccent) => {
    setSettings((prev) => ({ ...prev, accent }));
  }, []);

  const setSidebar = useCallback((sidebar: SidebarTheme) => {
    setSettings((prev) => ({ ...prev, sidebar }));
  }, []);

  const setDensity = useCallback((density: UiDensity) => {
    setSettings((prev) => ({ ...prev, density }));
  }, []);

  const resetTheme = useCallback(() => {
    setSettings(DEFAULT_THEME_SETTINGS);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      settings,
      resolvedDark,
      setMode,
      toggleLightDark,
      setAccent,
      setSidebar,
      setDensity,
      resetTheme,
    }),
    [settings, resolvedDark, setMode, toggleLightDark, setAccent, setSidebar, setDensity, resetTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
