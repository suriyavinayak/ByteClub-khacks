# Karam-Web

The primary health centre portal runs as a React and TypeScript application. From this folder, run `npm ci` followed by `npm run dev`. Open http://localhost:8443.

The Patients register starts with Meena R. Select her card to open the care record. The sample register is stored in the browser. Live Firestore access requires a configured project and appropriate permissions. Copy the blank settings from `.env.example` into `.env.local` and supply your project configuration to enable the Firebase integration.

Run `npm run lint` for TypeScript checks and `npm run build` for a production build.
