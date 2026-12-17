import { useId, useState } from "react";
import { Activity, ChevronLeft, ChevronRight, ChartNoAxesCombined, Sparkles } from "lucide-react";
import type { DemoVisit } from "../services/demoVisits";

type Reading = { type: string; value: string; timestamp: string; source?: string };
type Sample = { time: number; values: number[]; source: string };
type Metric = readonly [string, string, string, readonly string[]];
type Chart = { metric: Metric; samples: Sample[] };

const metrics = [
  ["BP", "Blood pressure", "mmHg", ["Systolic", "Diastolic"]],
  ["HR", "Pulse", "bpm", ["Pulse"]],
  ["SpO2", "Oxygen saturation", "%", ["SpO2"]],
  ["Temp", "Temperature", "°C", ["Temperature"]],
  ["RR", "Respiratory rate", "breaths/min", ["Respirations"]],
  ["Weight", "Weight", "kg", ["Weight"]],
  ["Sugar", "Blood sugar", "", ["Blood sugar"]],
  ["FHR", "Fetal heart rate", "bpm", ["Fetal heart rate"]],
  ["Hb", "Hemoglobin", "", ["Hemoglobin"]],
] as const;

const colors = ["#1464c0", "#b45309"];
const format = (value: number) => String(Number(value.toFixed(2)));
const date = (time:number) => new Date(time).toLocaleString("en-IN", {
  dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Kolkata",
});

function collectCharts(readings: Reading[], visits: DemoVisit[]): Chart[] {
  const all: Reading[] = [...readings];
  for (const visit of visits) {
    const source = "Field visit · " + visit.id;
    const timestamp = visit.date;
    if (visit.bloodPressure) all.push({type:"BP",value:visit.bloodPressure,timestamp,source});
    for (const [type, value] of Object.entries(visit.measurements ?? {})) {
      all.push({type,value:String(value),timestamp,source});
    }
  }
  return metrics.flatMap(metric => {
    const samples = all.flatMap(row => {
      if (row.type !== metric[0]) return [];
      const time = Date.parse(row.timestamp);
      const parts = String(row.value).split("/");
      if (!Number.isFinite(time) || parts.length !== metric[3].length ||
          parts.some(part => !part.trim() || !Number.isFinite(Number(part)))) return [];
      const source = row.source === "asha_app" ? "Field visit" :
        row.source?.startsWith("Field visit") ? row.source : "Clinic";
      return [{time,values:parts.map(Number),source}];
    }).sort((a,b) => a.time - b.time);
    return samples.length ? [{metric,samples}] : [];
  });
}

function change(value:number) {
  const rounded = Number(value.toFixed(2));
  return (rounded > 0 ? "+" : "") + rounded;
}

function describe({metric:[key,label,unit,names],samples}:Chart) {
  const first = samples[0];
  const last = samples[samples.length-1];
  if (samples.length === 1 || first.time === last.time) return label + " has only one recorded time.";
  return names.map((name,i) => {
    const delta = last.values[i] - first.values[i];
    const text = key === "SpO2" ? "percentage points" : unit;
    const direction = Number(delta.toFixed(2)) === 0 ? "ended where it started" :
      (delta > 0 ? "rose by " : "fell by ") + format(Math.abs(delta)) + (text ? " " + text : "");
    const peak = Math.max(...samples.map(sample => sample.values[i]));
    const peakNote = peak > Math.max(first.values[i],last.values[i]) ? ", peaking at " + format(peak) + (unit ? " " + unit : "") : "";
    return name + " " + direction + peakNote + ".";
  }).join(" ");
}

