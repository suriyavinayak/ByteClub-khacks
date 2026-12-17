import { UiText } from "@/i18n/Locale";
import { Activity, AlertTriangle, Building2, Calendar, ClipboardList } from "lucide-react";
import { useLocale, type Locale } from "../i18n/Locale";
import type { FieldVisit } from "../services/fieldVisits";

interface CareEncounter {
  date: string;
  summary: string;
  doctor?: string;
  facility?: string;
  bloodPressure?: string;
  details?: string;
  fieldVisitId?: string;
}

interface CareOverviewProps {
  timeline?: CareEncounter[];
  vitals?: {
    type: string;
    value: string;
    timestamp: string;
    source: string;
    flagged?: boolean;
  }[];
  referral?: {
    facility: string;
    status: string;
    reason: string;
    counterReferralNotes?: string;
  };
  nextVisit?: string;
  followUpOverdue?: boolean;
  demo?: boolean;
  fieldVisits?: FieldVisit[];
}

const referralStages: Record<string, string> = {
  dispatched: "Dispatched",
  in_transit: "In transit",
  reached: "Arrived",
  seen: "Seen by specialist",
  outcome: "Outcome recorded",
};

export function formatEncounterDate(date: string, locale: Locale = "en") {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(date)) return date;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(`${locale}-IN`, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(timestamp)
    : date;
}

