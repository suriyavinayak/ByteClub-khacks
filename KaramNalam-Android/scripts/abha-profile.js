export function normalizeAbhaNumber(value) {
  if (typeof value !== "string" || !/^[0-9\s-]+$/.test(value)) return;
  const digits = value.replace(/[\s-]/g, "");
  if (digits.length === 14) return digits;
}

export function createAbhaStorage(database) {
  const key = (profileId) => "abha-" + profileId;
  return {
    async read(profileId) {
      return normalizeAbhaNumber((await database.meta.get(key(profileId)))?.value);
    },
    async save(profileId, value) {
      const number = normalizeAbhaNumber(value);
      if (!number) throw new Error("Invalid ABHA number");
      await database.meta.put({ id: key(profileId), value: number });
    },
  };
}

const copy = {
  en: {
    title: "ABHA number",
    missing: "Enter the number for the selected profile.",
    demo: "Demo only. Saved on this device.",
    format: "Enter a 14-digit number.",
  },
  ta: {
    title: "ABHA எண்",
    missing: "தேர்ந்தெடுத்த சுயவிவரத்திற்கான எண்ணை உள்ளிடுங்கள்.",
    demo: "மாதிரி மட்டும். இந்தச் சாதனத்தில் சேமிக்கப்பட்டது.",
    format: "14 இலக்க எண்ணை உள்ளிடுங்கள்.",
  },
};

export function createAbhaSettings({ jsx, jsxs, Card, Field, Form, LiveResult, useLive, useLocale, storage }) {
  return function AbhaSettings({ profileId }) {
    const { t, lang } = useLocale();
    const labels = copy[lang] ?? copy.en;
    const number = useLive(() => storage.read(profileId), [profileId]);

    return jsx(LiveResult, {
      value: number,
      children: (savedNumber) => {
        const formatted = savedNumber?.replace(/^([0-9]{2})([0-9]{4})([0-9]{4})([0-9]{4})$/, "$1-$2-$3-$4");
        return jsx(Card, {
          children: jsxs("div", {
            className: "stack",
            children: [
              jsx("h2", { children: labels.title }),
              jsx("p", { children: formatted ?? labels.missing }),
              jsx("p", { className: "muted", children: labels.demo }),
              jsx(Form, {
                label: t("save"),
                onSave: (form) => storage.save(profileId, form.get("abhaNumber")),
                children: jsx(Field, {
                  label: labels.title,
                  children: jsx("input", {
                    key: profileId + ":" + (savedNumber ?? ""),
                    name: "abhaNumber",
                    required: true,
                    autoComplete: "off",
                    inputMode: "numeric",
                    pattern: "[0-9]{14}|[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}",
                    placeholder: labels.format,
                    defaultValue: formatted,
                  }),
                }),
              }),
            ],
          }),
        });
      },
    });
  };
}
