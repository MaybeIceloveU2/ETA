import { useEffect, useState } from 'react';
import { readPref, writePref } from './prefs';

export type Theme = 'light' | 'dark';
/** "auto" follows the phone or computer setting. */
export type ThemeChoice = 'auto' | Theme;

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function parseThemeChoice(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'auto';
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice !== 'auto') return choice;
  return systemDark ? 'dark' : 'light';
}

/** Theme the user picked (saved between visits) and the one in effect; sets data-theme on <html>. */
export function useTheme() {
  const [choice, setChoice] = useState(() => parseThemeChoice(readPref('theme')));
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches);

  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const theme = resolveTheme(choice, systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => writePref('theme', choice), [choice]);

  return { choice, setChoice, theme };
}
