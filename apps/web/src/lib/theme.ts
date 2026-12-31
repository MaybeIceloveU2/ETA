import { useEffect, useState } from 'react';
import { readPref, writePref } from './prefs';

export type Theme = 'light' | 'dark';
/** "auto" follows the phone or computer setting, "weather" the sky outside (see lib/weather.ts). */
export type ThemeChoice = 'auto' | 'weather' | Theme;

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function parseThemeChoice(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'weather' ? value : 'auto';
}

/** Weather mode falls back to the system setting until (or unless) the weather is known. */
export function resolveTheme(
  choice: ThemeChoice,
  systemDark: boolean,
  weatherTheme?: Theme,
): Theme {
  if (choice === 'light' || choice === 'dark') return choice;
  if (choice === 'weather' && weatherTheme) return weatherTheme;
  return systemDark ? 'dark' : 'light';
}

/** The theme the user picked, saved between visits. */
export function useThemeChoice() {
  const [choice, setChoice] = useState(() => parseThemeChoice(readPref('theme')));
  useEffect(() => writePref('theme', choice), [choice]);
  return [choice, setChoice] as const;
}

/** The theme in effect; sets data-theme on <html> so the CSS tokens switch. */
export function useAppliedTheme(choice: ThemeChoice, weatherTheme?: Theme): Theme {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches);

  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const theme = resolveTheme(choice, systemDark, weatherTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}
