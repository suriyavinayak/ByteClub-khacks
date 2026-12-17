import { createServer } from "vite";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const server = await createServer({
  configFile: false, cacheDir: "node_modules/.vite-alert-test", optimizeDeps: {noDiscovery:true, include:[]}, server: { middlewareMode: true, hmr: false }, appType: "custom",
  esbuild: { jsx: "automatic" }
});
try {
  const {readDemoVisits} = await server.ssrLoadModule("/src/services/demoVisits.ts");
  const {redAlertVisit} = await server.ssrLoadModule("/src/services/triageAlert.ts");
  const {TriageAlert} = await server.ssrLoadModule("/src/components/TriageAlert.tsx");
  const doc = (id, ts, band, changes = {}) => ({
    id, data:()=>({patientId:"PAT-101",timestamp:1797517911986+ts,assessment:{riskBand:band},...changes})
  });
  const red=doc("a",0,"RED");
  const alert=(rows, status="Live", dismissed)=>redAlertVisit(readDemoVisits(rows),status,dismissed)?.id;
  const html=rows=>renderToStaticMarkup(React.createElement(TriageAlert,{visits:readDemoVisits(rows),status:"Live",onOpen:()=>{}}));
  assert.equal(alert([red]),"a");
  assert.match(html([red]),/role="alert".*Sunita Devi.*Open patient record/);
  for (const band of ["GREEN","YELLOW",undefined,"other"]) {
    const current=doc("b",1,band);
    assert.equal(alert([current,red]),undefined);
    assert.equal(html([red,current]),"");
  }
  assert.equal(alert([red],"Live","a"),undefined);
  assert.equal(alert([doc("a",0,"RED",{seen:true})],"Live","a"),undefined);
  assert.equal(alert([doc("b",1,"RED"),red],"Live","a"),"b");
  assert.equal(alert([doc("c",2,"RED",{reviewed:true})]),undefined);
  assert.equal(alert([red],"Waiting for server"),undefined);
  assert.equal(alert([doc("d",2,"RED",{patientId:"PAT-102"})]),undefined);
  assert.equal(alert([doc("x",3," green "),red]),undefined);
  assert.equal(alert([doc("x",3," red ")]),"x");
  assert.equal(alert([doc("x",3,undefined,{riskBand:"RED"})]),"x");
  assert.equal(alert([doc("y",4,undefined,{bpSystolic:118,bpDiastolic:76})]),undefined);
  console.log("Triage checks passed");
} finally {await server.close()}

