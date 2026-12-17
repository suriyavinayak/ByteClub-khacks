export function deviceError(error: unknown): string {
  const code = (error as {code?: string})?.code || "unknown";
  const tip = code === "auth/admin-restricted-operation" || code === "auth/operation-not-allowed"
    ? "Check Anonymous sign-in and new account restrictions in Firebase."
    : code === "auth/network-request-failed" ? "Check your internet connection." : "Firebase sign-in failed.";
  return tip + " (" + code + ")";
}
