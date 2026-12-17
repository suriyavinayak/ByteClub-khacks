import { parseBand } from "./triageAlert";
﻿import { readFieldVisit } from "./fieldVisits";

// Same fictional profile as KaramThunai MockData. Never match by name or attach to Meena.
export const linkedPatient = {
  id: "PAT-101", name: "Sunita Devi", age: 26, village: "Palghar",
  worker: "Sunita Tai", abhaId: "14-3456-7890-1234",
} as const;

export function readDemoVisits(docs: Array<{id:string; data():Record<string,any>}>) {
  const readings: Record<string, string> = {
    heartRateBpm: "Pulse", spo2Percent: "SpO₂ %", tempCelsius: "Temp °C",
    respRatePerMin: "Respirations/min", bloodSugar: "Blood sugar", fetalHeartRate: "Fetal HR",
    hemoglobin: "Hb", priorityScore: "Priority score"
  };
  return docs.flatMap(row => {
    const data = row.data();
    if (data.patientId !== linkedPatient.id) return [];
    const visit = readFieldVisit(row.id,data);
    if (!visit) return [];
    const a = data.assessment ?? {};
    const risk = parseBand(a.riskBand ?? data.riskBand);
    const observations = Object.entries(readings).flatMap(([key,label]) =>
      Number.isFinite(a[key]) ? [label + ": " + a[key]] : []);
    if (typeof a.symptomsCsv === "string" && a.symptomsCsv) observations.push("Symptoms: " + a.symptomsCsv);
    if (typeof a.primarySpecialty === "string" && a.primarySpecialty) observations.push("Specialty: " + a.primarySpecialty);
    return [{ ...visit, worker: linkedPatient.worker, seen:data.seen===true, reviewed:data.reviewed===true,
      risk, observations, measurements: Object.fromEntries(Object.entries({ HR:a.heartRateBpm, SpO2:a.spo2Percent, Temp:a.tempCelsius, RR:a.respRatePerMin, Sugar:a.bloodSugar, FHR:a.fetalHeartRate, Hb:a.hemoglobin }).filter(([, value]) => Number.isFinite(value))), time:new Date(visit.date).toLocaleString("en-IN", {
        dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Kolkata"
      }) }];
  }).sort((a,b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export type DemoVisit = ReturnType<typeof readDemoVisits>[number];
