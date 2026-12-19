import React, { createContext, useContext, useEffect, useMemo } from 'react';

export type Theme = 'light';
export type ThemeMode = 'light';

interface ThemeContextType {
  theme: Theme;
  themeMode: ThemeMode;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setThemeMode: (mode: 'light' | 'dark' | 'system') => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const LEGACY_KEYS = [
  'scholario_theme_mode',
  'scholario_theme',
  'theme',
  'color-theme',
  'scholario_chat_theme',
];

const enforceLightMode = () => {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.remove('dark');
    root.removeAttribute('data-theme');
    root.setAttribute('data-theme', 'light');
    root.style.colorScheme = 'light';
  }
  if (typeof window !== 'undefined') {
    try {
      LEGACY_KEYS.forEach((key) => window.localStorage.removeItem(key));
    } catch {
      // ignore storage errors
    }
  }
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useEffect(() => {
    enforceLightMode();
    const handleStorage = (e: StorageEvent) => {
      if (e.key && LEGACY_KEYS.includes(e.key)) {
        enforceLightMode();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const value = useMemo<ThemeContextType>(
    () => ({
      theme: 'light',
      themeMode: 'light',
      isDark: false,
      toggleTheme: enforceLightMode,
      setTheme: enforceLightMode,
      setThemeMode: enforceLightMode,
    }),
    []
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    return {
      theme: 'light',
      themeMode: 'light',
      isDark: false,
      toggleTheme: enforceLightMode,
      setTheme: enforceLightMode,
      setThemeMode: enforceLightMode,
    };
  }
  return context;
};

export default ThemeContext;
