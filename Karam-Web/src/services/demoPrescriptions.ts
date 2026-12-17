export const prescriptionPath = ["demo_patients", "PAT-101", "prescriptions"] as const;

export interface DemoPrescription {
  id: string;
  drug: string;
  dosage: string;
  frequency: string;
  duration: string;
  status: "Active" | "Completed" | "Discontinued";
  prescribedBy: string;
  prescribedOn: string;
}

export function readPrescriptions(docs: Array<{id: string; data(): Record<string, unknown>}>): DemoPrescription[] {
  return docs.flatMap<DemoPrescription>(doc => {
    const {drug, dosage, frequency, duration, status, prescribedBy, prescribedOn} = doc.data();
    if (typeof drug !== "string" || typeof dosage !== "string" ||
        typeof frequency !== "string" || typeof duration !== "string" ||
        typeof prescribedBy !== "string" || typeof prescribedOn !== "string" ||
        !Number.isFinite(Date.parse(prescribedOn)) ||
        (status !== "Active" && status !== "Completed" && status !== "Discontinued")) return [];
    return [{id: doc.id, drug, dosage, frequency, duration, status, prescribedBy, prescribedOn}];
  }).sort((a, b) => b.prescribedOn.localeCompare(a.prescribedOn) || a.id.localeCompare(b.id));
}
