import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { themes } from "@jewelos/ui-tokens";
import type { Theme } from "@/components/ThemeToggle";

const THEME_STORAGE_KEY = "jewelos-theme";
type ThemeContextValue = Readonly<{
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /**
   * Lets the company interface (Focus) colour the phone browser bar with its own
   * header colour per theme. Null restores the default below. One owner writes
   * the `theme-color` meta, so the Android shell always reads one value.
   */
  setBrowserBarOverride: (colours: Readonly<Record<Theme, string>> | null) => void;
}>;
const ThemeContext = createContext<ThemeContextValue | null>(null);
// The web dark theme (index.css, "warm graphite", 2026-10-14) differs from the shared
// token palette the Android app still uses, so the browser chrome follows the web header.
export const BROWSER_BAR_COLOUR: Readonly<Record<Theme, string>> = { light: themes.light.obsidian, dark: "#262422" };
const storedTheme = (): Theme => {
  try { return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light"; }
  catch { return "light"; }
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const [override, setOverride] = useState<Readonly<Record<Theme, string>> | null>(null);
  const setBrowserBarOverride = useCallback((colours: Readonly<Record<Theme, string>> | null) => {
    setOverride((current) => (current === colours || (current && colours && current.light === colours.light && current.dark === colours.dark) ? current : colours));
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = `only ${theme}`;
    // Storage restrictions must not interrupt loading or an explicit theme change.
    try { window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
  }, [theme]);
  useLayoutEffect(() => {
    // Keeps the phone browser's own chrome (address bar, status bar) the same
    // colour as the app instead of a mismatched strip above the header.
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.remove();
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = (override ?? BROWSER_BAR_COLOUR)[theme];
    document.head.append(meta);
  }, [override, theme]);
  return <ThemeContext.Provider value={{ theme, setTheme, setBrowserBarOverride }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used within ThemeProvider");
  return value;
}
