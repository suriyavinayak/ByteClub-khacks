import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { linkedPatient, type DemoVisit } from "../services/demoVisits";
import { redAlertVisit } from "../services/triageAlert";

interface Props {
  visits: DemoVisit[];
  status: string;
  onOpen: (id: string) => void;
}

// Stay mounted across portal routes. Dismissing an alert never marks the visit reviewed.
export function TriageAlert({ visits, status, onOpen }: Props) {
  const [dismissed, setDismissed] = useState<string>();
  const visit = redAlertVisit(visits, status, dismissed);
  if (!visit) return null;
  return (
    <aside role="alert" aria-atomic="true"
      className="fixed top-5 right-4 z-[300] w-[min(390px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-red-300 bg-white text-slate-900 shadow-2xl">
      <div className="flex items-center gap-2 bg-red-700 px-4 py-3 text-white">
        <AlertTriangle size={20} aria-hidden />
        <strong className="flex-1 text-sm">Red triage · High risk</strong>
        <button aria-label="Dismiss red triage alert" className="rounded p-1 hover:bg-red-800" onClick={()=>setDismissed(visit.id)}>
          <X size={18}/>
        </button>
      </div>
      <div className="space-y-2 p-4">
        <p className="font-bold">{linkedPatient.name} · {linkedPatient.id}</p>
        <p className="text-sm">KaramThunai recorded a red triage visit.</p>
        <p className="text-xs text-slate-600">{visit.time} · {visit.id}</p>
        <button className="mt-2 w-full rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800"
          onClick={()=>{setDismissed(visit.id); onOpen(visit.id);}}>Open patient record</button>
      </div>
    </aside>
  );
}
