import React from 'react';
import {
  Check,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Sun,
} from 'lucide-react';
import {
  DEFAULT_THEME_SETTINGS,
  SidebarTheme,
  THEME_ACCENT_OPTIONS,
  ThemeMode,
  UiDensity,
  useTheme,
} from '../context/ThemeContext';

export function AppearanceSettingsCard() {
  const {
    settings,
    setMode,
    setAccent,
    setSidebar,
    setDensity,
    resetTheme,
  } = useTheme();

  const isModified =
    settings.mode !== DEFAULT_THEME_SETTINGS.mode ||
    settings.accent !== DEFAULT_THEME_SETTINGS.accent ||
    settings.sidebar !== DEFAULT_THEME_SETTINGS.sidebar ||
    settings.density !== DEFAULT_THEME_SETTINGS.density;

  const modeOptions: Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  const sidebarOptions: Array<{ id: SidebarTheme; label: string; desc: string }> = [
    { id: 'slate', label: 'Dark Slate', desc: 'High-contrast dark rail' },
    { id: 'light', label: 'Light Rail', desc: 'Matches canvas surface' },
    { id: 'tinted', label: 'Theme Tinted', desc: 'Deep palette sidebar' },
  ];

  const densityOptions: Array<{ id: UiDensity; label: string; desc: string }> = [
    { id: 'comfortable', label: 'Comfortable', desc: 'Balanced row & card spacing' },
    { id: 'compact', label: 'Compact', desc: 'High-density ledger tables' },
  ];

  return (
    <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border"
            style={{
              backgroundColor: 'var(--vl-accent-soft)',
              color: 'var(--vl-accent-text)',
              borderColor: 'var(--vl-accent-border)',
            }}
          >
            <Palette className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Appearance &amp; Workspace Theme
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customize light/dark mode, ERP accent palette, sidebar finish, and table density for your browser.
            </p>
          </div>
        </div>
        {isModified && (
          <button
            type="button"
            onClick={resetTheme}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Default</span>
          </button>
        )}
      </div>

      {/* Mode + Sidebar + Density Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Color Mode */}
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Color Mode
          </div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            {modeOptions.map((opt) => {
              const Icon = opt.icon;
              const active = settings.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sidebar Style */}
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Sidebar Style
          </div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            {sidebarOptions.map((opt) => {
              const active = settings.sidebar === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSidebar(opt.id)}
                  title={opt.desc}
                  className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Register Density */}
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Register Density
          </div>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            {densityOptions.map((opt) => {
              const active = settings.density === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDensity(opt.id)}
                  title={opt.desc}
                  className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Accent Theme Presets */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          Accent Color Theme
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {THEME_ACCENT_OPTIONS.map((preset) => {
            const active = settings.accent === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setAccent(preset.id)}
                className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                  active
                    ? 'bg-slate-50 dark:bg-slate-800/70'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
                style={
                  active
                    ? { borderColor: preset.swatch }
                    : undefined
                }
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center -space-x-1 shrink-0">
                      <span
                        className="w-4 h-4 rounded-full border border-white dark:border-slate-900"
                        style={{ backgroundColor: preset.swatch }}
                      />
                      <span
                        className="w-4 h-4 rounded-full border border-white dark:border-slate-900"
                        style={{ backgroundColor: preset.secondarySwatch }}
                      />
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {preset.name}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {preset.description}
                  </p>
                </div>
                {active && (
                  <span
                    className="w-5 h-5 rounded-full flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: preset.swatch }}
                  >
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
