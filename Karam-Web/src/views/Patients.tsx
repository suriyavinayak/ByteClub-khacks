import {buildFHIRBundle, mergeTimeline, clinicPath, clinicChart, type ClinicEvent} from "../services/clinicChart";
import { doc as firestoreDoc, deleteDoc, setDoc, runTransaction } from "firebase/firestore";
import { db } from "../services/firebase";
import { prescriptionPath } from "../services/demoPrescriptions";
import { VitalTrends } from "../components/VitalTrends";
import { linkedPatient, type DemoVisit } from "../services/demoVisits";
import { SyncState, type useVisitSync, VisitList } from "../components/DeviceSync";

import { UiText } from "@/i18n/Locale";
import { useLocale } from "@/i18n/Locale";
import { useState, useMemo, useEffect } from "react";
import OfflineVitalsPanel from "../components/OfflineVitalsPanel";
import CareOverview, { continuityDemo, formatEncounterDate } from "../components/CareOverview";
import {
  subscribePatients,
  subscribePatientFieldVisits,
  type FieldVisitStatus,
  PatientDoc,
  savePatientClinicalRecord,
  saveReferralRecord,
  pushLongitudinalEncounter,
  pushPrescriptionSegment,
  pushLabReportSegment,
  pushReferralSegment,
  pushFHIRBundle,
  deletePatientRecord,
} from "../services/firebase";
import type { FieldVisit } from "../services/fieldVisits";
import { formatAbhaNumber, normalizeAbhaNumber } from "../services/abha";
import { useAuth } from "../auth/AuthContext";
import {
  Search,
  Plus,
  Download,
  UserCheck,
  ChevronDown,
  X,
  CheckCircle2,
  Clock,
  CornerUpRight,
  ChevronRight,
  Phone,
  MapPin,
  Calendar,
  FileText,
  Activity,
  AlertTriangle,
  Heart,
  Wifi,
  WifiOff,
  Stethoscope,
  Baby,
  Pill,
  User,
  SlidersHorizontal,
  ChevronLeft,
  Zap,
  ArrowUpRight,
  RefreshCcw,
  ShieldCheck,
  Thermometer,
  Eye,
  LayoutGrid,
  List,
  Info,
  QrCode,
  Share2,
  FileSpreadsheet,
  Check,
  Send,
  Building2,
  TrendingUp,
  FlaskConical,
  ClipboardCheck,
  Usb,
  Trash2,
} from "lucide-react";

// ─── Types ───────────────────────────────────────────────────────────────────

type PatientStatus = "active" | "referred" | "discharged" | "critical";
type SexType = "M" | "F";
type RiskBand = "RED" | "YELLOW" | "GREEN" | "UNKNOWN";
type SyncStatus = "synced" | "pending" | "offline";
type ReferralStatus = "dispatched" | "in_transit" | "reached" | "seen" | "outcome";
type Cohort = "ANC" | "TB" | "CHRONIC" | "CHILD" | "GENERAL";

export interface VitalReading {
  type: "HR" | "SpO2" | "BP" | "Temp" | "RR" | "Weight";
  value: string;
  unit: string;
  source: "asha_app" | "manual";
  timestamp: string;
  flagged?: boolean;
}

interface ReferralInfo {
  transport?: string;
  urgency?: RiskBand;
  id: string;
  facility: string;
  specialty: string;
  status: ReferralStatus;
  createdAt: string;
  reason: string;
  counterReferralNotes?: string;
}

export interface TimelineEntry {
  fieldVisitId?: string;
  clinicalVisit?: boolean;
  deviceId?: string;
  date: string;
  type: "visit" | "triage" | "referral" | "followup" | "sos" | "sync";
  summary: string;
  riskBand?: RiskBand;
  doctor?: string;
  details?: string;
  facility?: string;
  bloodPressure?: string;
}

interface PrescriptionItem {
  id: string;
  drug: string;
  dosage: string;
  frequency: string;
  duration: string;
  status: "Active" | "Completed" | "Discontinued";
  prescribedBy: string;
  prescribedOn: string;
}

interface LabReportItem {
  id: string;
  testName: string;
  loincCode: string;
  result: string;
  referenceRange: string;
  status: "Normal" | "Abnormal" | "Pending";
  date: string;
}

export interface Patient {
  id: string;
  hasCloudRecord?: boolean;
  abhaId?: string;
  name: string;
  age?: number;
  sex?: SexType;
  dob: string;
  village: string;
  ward: string;
  block: string;
  mobile?: string;
  asha?: string;
  ashaId?: string;
  cohort: Cohort;
  conditions: string[];
  icdCodes?: string[];
  lastVisit: string;
  nextVisit?: string;
  visits: number;
  status: PatientStatus;
  riskBand: RiskBand;
  riskReason?: string;
  flags: string[];
  syncStatus: SyncStatus;
  abhaLinked?: boolean;
  vitals?: VitalReading[];
  referral?: ReferralInfo;
  prescriptions?: PrescriptionItem[];
  labReports?: LabReportItem[];
  followUpOverdue?: boolean;
  registeredAt: string;
  timeline?: TimelineEntry[];
}

// ─── Initial Dataset ──────────────────────────────────────────────────────────




// ─── Visual Tokens & Meta ─────────────────────────────────────────────────────

const STATUS_META: Record<PatientStatus, { label: string; bg: string; text: string; dot: string }> = {
  active:     { label: "Active",     bg: "bg-emerald-50 border border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-500" },
  referred:   { label: "Referred",   bg: "bg-violet-50 border border-violet-200",   text: "text-violet-700",  dot: "bg-violet-500" },
  discharged: { label: "Discharged", bg: "bg-slate-50 border border-slate-200",     text: "text-slate-600",   dot: "bg-slate-400" },
  critical:   { label: "Critical",   bg: "bg-red-50 border border-red-200",         text: "text-red-700",     dot: "bg-red-500" },
};

const RISK_META: Record<RiskBand, { label: string; bg: string; text: string; border: string; icon: string }> = {
  UNKNOWN: { label: "Triage missing", bg: "bg-slate-50", text: "text-slate-700", border: "border-slate-300", icon: "" },
  RED:    { label: "High Risk",     bg: "bg-red-50",    text: "text-red-700",    border: "border-red-300",    icon: "🔴" },
  YELLOW: { label: "Moderate Risk", bg: "bg-amber-50",  text: "text-amber-700",  border: "border-amber-300",  icon: "🟡" },
  GREEN:  { label: "Normal / Low",  bg: "bg-emerald-50",text: "text-emerald-700",border: "border-emerald-300",icon: "🟢" },
};

const COHORT_META: Record<Cohort, { label: string; color: string; icon: React.ReactNode }> = {
  ANC:     { label: "ANC / Maternity", color: "text-pink-600",   icon: <Baby size={12} /> },
  TB:      { label: "TB / DOTS",       color: "text-amber-600",  icon: <Pill size={12} /> },
  CHRONIC: { label: "Chronic Disease", color: "text-blue-600",   icon: <Heart size={12} /> },
  CHILD:   { label: "Child Health",    color: "text-purple-600", icon: <Baby size={12} /> },
  GENERAL: { label: "General Primary", color: "text-slate-600",  icon: <Stethoscope size={12} /> },
};

export function normalizeRiskBand(risk?: string): RiskBand {
  if (!risk) return "GREEN";
  const r = String(risk).toUpperCase();
  if (r.includes("RED") || r.includes("HIGH") || r.includes("CRITICAL") || r.includes("EMERGENCY")) return "RED";
  if (r.includes("YELLOW") || r.includes("MODERATE") || r.includes("URGENT") || r.includes("MEDIUM")) return "YELLOW";
  return "GREEN";
}

export function normalizeStatus(status?: string, hasReferral?: boolean): PatientStatus {
  if (!status) return hasReferral ? "referred" : "active";
  const s = String(status).toLowerCase();
  if (s.includes("refer")) return "referred";
  if (s.includes("discharg")) return "discharged";
  if (s.includes("critic")) return "critical";
  return "active";
}

export function normalizeCohort(cohort?: string): Cohort {
  if (!cohort) return "GENERAL";
  const c = String(cohort).toUpperCase();
  if (c.includes("ANC") || c.includes("MATERN") || c.includes("PREGNAN")) return "ANC";
  if (c.includes("TB") || c.includes("DOTS") || c.includes("PULMON")) return "TB";
  if (c.includes("CHRONIC") || c.includes("NCD") || c.includes("HTN") || c.includes("DIABET")) return "CHRONIC";
  if (c.includes("CHILD") || c.includes("PED") || c.includes("INFANT") || c.includes("SAM")) return "CHILD";
  return "GENERAL";
}

export function normalizeSex(genderOrSex?: string, name?: string, cohort?: string): SexType {
  const combined = genderOrSex || "";
  if (combined) {
    const s = String(combined).trim().toUpperCase();
    if (s.startsWith("M")) return "M";
    if (s.startsWith("F")) return "F";
  }
  if (cohort && String(cohort).toUpperCase().includes("ANC")) return "F";
  if (name) {
    const n = String(name).toLowerCase();
    if (/\b(devi|kumari|sita|sunita|rekha|lakshmi|ananya|gayathri|ranjitha|savitha|aarthi|pooja|anita|priya|kamla|meena)\b/i.test(n)) {
      return "F";
    }
    if (/\b(kumar|singh|shinde|patil|george|kutty|praveen|sujith|vishwa|deepak|shakthi|arvind|raghav|ramesh|anil)\b/i.test(n)) {
      return "M";
    }
  }
  return "M";
}

export const getStatusMeta = (status?: string, hasReferral?: boolean) => {
  const norm = normalizeStatus(status, hasReferral);
  return STATUS_META[norm] || STATUS_META.active;
};

export const getRiskMeta = (risk?: string) => {
  if (risk === "UNKNOWN") return RISK_META.UNKNOWN;
  const norm = normalizeRiskBand(risk);
  return RISK_META[norm] || RISK_META.GREEN;
};

export const getCohortMeta = (cohort?: string) => {
  const norm = normalizeCohort(cohort);
  return COHORT_META[norm] || COHORT_META.GENERAL;
};

const FLAG_STYLES: Record<string, string> = {
  TB:          "bg-amber-100 text-amber-800 border-amber-200",
  DOTS:        "bg-amber-50 text-amber-700 border-amber-200",
  HTN:         "bg-red-50 text-red-700 border-red-200",
  DM:          "bg-blue-50 text-blue-700 border-blue-200",
  ANC:         "bg-pink-100 text-pink-800 border-pink-200",
  Anaemia:     "bg-rose-50 text-rose-700 border-rose-200",
  CARDIAC:     "bg-red-100 text-red-800 border-red-300",
  URGENT:      "bg-red-600 text-white border-red-700 font-bold",
  EMERGENCY:   "bg-red-700 text-white border-red-800 font-bold",
  OBSTETRIC:   "bg-purple-100 text-purple-800 border-purple-200",
  "HIGH RISK": "bg-red-50 text-red-700 border-red-200",
  CKD:         "bg-indigo-50 text-indigo-700 border-indigo-200",
  SAM:         "bg-orange-100 text-orange-800 border-orange-200",
  PAEDIATRIC:  "bg-purple-50 text-purple-700 border-purple-200",
};

const REFERRAL_STATUS_LABELS: Record<ReferralStatus, string> = {
  dispatched: "Ambulance Dispatched",
  in_transit: "In Transit",
  reached:    "Reached Facility",
  seen:       "Seen by Specialist",
  outcome:    "Counter-Referral Done",
};

// ─── Modal 1: Full Longitudinal EHR Chart (Patient 360) ───────────────────────

interface FullRecordModalProps {
  patient: Patient;
  liveSync?: ReturnType<typeof useVisitSync>;
  publishLocal?: () => void;
  clinicMessage?: string;
  onDeviceChange?: (reading: import("../services/OfflineModeContext").DeviceReading, remove: boolean) => Promise<void>;
  onClose: () => void;
  onAddPrescription: (rx: PrescriptionItem) => Promise<boolean | void>;
  onAddVisit: (entry: TimelineEntry, newVitals?: VitalReading[]) => void;
  onAddLabReport: (report: LabReportItem) => void;
  onAddReferral: (referral: ReferralInfo) => void;
  onUpdateReferralStatus: (status: ReferralStatus, notes?: string) => void;
  currentDoctorName?: string;
  onDeletePatient?: (patient: Patient) => void;
}

// Compose the linked chart from fresh Firebase visits and browser-only clinic entries.
// Never persist copies of incoming field visits or override the worker's latest risk.
type ClinicChart = Pick<Patient, "timeline" | "prescriptions" | "labReports" | "referral" | "vitals">;
const chartKey = "karam-web.clinic.v1." + linkedPatient.id;
export function readClinicChart(): ClinicChart {
  try {
    const chart = JSON.parse(localStorage.getItem(chartKey) || "{}");
    if (chart && ["timeline", "prescriptions", "labReports", "vitals"].every(k =>
      chart[k] == null || Array.isArray(chart[k]))) return chart;
  } catch { /* Storage unavailable. The live record can still be opened. */ }
  return {};
}

function clinicEntries(patient: Patient): ClinicChart {
  const { prescriptions, labReports, referral, vitals, timeline } = patient;
  return { prescriptions, labReports, referral, vitals, timeline: timeline?.filter(e => !e.fieldVisitId) };
}

function downloadBundle(bundle: unknown, filename: string) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/fhir+json" }));
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

