import { useState } from "react";
import { useSettingsStore } from "../stores/settingsStore";
import { useT } from "../ui/useT";

export function TaskSort({ field }: { field: "todaySort" | "widgetSort" }) {
  const t = useT();
  const value = useSettingsStore((state) => state.settings[field]);
  const update = useSettingsStore((state) => state.update);
  const [failed, setFailed] = useState(false);
  return (
    <div className="ml-auto shrink-0">
      <select
        aria-label={t("sort.label")}
        className={`rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] ${
          field === "widgetSort" ? "h-6 px-1 text-[11px]" : "h-8 px-2 text-xs"
        }`}
        value={value}
        onChange={(event) => {
          setFailed(false);
          const mode = event.target.value === "difficulty" ? "difficulty" : "type";
          void update({ [field]: mode }).catch(() => setFailed(true));
        }}
      >
        <option value="type">{t("sort.type")}</option>
        <option value="difficulty">{t("sort.difficulty")}</option>
      </select>
      {failed && <div role="alert" className="text-xs">{t("types.error.saveFailed")}</div>}
    </div>
  );
}
