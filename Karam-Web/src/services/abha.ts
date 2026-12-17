export function normalizeAbhaNumber(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[0-9\s-]+$/.test(value)) return;
  const digits = value.replace(/[\s-]/g, "");
  if (digits.length === 14) return digits;
}

export function formatAbhaNumber(value: unknown): string | undefined {
  const digits = normalizeAbhaNumber(value);
  if (digits) return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10)}`;
}
