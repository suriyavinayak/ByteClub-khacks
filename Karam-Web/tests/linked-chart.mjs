import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
const require=createRequire(import.meta.url);
const linkedPatient={id:"PAT-101",name:"Sunita Devi",worker:"Sunita Tai"};
let tab;
const graph = {};
new Function("require","exports",ts.transpileModule(fs.readFileSync("src/components/VitalTrends.tsx","utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText)(require,graph);
const chartModule={};
new Function("require","exports",ts.transpileModule(fs.readFileSync("src/services/clinicChart.ts","utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(id=>id==="./demoVisits"?{linkedPatient}:require(id),chartModule);
const mocks={
  "../services/clinicChart":chartModule,
  "react":{...React,useState:init=>React.useState(init==="timeline" && tab ? tab : init)},
  "@/i18n/Locale":{useLocale:()=>({t:x=>x,locale:"en"}),UiText:({text})=>text},
  "../services/demoVisits":{linkedPatient},
  "../services/demoPrescriptions":{}, "../components/VitalTrends":graph,
  "../services/firebase":{}, "../auth/AuthContext":{}, "../services/abha":{},
  "../components/DeviceSync":{SyncState:()=> "Live",VisitList:({visits})=>visits.map(v=>v.id).join(",")},
  "../components/CareOverview":{default:()=>"Care summary",formatEncounterDate:x=>x},
  "../components/OfflineVitalsPanel":{default:()=>"Device panel"}
};
const source=fs.readFileSync("src/views/Patients.tsx","utf8")+
  "\nexport {FullPatientRecordModal, clinicEntries};";
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const api={};
new Function("require","exports",code)(id=>mocks[id]??require(id),api);
Object.assign(api,chartModule);
const v={id:"TRIAGE-12345678",date:"2026-12-17T12:00:00Z",risk:"RED",observations:["Pulse 80"],bloodPressure:"118/76",measurements:{HR:80,SpO2:97}};
const clinic={timeline:[{date:"2026-12-17T13:00:00Z",summary:"Clinic visit",clinicalVisit:true,type:"visit"}],prescriptions:[],labReports:[],referral:{id:"ref-1",facility:"Test hospital",status:"dispatched",specialty:"Cardiology"}};
const patient={...linkedPatient,...clinic,age:26,sex:"F",village:"Palghar",riskBand:"RED",status:"referred",flags:[],conditions:[],timeline:api.mergeTimeline(clinic,[v])};
function render(){return renderToStaticMarkup(React.createElement(api.FullPatientRecordModal,{patient,liveSync:{status:"Live",visits:[v]},onDeletePatient:()=>{}}))}
const html=render();
const chart=renderToStaticMarkup(React.createElement(graph.VitalTrends,{visits:[v],readings:[{type:"BP",value:"130/82",timestamp:"2026-12-18T12:00:00Z"}]}));
for (const value of ["Systolic 118","Systolic 130","Diastolic 76","Pulse 80","SpO2 97"]) assert.ok(chart.includes(value),value);
for(const text of ["Log New Visit Encounter","Encounters &amp; Timeline","Care Overview","Prescriptions &amp; Regimen","Lab &amp; Diagnostics (LOINC)","Referral Pathway","ABDM &amp; FHIR Bundle","Device Sync","Clinic visit",v.id,"Delete"])assert.ok(html.includes(text),text);
const saved=JSON.parse(JSON.stringify(api.clinicEntries(patient)));
assert.equal(saved.timeline.length,1);
const refreshed=api.mergeTimeline(saved,[{...v,id:"new",date:"2026-12-17T14:00:00Z"},v]);
assert.deepEqual(refreshed.map(e=>e.fieldVisitId??e.summary),["new","Clinic visit",v.id]);
assert.equal(api.buildFHIRBundle(patient).entry.filter(e=>e.resource.resourceType==="Encounter").length,2);
for(const [key,marker] of Object.entries({overview:"Care summary",referral:"Test hospital",device:"Device panel",abdm:"Export FHIR R4 Bundle",labs:"LOINC",prescriptions:"Prescription"})){
 tab=key; assert.ok(render().includes(marker),key);
}
console.log("Passed: seven EHR tabs, linked visit rendering, local save and reload, chronological merge, FHIR encounters");
