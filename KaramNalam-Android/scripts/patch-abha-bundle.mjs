import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const bundlePath = process.argv[2];
if (!bundlePath) throw new Error("Pass the extracted KaramNalam APK JavaScript bundle.");
let bundle = readFileSync(bundlePath, "utf8");

function replaceOnce(original, replacement) {
  const offset = bundle.indexOf(original);
  if (offset === -1 || bundle.indexOf(original, offset + original.length) !== -1) {
    throw new Error("Unexpected KaramNalam bundle layout near " + original);
  }
  bundle = bundle.replace(original, () => replacement);
}

const originalPinSave = 'await sn.savePin(await Ki(_e(v,"pin"),S),S),e()';
// Hash the PIN before opening the database transaction. SubtleCrypto can outlive
// the IndexedDB transaction when there is no outstanding database request.
replaceOnce(
  originalPinSave,
  'const pinHash=await Ki(_e(v,"pin"),S);await te.transaction("rw",te.meta,async()=>{await abhaStorage.save("meena",o);await sn.savePin(pinHash,S)}),e()',
);
replaceOnce(
  'title:l("settings"),children:[',
  'title:l("settings"),children:[g.jsx(AbhaSettings,{profileId:t,key:t}),',
);

const setup = `
const abhaStorage = createAbhaStorage(te);
const AbhaSettings = createAbhaSettings({
  jsx: g.jsx, jsxs: g.jsxs, Card: xe, Field: Me, Form: Ye,
  LiveResult: Je, useLive: Ve, useLocale: ye, storage: abhaStorage,
});
`;
// Initialize just before React mounts, after the bundle's database and UI declarations.
replaceOnce('wm.createRoot(', setup + '\nwm.createRoot(');
bundle = 'import { createAbhaStorage, createAbhaSettings } from "./abha-profile.js";\n' + bundle;

const scriptDir = dirname(fileURLToPath(import.meta.url));
copyFileSync(join(scriptDir, "abha-profile.js"), join(dirname(bundlePath), "abha-profile.js"));
writeFileSync(bundlePath, bundle);
