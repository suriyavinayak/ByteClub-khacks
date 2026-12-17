export interface FieldVisit {
  id: string;
  date: string;
  worker?: string;
  bloodPressure?: string;
}

function timestamp(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return /^\d{13}$/.test(value) ? Number(value) : Date.parse(value);
  if (value && typeof value === "object" && "seconds" in value && typeof value.seconds === "number") {
    return value.seconds * 1000;
  }
  return NaN;
}

function pressure(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d{1,3}$/.test(value.trim()))) return;
  const number = Number(value);
  if (Number.isInteger(number) && number > 0 && number < 1000) return number;
}

export function readFieldVisit(id: string, data: Record<string, unknown>): FieldVisit | undefined {
  // The Android app sends the original visit time, independent of the sync time.
  const date = new Date(timestamp(data.timestamp ?? data.createdAt));
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return;
  const systolic = pressure(data.bpSystolic ?? data.systolicBP);
  const diastolic = pressure(data.bpDiastolic ?? data.diastolicBP);
  const worker = typeof data.ashaName === "string" ? data.ashaName.trim() : "";

  return {
    id,
    date: date.toISOString(),
    worker: worker || undefined,
    bloodPressure: systolic && diastolic ? `${systolic}/${diastolic}` : undefined,
  };
}
