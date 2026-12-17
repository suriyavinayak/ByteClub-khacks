import {linkedPatient, type DemoVisit} from "./demoVisits";
import type {Patient, TimelineEntry, VitalReading} from "../views/Patients";

export const clinicPath = ["demo_patients", "PAT-101", "events"] as const;
export interface ClinicEvent {
  entry: TimelineEntry;
  vitals?: VitalReading[];
  lab?: NonNullable<Patient["labReports"]>[number];
  referral?: Patient["referral"];
  image?: string;
}

export function readEvents(docs: Array<{id:string; data():Record<string,any>}>) {
  const events: Record<string, ClinicEvent> = {};
  for (const doc of docs) {
    const data = doc.data();
    if (data.patientId !== linkedPatient.id || !data.entry?.summary ||
        !Number.isFinite(Date.parse(data.entry.date)) || data.entry.fieldVisitId) continue;
    events[doc.id] = data as ClinicEvent;
  }
  return events;
}

export function clinicChart(events:Record<string,ClinicEvent>) {
  const rows = Object.values(events).sort((a,b) => Date.parse(b.entry.date) - Date.parse(a.entry.date));
  return {
    timeline: rows.map(row => row.entry),
    labReports: rows.flatMap(row => row.lab ? [row.lab] : []),
    vitals: rows.flatMap(row => row.vitals ?? []),
    referral: rows.find(row => row.referral)?.referral,
  };
}

export function mergeTimeline(chart: Pick<Patient,"timeline">, visits: DemoVisit[]): TimelineEntry[] {
  const field = visits.map((v): TimelineEntry => ({
    fieldVisitId: v.id, date: v.date, type: "triage", riskBand: v.risk,
    summary: "KaramThunai field assessment", doctor: v.worker, bloodPressure: v.bloodPressure,
    details: v.observations.join(" · "),
  }));
  return [...(chart.timeline ?? []), ...field].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

export function buildFHIRBundle(patient: Patient): Record<string, any> {
  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp: new Date().toISOString(),
    entry: [
      {
        resource: {
          resourceType: "Patient",
          id: patient.id,
          identifier: [
            ...(patient.abhaId ? [{ system: "https://healthid.ndhm.gov.in", value: patient.abhaId }] : []),
            { system: "https://sevasetu.gov.in/patient-id", value: patient.id },
          ],
          name: [{ text: patient.name }],
          gender: patient.sex === "M" ? "male" : patient.sex === "F" ? "female" : "unknown",
          birthDate: patient.dob || undefined,
          address: [{ text: [patient.village, patient.ward, patient.block].filter(Boolean).join(", ") }],
        },
      },
      ...(patient.timeline || []).filter(e => e.clinicalVisit || e.fieldVisitId).map((e, i) => ({
        resource: {
          resourceType: "Encounter", id: e.fieldVisitId || "visit-" + (i+1), status: "finished",
          class: {system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: e.fieldVisitId ? "FLD" : "AMB"},
          subject: {reference: "Patient/" + patient.id}, period: {start:e.date},
          type: [{ text: e.summary }],
          reasonCode: [e.riskBand, e.bloodPressure && "BP " + e.bloodPressure, e.details].filter(Boolean).map(text => ({text})),
        }
      })),
      ...(patient.id === linkedPatient.id ? [] : patient.conditions || []).map((c, i) => ({
        resource: {
          resourceType: "Condition",
          id: `cond-${i + 1}`,
          clinicalStatus: { coding: [{ code: "active" }] },
          code: {
            coding: [{ system: "http://hl7.org/fhir/sid/icd-10", code: patient.icdCodes?.[i] || "R69" }],
            text: c,
          },
          subject: { reference: `Patient/${patient.id}` },
        },
      })),
      ...(patient.prescriptions || []).map((rx, idx) => ({
        resource: {
          resourceType: "MedicationRequest",
          id: `medrx-${idx + 1}`,
          status: rx.status === "Discontinued" ? "stopped" : (rx.status || "active").toLowerCase(),
          intent: "order",
          medicationCodeableConcept: { text: rx.drug },
          subject: { reference: `Patient/${patient.id}` },
          dosageInstruction: [{ text: `${rx.dosage} · ${rx.frequency} for ${rx.duration}` }],
        },
      })),
      ...(patient.labReports || []).map((lab, idx) => ({
        resource: {
          resourceType: "Observation",
          id: `obs-${idx + 1}`,
          status: lab.status === "Pending" ? "registered" : "final",
          code: {
            coding: lab.loincCode ? [{ system: "http://loinc.org", code: lab.loincCode }] : undefined,
            text: lab.testName,
          },
          subject: { reference: `Patient/${patient.id}` },
          valueString: lab.status === "Pending" ? undefined : lab.result,
        },
      })),
      ...(patient.vitals || []).map((reading, i) => ({
        resource: {
          resourceType: "Observation", id: "vital-" + i, status: "final",
          subject: {reference: "Patient/" + patient.id}, effectiveDateTime: reading.timestamp,
          code: {text: reading.type}, valueString: reading.value + " " + reading.unit,
        },
      })),
      ...(patient.referral ? [{
        resource: {
          resourceType: "ServiceRequest",
          id: `ref-${patient.referral.id}`,
          status: patient.referral.status === "outcome" ? "completed" : "active",
          intent: "order",
          category: [{ text: "Referral to Specialist / Higher Center" }],
          subject: { reference: `Patient/${patient.id}` },
          performer: [{ display: patient.referral.facility }],
          reasonCode: [{ text: patient.referral.reason }],
          note: patient.referral.counterReferralNotes ? [{ text: patient.referral.counterReferralNotes }] : [],
        },
      }] : []),
    ],
  };
}
