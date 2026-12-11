import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'anvay-theme';

function current(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Light/dark theme. Defaults to the system preference; an explicit choice is remembered per browser. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private mode: theme still switches for this page */
    }
    setTheme(next);
  };
  return { theme, toggle };
}
