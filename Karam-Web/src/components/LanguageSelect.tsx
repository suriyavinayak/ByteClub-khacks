import { languages, useLocale } from "../i18n/Locale";

export default function LanguageSelect({ className }: { className?: string }) {
  const { locale, setLocale, t } = useLocale();

  return (
    <select
      aria-label={t("Website language")}
      value={locale}
      onChange={event => setLocale(event.target.value === "ta" ? "ta" : "en")}
      className={className}
    >
      {languages.map(language => (
        <option key={language.id} value={language.id} lang={language.id} className="bg-white text-slate-900">
          {language.name}
        </option>
      ))}
    </select>
  );
}
