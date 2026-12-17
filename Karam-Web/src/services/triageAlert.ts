import type { DemoVisit } from "./demoVisits";

export function parseBand(value: unknown) {
  const band = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (band === "RED" || band === "YELLOW" || band === "GREEN") return band as "RED" | "YELLOW" | "GREEN";
  return undefined;
}

// Visits are ordered by encounter time, not the time a record was edited or imported.
export function redAlertVisit(visits: DemoVisit[], status: string, dismissed?: string) {
  const current = visits[0];
  if (status !== "Live" || current?.risk !== "RED" || current.reviewed || current.id === dismissed) return;
  return current;
}
