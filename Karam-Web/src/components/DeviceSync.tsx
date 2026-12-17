import {clinicPath, readEvents, type ClinicEvent} from "../services/clinicChart";
import { prescriptionPath, readPrescriptions, type DemoPrescription } from "../services/demoPrescriptions";
import { deviceError } from "../services/deviceError";
import { useEffect, useState } from "react";
import { getAuth, signInAnonymously } from "firebase/auth";
import { collection, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { app, db } from "../services/firebase";
import { linkedPatient, readDemoVisits, type DemoVisit } from "../services/demoVisits";

let pending: Promise<string> | undefined;
function connect() {
  if (!pending) pending = (async () => {
    const auth = getAuth(app);
    await auth.authStateReady();
    return auth.currentUser?.uid ?? (await signInAnonymously(auth)).user.uid;
  })().catch(error => { pending = undefined; throw error; });
  return pending;
}

export function useVisitSync(listen = true, enabled = true) {
  const [attempt, retry] = useState(0);
  const [uid, setUid] = useState("");
  const [status, setStatus] = useState("Connecting…");
  const [prescriptions, setPrescriptions] = useState<DemoPrescription[]>([]);
  const [prescriptionError, setPrescriptionError] = useState("");
  const [events, setEvents] = useState<Record<string, ClinicEvent>>({});
  const [clinicStatus, setClinicStatus] = useState("Connecting");
  const [rxStatus, setRxStatus] = useState("Connecting");
  const [visits, setVisits] = useState<DemoVisit[]>([]);
  useEffect(() => {
    if (!enabled) { setEvents({}); setPrescriptions([]); setVisits([]); setUid(""); setStatus("Connecting…"); return; }
    let active = true;
    let stop = () => {};
    let stopClinic = () => {};
    setClinicStatus("Connecting");
    setRxStatus("Connecting");
    let stopPrescriptions = () => {};
    setPrescriptions([]);
    setPrescriptionError("");
    setStatus("Connecting…");
    connect().then(id => {
      if (!active) return;
      setUid(id);
      if (!listen) { setStatus(""); return; }
      stopClinic = onSnapshot(collection(db, ...clinicPath), {includeMetadataChanges:true}, snapshot => {
        setClinicStatus(snapshot.metadata.fromCache ? "Waiting" : snapshot.metadata.hasPendingWrites ? "Saving" : "Live");
        if (!snapshot.metadata.fromCache) setEvents(readEvents(snapshot.docs));
      }, error => setClinicStatus(error.code));
      stopPrescriptions = onSnapshot(collection(db, ...prescriptionPath), {includeMetadataChanges:true}, snapshot => {
        setRxStatus(snapshot.metadata.fromCache ? "Waiting" : snapshot.metadata.hasPendingWrites ? "Saving" : "Live");
        if (!snapshot.metadata.fromCache) setPrescriptions(readPrescriptions(snapshot.docs));
      }, error => { setRxStatus(error.code); setPrescriptionError("Prescription sync unavailable: " + error.code); });
      stop = onSnapshot(collection(db,"demo_visits"), {includeMetadataChanges:true}, snap => {
        setStatus(snap.metadata.fromCache ? "Waiting for server" : snap.metadata.hasPendingWrites ? "Saving…" : "Live");
        setVisits(readDemoVisits(snap.docs));
      }, error => { setVisits([]); setStatus("Check dashboard pairing · " + error.code); });
    }).catch(error => { if (active) setStatus(deviceError(error)); });
    return () => { active = false; stop(); stopPrescriptions(); stopClinic(); };
  }, [listen, attempt, enabled]);
  return { uid, status, visits, events, clinicStatus, rxStatus, prescriptions, prescriptionError, retry:()=>retry(n=>n+1) };
}

const bandColors = {
  RED: "bg-red-100 text-red-800 border-red-300",
  YELLOW: "bg-amber-100 text-amber-900 border-amber-300",
  GREEN: "bg-emerald-100 text-emerald-800 border-emerald-300"
};
export function TriageBadge({band}:{band:DemoVisit["risk"]}) {
  return <span className={"ml-2 inline-block rounded-full border px-2 py-1 text-xs font-bold " +
      (band ? bandColors[band] : "bg-slate-50 border-slate-200 text-slate-600")}>
    {band ? "Triage · "+band : "Triage missing"}
  </span>;
}

export function VisitList({visits}: {visits:DemoVisit[]}) {
  const [error,setError] = useState("");
  async function review(id:string) {
    setError("");
    try { await updateDoc(doc(db,"demo_visits",id),{reviewed:true}); }
    catch { setError("Review could not be saved. Check dashboard approval."); }
  }
  return <div className="divide-y divide-slate-200 text-sm">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {visits.map(v => <article key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="space-y-1">
        <p className="text-xs text-slate-500">{v.time} · {v.id}</p>
        <strong className="text-base text-slate-900">{v.bloodPressure ? v.bloodPressure+" mmHg" : "BP not recorded"}</strong>
        <TriageBadge band={v.risk}/>
        {!!v.observations.length && <p className="text-xs text-slate-600">{v.observations.join(" · ")}</p>}
      </div>
      <div className="flex items-center gap-3 text-xs font-semibold">
        <span className={v.seen ? "text-emerald-700" : "text-slate-500"}>{v.seen ? "Patient acknowledged" : "Awaiting patient"}</span>
        {v.reviewed ? <span className="rounded-lg bg-emerald-50 p-2 text-emerald-800">Reviewed</span> :
          <button className="rounded-lg bg-blue-700 px-3 py-2 text-white cursor-pointer" onClick={()=>review(v.id)}>Mark reviewed</button>}
      </div>
    </article>)}
  </div>;
}

export function SyncState({sync}:{sync:ReturnType<typeof useVisitSync>}) {
  return <div className="flex flex-wrap gap-2 items-center text-xs text-slate-600" role="status">
    <span className={sync.status==="Live" ? "text-emerald-700" : ""}>{sync.status}</span>
    <span>Clinic: {sync.clinicStatus} · Medicines: {sync.rxStatus}</span>
    {[sync.status, sync.clinicStatus, sync.rxStatus].some(value => value !== "Live") && <button type="button" className="underline" onClick={sync.retry}>Retry</button>}
    {sync.uid && sync.status !== "Live" && <span className="select-text break-all">Dashboard device ID · {sync.uid}</span>}
  </div>;
}

export function DeviceSync() {
  const sync = useVisitSync(false);
  return <div className="rounded-xl border border-slate-200 bg-white p-3"><SyncState sync={sync}/></div>;
}

export function DashboardVisits({sync}: {sync: ReturnType<typeof useVisitSync>}) {
  return <section className="rounded-xl border border-slate-200 bg-white px-5 py-3">
    <div className="flex flex-wrap justify-between gap-2">
      <strong>{linkedPatient.name} · PAT-101 · {sync.visits.length} field visits</strong>
      <SyncState sync={sync}/>
    </div>
    <VisitList visits={sync.visits.slice(0,1)}/>
  </section>;
}