export default function CareOverview({
  timeline = [], vitals = [], referral, nextVisit, followUpOverdue, demo = false, fieldVisits = [],
}: CareOverviewProps) {
  const { locale, t } = useLocale();
  const displayDate = (date: string) => formatEncounterDate(date, locale);
  const displayRecord = (text: string) => demo ? t(text) : text;
  const recentEncounters: CareEncounter[] = fieldVisits.length ? [
    ...timeline,
    ...fieldVisits.map(visit => ({
      fieldVisitId: visit.id,
      date: visit.date,
      summary: t("Field assessment recorded in KaramThunai"),
      doctor: visit.worker,
      facility: t("ASHA field visit"),
      bloodPressure: visit.bloodPressure,
    })),
  ].sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0)) : timeline;
  const datedReadings = new Map<string, {
    value: string;
    systolic: number;
    date: string;
    time: number;
    source: string;
  }>();

  function addReading(value: string, date: string, source: string) {
    const match = /^\s*(\d{2,3})\s*\/\s*(\d{2,3})\s*(?:mmHg)?\s*$/i.exec(value);
    // Compare dated readings only. Legacy labels such as "Today" lack a stable date.
    const time = /^\d{4}-\d{2}-\d{2}|^\d{1,2} [A-Za-z]{3} \d{4}/.test(date) ? Date.parse(date) : NaN;
    if (!match || !Number.isFinite(time)) return;
    const normalized = `${match[1]}/${match[2]}`;
    datedReadings.set(`${time}:${normalized}`, { value: normalized, systolic: Number(match[1]), date, time, source });
  }

  const bloodPressureVitals = vitals.filter(vital => vital.type === "BP");
  for (const vital of bloodPressureVitals) {
    const source = vital.source === "asha_app" ? t("ASHA app") : vital.source === "manual" ? t("Manual entry") : vital.source;
    addReading(vital.value, vital.timestamp, source);
  }
  for (const entry of recentEncounters) {
    if (entry.bloodPressure) {
      const source = entry.facility || entry.doctor;
      addReading(entry.bloodPressure, entry.date, source ? displayRecord(source) : t("Recorded encounter"));
    }
  }
  const readings = [...datedReadings.values()].sort((a, b) => b.time - a.time);
  const latest = readings[0];
  const previous = latest && readings.find(reading => reading.time < latest.time);
  const increase = previous ? latest.systolic - previous.systolic : 0;
  const flagged = bloodPressureVitals.find(vital => vital.flagged);

  return (
    <section aria-label={t("Care overview")} className="space-y-4 text-slate-900">
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h3 className="flex items-center gap-2 font-display text-base font-bold">
            <Activity size={17} className="text-phc-blue" /> <UiText text={"Blood pressure across visits"} />
          </h3>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {[{ label: "Latest dated reading", reading: latest }, { label: "Previous dated reading", reading: previous }].map(({ label, reading }) => (
              <div key={label} className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs font-semibold text-slate-600">{t(label)}</dt>
                <dd className="mt-1">
                  {reading ? (
                    <>
                      <span className="text-2xl font-bold tabular-nums">{reading.value}</span>
                      <span className="ml-1 text-xs text-slate-600"><UiText text={"mmHg"} /></span>
                      <span className="mt-1 block text-xs text-slate-600">{reading.source} · {displayDate(reading.date)}</span>
                    </>
                  ) : <span className="text-sm text-slate-500"><UiText text={"Unavailable"} /></span>}
                </dd>
              </div>
            ))}
          </dl>
          {(increase > 0 || flagged) && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <div>
                {increase > 0 && <p>{t("Systolic pressure rose by {change} mmHg between these readings.").replace("{change}", String(increase))}</p>}
                {flagged && <p>{t("A recorded reading was flagged at {value} mmHg ({date}).").replace("{value}", flagged.value).replace("{date}", displayDate(flagged.timestamp))}</p>}
              </div>
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h3 className="flex items-center gap-2 font-display text-base font-bold">
            <ClipboardList size={17} className="text-phc-blue" /> <UiText text={"Handoff & follow-up"} />
          </h3>
          {referral ? (
            <div className="mt-3 space-y-1 text-sm [overflow-wrap:anywhere]">
              <p className="font-semibold">{displayRecord(referral.facility)}</p>
              <p className="text-slate-600">{t(referralStages[referral.status] || referral.status)} · {displayRecord(referral.reason)}</p>
              {referral.counterReferralNotes && <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3">{displayRecord(referral.counterReferralNotes)}</p>}
            </div>
          ) : <p className="mt-3 text-sm text-slate-500"><UiText text={"No referral on record."} /></p>}
          <p className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3 text-sm">
            <Calendar size={16} className="shrink-0 text-phc-blue" />
            {nextVisit ? <>{t("Next visit")} <strong>{displayDate(displayRecord(nextVisit))}</strong></> : t("No follow-up date recorded")}
            {followUpOverdue && <strong className="text-amber-800"><UiText text={"Overdue"} /></strong>}
          </p>
        </div>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="flex items-center gap-2 font-display text-base font-bold">
          <Building2 size={17} className="text-phc-blue" /> <UiText text={"Recent encounters"} />
        </h3>
        {recentEncounters.length > 0 ? (
          <ol className="mt-3 divide-y divide-slate-100">
            {recentEncounters.slice(0, 5).map((entry, index) => (
              <li key={entry.fieldVisitId ? `field-${entry.fieldVisitId}` : index} className="grid gap-1 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] [overflow-wrap:anywhere]">
                <div>
                  <p className="font-semibold">{entry.facility ? displayRecord(entry.facility) : t("Facility unspecified")}</p>
                  {entry.doctor && <p className="text-xs text-slate-500">{displayRecord(entry.doctor)}</p>}
                  <p className="mt-1 text-slate-700">{displayRecord(entry.summary)}</p>
                  {entry.fieldVisitId && entry.bloodPressure && (
                    <p className="mt-1 text-xs text-slate-600">{t("Blood Pressure")} · {entry.bloodPressure} {t("mmHg")}</p>
                  )}
                  {entry.details && <p className="mt-1 whitespace-pre-wrap text-slate-600">{displayRecord(entry.details)}</p>}
                </div>
                <p className="text-xs text-slate-600">{displayDate(entry.date)}</p>
              </li>
            ))}
          </ol>
        ) : <p className="mt-3 text-sm text-slate-500"><UiText text={"No encounters on record."} /></p>}
      </div>
    </section>
  );
}

export const continuityDemo: CareOverviewProps = {
  demo: true,
  timeline: [
    {
      date: "2026-12-10T15:30:00+05:30",
      facility: "District Hospital",
      doctor: "Medicine team",
      summary: "Discharge summary recorded. PHC to review the hospital notes at the next visit.",
    },
    {
      date: "2026-12-09T11:15:00+05:30",
      facility: "Rampur PHC",
      doctor: "PHC medical officer",
      summary: "Prior home reading reviewed. Referral to District Hospital recorded.",
      bloodPressure: "158/96",
    },
    {
      date: "2026-12-07T09:00:00+05:30",
      facility: "Rampur village · ASHA home visit",
      summary: "Blood pressure recorded during a routine hypertension follow-up.",
      bloodPressure: "138/86",
    },
  ],
  referral: {
    facility: "District Hospital",
    status: "outcome",
    reason: "Review after the PHC recorded an increase in blood pressure",
    counterReferralNotes: "Discharge handoff: Rampur PHC will review the discharge notes and record a repeat reading at the next visit.",
  },
  nextVisit: "16 Dec 2026 · Rampur PHC",
};