function TrendCard({metric, samples}:Chart) {
  const [key,label,unit,names] = metric;
  const id = useId();
  const [picked, setPicked] = useState<number | null>(null);
  const index = Math.min(picked ?? samples.length-1, samples.length-1);
  const current = samples[index];
  const previous = samples[index-1];
  const first = samples[0].time;
  const last = samples[samples.length-1].time;
  const values = samples.flatMap(sample => sample.values);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const middle = (min+max)/2;
  const span = Math.max(max-min,1);
  const x = (sample:Sample) => first === last ? 248 : 48 + 400*(sample.time-first)/(last-first);
  const y = (value:number) => 86 - 104*(value-middle)/span;
  const average = names.map((_,i) => samples.reduce((sum,row)=>sum+row.values[i],0)/samples.length);
  const reading = (sample:Sample) => names.map((name,i) => name+" "+format(sample.values[i])).join(" · ");
  function inspect(event: React.PointerEvent<SVGSVGElement>) {
    const box=event.currentTarget.getBoundingClientRect();
    const cursor=(event.clientX-box.left)*466/box.width;
    setPicked(samples.reduce((best,row,i)=>Math.abs(x(row)-cursor)<Math.abs(x(samples[best])-cursor)?i:best,0));
  }
  return <figure className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <figcaption className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-sm font-bold text-slate-800"><Activity size={16} className="text-blue-700"/>{label}</span>
      <span className="text-xs text-slate-500">{samples.length} {samples.length === 1 ? "reading" : "readings"}</span>
    </figcaption>
    <div className="mt-3 flex flex-wrap items-baseline gap-2 tabular-nums">
      <strong className="text-3xl tracking-tight text-slate-900">{current.values.map(format).join("/")}</strong>
      <span className="text-sm text-slate-500">{unit}</span>
      {previous && <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
        {current.values.map((value,i)=>change(value-previous.values[i])).join(" / ")}{key==="SpO2" ? " pts" : ""} vs previous
      </span>}
    </div>
    <div className="mt-1 text-xs text-slate-500">{index===samples.length-1 ? "Latest" : "Selected"} · {date(current.time)} · {current.source}</div>
    <svg viewBox="0 0 466 170" className="mt-2 w-full cursor-crosshair touch-pan-y" role="img" aria-label={label+" over time. "+reading(current)}
      onPointerMove={event=>{ if (event.pointerType==="mouse" || event.buttons) inspect(event); }}
      onPointerDown={inspect}
      onPointerLeave={event=>{if(event.pointerType==="mouse") setPicked(null);}}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={colors[0]} stopOpacity=".17"/>
        <stop offset="100%" stopColor={colors[0]} stopOpacity=".01"/>
      </linearGradient></defs>
      {(min===max ? [min] : [min,middle,max]).map(value=><g key={value}>
        <line x1="48" x2="448" y1={y(value)} y2={y(value)} stroke="#dbe4ee" strokeDasharray="4 4"/>
        <text x="40" y={y(value)+4} textAnchor="end" fill="#64748b" fontSize="12">{format(value)}</text>
      </g>)}
      <line x1={x(current)} x2={x(current)} y1="14" y2="155" stroke="#94a3b8" strokeDasharray="3 4"/>
      {names.map((name,i)=>{
        const points=samples.map(row=>x(row)+","+y(row.values[i])).join(" ");
        return <g key={name}>
          {names.length===1 && first!==last && <polygon points={"48,155 "+points+" 448,155"} fill={"url(#"+id+")"}/>}
          <polyline fill="none" stroke={colors[i]} strokeWidth="2.8" strokeLinejoin="round" points={points}/>
          {samples.map((row,j)=><circle key={j} cx={x(row)} cy={y(row.values[i])} r={j===index?6:4} fill={colors[i]} stroke="white" strokeWidth="2">
            <title>{date(row.time)+" · "+reading(row)}</title>
          </circle>)}
        </g>;
      })}
    </svg>
    <div className="flex justify-between text-xs text-slate-500"><span>{date(first)}</span>{last!==first && <span>{date(last)}</span>}</div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap gap-3 text-xs font-semibold">
        {names.map((name,i)=><span key={name} style={{color:colors[i]}}>{name} avg {format(average[i])}</span>)}
      </div>
      <div className="flex items-center gap-2 text-xs tabular-nums">
        <button type="button" aria-label={"Previous "+label+" reading"} className="rounded-lg border border-slate-200 p-1.5 hover:bg-blue-50 disabled:opacity-30" disabled={!index} onClick={()=>setPicked(index-1)}><ChevronLeft size={15}/></button>
        <span>{index+1} / {samples.length}</span>
        <button type="button" aria-label={"Next "+label+" reading"} className="rounded-lg border border-slate-200 p-1.5 hover:bg-blue-50 disabled:opacity-30" disabled={index===samples.length-1} onClick={()=>setPicked(index+1)}><ChevronRight size={15}/></button>
      </div>
    </div>
    <details className="mt-2 text-xs text-slate-600">
      <summary className="cursor-pointer font-medium text-blue-700">Recorded readings</summary>
      {samples.map((sample,i)=><button key={i} type="button" onClick={()=>setPicked(i)}
        className="mt-1 block w-full rounded-lg p-2 text-left hover:bg-blue-50">{date(sample.time)} · {reading(sample)} {unit} · {sample.source}</button>)}
    </details>
  </figure>;
}

export function VitalTrends({visits = [], readings = []}: {visits?: DemoVisit[]; readings?: Reading[]}) {
  const [days,setDays] = useState(0);
  const all = collectCharts(readings,visits);
  const latest = Math.max(...all.map(chart=>chart.samples[chart.samples.length-1].time));
  const charts = all.map(chart=>({
    ...chart,
    samples:chart.samples.filter(sample=>!days || sample.time>=latest-days*86400000),
  })).filter(chart=>chart.samples.length);
  return <section className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-lg font-bold"><ChartNoAxesCombined className="text-blue-700" size={20}/>Vitals over time</h3>
      {!!charts.length && <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1" role="group" aria-label="History ending at latest reading">
        {[1,7,30,0].map(range=><button key={range} type="button" aria-pressed={days===range} onClick={()=>setDays(range)}
          className={"rounded-lg px-3 py-1.5 text-xs font-semibold "+(days===range?"bg-white text-blue-700 shadow-sm":"text-slate-600 hover:bg-white/70")}>
          {range===0?"All time":range===1?"24 hours":range+" days"}
        </button>)}
      </div>}
    </header>
    {charts.length ? <>
      <aside className="flex items-start gap-3 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-teal-50 p-4">
        <Sparkles size={19} className="mt-0.5 shrink-0 text-blue-700"/>
        <div>
          <h4 className="text-sm font-bold text-blue-950">Trend summary</h4>
          <p className="mt-1 text-sm leading-relaxed text-slate-700">{charts.map(describe).join(" ")}</p>
          <p className="mt-2 text-xs text-slate-600">First to last reading for each vital · Window ends {date(latest)} IST</p>
        </div>
      </aside>
      <div className="grid gap-4 md:grid-cols-2">
        {charts.map(chart=><TrendCard key={days+"-"+chart.metric[0]} {...chart}/>)}
      </div>
    </> : <p className="text-sm text-slate-500">No dated vital readings recorded.</p>}
  </section>;
}
