import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { tamil } from "./tamil";

export const languages = [
  { id: "en", name: "English" },
  { id: "ta", name: "தமிழ்" },
] as const;
export type Locale = typeof languages[number]["id"];

const storageKey = "karam.locale";
const LocaleContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (text: string) => string;
}>({ locale: "en", setLocale: () => {}, t: text => text });

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(() => {
    try {
      return localStorage.getItem(storageKey) === "ta" ? "ta" : "en";
    } catch {
      return "en";
    }
  });

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = locale === "ta" ? "கரம் | ஆரம்ப சுகாதார நிலையத் தளம்" : "Karam | PHC Management Portal";
    try {
      localStorage.setItem(storageKey, locale);
    } catch {
      // Switching still works when browser storage is unavailable.
    }
  }, [locale]);

  return (
    <LocaleContext.Provider value={{ locale, setLocale, t: text => locale === "ta" ? tamil.get(text) ?? text : text }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function UiText({ text }: { text: string }) {
  const { t } = useLocale();
  return t(text);
}
