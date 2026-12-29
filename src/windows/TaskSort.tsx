import { useState } from "react";
import { useSettingsStore } from "../stores/settingsStore";
import { useT } from "../ui/useT";

export function TaskSort({ field }: { field: "todaySort" | "widgetSort" }) {
  const t = useT();
  const value = useSettingsStore((state) => state.settings[field]);
  const update = useSettingsStore((state) => state.update);
  const [failed, setFailed] = useState(false);
  const compact = field === "widgetSort";
  return (
    <div className="relative ml-auto shrink-0">
      <select
        aria-label={t("sort.label")}
        className={`cursor-pointer text-xs text-[var(--color-text-secondary)] ${
          compact
            ? "h-7 appearance-none rounded-full bg-[var(--state-hover)] pl-2.5 pr-6 hover:bg-[var(--state-active)]"
            : "h-8 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2"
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
      {compact && (
        <svg aria-hidden="true" viewBox="0 0 12 12" className="pointer-events-none absolute right-2 top-2 size-3 text-[var(--color-text-tertiary)]">
          <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {failed && <div role="alert" className="text-xs">{t("types.error.saveFailed")}</div>}
    </div>
  );
}
