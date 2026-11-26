import * as React from 'react';

type Theme = 'light' | 'dark';
const Ctx = React.createContext<{ theme: Theme; toggle: () => void } | null>(null);

const read = (): Theme => {
  try {
    const s = localStorage.getItem('zeenex-theme');
    if (s === 'light' || s === 'dark') return s;
  } catch { /* storage unavailable */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = React.useState<Theme>(read);
  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('zeenex-theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const value = React.useMemo(() => ({ theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }), [theme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error('useTheme must be used inside ThemeProvider');
  return c;
}
