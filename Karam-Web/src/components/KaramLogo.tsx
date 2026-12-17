import { useLocale } from "../i18n/Locale";

export default function KaramLogo({ className = "" }: { className?: string }) {
  const { locale } = useLocale();

  return (
    <img
      src={`${import.meta.env.BASE_URL}karam-logo.png`}
      alt={locale === "ta" ? "கரம்" : "Karam"}
      width={2172}
      height={724}
      className={`block min-w-0 w-auto max-w-full shrink object-contain ${className}`}
    />
  );
}