// Local demo export. No external ABDM transaction is performed.
function FullPatientRecordModal({
  patient,
  liveSync, publishLocal, clinicMessage, onDeviceChange,
  onClose,
  onAddPrescription,
  onAddVisit,
  onAddLabReport,
  onAddReferral,
  onUpdateReferralStatus,
  currentDoctorName = "Dr. Aravind Kumar",
  onDeletePatient,
}: FullRecordModalProps) {
  const { locale, t } = useLocale();
  const [activeTab, setActiveTab] = useState<"overview" | "timeline" | "prescriptions" | "labs" | "referral" | "abdm" | "device">("timeline");
  const visitsById = useMemo(() => new Map(liveSync?.visits.map(v => [v.id, v])), [liveSync?.visits]);
  const [fieldVisits, setFieldVisits] = useState<FieldVisit[]>([]);
  const [fieldVisitStatus, setFieldVisitStatus] = useState<FieldVisitStatus>("loading");

  useEffect(() => {
    if (!patient.hasCloudRecord) return;
    return subscribePatientFieldVisits(patient.id, (visits, status) => {
      setFieldVisits(visits);
      setFieldVisitStatus(status);
    });
  }, [patient.id, patient.hasCloudRecord]);

  const fieldVisitMessages: Record<FieldVisitStatus, string> = {
    loading: "Loading KaramThunai visits…",
    unavailable: "Configure Firebase to load KaramThunai visits.",
    cached: "Showing cached KaramThunai visit data. Waiting for Firestore.",
    live: fieldVisits.length ? "KaramThunai visits received from Firestore." : "No KaramThunai visits on file for this patient.",
    error: "Unable to load KaramThunai visits. Check the connection and Firestore access.",
  };
  
  // Modal Form States
  const [showAddEncounter, setShowAddEncounter] = useState(false);
  const [showAddRx, setShowAddRx] = useState(false);
  const [editingRx, setEditingRx] = useState<PrescriptionItem>();
  const [savingRx, setSavingRx] = useState(false);
  const [showAddLab, setShowAddLab] = useState(false);
  const [showAddReferral, setShowAddReferral] = useState(false);
  const [showUpdateReferralStage, setShowUpdateReferralStage] = useState(false);

  // Form Field States
  const [newEncounter, setNewEncounter] = useState({
    type: "visit" as "visit" | "triage" | "referral" | "followup",
    summary: "",
    doctor: currentDoctorName,
    facility: "",
    riskBand: (patient.riskBand || "GREEN") as RiskBand,
    bp: "",
    hr: "",
    spo2: "",
    temp: "",
    details: "",
  });

  const [rxStatus, setRxStatus] = useState<PrescriptionItem["status"]>("Active");
  const [newRx, setNewRx] = useState({
    drug: "",
    dosage: "",
    frequency: "Once daily (Morning)",
    duration: "14 Days",
  });

  const [newLab, setNewLab] = useState({
    testName: "",
    loincCode: "",
    result: "",
    referenceRange: "",
    status: "Normal" as "Normal" | "Abnormal" | "Pending",
  });

  const [newReferral, setNewReferral] = useState({
    facility: "Patna Medical College Hospital (PMCH)",
    specialty: "Obstetrics & Gynecology Emergency",
    urgency: (patient.riskBand === "RED" ? "RED" : "YELLOW") as RiskBand,
    reason: "",
    transport: "108 ALS Ambulance Dispatched",
  });

  const [referralStage, setReferralStage] = useState<ReferralStatus>(patient.referral?.status || "dispatched");
  const [counterReferralNotes, setCounterReferralNotes] = useState(patient.referral?.counterReferralNotes || "");

  const [copiedFHIR, setCopiedFHIR] = useState(false);

  // Quick Clinical Presets
  const DRUG_PRESETS = [
    { drug: "Paracetamol 650mg", dosage: "1 Tab", frequency: "Thrice daily after food", duration: "5 Days" },
    { drug: "Amoxicillin 500mg", dosage: "1 Cap", frequency: "Twice daily after food", duration: "7 Days" },
    { drug: "Metformin 500mg", dosage: "1 Tab", frequency: "Twice daily with meals", duration: "30 Days" },
    { drug: "Amlodipine 5mg", dosage: "1 Tab", frequency: "Once daily (Morning)", duration: "30 Days" },
    { drug: "Iron + Folic Acid (IFA)", dosage: "1 Tab", frequency: "Once daily after food", duration: "100 Days" },
    { drug: "ORS Rehydration Sachet", dosage: "1 Packet", frequency: "Dissolved in 1L clean water", duration: "3 Days" },
    { drug: "Azithromycin 500mg", dosage: "1 Tab", frequency: "Once daily (Empty stomach)", duration: "3 Days" },
    { drug: "Telmisartan 40mg", dosage: "1 Tab", frequency: "Once daily (Bedtime)", duration: "30 Days" },
  ];

  const LAB_PRESETS = [
    { name: "Complete Blood Count (CBC)", loinc: "57021-8", range: "Hb 12.0-16.0 g/dL, TLC 4-11k", defaultResult: "Hb 11.4 g/dL, TLC 7,800/uL" },
    { name: "Urine Albumin & Sugar", loinc: "1751-7", range: "Nil / Negative", defaultResult: "Negative" },
    { name: "Sputum AFB Smear (TB)", loinc: "11545-1", range: "Negative for Acid Fast Bacilli", defaultResult: "Negative for AFB" },
    { name: "Blood Glucose Fasting (FBS)", loinc: "1558-6", range: "70 - 100 mg/dL", defaultResult: "92 mg/dL" },
    { name: "Obstetric Ultrasound (USG)", loinc: "24648-8", range: "Normal single live intrauterine pregnancy", defaultResult: "Single live fetus, cephalic, FHR 144 bpm" },
    { name: "Hemoglobin (Hb)", loinc: "718-7", range: "12.0 - 15.5 g/dL", defaultResult: "10.8 g/dL" },
    { name: "Lipid Profile", loinc: "24331-1", range: "Total Chol < 200 mg/dL, HDL > 40", defaultResult: "Total Chol 182 mg/dL, HDL 46" },
    { name: "Rapid Malarial Antigen (RDT)", loinc: "51655-9", range: "Negative for Pf / Pv", defaultResult: "Negative" },
  ];

  const REFERRAL_FACILITIES = [
    "Patna Medical College Hospital (PMCH)",
    "AIIMS Patna (Apex Tertiary Care)",
    "District Hospital Palghar",
    "Sub-Divisional Hospital (SDH) Boisar",
    "Nalanda Medical College Hospital (NMCH)",
    "Darbhanga Medical College Hospital (DMCH)",
  ];

  const REFERRAL_SPECIALTIES = [
    "Obstetrics & Gynecology Emergency",
    "Cardiology & Cath Lab",
    "Pulmonology / RNTCP (TB)",
    "Pediatrics & Neonatal ICU (NICU)",
    "General Surgery & Trauma",
    "Orthopedics",
    "Internal Medicine & Critical Care",
    "Nephrology & Dialysis",
  ];

  // Submission Handlers
  const handleCreateEncounter = (e: React.FormEvent) => {
    e.preventDefault();
    const recordedAt = new Date().toISOString();
    const facility = newEncounter.facility.trim();
    const bloodPressure = newEncounter.bp.trim();
    const entry: TimelineEntry = {
      clinicalVisit: true,
      date: recordedAt,
      type: newEncounter.type,
      summary: newEncounter.summary.trim() || `Clinical ${newEncounter.type} completed by ${newEncounter.doctor || currentDoctorName}.`,
      riskBand: newEncounter.riskBand,
      doctor: newEncounter.doctor || currentDoctorName,
      details: newEncounter.details,
      ...(facility && { facility }),
      ...(bloodPressure && { bloodPressure }),
    };

    const newVitals: VitalReading[] = [];
    if (bloodPressure) newVitals.push({ type: "BP", value: bloodPressure, unit: "mmHg", source: "manual", timestamp: recordedAt });
    if (newEncounter.hr.trim()) newVitals.push({ type: "HR", value: newEncounter.hr.trim(), unit: "bpm", source: "manual", timestamp: recordedAt });
    if (newEncounter.spo2.trim()) newVitals.push({ type: "SpO2", value: newEncounter.spo2.trim(), unit: "%", source: "manual", timestamp: recordedAt });
    if (newEncounter.temp.trim()) newVitals.push({ type: "Temp", value: newEncounter.temp.trim(), unit: "°C", source: "manual", timestamp: recordedAt });

    onAddVisit(entry, newVitals.length > 0 ? newVitals : undefined);
    setShowAddEncounter(false);
    setNewEncounter({
      type: "visit",
      summary: "",
      doctor: currentDoctorName,
      facility: "",
      riskBand: "GREEN",
      bp: "",
      hr: "",
      spo2: "",
      temp: "",
      details: "",
    });
  };

  const handleCreateRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRx.drug.trim()) return;
    const item: PrescriptionItem = {
      id: editingRx?.id ?? crypto.randomUUID(),
      drug: newRx.drug,
      dosage: newRx.dosage || "As advised",
      frequency: newRx.frequency,
      duration: newRx.duration,
      status: editingRx ? rxStatus : "Active",
      prescribedBy: editingRx?.prescribedBy ?? currentDoctorName,
      prescribedOn: editingRx?.prescribedOn ?? new Date().toISOString(),
    };
    if (savingRx) return;
    setSavingRx(true);
    try {
      if (await onAddPrescription(item) === false) return;
    } finally { setSavingRx(false); }
    setEditingRx(undefined);
    setShowAddRx(false);
    setNewRx({ drug: "", dosage: "", frequency: "Once daily (Morning)", duration: "14 Days" });
  };

  const handleCreateLab = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLab.testName.trim()) return;
    const report: LabReportItem = {
      id: "LAB-" + crypto.randomUUID(),
      testName: newLab.testName,
      loincCode: newLab.loincCode.trim(),
      result: newLab.result.trim() || "Pending",
      referenceRange: newLab.referenceRange.trim(),
      status: newLab.result.trim() ? newLab.status : "Pending",
      date: new Date().toISOString(),
    };
    onAddLabReport(report);
    setShowAddLab(false);
    setNewLab({ testName: "", loincCode: "", result: "", referenceRange: "", status: "Normal" });
  };

  const handleCreateReferral = (e: React.FormEvent) => {
    e.preventDefault();
    const referral: ReferralInfo = {
      id: "REF-" + crypto.randomUUID(),
      facility: newReferral.facility,
      transport: newReferral.transport,
      urgency: newReferral.urgency,
      specialty: newReferral.specialty,
      status: "dispatched",
      createdAt: new Date().toISOString(),
      reason: newReferral.reason.trim() || `Specialist ${newReferral.specialty} tertiary evaluation required.`,
      counterReferralNotes: "",
    };
    onAddReferral(referral);
    setShowAddReferral(false);
  };

  const handleSaveReferralStage = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateReferralStatus(referralStage, counterReferralNotes);
    setShowUpdateReferralStage(false);
  };

  const fhirBundle = useMemo(() => buildFHIRBundle(patient), [patient]);

  const copyFHIR = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(fhirBundle, null, 2));
      setCopiedFHIR(true);
      setTimeout(() => setCopiedFHIR(false), 2000);
    } catch {
      window.alert("Clipboard unavailable. Use Export FHIR R4 Bundle to save the JSON file.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label={patient.name + " patient record"} className="w-full max-w-[1200px] h-[90vh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col border border-slate-200 animate-in fade-in zoom-in-95 duration-150">

        {/* Modal Top Banner */}
        <div className="bg-slate-900 text-white px-3 sm:px-6 py-4 flex items-start justify-between gap-2 border-b border-slate-800 flex-shrink-0">
          <div className="flex min-w-0 items-center gap-3">
            <div className={`hidden w-12 h-12 shrink-0 rounded-xl sm:flex items-center justify-center text-white font-display font-bold text-lg ${
              patient.riskBand === "RED" ? "bg-red-500" : patient.riskBand === "YELLOW" ? "bg-amber-500" : "bg-phc-blue"
            }`}>
              {patient.name.split(" ").map(n => n[0]).join("").slice(0, 2)}
            </div>
            <div className="min-w-0 break-words">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h2 className="font-display font-bold text-xl">{patient.name}</h2>
                <span className="text-slate-400 text-sm font-sans">{demographics(patient)}</span>
                {(() => {
                  const rm = getRiskMeta(patient.riskBand);
                  return (
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold ${rm.bg} ${rm.text}`}>
                      {rm.icon} {rm.label}
                    </span>
                  );
                })()}
                {patient.referral && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-display font-bold bg-violet-100 text-violet-800 border border-violet-200">
                    Referred: {patient.referral.facility.split(" ")[0]}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-300 mt-1 font-mono">
                <span>ID: {patient.id}</span>
                {patient.abhaId && (
                  <span className="text-emerald-400 flex items-center gap-1">
                    <ShieldCheck size={13} /> ABHA: {patient.abhaId}
                  </span>
                )}
                <span className="text-slate-400 font-sans">
                  <MapPin size={12} className="inline mr-1 text-slate-400" />
                  {[patient.village, patient.ward, patient.block].filter(Boolean).join(", ")}
                </span>
                {patient.asha && (
                  <span className="text-emerald-300 font-sans">
                    <UserCheck size={12} className="inline mr-1" /> ASHA: {patient.asha}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden lg:block mr-3 text-right">
              <div className="text-[10px] text-slate-300 font-bold tracking-widest">LONGITUDINAL FHIR R4 RECORD</div>
              <span className="text-xs text-emerald-300">{liveSync ? "KaramThunai · " + liveSync.status : "PHC register"}</span>
            </div>
            {onDeletePatient && (
              <button
                type="button"
                onClick={() => onDeletePatient(patient)}
                className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/30 text-[12px] font-display font-semibold transition-colors cursor-pointer"
                title={liveSync ? "Delete local clinic entries only" : "Delete Patient Record"}
              >
                <Trash2 size={13} />
                <span className="sr-only sm:not-sr-only"><UiText text={"Delete"} /></span>
              </button>
            )}
            <button
              aria-label={t("Close patient record")}
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer ml-1"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-stretch overflow-x-auto px-2 sm:px-4 border-b border-slate-200 bg-slate-50 flex-shrink-0">
          {[
            { id: "timeline",      label: "Encounters & Timeline",   icon: <Activity size={14} />, badge: patient.timeline?.length },
            { id: "overview",      label: "Care Overview",           icon: <ClipboardCheck size={14} /> },
            { id: "prescriptions", label: "Prescriptions & Regimen", icon: <Pill size={14} />, badge: patient.prescriptions?.length },
            { id: "labs",          label: "Lab & Diagnostics (LOINC)", icon: <FlaskConical size={14} />, badge: patient.labReports?.length },
            { id: "referral",      label: "Referral Pathway",         icon: <CornerUpRight size={14} />, alert: !!patient.referral },
            { id: "abdm",          label: "ABDM & FHIR Bundle",      icon: <QrCode size={14} /> },
            { id: "device",        label: "Device Sync",              icon: <Usb size={14} /> },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              aria-pressed={activeTab === tab.id}
              className={`flex min-w-[138px] flex-1 items-center justify-center gap-1.5 px-2 py-3 text-[12.5px] leading-5 font-display font-semibold border-b-2 transition-all cursor-pointer [&>svg]:shrink-0 ${
                activeTab === tab.id
                  ? "border-phc-blue text-phc-blue bg-white"
                  : "border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-100/60"
              }`}
            >
              {tab.icon}
              <span>{t(tab.label)}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="text-[10.5px] px-1.5 py-0.2 rounded-full bg-slate-200 text-slate-700 font-bold">
                  {tab.badge}
                </span>
              )}
              {tab.alert && (
                <span className="w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
              )}
            </button>
          ))}
        </div>

        {/* Tab Content Area */}
        <div key={activeTab} className="flex-1 overflow-y-auto p-3 sm:p-6 bg-slate-50/40">
          {liveSync && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <SyncState sync={liveSync} />
              {publishLocal && <button type="button" className="text-blue-700 underline" onClick={publishLocal}>Sync saved clinic entries</button>}
              {clinicMessage && <span role="status">{clinicMessage}</span>}
            </div>
          )}

          {activeTab === "overview" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-lg font-bold text-slate-900"><UiText text={"Continuity of care"} /></h3>
                <button
                  type="button"
                  onClick={() => { setShowAddEncounter(true); setActiveTab("timeline"); }}
                  className="inline-flex items-center gap-2 rounded-xl bg-phc-blue px-3.5 py-2 text-sm font-semibold text-white hover:bg-phc-blue-dark"
                >
                  <Plus size={15} /> <UiText text={"Log visit"} />
                </button>
              </div>
              {patient.hasCloudRecord && <p role="status" className="text-sm text-slate-600">{t(fieldVisitMessages[fieldVisitStatus])}</p>}
              <CareOverview {...patient} fieldVisits={fieldVisits} />
              <VitalTrends readings={patient.vitals} visits={liveSync?.visits}/>
              {liveSync && <VisitList visits={liveSync.visits} />}
              {patient.id === meena.id && <section className="rounded-xl border border-slate-200 bg-white p-4"><h4 className="font-semibold">Open follow-up tasks</h4><p>16 Dec · Bring blood pressure log to the PHC</p><p>21 Dec · Review discharge plan with the health worker</p></section>}
            </div>
          )}

          {/* TAB 1: Encounters & Timeline */}
          {activeTab === "timeline" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="font-display font-bold text-slate-800 text-[15px]"><UiText text={"Longitudinal Encounter History"} /></h3>
                  <p className="text-[12px] text-slate-400"><UiText text={"Chronological consultations, field triage visits, and hospital admissions"} /></p>
                </div>
                <button
                  onClick={() => setShowAddEncounter(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-phc-blue text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-phc-blue-dark transition-all cursor-pointer shadow-xs"
                >
                  <Plus size={14} /> <UiText text={"Log New Visit Encounter"} />
                </button>
              </div>

              {/* Log Visit Encounter Drawer Form */}
              {showAddEncounter && (
                <form onSubmit={handleCreateEncounter} className="bg-white border border-phc-blue/40 rounded-2xl p-5 shadow-md space-y-4 animate-in fade-in">
                  <div className="flex items-center justify-between border-b pb-2.5">
                    <div className="flex items-center gap-2">
                      <FileText size={16} className="text-phc-blue" />
                      <h4 className="font-display font-bold text-slate-800 text-[14px]"><UiText text={"Log Clinical Visit Encounter"} /></h4>
                    </div>
                    <button type="button" onClick={() => setShowAddEncounter(false)} className="text-slate-400 hover:text-slate-600">
                      <X size={16} />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Encounter Type"} /></label>
                      <select
                        value={newEncounter.type}
                        onChange={e => setNewEncounter({ ...newEncounter, type: e.target.value as any })}
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white"
                      >
                        <option value="visit"><UiText text={"OPD Consultation Visit"} /></option>
                        <option value="followup"><UiText text={"Antenatal Checkup (ANC)"} /></option>
                        <option value="followup"><UiText text={"TB DOTS Adherence Review"} /></option>
                        <option value="triage"><UiText text={"Field Emergency Triage"} /></option>
                        <option value="referral"><UiText text={"Tertiary Care Admission"} /></option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Attending Doctor"} /></label>
                      <input
                        value={newEncounter.doctor}
                        onChange={e => setNewEncounter({ ...newEncounter, doctor: e.target.value })}
                        placeholder="Dr. Aravind Kumar"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="encounter-facility" className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Facility or care setting"} /></label>
                      <input
                        id="encounter-facility"
                        value={newEncounter.facility}
                        onChange={e => setNewEncounter({ ...newEncounter, facility: e.target.value })}
                        placeholder={t("e.g. Rampur PHC or ASHA home visit")}
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Clinical Risk Category"} /></label>
                      <select
                        value={newEncounter.riskBand}
                        onChange={e => setNewEncounter({ ...newEncounter, riskBand: e.target.value as RiskBand })}
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white"
                      >
                        {newEncounter.riskBand === "UNKNOWN" && <option value="UNKNOWN">Not recorded</option>}
                        <option value="GREEN"><UiText text={"GREEN — Routine Clinical Follow-up"} /></option>
                        <option value="YELLOW"><UiText text={"YELLOW — Urgent Follow-up Required"} /></option>
                        <option value="RED"><UiText text={"RED — High Risk / Emergency Watch"} /></option>
                      </select>
                    </div>
                  </div>

                  {/* Vitals inputs */}
                  <div>
                    <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1.5">
                      <UiText text={"Vitals Recorded During Encounter (Optional)"} />
                    </label>
                    <div className="grid grid-cols-4 gap-2.5">
                      <input
                        placeholder="BP (e.g. 120/80)"
                        value={newEncounter.bp}
                        onChange={e => setNewEncounter({ ...newEncounter, bp: e.target.value })}
                        className="px-3 py-2 text-[12px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                      <input
                        placeholder="HR (e.g. 78 bpm)"
                        value={newEncounter.hr}
                        onChange={e => setNewEncounter({ ...newEncounter, hr: e.target.value })}
                        className="px-3 py-2 text-[12px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                      <input
                        placeholder="SpO2 (e.g. 98%)"
                        value={newEncounter.spo2}
                        onChange={e => setNewEncounter({ ...newEncounter, spo2: e.target.value })}
                        className="px-3 py-2 text-[12px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                      <input
                        placeholder="Temp (e.g. 37.0°C)"
                        value={newEncounter.temp}
                        onChange={e => setNewEncounter({ ...newEncounter, temp: e.target.value })}
                        className="px-3 py-2 text-[12px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1">
                      <UiText text={"Clinical Assessment & Encounter Notes"} />
                    </label>
                    <textarea
                      rows={2}
                      value={newEncounter.summary}
                      onChange={e => setNewEncounter({ ...newEncounter, summary: e.target.value })}
                      placeholder="e.g. Routine 2nd trimester ANC checkup completed. BP well controlled. Fetal heart sounds clear (142 bpm). Prescribed Iron-Folic acid."
                      className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      required
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setShowAddEncounter(false)}
                      className="px-4 py-2 text-[12px] font-display border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <UiText text={"Cancel"} />
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 bg-phc-blue text-white rounded-xl text-[12px] font-display font-semibold hover:bg-phc-blue-dark transition cursor-pointer shadow-xs"
                    >
                      <UiText text={"Save & Log Encounter"} />
                    </button>
                  </div>
                </form>
              )}

              {/* Timeline list */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                {(patient.timeline || []).length === 0 ? (
                  <div className="text-center py-6 text-slate-400 text-xs">
                    <UiText text={"No prior clinical encounters recorded for this patient."} />
                  </div>
                ) : (
                  (patient.timeline || []).map((entry, idx) => entry.fieldVisitId && visitsById.has(entry.fieldVisitId) ? (
                    <div key={entry.fieldVisitId} className="flex items-start gap-4 border-b border-slate-100 pb-2 last:border-0">
                      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-700 text-white"><Activity size={16}/></div>
                      <div className="min-w-0 flex-1">
                        <strong className="text-sm text-slate-800">{entry.summary} · {entry.doctor}</strong>
                        <VisitList visits={[visitsById.get(entry.fieldVisitId)!]}/>
                      </div>
                    </div>
                  ) : (
                    <div key={idx} className="flex items-start gap-4 pb-4 border-b border-slate-100 last:border-0 last:pb-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 text-white font-display font-bold text-xs ${
                        entry.type === "sos" ? "bg-red-500" : entry.type === "referral" ? "bg-violet-500" : entry.type === "triage" ? "bg-amber-500" : "bg-phc-blue"
                      }`}>
                        {entry.type === "sos" ? <AlertTriangle size={15} /> : entry.type === "referral" ? <CornerUpRight size={15} /> : <FileText size={15} />}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-display font-bold text-slate-800 text-[14px]">{entry.summary}</span>
                            {entry.riskBand && (() => {
                              const rm = getRiskMeta(entry.riskBand);
                              return (
                                <span className={`px-2 py-0.2 rounded-full text-[10px] font-display font-bold ${rm.bg} ${rm.text}`}>
                                  {entry.riskBand}
                                </span>
                              );
                            })()}
                          </div>
                          <span className="text-[11.5px] font-mono text-slate-500">{formatEncounterDate(entry.date, locale)}</span>
                        </div>
                        {entry.details && <p className="mt-1 text-sm text-slate-600">{entry.details}</p>}
                        {entry.bloodPressure && <p className="mt-1 text-sm text-slate-700">BP {entry.bloodPressure} mmHg</p>}
                        {(entry.doctor || entry.facility) && (
                          <div className="text-[12px] text-slate-500 mt-1 font-display">
                            {[entry.doctor, entry.facility].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Prescriptions & Meds */}
          {activeTab === "prescriptions" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display font-bold text-slate-800 text-[15px]"><UiText text={"Active Medications & PHC Pharmacy Regimen"} /></h3>
                  <p className="text-[12px] text-slate-400"><UiText text={"Integrated with PHC Central Dispensary inventory & Patient Mobile App"} /></p>
                </div>
                <button
                  onClick={() => {
                    setEditingRx(undefined);
                    setNewRx({drug:"", dosage:"", frequency:"Once daily (Morning)", duration:"14 Days"});
                    setShowAddRx(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 bg-phc-blue text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-phc-blue-dark transition-all cursor-pointer shadow-xs"
                >
                  <Plus size={14} /> <UiText text={"Prescribe Medication"} />
                </button>
              </div>

              {/* Add Prescription Drawer */}
              {showAddRx && (
                <form onSubmit={handleCreateRx} className="bg-white border border-phc-blue/30 rounded-2xl p-5 shadow-md space-y-4 animate-in fade-in">
                  <div className="flex items-center justify-between border-b pb-2">
                    <div className="flex items-center gap-2">
                      <Pill size={16} className="text-phc-blue" />
                      <h4 className="font-display font-bold text-slate-800 text-[14px]"><UiText text={"New Clinical Prescription"} /></h4>
                    </div>
                    <button type="button" onClick={() => setShowAddRx(false)} className="text-slate-400 hover:text-slate-600">
                      <X size={15} />
                    </button>
                  </div>

                  {/* Quick Medicine Preset Chips */}
                  <div>
                    <span className="text-[10px] font-display font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                      <UiText text={"Quick PHC Formulary Presets:"} />
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {DRUG_PRESETS.map((p) => (
                        <button
                          key={p.drug}
                          type="button"
                          onClick={() => setNewRx({ drug: p.drug, dosage: p.dosage, frequency: p.frequency, duration: p.duration })}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-phc-blue hover:border-blue-200 border border-slate-200 text-[11px] font-medium transition cursor-pointer"
                        >
                          + {p.drug}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Drug Name / Generic"} /></label>
                      <input
                        value={newRx.drug}
                        onChange={e => setNewRx({ ...newRx, drug: e.target.value })}
                        placeholder="e.g. Paracetamol 650mg"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Dosage"} /></label>
                      <input
                        value={newRx.dosage}
                        onChange={e => setNewRx({ ...newRx, dosage: e.target.value })}
                        placeholder="e.g. 1 Tablet"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Frequency"} /></label>
                      <select
                        value={newRx.frequency}
                        onChange={e => setNewRx({ ...newRx, frequency: e.target.value })}
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white"
                      >
                        <option><UiText text={"Once daily (Morning)"} /></option>
                        <option><UiText text={"Once daily (Bedtime)"} /></option>
                        <option><UiText text={"Twice daily after meals"} /></option>
                        <option><UiText text={"Thrice daily after food"} /></option>
                        <option><UiText text={"SOS (When needed)"} /></option>
                        <option><UiText text={"Daily Direct Observation (DOTS)"} /></option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Duration"} /></label>
                      <input
                        value={newRx.duration}
                        onChange={e => setNewRx({ ...newRx, duration: e.target.value })}
                        placeholder="e.g. 14 Days"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button type="button" onClick={() => setShowAddRx(false)} className="px-4 py-1.5 text-[12px] font-display border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 cursor-pointer">
                      <UiText text={"Cancel"} />
                    </button>
                    {editingRx && <label className="text-sm">Status <select value={rxStatus} onChange={e => setRxStatus(e.target.value as PrescriptionItem["status"])}>
                      <option>Active</option><option>Completed</option><option>Discontinued</option>
                    </select></label>}
                    <button type="submit" disabled={savingRx} className="px-5 py-1.5 bg-phc-blue text-white rounded-xl text-[12px] font-display font-semibold hover:bg-phc-blue-dark cursor-pointer shadow-xs disabled:opacity-50">
                      <UiText text={"Save & Dispense"} />
                    </button>
                  </div>
                </form>
              )}

              {liveSync?.prescriptionError && <p role="alert">{liveSync.prescriptionError}</p>}
              {/* Prescriptions Table */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-wider">
                      <th className="px-5 py-3"><UiText text={"Medication"} /></th>
                      <th className="px-5 py-3"><UiText text={"Dosage & Cadence"} /></th>
                      <th className="px-5 py-3"><UiText text={"Duration"} /></th>
                      <th className="px-5 py-3"><UiText text={"Prescriber"} /></th>
                      <th className="px-5 py-3"><UiText text={"Status"} /></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[13px]">
                    {(patient.prescriptions || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-8 text-center text-slate-400 text-xs">
                          <UiText text={"No active medications currently prescribed. Click \"+ Prescribe Medication\" above."} />
                        </td>
                      </tr>
                    ) : (
                      (patient.prescriptions || []).map(rx => (
                        <tr key={rx.id} className="hover:bg-slate-50/60">
                          <td className="px-5 py-3.5 font-display font-semibold text-slate-900">
                            {rx.drug}
                            <div className="text-[10px] font-mono text-slate-400 font-normal">{rx.id}</div>
                          </td>
                          <td className="px-5 py-3.5 text-slate-600">{rx.dosage} · <span className="font-medium text-slate-700">{rx.frequency}</span></td>
                          <td className="px-5 py-3.5 text-slate-600 font-mono text-[12px]">{rx.duration}</td>
                          <td className="px-5 py-3.5 text-slate-600">{rx.prescribedBy}</td>
                          <td className="px-5 py-3.5">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold ${
                              rx.status === "Active" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                            }`}>
                              {rx.status}
                            </span>
                            {liveSync && <button type="button" className="ml-2 text-blue-700 underline" onClick={() => {
                              setEditingRx(rx);
                              setRxStatus(rx.status);
                              setNewRx(rx);
                              setShowAddRx(true);
                            }}>Edit</button>}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Lab & Diagnostics */}
          {activeTab === "labs" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display font-bold text-slate-800 text-[15px]"><UiText text={"Laboratory & Diagnostic Investigations"} /></h3>
                  <p className="text-[12px] text-slate-400"><UiText text={"LOINC-standardized pathology and radiology records"} /></p>
                </div>
                <button
                  onClick={() => setShowAddLab(true)}
                  className="flex items-center gap-1.5 px-4 py-2 bg-phc-blue text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-phc-blue-dark transition-all cursor-pointer shadow-xs"
                >
                  <Plus size={14} /> <UiText text={"Order Diagnostic Test"} />
                </button>
              </div>

              {/* Order Lab Test Drawer Form */}
              {showAddLab && (
                <form onSubmit={handleCreateLab} className="bg-white border border-phc-blue/30 rounded-2xl p-5 shadow-md space-y-4 animate-in fade-in">
                  <div className="flex items-center justify-between border-b pb-2">
                    <div className="flex items-center gap-2">
                      <FlaskConical size={16} className="text-phc-blue" />
                      <h4 className="font-display font-bold text-slate-800 text-[14px]"><UiText text={"Order / Record Diagnostic Investigation (LOINC)"} /></h4>
                    </div>
                    <button type="button" onClick={() => setShowAddLab(false)} className="text-slate-400 hover:text-slate-600">
                      <X size={15} />
                    </button>
                  </div>

                  {/* Quick Investigation Presets */}
                  <div>
                    <span className="text-[10px] font-display font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                      <UiText text={"Standard Diagnostic Panels:"} />
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {LAB_PRESETS.map((p) => (
                        <button
                          key={p.name}
                          type="button"
                          onClick={() => setNewLab({
                            testName: p.name,
                            loincCode: p.loinc,
                            result: p.defaultResult,
                            referenceRange: p.range,
                            status: "Normal",
                          })}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-phc-blue hover:border-blue-200 border border-slate-200 text-[11px] font-medium transition cursor-pointer"
                        >
                          + {p.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Investigation Name"} /></label>
                      <input
                        value={newLab.testName}
                        onChange={e => setNewLab({ ...newLab, testName: e.target.value })}
                        placeholder="e.g. Complete Blood Count (CBC)"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"LOINC Standard Code"} /></label>
                      <input
                        value={newLab.loincCode}
                        onChange={e => setNewLab({ ...newLab, loincCode: e.target.value })}
                        placeholder="e.g. 57021-8"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Evaluation Status"} /></label>
                      <select
                        value={newLab.status}
                        onChange={e => setNewLab({ ...newLab, status: e.target.value as any })}
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white font-semibold"
                      >
                        <option value="Normal"><UiText text={"Normal Findings"} /></option>
                        <option value="Abnormal"><UiText text={"Abnormal / Pathological"} /></option>
                        <option value="Pending"><UiText text={"Pending Laboratory Analysis"} /></option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Test Result / Findings"} /></label>
                      <input
                        value={newLab.result}
                        onChange={e => setNewLab({ ...newLab, result: e.target.value })}
                        placeholder="e.g. Hb 11.4 g/dL, Platelets 2.2L"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Biological Reference Range"} /></label>
                      <input
                        value={newLab.referenceRange}
                        onChange={e => setNewLab({ ...newLab, referenceRange: e.target.value })}
                        placeholder="e.g. 12.0 - 15.5 g/dL"
                        className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button type="button" onClick={() => setShowAddLab(false)} className="px-4 py-1.5 text-[12px] font-display border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 cursor-pointer">
                      <UiText text={"Cancel"} />
                    </button>
                    <button type="submit" className="px-5 py-1.5 bg-phc-blue text-white rounded-xl text-[12px] font-display font-semibold hover:bg-phc-blue-dark cursor-pointer shadow-xs">
                      <UiText text={"Save Diagnostic Report"} />
                    </button>
                  </div>
                </form>
              )}

              {/* Lab Reports Table */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-wider">
                      <th className="px-5 py-3"><UiText text={"Investigation"} /></th>
                      <th className="px-5 py-3"><UiText text={"LOINC Code"} /></th>
                      <th className="px-5 py-3"><UiText text={"Result"} /></th>
                      <th className="px-5 py-3"><UiText text={"Reference Range"} /></th>
                      <th className="px-5 py-3"><UiText text={"Status"} /></th>
                      <th className="px-5 py-3"><UiText text={"Date"} /></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[13px]">
                    {(patient.labReports || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-slate-400 text-xs">
                          <UiText text={"No laboratory or diagnostic records found. Click \"+ Order Diagnostic Test\" above to log results."} />
                        </td>
                      </tr>
                    ) : (
                      (patient.labReports || []).map(lab => (
                        <tr key={lab.id} className="hover:bg-slate-50/60">
                          <td className="px-5 py-3.5 font-display font-semibold text-slate-900">
                            {lab.testName}
                            <div className="text-[10px] font-mono text-slate-400 font-normal">{lab.id}</div>
                          </td>
                          <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">{lab.loincCode}</td>
                          <td className={`px-5 py-3.5 font-mono font-bold ${lab.status === "Abnormal" ? "text-red-700" : "text-slate-800"}`}>
                            {lab.result}
                          </td>
                          <td className="px-5 py-3.5 text-slate-500 text-[12px]">{lab.referenceRange}</td>
                          <td className="px-5 py-3.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-display font-bold ${
                              lab.status === "Abnormal" ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"
                            }`}>
                              {lab.status}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-slate-400 font-mono text-[11px]">{formatEncounterDate(lab.date, locale)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: Referral Pathway */}
          {activeTab === "referral" && (
            <div className="space-y-6">
              {patient.referral ? (
                <div className="bg-white border border-violet-200 rounded-2xl p-6 shadow-sm space-y-5">
                  <div className="flex items-start justify-between border-b pb-4">
                    <div>
                      <span className="text-[11px] font-display font-bold text-violet-600 uppercase tracking-wider">
                        <UiText text={"Active Inter-Facility Referral"} />
                      </span>
                      <h3 className="font-display font-bold text-xl text-slate-900 mt-1">{patient.referral.facility}</h3>
                      <p className="text-xs text-slate-600">{[patient.referral.urgency, patient.referral.transport].filter(Boolean).join(" · ")}</p>
                      <div className="text-[13px] text-violet-700 font-medium">{patient.referral.specialty} <UiText text={"Department"} /></div>
                    </div>
                    <div className="text-right flex flex-col items-end gap-1.5">
                      <span className="text-[12px] font-mono text-slate-500 bg-slate-100 px-2 py-1 rounded-md">{patient.referral.id}</span>
                      <button
                        onClick={() => setShowUpdateReferralStage(true)}
                        className="px-3 py-1 bg-violet-600 text-white rounded-lg text-[11.5px] font-display font-semibold hover:bg-violet-700 transition cursor-pointer"
                      >
                        <UiText text={"Update Progression →"} />
                      </button>
                    </div>
                  </div>

                  {/* 5-Step Pipeline */}
                  <div>
                    <div className="text-[11px] font-display font-bold text-slate-500 uppercase tracking-wider mb-3">
                      <UiText text={"Referral Progression Stage"} />
                    </div>
                    <div className="flex items-center justify-between relative">
                      {(["dispatched", "in_transit", "reached", "seen", "outcome"] as ReferralStatus[]).map((step, idx) => {
                        const statusOrder = ["dispatched", "in_transit", "reached", "seen", "outcome"];
                        const currIdx = statusOrder.indexOf(patient.referral!.status);
                        const isDone = idx <= currIdx;
                        const isCurrent = idx === currIdx;

                        return (
                          <div key={step} className="flex-1 flex flex-col items-center relative z-10">
                            <div className={`w-9 h-9 rounded-full flex items-center justify-center font-display font-bold text-xs transition-all ${
                              isDone ? "bg-violet-600 text-white shadow-sm" : "bg-slate-100 text-slate-400"
                            } ${isCurrent ? "ring-4 ring-violet-200 animate-pulse" : ""}`}>
                              {isDone ? <Check size={14} /> : idx + 1}
                            </div>
                            <span className={`text-[11px] font-display mt-2 text-center ${isDone ? "font-bold text-slate-800" : "text-slate-400"}`}>
                              {REFERRAL_STATUS_LABELS[step]}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Stage Update Modal Form */}
                  {showUpdateReferralStage && (
                    <form onSubmit={handleSaveReferralStage} className="bg-violet-50/70 border border-violet-200 rounded-xl p-4 space-y-3 animate-in fade-in">
                      <div className="flex items-center justify-between">
                        <h5 className="font-display font-bold text-violet-900 text-xs uppercase"><UiText text={"Advance Referral Progression Stage"} /></h5>
                        <button type="button" onClick={() => setShowUpdateReferralStage(false)} className="text-slate-400 hover:text-slate-600">
                          <X size={14} />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[10px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Target Stage"} /></label>
                          <select
                            value={referralStage}
                            onChange={e => setReferralStage(e.target.value as ReferralStatus)}
                            className="w-full px-3 py-1.5 text-xs border border-violet-200 rounded-lg bg-white"
                          >
                            <option value="dispatched"><UiText text={"1. Dispatched from PHC"} /></option>
                            <option value="in_transit"><UiText text={"2. In Transit (Ambulance / En-route)"} /></option>
                            <option value="reached"><UiText text={"3. Reached Tertiary Facility"} /></option>
                            <option value="seen"><UiText text={"4. Seen by Specialist"} /></option>
                            <option value="outcome"><UiText text={"5. Counter-Referral / Outcome Done"} /></option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Specialist Counter-Referral Feedback"} /></label>
                          <input
                            value={counterReferralNotes}
                            onChange={e => setCounterReferralNotes(e.target.value)}
                            placeholder="e.g. Patient stabilized at PMCH. Advised 5 days IV antibiotics."
                            className="w-full px-3 py-1.5 text-xs border border-violet-200 rounded-lg bg-white"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button type="button" onClick={() => setShowUpdateReferralStage(false)} className="px-3 py-1 text-xs border rounded-lg bg-white"><UiText text={"Cancel"} /></button>
                        <button type="submit" className="px-4 py-1 text-xs bg-violet-700 text-white font-bold rounded-lg hover:bg-violet-800"><UiText text={"Save Stage"} /></button>
                      </div>
                    </form>
                  )}

                  {/* Clinical Reason & Counter Referral */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
                    <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                      <h5 className="text-[11px] font-display font-bold text-slate-500 uppercase mb-1"><UiText text={"Referral Indication"} /></h5>
                      <p className="text-[13px] text-slate-800 leading-relaxed">{patient.referral.reason}</p>
                    </div>
                    <div className="bg-emerald-50 rounded-xl p-4 border border-emerald-200">
                      <h5 className="text-[11px] font-display font-bold text-emerald-800 uppercase mb-1"><UiText text={"Specialist Counter-Referral Summary"} /></h5>
                      <p className="text-[13px] text-emerald-950 leading-relaxed">
                        {patient.referral.counterReferralNotes || "Awaiting specialist discharge feedback from tertiary center."}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-xs space-y-4">
                  <Building2 size={36} className="text-slate-300 mx-auto" />
                  <div>
                    <h4 className="font-display font-bold text-slate-700 text-base"><UiText text={"No Active Referral Required"} /></h4>
                    <p className="text-[13px] text-slate-400 max-w-md mx-auto mt-1">
                      <UiText text={"This patient is currently managed at the PHC primary care tier. You can create a specialty-aware referral if clinical condition escalates."} />
                    </p>
                  </div>
                  <button
                    onClick={() => setShowAddReferral(true)}
                    className="px-5 py-2.5 bg-phc-blue text-white rounded-xl text-[13px] font-display font-semibold hover:bg-phc-blue-dark transition-all cursor-pointer shadow-xs"
                  >
                    <UiText text={"Initiate Specialist Referral"} />
                  </button>

                  {/* Initiate Referral Drawer Form */}
                  {showAddReferral && (
                    <form onSubmit={handleCreateReferral} className="bg-slate-50 border border-violet-300 text-left rounded-2xl p-5 shadow-lg space-y-4 mt-4 animate-in fade-in">
                      <div className="flex items-center justify-between border-b pb-2">
                        <div className="flex items-center gap-2">
                          <CornerUpRight size={16} className="text-violet-600" />
                          <h4 className="font-display font-bold text-slate-800 text-[14px]"><UiText text={"Initiate Inter-Facility Specialist Referral"} /></h4>
                        </div>
                        <button type="button" onClick={() => setShowAddReferral(false)} className="text-slate-400 hover:text-slate-600">
                          <X size={15} />
                        </button>
                      </div>

                      {/* Quick Facility Chips */}
                      <div>
                        <span className="text-[10px] font-display font-bold text-slate-400 uppercase tracking-wider block mb-1">
                          <UiText text={"Select Tertiary Center:"} />
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {REFERRAL_FACILITIES.map(f => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setNewReferral({ ...newReferral, facility: f })}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer border ${
                                newReferral.facility === f
                                  ? "bg-violet-100 text-violet-800 border-violet-300 font-bold"
                                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                              }`}
                            >
                              {f.split(" ")[0]} ({f.includes("AIIMS") ? "AIIMS" : f.includes("PMCH") ? "PMCH" : "District"})
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Destination Hospital"} /></label>
                          <input
                            value={newReferral.facility}
                            onChange={e => setNewReferral({ ...newReferral, facility: e.target.value })}
                            className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-violet-500 outline-none bg-white"
                            required
                          />
                        </div>
                        <div>
                          <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Clinical Specialty"} /></label>
                          <select
                            value={newReferral.specialty}
                            onChange={e => setNewReferral({ ...newReferral, specialty: e.target.value })}
                            className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-violet-500 outline-none bg-white"
                          >
                            {REFERRAL_SPECIALTIES.map(s => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Ambulance & Transport Mode"} /></label>
                          <select
                            value={newReferral.transport}
                            onChange={e => setNewReferral({ ...newReferral, transport: e.target.value })}
                            className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-violet-500 outline-none bg-white"
                          >
                            <option>108 ALS Ambulance Dispatched (Emergency)</option>
                            <option>102 Janani Shishu Vahan (Maternal)</option>
                            <option>Patient Self-Arranged Vehicle</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Clinical Urgency Tier"} /></label>
                          <select
                            value={newReferral.urgency}
                            onChange={e => setNewReferral({ ...newReferral, urgency: e.target.value as RiskBand })}
                            className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-violet-500 outline-none bg-white font-bold"
                          >
                            <option value="RED">RED — Life Threatening Emergency (Immediate)</option>
                            <option value="YELLOW">YELLOW — Urgent Assessment within 24 hrs</option>
                            <option value="GREEN">GREEN — Elective / Routine Specialist Opinion</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="text-[10.5px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Clinical Referral Indication & Notes"} /></label>
                        <textarea
                          rows={2}
                          value={newReferral.reason}
                          onChange={e => setNewReferral({ ...newReferral, reason: e.target.value })}
                          placeholder="e.g. Severe pre-eclampsia, BP 165/112 with persistent headache and blurred vision. Immediate tertiary NICU/Obstetric management required."
                          className="w-full px-3 py-2 text-[12.5px] border border-slate-200 rounded-xl focus:border-violet-500 outline-none bg-white"
                          required
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                        <button type="button" onClick={() => setShowAddReferral(false)} className="px-4 py-1.5 text-[12px] font-display border border-slate-200 rounded-xl text-slate-600 bg-white hover:bg-slate-100 cursor-pointer">
                          <UiText text={"Cancel"} />
                        </button>
                        <button type="submit" className="px-5 py-1.5 bg-violet-600 text-white rounded-xl text-[12px] font-display font-semibold hover:bg-violet-700 cursor-pointer shadow-xs">
                          <UiText text={"Confirm & Dispatch Referral"} />
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: ABDM & FHIR R4 Bundle */}
          {activeTab === "abdm" && (            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
                <div className="flex items-center gap-3 border-b pb-3">
                  <QrCode size={22} className="text-phc-blue" />
                  <div>
                    <h4 className="font-display font-bold text-slate-800 text-[15px]"><UiText text={"ABHA National Health ID"} /></h4>
                    <span className="text-[11.5px] text-slate-400 font-mono"><UiText text={"Ayushman Bharat Digital Mission (ABDM)"} /></span>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-between">
                  <div>
                    <div className="text-[10.5px] text-slate-400 uppercase font-display font-bold"><UiText text={"14-Digit ABHA ID"} /></div>
                    <div className="font-mono font-bold text-lg text-emerald-700 mt-0.5">{patient.abhaId || "Not Registered"}</div>
                  </div>
                  {patient.abhaId && (
                    <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-full text-[11px] font-display font-bold">
                      <UiText text="Number on file" />
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-display font-bold text-slate-500 uppercase">ABDM Federated Consent Artifact</div>
                  <div className="text-[12.5px] text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
                    <div>• Purpose: <span className="font-semibold"><UiText text={"Care Management / Continuity of Care"} /></span></div>
                    <div>Source · <span className="font-semibold">{liveSync ? "KaramThunai and PHC demo" : "PHC register"}</span></div>
                    <div>• Health Info Types: <span className="font-semibold">Diagnostic Report, Prescription, Care Plan</span></div>
                    <div>Consent status · No verified ABDM consent on file</div>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b pb-3 mb-3">
                    <h4 className="font-display font-bold text-slate-800 text-[15px]">FHIR R4 JSON Bundle</h4>
                    <button
                      onClick={copyFHIR}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11.5px] font-display font-semibold transition-colors cursor-pointer flex items-center gap-1"
                    >
                      {copiedFHIR ? <Check size={12} className="text-emerald-600" /> : <ClipboardCheck size={12} />}
                      {copiedFHIR ? "Copied!" : "Copy Bundle"}
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-900 text-emerald-400 rounded-xl font-mono text-[11px] overflow-auto max-h-60 leading-relaxed">
                    {JSON.stringify(fhirBundle, null, 2)}
                  </pre>
                </div>
                <button
                  onClick={() => downloadBundle(fhirBundle, patient.id + "-FHIR.json")}
                  className="w-full py-2.5 bg-phc-blue text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-phc-blue-dark transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Download size={14} /> Export FHIR R4 Bundle
                </button>
              </div>
            </div>
          )}

          {/* TAB 6: Device Sync (Offline ESP Mode) */}
          {activeTab === "device" && (
            <div className="space-y-5">
              {liveSync && <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="font-bold">KaramThunai · KaramNalam</h3>
                <p className="text-xs text-slate-500">Dashboard device ID · {liveSync.uid}</p>
                <VisitList visits={liveSync.visits}/>
              </div>}
              <OfflineVitalsPanel onChange={onDeviceChange} patientId={patient.id} patientName={patient.name}/>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

// ─── Modal 2: Register New Patient ───────────────────────────────────────────

interface RegisterPatientModalProps {
  onClose: () => void;
  onRegister: (patient: Patient) => void;
}

function RegisterPatientModal({ onClose, onRegister }: RegisterPatientModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [formData, setFormData] = useState({
    name: "",
    age: "",
    sex: "F" as SexType,
    dob: "",
    mobile: "",
    abhaId: "",
    village: "Danapur",
    ward: "Ward 1",
    block: "Danapur",
    asha: "Meena K.",
    ashaId: "ASHA-031",
    cohort: "GENERAL" as Cohort,
    chiefComplaint: "",
  });

  const formattedAbha = formatAbhaNumber(formData.abhaId);
  const hasInvalidAbha = formData.abhaId.trim() !== "" && !formattedAbha;

  const handleFinish = () => {
    if (!formattedAbha) return;
    const newPatient: Patient = {
      id: `BR-PAT-P-${crypto.randomUUID()}`,
      abhaId: formattedAbha,
      name: formData.name || "New Patient",
      age: parseInt(formData.age) || 30,
      sex: formData.sex,
      dob: formData.dob || "1994-01-01",
      village: formData.village,
      ward: formData.ward,
      block: formData.block,
      mobile: formData.mobile || "+91 98765 43210",
      asha: formData.asha,
      ashaId: formData.ashaId,
      cohort: formData.cohort,
      conditions: formData.chiefComplaint ? [formData.chiefComplaint] : ["Initial Health Assessment"],
      lastVisit: "Today",
      visits: 1,
      status: "active",
      riskBand: "GREEN",
      flags: [formData.cohort],
      syncStatus: "synced",
      registeredAt: "Today",
      timeline: [
        { date: "Today", type: "visit", summary: "Registered at PHC Danapur. Baseline record created.", doctor: "Dr. Aravind Kumar" },
      ],
    };
    onRegister(newPatient);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-white rounded-2xl overflow-hidden shadow-2xl border border-slate-200 animate-in fade-in">
        {/* Header */}
        <div className="bg-phc-blue text-white px-6 py-4 flex items-center justify-between">
          <div>
            <h3 className="font-display font-bold text-lg"><UiText text={"Register New Patient"} /></h3>
            <p className="text-[12px] text-blue-100">ABHA-linked FHIR R4 longitudinal record creation</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-white/20 text-white">
            <X size={18} />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-4 py-3 bg-slate-50 border-b border-slate-100 text-[12px] font-display">
          {[
            { s: 1, label: "Identity & ABHA" },
            { s: 2, label: "Location & ASHA" },
            { s: 3, label: "Clinical Cohort" },
          ].map(item => (
            <div key={item.s} className={`flex items-center gap-2 ${step === item.s ? "text-phc-blue font-bold" : "text-slate-400"}`}>
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${step === item.s ? "bg-phc-blue text-white" : "bg-slate-200 text-slate-600"}`}>
                {item.s}
              </span>
              <span>{item.label}</span>
            </div>
          ))}
        </div>

        {/* Step Body */}
        <div className="p-6 space-y-4">
          {step === 1 && (
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Full Name"} /></label>
                <input
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Ramesh Chandra"
                  className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Age"} /></label>
                  <input
                    type="number"
                    value={formData.age}
                    onChange={e => setFormData({ ...formData, age: e.target.value })}
                    placeholder="e.g. 35"
                    className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1">Gender / Sex</label>
                  <select
                    value={formData.sex}
                    onChange={e => setFormData({ ...formData, sex: e.target.value as SexType })}
                    className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white"
                  >
                    <option value="F"><UiText text={"Female"} /></option>
                    <option value="M"><UiText text={"Male"} /></option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1">14-Digit ABHA ID (Optional)</label>
                <input
                  value={formData.abhaId}
                  onChange={e => setFormData({ ...formData, abhaId: e.target.value })}
                  placeholder="XX-XXXX-XXXX-XXXX"
                  inputMode="numeric"
                  aria-invalid={hasInvalidAbha}
                  aria-describedby={hasInvalidAbha ? "abha-format-error" : undefined}
                  className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none font-mono"
                />
                {hasInvalidAbha && (
                  <p id="abha-format-error" className="mt-1 text-xs text-red-700">
                    <UiText text="Enter a 14-digit ABHA number." />
                  </p>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1"><UiText text={"Village"} /></label>
                  <input
                    value={formData.village}
                    onChange={e => setFormData({ ...formData, village: e.target.value })}
                    className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1">Ward</label>
                  <input
                    value={formData.ward}
                    onChange={e => setFormData({ ...formData, ward: e.target.value })}
                    className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1">Assigned ASHA Worker</label>
                <select
                  value={formData.asha}
                  onChange={e => setFormData({ ...formData, asha: e.target.value })}
                  className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none bg-white"
                >
                  <option value="Meena K.">Meena K. (ASHA-031 · Ward 3)</option>
                  <option value="Sunita D.">Sunita D. (ASHA-018 · Ward 2)</option>
                  <option value="Rekha Sharma">Rekha Sharma (ASHA-022 · Ward 1)</option>
                  <option value="Neelam S.">Neelam S. (ASHA-009 · Ward 4)</option>
                </select>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <label className="text-[11px] font-display font-bold text-slate-500 uppercase block">Assign Clinical Cohort</label>
              <div className="grid grid-cols-2 gap-2.5">
                {(["ANC", "TB", "CHRONIC", "CHILD", "GENERAL"] as Cohort[]).map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setFormData({ ...formData, cohort: c })}
                    className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all cursor-pointer ${
                      formData.cohort === c
                        ? "border-phc-blue bg-blue-50 text-phc-blue font-bold shadow-xs"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <span className="p-2 rounded-lg bg-white shadow-2xs">{COHORT_META[c].icon}</span>
                    <div>
                      <div className="text-[13px] font-display">{COHORT_META[c].label}</div>
                      <div className="text-[10px] text-slate-400">{c === "ANC" || c === "CHRONIC" ? "High Priority Cohort" : "Standard OPD"}</div>
                    </div>
                  </button>
                ))}
              </div>

              <div>
                <label className="text-[11px] font-display font-bold text-slate-500 uppercase block mb-1 mt-2">Chief Complaint / Notes</label>
                <input
                  value={formData.chiefComplaint}
                  onChange={e => setFormData({ ...formData, chiefComplaint: e.target.value })}
                  placeholder="e.g. Routine ANC second trimester registration"
                  className="w-full px-3.5 py-2 text-[13px] border border-slate-200 rounded-xl focus:border-phc-blue outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
          {step > 1 ? (
            <button
              onClick={() => setStep((step - 1) as any)}
              className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 text-[12.5px] font-display font-medium hover:bg-white"
            >
              Back
            </button>
          ) : <div />}

          {step < 3 ? (
            <button
              disabled={step === 1 && !formattedAbha}
              onClick={() => setStep((step + 1) as any)}
              className="px-5 py-2 bg-phc-blue text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-phc-blue-dark"
            >
              Continue
            </button>
          ) : (
            <button
              onClick={handleFinish}
              className="px-6 py-2 bg-emerald-600 text-white rounded-xl text-[12.5px] font-display font-semibold hover:bg-emerald-700 shadow-xs"
            >
              Complete Registration
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Main Patients Component ──────────────────────────────────────────────────


const meena: Patient = {
  id: "demo-meena", abhaId: "12-3456-7891-2345", name: "Meena R.",
  dob: "", village: "", ward: "", block: "", asha: "Lakshmi", cohort: "GENERAL",
  conditions: ["Blood pressure follow-up"], lastVisit: "15 Dec 2026",
  nextVisit: "20 Dec 2026, 10:30 am · Vaigai Community PHC", visits: 4,
  status: "active", riskBand: "YELLOW", flags: ["KaramNalam demo", "Watch"],
  syncStatus: "offline", registeredAt: "", followUpOverdue: true,
  timeline: [
          { type: "visit", date: "15 Dec 2026", summary: "Home blood pressure check", doctor: "Lakshmi · Village health worker", bloodPressure: "145/91" },
          { type: "visit", date: "08 Dec 2026", summary: "Follow-up consultation", facility: "Vaigai Community PHC", bloodPressure: "136/86" },
          { type: "visit", date: "01 Dec 2026", summary: "Routine home visit", doctor: "Lakshmi · Village health worker", bloodPressure: "126/80" },
          { type: "visit", date: "28 Nov 2026", summary: "Discharge summary and discharge prescription", facility: "Marudham Demo Hospital", bloodPressure: "132/83" },
          { type: "visit", date: "26 Nov 2026", summary: "Hospital admission", facility: "Marudham Demo Hospital", bloodPressure: "150/94" },
          { type: "referral", date: "25 Nov 2026", summary: "Referral sent to Marudham", facility: "Vaigai Community PHC" },
        ],
  prescriptions: ["08:00 and 20:00", "13:00"].map((frequency, index) => ({
    id: "med" + (index + 1), drug: "Medicine " + (index ? "B" : "A") + " · sample",
    dosage: "1 tablet", frequency, duration: "Unspecified", status: "Active",
    prescribedOn: "", prescribedBy: "",
  })),
  referral: { id: "referral", facility: "Marudham Demo Hospital", specialty: "",
    status: "outcome", createdAt: "25 Nov 2026", reason: "Discharge summary recorded on 28 Nov 2026" },
};

function demographics(patient: Patient) {
  return [patient.age != null && patient.age + " yrs", patient.sex && (patient.sex === "F" ? "Female" : "Male")].filter(Boolean).join(" · ") || "KaramNalam profile";
}

const registerKey = "karam-web.phc-register.v1";
function loadRegister(): Patient[] {
  try {
    const saved = JSON.parse(localStorage.getItem(registerKey) || "null");
    if (Array.isArray(saved) && saved.every(p => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.conditions) && Array.isArray(p.flags))) return saved;
  } catch { /* Start with the demo register when storage is unavailable. */ }
  return [meena];
}

export default function Patients({sync, requestedVisit, onOpened}: {
  sync: ReturnType<typeof useVisitSync>;
  requestedVisit?: string;
  onOpened: (id: undefined) => void;
}) {
  const { t } = useLocale();
  const { user } = useAuth();
  const currentDoctorName = user?.name || "Dr. Rajesh Sharma (PHC Medical Officer)";

  const [legacy, setClinic] = useState<ClinicChart>(readClinicChart);
  const [clinicMessage, setClinicMessage] = useState("");
  const pendingKey = chartKey + ".pending";
  const [pending, setPending] = useState<Record<string,ClinicEvent>>(() => {
    try { return JSON.parse(localStorage.getItem(pendingKey) || "{}") ?? {}; }
    catch { return {}; }
  });
  const clinic = useMemo(() => {
    const remote = clinicChart({...pending, ...sync.events});
    const timeline = [...remote.timeline];
    for (const entry of legacy.timeline ?? []) {
      if (!timeline.some(row => row.date === entry.date && row.summary === entry.summary)) timeline.push(entry);
    }
    return {
      ...legacy, timeline, referral:remote.referral ?? legacy.referral,
      labReports:[...remote.labReports, ...(legacy.labReports ?? []).filter(lab => !remote.labReports.some(row => row.id === lab.id))],
      vitals:[...remote.vitals, ...(legacy.vitals ?? []).filter(v => !remote.vitals.some(row => row.timestamp === v.timestamp && row.type === v.type))],
    };
  }, [pending, sync.events, legacy]);

  function updatePending(id:string, event?:ClinicEvent) {
    setPending(previous => {
      const next = {...previous};
      if (event) next[id] = event;
      else delete next[id];
      try { localStorage.setItem(pendingKey, JSON.stringify(next)); } catch { /* session only */ }
      return next;
    });
  }

  async function sendEvent(id:string, event:ClinicEvent) {
    const payload = JSON.parse(JSON.stringify({...event, patientId:linkedPatient.id}));
    await setDoc(firestoreDoc(db, ...clinicPath, id), payload);
    updatePending(id);
  }

  async function publishLocal() {
    setClinicMessage("Sending saved entries…");
    try {
      for (const [id, event] of Object.entries(pending)) await sendEvent(id,event);
      const history = legacy.timeline ?? [];
      for (const entry of history) {
        if (entry.fieldVisitId || !Number.isFinite(Date.parse(entry.date))) continue;
        const lab = legacy.labReports?.find(row => entry.summary.startsWith("Diagnostic Lab: " + row.testName) && Math.abs(Date.parse(row.date)-Date.parse(entry.date)) < 1000);
        const event = {
          entry, lab, vitals:legacy.vitals?.filter(v => v.timestamp === entry.date),
          referral:entry === history.find(row => row.type === "referral") ? legacy.referral : undefined,
        };
        const signature = new TextEncoder().encode(entry.date + "|" + entry.type + "|" + entry.summary);
        const digest = await crypto.subtle.digest("SHA-256", signature);
        const id = "legacy-" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
        await sendEvent(id, event);
      }
      for (const rx of legacy.prescriptions ?? []) {
        const {id,...fields} = rx;
        const ref = firestoreDoc(db,...prescriptionPath,id);
        await runTransaction(db, async tx => {
          if (!(await tx.get(ref)).exists()) tx.set(ref, fields);
        });
      }
      setClinicMessage("Saved entries synced");
    } catch { setClinicMessage("Sync incomplete. Check pairing and rules, then retry."); }
  }

  async function syncDevice(record:import("../services/OfflineModeContext").DeviceReading, remove:boolean) {
    if (record.patientId !== linkedPatient.id) throw Error("Device patient mismatch");
    if (remove) {
      await deleteDoc(firestoreDoc(db,...clinicPath,record.id));
      return;
    }
    const v = record.vitals;
    const vitals:VitalReading[] = [];
    function add(type:VitalReading["type"], value:number, unit:string) {
      vitals.push({type, value:String(value), unit, source:"manual", timestamp:record.syncedAt});
    }
    if (v?.hrOk) add("HR", v.hr, "bpm");
    if (v?.spo2Ok) add("SpO2", v.spo2, "%");
    if (v?.tempOk) add("Temp", v.temp, "°C");
    await sendEvent(record.id, {
      entry:{deviceId:record.id, clinicalVisit:true, summary:"Approved device reading", date:record.syncedAt, type:"visit"},
      vitals, image:record.image ?? undefined,
    });
  }
  const [registry, setRegistry] = useState<Patient[]>(loadRegister);
  const [cloudPatients, setCloudPatients] = useState<Patient[]>([]);

  const patients = useMemo(() => {
    const localRecords = registry.map(local => {
    const abha = normalizeAbhaNumber(local.abhaId);
    const matches = cloudPatients.filter(p => abha && normalizeAbhaNumber(p.abhaId) === abha);
    return matches.length === 1 ? matches[0] : local;
    });
    const [latest] = sync.visits;
    if (!latest && !sync.prescriptions.length && !Object.keys(sync.events).length) return localRecords;
    const linked: Patient = {
      ...linkedPatient, ...clinic, prescriptions:[...sync.prescriptions, ...(clinic.prescriptions ?? []).filter(rx => !sync.prescriptions.some(saved => saved.id === rx.id))], timeline:mergeTimeline(clinic,sync.visits), sex:"F", dob:"", ward:"", block:"", asha:linkedPatient.worker,
      cohort:"ANC", status:clinic.referral && clinic.referral.status !== "outcome" ? "referred" : "active", riskBand:latest?.risk ?? "UNKNOWN",
      visits:sync.visits.length + (clinic.timeline?.filter(e=>e.clinicalVisit).length ?? 0), lastVisit:latest?.time ?? "No field visits", registeredAt:"",
      syncStatus:sync.status === "Live" ? "synced" : "pending",
      conditions:[latest?.bloodPressure ? "BP " + latest.bloodPressure + " mmHg" : "BP not recorded", latest?.time ?? "No field visits"],
      flags:[linkedPatient.id, sync.visits.length + " visits", latest?.reviewed ? "Reviewed" : "Awaiting review", latest?.seen ? "Acknowledged" : "Awaiting patient"],
    };
    return [linked, ...localRecords.filter(p=>p.id !== linked.id)];
  }, [registry, cloudPatients, sync.visits, sync.status, sync.prescriptions, sync.events, clinic]);
  useEffect(() => { try { localStorage.setItem(registerKey, JSON.stringify(registry)); } catch { /* Keep the register available for this session. */ } }, [registry]);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterRisk, setFilterRisk] = useState("all");
  const [filterCohort, setFilterCohort] = useState("all");
  const [viewMode, setViewMode] = useState<"table" | "cards">("cards");
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [openedPatient, setFullRecordPatient] = useState<Patient | null>(null);
  useEffect(() => {
    if (!requestedVisit) return;
    const patient = patients.find(p=>p.id === linkedPatient.id);
    if (patient) setFullRecordPatient(patient);
    onOpened(undefined);
  }, [requestedVisit, patients, onOpened]);
  const fullRecordPatient = openedPatient && patients.find(p => p.id === openedPatient.id);
  const [showRegister, setShowRegister] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [syncToast, setSyncToast] = useState<{ message: string; sub?: string } | null>(null);
  const [patientToDelete, setPatientToDelete] = useState<Patient | null>(null);


  const confirmDeletePatient = async () => {
    if (!patientToDelete) return;
    const pId = patientToDelete.id;
    if (pId === linkedPatient.id) {
      try { localStorage.removeItem(chartKey); }
      catch { showToast("Could not remove local entries", "Check browser storage permissions."); return; }
      setClinic({});
      setPatientToDelete(null);
      setFullRecordPatient(null);
      showToast("Local clinic entries cleared", "Firebase visits are unchanged.");
      return;
    }
    const pName = patientToDelete.name;
    setRegistry(prev => prev.filter(row => row.id !== pId));
    if (fullRecordPatient?.id === pId) {
      setFullRecordPatient(null);
    }
    if (selectedPatient?.id === pId) {
      setSelectedPatient(null);
    }
    setPatientToDelete(null);
    showToast("Patient Record Deleted", `${pName} (${pId}) removed from PHC registry.`);
    if (!patientToDelete.hasCloudRecord) return;
    try {
      await deletePatientRecord(pId);
    } catch (err) {
      console.warn("Failed to delete patient from Firestore:", err);
    }
  };

  const showToast = (message: string, sub?: string) => {
    setSyncToast({ message, sub: sub || "Firestore Cloud · Patient App Bridge Synchronized" });
    setTimeout(() => setSyncToast(null), 4000);
  };

  // Listen for open-patient-details custom event from RealtimePatientModal
  useEffect(() => {
    const handleOpenDetails = (e: any) => {
      const patientId = e.detail?.patientId;
      if (patientId) {
        const match = patients.find(
          (p) =>
            p.id.toLowerCase() === patientId.toLowerCase() ||
            p.name.toLowerCase().includes(patientId.toLowerCase())
        );
        if (match) {
          setSelectedPatient(match);
        } else {
          setSearch(patientId);
        }
      }
    };
    window.addEventListener("open-patient-details", handleOpenDetails);
    return () => window.removeEventListener("open-patient-details", handleOpenDetails);
  }, [patients]);

  // Live Firestore subscription on `patients` collection
  useEffect(() => {
    const unsub = subscribePatients((liveDocs) => {
      const mappedLive: Patient[] = liveDocs.map((doc) => {
          const normRisk = normalizeRiskBand(doc.riskBand);
          const normStatus = normalizeStatus(doc.status, !!doc.referral);
          const normCohort = normalizeCohort(doc.cohort);
          const normSex = normalizeSex(doc.gender || (doc as any).gender || doc.sex, doc.name, doc.cohort);

          return {
            id: doc.id,
            hasCloudRecord: true,
            abhaId: formatAbhaNumber(doc.abhaId),
            name: doc.name,
            age: doc.age ?? 30,
            sex: normSex,
            dob: doc.dob || "Unknown",
            village: doc.village || "Palghar",
            ward: doc.ward || "Ward 1",
            block: doc.block || "Danapur",
            mobile: doc.mobile || (doc as any).phone || "",
            asha: doc.ashaName,
            ashaId: doc.ashaId,
            cohort: normCohort,
            conditions: doc.conditions && doc.conditions.length > 0 ? doc.conditions : ["Field Registration"],
            lastVisit: doc.lastVisit || "Live App Sync",
            nextVisit: doc.nextVisit,
            followUpOverdue: doc.followUpOverdue,
            visits: doc.visits || 1,
            status: normStatus,
            riskBand: normRisk,
            flags: [normCohort, normRisk],
            syncStatus: "synced",
            registeredAt: typeof doc.createdAt === "number" ? new Date(doc.createdAt).toLocaleDateString("en-IN") : "Today",
            timeline: (doc.timeline && doc.timeline.length > 0)
              ? doc.timeline
              : (doc.encounters && doc.encounters.length > 0)
              ? doc.encounters
              : [
                  { date: "Today", type: "visit", summary: `Registered via ASHA Mobile App by ${doc.ashaName || doc.ashaId || "ASHA"}`, riskBand: normRisk }
                ],
            prescriptions: doc.prescriptions || [],
            labReports: doc.labReports || [],
            referral: doc.referral || undefined,
            vitals: doc.vitals || [],
          };
        });

      setCloudPatients(mappedLive);
    });

    return () => unsub();
  }, []);

  const handleRegisterNew = (newPat: Patient) => {
    const abha = normalizeAbhaNumber(newPat.abhaId);
    const matches = abha ? patients.filter(p => normalizeAbhaNumber(p.abhaId) === abha) : [];
    if (matches.length === 1) {
      setSearch(abha!);
      showToast("Patient already registered", matches[0].name);
      return;
    }
    if (matches.length > 1) {
      setSearch(abha!);
      showToast("Multiple records share this ABHA", "Review patient identity before continuing.");
      return;
    }
    if (cloudPatients.filter(p => normalizeAbhaNumber(p.abhaId) === abha).length > 1) {
      showToast("Multiple records share this ABHA", "Resolve the duplicate before registering.");
      return;
    }
    setRegistry(prev => [newPat, ...prev]);
    showToast(`Registered new patient ${newPat.name}`, "Saved to PHC Registry");
  };

  // Linked demo and local patients use separate paths from legacy cloud records.
  function saveChartEdit(updated: Patient) {
    setFullRecordPatient(updated);
    if (updated.hasCloudRecord) {
      setCloudPatients(rows => rows.map(p => p.id === updated.id ? updated : p));
      return false;
    }
    if (updated.id === linkedPatient.id) {
      const entry = updated.timeline?.[0];
      if (!entry || entry.fieldVisitId) return true;
      const id = crypto.randomUUID();
      const event:ClinicEvent = {
        entry, vitals:updated.vitals?.filter(v => v.timestamp === entry.date),
        lab:updated.labReports !== fullRecordPatient?.labReports ? updated.labReports?.[0] : undefined,
        referral:entry.type === "referral" ? updated.referral : undefined,
      };
      updatePending(id, event);
      setClinicMessage("Sending to KaramNalam…");
      void sendEvent(id,event).then(() => setClinicMessage("Clinic entry synced"))
        .catch(() => setClinicMessage("Entry pending. Check pairing and rules, then sync saved entries."));
      return true;
    } else {
      setRegistry(rows => rows.map(p => p.id === updated.id ? updated : p));
    }
    showToast("Record updated", "Saved in this browser");
    return true;
  }

  // 1. Add Prescription
  const handleAddPrescription = async (rx: PrescriptionItem) => {
    if (!fullRecordPatient) return;
    const patientId = fullRecordPatient.id;
    const abhaId = fullRecordPatient.abhaId;
    if (patientId === linkedPatient.id) {
      if (sync.status !== "Live" || sync.rxStatus !== "Live" || sync.prescriptionError) {
        showToast("Prescription sync unavailable", "Reconnect the dashboard and check Firestore rules.");
        return false;
      }
      try {
        const {id, ...fields} = rx;
        await setDoc(firestoreDoc(db, ...prescriptionPath, id), fields);
        showToast("Prescription synced", "Available in KaramNalam Medicines");
        return true;
      } catch {
        showToast("Prescription could not be synced", "Check the dashboard pairing and Firestore rules.");
        return false;
      }
    }
    const updatedRxList = [rx, ...(fullRecordPatient.prescriptions || []).filter(item => item.id !== rx.id)];
    const newTimelineEntry: TimelineEntry = {
      date: new Date().toISOString(),
      type: "visit",
      summary: `Prescription: ${rx.drug} (${rx.dosage}, ${rx.frequency}) for ${rx.duration}`,
      doctor: rx.prescribedBy || currentDoctorName,
    };
    const updatedTimeline = [newTimelineEntry, ...(fullRecordPatient.timeline || [])];

    const updatedPatient: Patient = {
      ...fullRecordPatient,
      prescriptions: updatedRxList,
      timeline: updatedTimeline,
    };

    if (saveChartEdit(updatedPatient)) return;

    showToast(`Prescription for ${rx.drug} saved & synced to Patient App (ABHA)`, `Dosage: ${rx.dosage} · Prescribed by ${rx.prescribedBy || currentDoctorName}`);

    await savePatientClinicalRecord(patientId, {
      prescriptions: updatedRxList,
      timeline: updatedTimeline,
      encounters: updatedTimeline,
    });

    // Push segmented prescription & encounter records tagged with abhaId for the patient app
    await pushPrescriptionSegment(patientId, abhaId, rx);
    await pushLongitudinalEncounter(patientId, abhaId, {
      date: newTimelineEntry.date,
      type: "PRESCRIPTION",
      summary: newTimelineEntry.summary,
      doctor: newTimelineEntry.doctor,
    });
    await pushFHIRBundle(patientId, abhaId, buildFHIRBundle(updatedPatient));
  };

  // 2. Add Visit Encounter
  const handleAddVisit = async (entry: TimelineEntry, newVitals?: VitalReading[]) => {
    if (!fullRecordPatient) return;
    const patientId = fullRecordPatient.id;
    const abhaId = fullRecordPatient.abhaId;
    const updatedTimeline = [entry, ...(fullRecordPatient.timeline || [])];
    const updatedVitals = newVitals ? [...newVitals, ...(fullRecordPatient.vitals || [])] : fullRecordPatient.vitals;
    const newVisitsCount = (fullRecordPatient.visits || 0) + 1;

    const updatedPatient: Patient = {
      ...fullRecordPatient,
      timeline: updatedTimeline,
      vitals: updatedVitals,
      visits: newVisitsCount,
      lastVisit: entry.date,
      riskBand: entry.riskBand || fullRecordPatient.riskBand,
    };

    if (saveChartEdit(updatedPatient)) return;

    showToast("Saving visit encounter", `Recorded by ${entry.doctor || currentDoctorName}`);
    const saved = await savePatientClinicalRecord(patientId, {
      timeline: updatedTimeline,
      encounters: updatedTimeline,
      vitals: updatedVitals || [],
      visits: newVisitsCount,
      lastVisit: entry.date,
      riskBand: updatedPatient.riskBand,
    });
    if (!saved) {
      showToast("Visit could not be saved", "The visit is only visible in this session.");
      return;
    }

    const vitalsMap = (newVitals || []).reduce<Record<string, any>>((acc, v) => {
      acc[v.type] = `${v.value} ${v.unit}`;
      return acc;
    }, {});

    // Push segmented encounter with vitals tagged with abhaId for the patient app
    await pushLongitudinalEncounter(patientId, abhaId, {
      ...entry,
      type: "VISIT_ENCOUNTER",
      ...(newVitals?.length && { vitals: vitalsMap }),
    });
    await pushFHIRBundle(patientId, abhaId, buildFHIRBundle(updatedPatient));
    showToast("Visit encounter saved", "The visit is available in the patient's care overview.");
  };

  // 3. Add Diagnostic Lab Report
  const handleAddLabReport = async (report: LabReportItem) => {
    if (!fullRecordPatient) return;
    const patientId = fullRecordPatient.id;
    const abhaId = fullRecordPatient.abhaId;
    const updatedLabs = [report, ...(fullRecordPatient.labReports || [])];
    const newTimelineEntry: TimelineEntry = {
      date: new Date().toISOString(),
      type: "visit",
      summary: `Diagnostic Lab: ${report.testName} (LOINC ${report.loincCode}) — Result: ${report.result}`,
      riskBand: report.status === "Pending" ? undefined : report.status === "Abnormal" ? "RED" : "GREEN",
      doctor: currentDoctorName,
    };
    const updatedTimeline = [newTimelineEntry, ...(fullRecordPatient.timeline || [])];

    const updatedPatient: Patient = {
      ...fullRecordPatient,
      labReports: updatedLabs,
      timeline: updatedTimeline,
    };

    if (saveChartEdit(updatedPatient)) return;

    showToast(`Diagnostic order (${report.testName}) saved & synced to Patient App`, `LOINC ${report.loincCode} · Status: ${report.status}`);

    await savePatientClinicalRecord(patientId, {
      labReports: updatedLabs,
      timeline: updatedTimeline,
      encounters: updatedTimeline,
    });

    // Push segmented lab diagnostic record with LOINC tags
    await pushLabReportSegment(patientId, abhaId, report);
    await pushLongitudinalEncounter(patientId, abhaId, {
      date: newTimelineEntry.date,
      type: "LAB_DIAGNOSTIC",
      summary: newTimelineEntry.summary,
      riskBand: newTimelineEntry.riskBand,
      doctor: currentDoctorName,
    });
    await pushFHIRBundle(patientId, abhaId, buildFHIRBundle(updatedPatient));
  };

  // 4. Initiate Specialist Referral
  const handleAddReferral = async (referral: ReferralInfo) => {
    if (!fullRecordPatient) return;
    const patientId = fullRecordPatient.id;
    const abhaId = fullRecordPatient.abhaId;
    const newTimelineEntry: TimelineEntry = {
      date: new Date().toISOString(),
      type: "referral",
      summary: `Tertiary Referral Dispatched: ${referral.facility} (${referral.specialty})`,
      riskBand: referral.urgency,
      doctor: currentDoctorName,
      details: referral.reason,
    };
    const updatedTimeline = [newTimelineEntry, ...(fullRecordPatient.timeline || [])];

    const updatedPatient: Patient = {
      ...fullRecordPatient,
      referral,
      status: "referred",
      timeline: updatedTimeline,
    };

    if (saveChartEdit(updatedPatient)) return;

    showToast(`Specialist referral dispatched & synced to Patient App`, `Department: ${referral.specialty} · Priority: ${fullRecordPatient.riskBand}`);

    await savePatientClinicalRecord(patientId, {
      referral,
      status: "referred",
      timeline: updatedTimeline,
      encounters: updatedTimeline,
    });

    await saveReferralRecord({
      id: referral.id,
      patientId: fullRecordPatient.id,
      patientName: fullRecordPatient.name,
      abhaId: fullRecordPatient.abhaId,
      ashaId: fullRecordPatient.ashaId,
      facilityName: referral.facility,
      specialty: referral.specialty,
      priority: fullRecordPatient.riskBand === "RED" ? "emergency" : "urgent",
      stage: referral.status || "dispatched",
      transportMode: "108 ALS Ambulance",
      counterReferralNotes: referral.counterReferralNotes,
      diagnosis: fullRecordPatient.conditions.join(", "),
      createdAt: Date.now(),
    });

    // Push segmented referral pathway document
    await pushReferralSegment(patientId, abhaId, {
      id: referral.id,
      facility: referral.facility,
      specialty: referral.specialty,
      status: referral.status || "dispatched",
      createdAt: referral.createdAt,
      reason: referral.reason,
      counterReferralNotes: referral.counterReferralNotes,
      riskBand: fullRecordPatient.riskBand,
      transportMode: "108 ALS Ambulance",
      doctor: currentDoctorName,
    });
    await pushLongitudinalEncounter(patientId, abhaId, {
      date: newTimelineEntry.date,
      type: "REFERRAL_DISPATCH",
      summary: newTimelineEntry.summary,
      riskBand: newTimelineEntry.riskBand,
      doctor: currentDoctorName,
      details: referral.reason,
    });
    await pushFHIRBundle(patientId, abhaId, buildFHIRBundle(updatedPatient));
  };

  // 5. Update Referral Progression Stage
  const handleUpdateReferralStatus = async (stage: ReferralStatus, notes?: string) => {
    if (!fullRecordPatient || !fullRecordPatient.referral) return;
    const patientId = fullRecordPatient.id;
    const abhaId = fullRecordPatient.abhaId;
    const updatedReferral: ReferralInfo = {
      ...fullRecordPatient.referral,
      status: stage,
      ...(notes ? { counterReferralNotes: notes } : {}),
    };

    const newTimelineEntry: TimelineEntry = {
      date: new Date().toISOString(),
      type: "referral",
      summary: `Referral Stage Updated: ${REFERRAL_STATUS_LABELS[stage] || stage}${notes ? ` — "${notes}"` : ""}`,
      doctor: currentDoctorName,
    };
    const updatedTimeline = [newTimelineEntry, ...(fullRecordPatient.timeline || [])];

    const updatedPatient: Patient = {
      ...fullRecordPatient,
      referral: updatedReferral,
      timeline: updatedTimeline,
    };

    if (saveChartEdit(updatedPatient)) return;

    showToast(`Referral progression updated & synced (${REFERRAL_STATUS_LABELS[stage] || stage})`, notes || "Inter-facility status synchronized");

    await savePatientClinicalRecord(patientId, {
      referral: updatedReferral,
      timeline: updatedTimeline,
      encounters: updatedTimeline,
    });

    await saveReferralRecord({
      id: updatedReferral.id,
      patientId: fullRecordPatient.id,
      patientName: fullRecordPatient.name,
      stage: stage,
      counterReferralNotes: notes || updatedReferral.counterReferralNotes,
    });

    // Update referral segment in sub-collection
    await pushReferralSegment(patientId, abhaId, {
      id: updatedReferral.id,
      facility: updatedReferral.facility,
      specialty: updatedReferral.specialty,
      status: stage,
      createdAt: updatedReferral.createdAt,
      reason: updatedReferral.reason,
      counterReferralNotes: notes || updatedReferral.counterReferralNotes,
      riskBand: fullRecordPatient.riskBand,
      doctor: currentDoctorName,
    });
    await pushLongitudinalEncounter(patientId, abhaId, {
      date: newTimelineEntry.date,
      type: "REFERRAL_UPDATE",
      summary: newTimelineEntry.summary,
      doctor: currentDoctorName,
      details: notes,
    });
    await pushFHIRBundle(patientId, abhaId, buildFHIRBundle(updatedPatient));
  };

  const filtered = useMemo(() => patients.filter(p => {
    const q = search.trim().toLowerCase();
    const abhaQuery = normalizeAbhaNumber(q);
    const matchSearch = abhaQuery ? normalizeAbhaNumber(p.abhaId) === abhaQuery : !q ||
      p.name.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.village.toLowerCase().includes(q) ||
      (p.abhaId && p.abhaId.includes(q)) ||
      p.conditions.some(c => c.toLowerCase().includes(q));
    const matchStatus = filterStatus === "all" || p.status === filterStatus;
    const matchRisk = filterRisk === "all" || p.riskBand === filterRisk;
    const matchCohort = filterCohort === "all" || p.cohort === filterCohort;
    return matchSearch && matchStatus && matchRisk && matchCohort;
  }), [patients, search, filterStatus, filterRisk, filterCohort]);

  const resultCount = filtered.length;

  const counts = useMemo(() => ({
    active:   patients.filter(p => p.status === "active").length,
    referred: patients.filter(p => p.status === "referred").length,
    anc:      patients.filter(p => p.cohort === "ANC").length,
    red:      patients.filter(p => p.riskBand === "RED").length,
    overdue:  patients.filter(p => p.followUpOverdue).length,
    abha: patients.filter(p => p.abhaId).length,
  }), [patients]);


  return (
    <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-slate-900 text-2xl tracking-tight"><UiText text={"Patients Register & EHR"} /></h1>
          <p className="text-[13px] text-slate-500 mt-1">
            Patna Rural PHC · {t("{count} registered").replace("{count}", String(patients.length))}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              downloadBundle({
                resourceType: "Bundle", type: "collection", timestamp: new Date().toISOString(),
                entry: patients.map(patient => ({resource: buildFHIRBundle(patient)}))
              }, "Karam_Patients_FHIR.json");
            }}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-[13px] font-display font-semibold hover:bg-slate-50 transition-all cursor-pointer shadow-xs"
          >
            <Download size={14} /> <UiText text={"Export FHIR Bundle"} />
          </button>
          <button onClick={() => setShowRegister(true)} className="flex items-center gap-2 rounded-xl bg-phc-blue px-4 py-2.5 text-sm font-semibold text-white"><Plus size={15} /> <UiText text={"Register Patient"} /></button>
        </div>
      </div>

      {/* 6 Top Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {[
          { label: "Active OPD",        value: counts.active,   color: "text-emerald-700", bg: "bg-emerald-50/70 border-emerald-200", action: () => setFilterStatus("active") },
          { label: "Referred Cases",    value: counts.referred, color: "text-violet-700",  bg: "bg-violet-50/70 border-violet-200",  action: () => setFilterStatus("referred") },
          { label: "ANC / Maternity",   value: counts.anc,      color: "text-pink-700",    bg: "bg-pink-50/70 border-pink-200",    action: () => setFilterCohort("ANC") },
          { label: "High Risk (Red)",   value: counts.red,      color: "text-red-700",     bg: "bg-red-50/70 border-red-200",     action: () => setFilterRisk("RED") },
          { label: "Follow-up Due",     value: counts.overdue,  color: "text-orange-700",  bg: "bg-orange-50/70 border-orange-200",  action: () => {} },
          { label: "ABHA on file",   value: counts.abha, color: "text-emerald-700",  bg: "bg-emerald-50/70 border-emerald-200",  action: () => {} },
        ].map(s => (
          <button
            key={t(s.label)}
            onClick={s.action}
            className={`border rounded-2xl p-4 text-left ${s.bg} transition-all cursor-pointer hover:shadow-xs hover:scale-[1.01]`}
          >
            <div className={`font-display font-bold text-2xl leading-none ${s.color}`}>{s.value}</div>
            <div className="text-[11.5px] text-slate-600 mt-1.5 font-display font-semibold">{s.label}</div>
          </button>
        ))}
      </div>

      {/* Toolbar: Search, Filters, View Mode Toggle */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t("Search by name, ABHA ID, patient ID, village, or condition…")}
              className="w-full pl-9 pr-8 py-2 text-[13px] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-phc-blue/20 focus:border-phc-blue bg-white shadow-xs"
            />
            {search && (
              <button onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">
                <X size={13} />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[12.5px] font-display font-semibold transition-all cursor-pointer shadow-xs ${
              showFilters || filterStatus !== "all" || filterRisk !== "all" || filterCohort !== "all"
                ? "border-phc-blue bg-blue-50 text-phc-blue"
                : "border-slate-200 text-slate-700 bg-white hover:bg-slate-50"
            }`}
          >
            <SlidersHorizontal size={14} /> <UiText text={"Filters"} />
          </button>

          {(filterStatus !== "all" || filterRisk !== "all" || filterCohort !== "all" || search) && (
            <button
              onClick={() => { setFilterStatus("all"); setFilterRisk("all"); setFilterCohort("all"); setSearch(""); }}
              className="text-[12px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
            >
              <UiText text={"Reset Filters"} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[12px] text-slate-500">
            {t(resultCount === 1 ? "{count} patient" : "{count} patients").replace("{count}", String(resultCount))}
          </span>
          <div className="flex items-center bg-white border border-slate-200 rounded-xl p-0.5 shadow-xs">
            <button
              onClick={() => setViewMode("cards")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-display font-semibold transition-colors cursor-pointer ${
                viewMode === "cards" ? "bg-phc-blue text-white shadow-xs" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <LayoutGrid size={13} /> Cards
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-display font-semibold transition-colors cursor-pointer ${
                viewMode === "table" ? "bg-phc-blue text-white shadow-xs" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <List size={13} /> Table
            </button>
          </div>
        </div>
      </div>



      {/* Expanded Filter Bar */}
      {showFilters && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap gap-6 animate-in fade-in">
          <div>
            <label className="text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-widest block mb-2"><UiText text={"Status"} /></label>
            <div className="flex gap-1.5">
              {["all", "active", "referred", "critical"].map(s => (
                <button
                  key={s}
                  onClick={() => setFilterStatus(s)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-display capitalize border transition-all ${
                    filterStatus === s ? "bg-phc-blue text-white border-phc-blue font-bold" : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {s === "all" ? "All" : s}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-widest block mb-2">Triage Risk Band</label>
            <div className="flex gap-1.5">
              {(["all", "RED", "YELLOW", "GREEN"] as const).map(r => (
                <button
                  key={r}
                  onClick={() => setFilterRisk(r)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-display border transition-all ${
                    filterRisk === r ? "bg-phc-blue text-white border-phc-blue font-bold" : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {r === "all" ? "All Bands" : RISK_META[r].label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-widest block mb-2">Clinical Cohort</label>
            <div className="flex gap-1.5 flex-wrap">
              {(["all", "ANC", "TB", "CHRONIC", "CHILD", "GENERAL"] as const).map(c => (
                <button
                  key={c}
                  onClick={() => setFilterCohort(c)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-display border transition-all ${
                    filterCohort === c ? "bg-phc-blue text-white border-phc-blue font-bold" : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {c === "all" ? "All Cohorts" : COHORT_META[c].label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600">KaramThunai · {sync.visits.length} visits for PAT-101</span>
        <SyncState sync={sync} />
      </div>
      {sync.status === "Live" && sync.visits.length > 0 && !sync.visits[0].risk && (
        <p role="status" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Sunita Devi · Latest visit {sync.visits[0].id} has no triage colour. In KaramThunai, open Records → this visit → Sync visit details.
        </p>
      )}
      {/* CARDS VIEW */}
      {viewMode === "cards" && (
        <div className="grid grid-cols-3 gap-5">
          {filtered.map(p => {
            const sm = getStatusMeta(p.status, !!p.referral);
            const rm = getRiskMeta(p.riskBand);

            return (
              <div
                key={p.id}
                onClick={() => setFullRecordPatient(p)}
                className={`bg-white border rounded-2xl p-5 cursor-pointer transition-all hover:shadow-md hover:border-phc-blue/60 group relative flex flex-col justify-between ${
                  p.riskBand === "RED" ? "border-l-4 border-l-red-500" : p.riskBand === "YELLOW" ? "border-l-4 border-l-amber-500" : p.riskBand === "GREEN" ? "border-l-4 border-l-emerald-500" : "border-slate-200"
                }`}
              >
                <div>
                  {/* Top Card Row */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-11 h-11 rounded-2xl flex items-center justify-center font-display font-bold text-[13px] text-white shadow-xs ${
                        p.riskBand === "RED" ? "bg-red-500" : p.riskBand === "YELLOW" ? "bg-amber-500" : p.riskBand === "GREEN" ? "bg-emerald-600" : "bg-slate-500"
                      }`}>
                        {p.name.split(" ").map(n => n[0]).join("").slice(0, 2)}
                      </div>
                      <div>
                        <h3 className="font-display font-bold text-slate-900 text-[15px] group-hover:text-phc-blue transition-colors">
                          {p.name}
                        </h3>
                        <div className="text-[12px] text-slate-500 font-sans mt-0.5">
                          {demographics(p)} · {p.village}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold border ${rm.bg} ${rm.text} ${rm.border}`}>
                        {rm.icon} {rm.label}
                      </span>
                      <button hidden={p.id === linkedPatient.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPatientToDelete(p);
                        }}
                        className="p-1.5 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete Patient Record"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Conditions & Flags */}
                  <div className="space-y-2 mb-4">
                    <div className="text-[12.5px] text-slate-700 font-medium line-clamp-1">
                      {p.conditions.join(", ")}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {p.flags.map(f => (
                        <span key={f} className={`px-2 py-0.5 rounded-md text-[10px] font-display font-bold border ${FLAG_STYLES[f] || "bg-slate-100 text-slate-700 border-slate-200"}`}>
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Card Footer Row */}
                <div className="pt-3.5 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-display font-bold ${sm.bg} ${sm.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${sm.dot}`} /> {sm.label}
                    </span>

                    <div className="flex items-center gap-2">
                      {p.abhaLinked && (
                        <span className="flex items-center gap-0.5 text-emerald-700 font-display font-bold text-[10px] bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200" title="ABHA Verified Patient">
                          <ShieldCheck size={10} /> ABHA
                        </span>
                      )}
                      {p.asha && (
                        <span className="flex items-center gap-1 text-[11px] text-phc-green font-display font-semibold">
                          <UserCheck size={11} /> {p.asha}
                        </span>
                      )}
                    </div>
                  </div>

                  {p.abhaId && (
                    <div className="flex items-center justify-between text-[10.5px] font-mono text-emerald-700 bg-emerald-50/80 px-2.5 py-1 rounded-lg border border-emerald-200">
                      <span className="flex items-center gap-1">
                        <ShieldCheck size={11} /> {p.abhaId}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-sans text-slate-400 group-hover:text-phc-blue font-semibold">Open EHR →</span>
                        <button hidden={p.id === linkedPatient.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPatientToDelete(p);
                          }}
                          className="p-1 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          title="Delete Patient Record"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TABLE VIEW */}
      {viewMode === "table" && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-[10.5px] font-display font-bold text-slate-400 uppercase tracking-wider">
                <th className="px-5 py-3.5">Patient / ABHA</th>
                <th className="px-5 py-3.5">Demographics</th>
                <th className="px-5 py-3.5">Cohort &amp; Conditions</th>
                <th className="px-5 py-3.5">ASHA Worker</th>
                <th className="px-5 py-3.5">Triage Risk</th>
                <th className="px-5 py-3.5"><UiText text={"Status"} /></th>
                <th className="px-5 py-3.5 text-right"><UiText text={"Action"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {filtered.map(p => {
                const sm = STATUS_META[p.status];
                const rm = RISK_META[p.riskBand];

                return (
                  <tr
                    key={p.id}
                    onClick={() => setFullRecordPatient(p)}
                    className={"hover:bg-blue-50/40 cursor-pointer transition-colors " + (p.riskBand === "RED" ? "bg-red-50/60" : "")}
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-display font-bold text-slate-900">{p.name}</div>
                      <div className="font-mono text-[11px] text-emerald-600 flex items-center gap-1 mt-0.5">
                        <ShieldCheck size={10} /> {p.abhaId || p.id}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {demographics(p)}
                      <div className="text-[11px] text-slate-400">{p.village}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      {(() => {
                        const cm = getCohortMeta(p.cohort);
                        const rm = getRiskMeta(p.riskBand);
                        const sm = getStatusMeta(p.status, !!p.referral);
                        return (
                          <>
                            <div className="flex items-center gap-1.5 text-[11px] font-display font-bold mb-1">
                              <span className={cm.color}>{cm.icon}</span>
                              <span>{cm.label}</span>
                            </div>
                            <div className="text-slate-700 text-[12.5px] line-clamp-1">{p.conditions.join(", ")}</div>
                          </>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 text-[12.5px]">
                      {p.asha ? (
                        <span className="flex items-center gap-1 text-phc-green font-medium">
                          <UserCheck size={12} /> {p.asha}
                        </span>
                      ) : "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      {(() => {
                        const rm = getRiskMeta(p.riskBand);
                        return (
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold border ${rm.bg} ${rm.text} ${rm.border}`}>
                            {rm.icon} {rm.label}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3.5">
                      {(() => {
                        const sm = getStatusMeta(p.status, !!p.referral);
                        return (
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold ${sm.bg} ${sm.text}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${sm.dot}`} /> {sm.label}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={(e) => { e.stopPropagation(); setFullRecordPatient(p); }}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-phc-blue hover:text-white text-slate-700 rounded-lg text-[12px] font-display font-semibold transition-all cursor-pointer"
                        >
                          Open EHR →
                        </button>
                        <button hidden={p.id === linkedPatient.id}
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setPatientToDelete(p); }}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                          title="Delete Patient Record"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Longitudinal EHR Record Modal */}
      {fullRecordPatient && (
        <FullPatientRecordModal
          key={fullRecordPatient.id}
          patient={fullRecordPatient}
          publishLocal={fullRecordPatient.id === linkedPatient.id ? publishLocal : undefined}
          clinicMessage={Object.keys(pending).length ? Object.keys(pending).length + " clinic entries pending" : clinicMessage}
          onDeviceChange={fullRecordPatient.id === linkedPatient.id ? syncDevice : undefined}
          liveSync={fullRecordPatient.id === linkedPatient.id ? sync : undefined}
          onClose={() => setFullRecordPatient(null)}
          onAddPrescription={handleAddPrescription}
          onAddVisit={handleAddVisit}
          onAddLabReport={handleAddLabReport}
          onAddReferral={handleAddReferral}
          onUpdateReferralStatus={handleUpdateReferralStatus}
          currentDoctorName={currentDoctorName}
          onDeletePatient={setPatientToDelete}
        />
      )}

      {/* Register Patient Modal */}
      {showRegister && (
        <RegisterPatientModal
          onClose={() => setShowRegister(false)}
          onRegister={handleRegisterNew}
        />
      )}

      {/* Delete Patient Confirmation Modal */}
      {patientToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-200 space-y-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0 border border-red-200">
                <Trash2 size={22} />
              </div>
              <div className="flex-1">
                <h3 className="text-base font-display font-bold text-slate-900">
                  {patientToDelete.id === linkedPatient.id ? "Delete local clinic entries?" : "Delete Patient Record?"}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {patientToDelete.id === linkedPatient.id
                    ? "This removes clinic encounters, prescriptions, labs and referrals saved in this browser. Firebase visits, reviews and the linked patient remain."
                    : "This removes the patient from the PHC register."}
                </p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Patient Name:</span>
                <span className="font-bold text-slate-900">{patientToDelete.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Patient ID:</span>
                <span className="font-mono text-slate-700">{patientToDelete.id}</span>
              </div>
              {patientToDelete.abhaId && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-semibold">ABHA ID:</span>
                  <span className="font-mono text-emerald-700">{patientToDelete.abhaId}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Demographics:</span>
                <span className="text-slate-700">{demographics(patientToDelete)} · {patientToDelete.village}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Risk Cohort:</span>
                <span className="font-semibold text-slate-800">{patientToDelete.cohort} ({patientToDelete.riskBand} Risk)</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPatientToDelete(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 font-display font-semibold text-xs transition-colors cursor-pointer"
              >
                <UiText text={"Cancel"} />
              </button>
              <button
                type="button"
                onClick={confirmDeletePatient}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-display font-bold text-xs shadow-md shadow-red-600/20 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={13} />
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cloud Sync Toast Notification */}
      {syncToast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-slate-900 text-white px-5 py-3.5 rounded-2xl shadow-2xl border border-emerald-500/40 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0 border border-emerald-500/30">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <div className="text-[13px] font-display font-bold text-white leading-tight">{t(syncToast.message)}</div>
            <div className="text-[11px] text-emerald-400 font-mono mt-0.5">{syncToast.sub && t(syncToast.sub)}</div>
          </div>
        </div>
      )}
    </div>
  );
}
