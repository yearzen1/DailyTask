import { useEffect, useMemo, useRef, useState } from "react";
import { byDifficulty, levelOf } from "../../../domain/difficulty";
import { resolveTaskTypeId, sortedTasksByType } from "../../../domain/taskTypes";
import type { Settings, Task, TaskType } from "../../../domain/types";
import { useSettingsStore } from "../../../stores/settingsStore";
import { typeDisplayName } from "../../../ui/taskType";
import { useT } from "../../../ui/useT";

interface Drag {
  pointer: number;
  from: number;
  to: number;
  y: number;
  frame?: number;
}

export function DifficultyList({ tasks, types }: { tasks: Task[]; types: TaskType[] }) {
  const t = useT();
  const order = useSettingsStore((state) => state.settings.difficultyOrder);
  const levels = useSettingsStore((state) => state.settings.difficultyLevels);
  const ranked = useMemo(() => byDifficulty(
    order === null ? sortedTasksByType(tasks, types) : tasks,
    order,
    (task) => task,
    levels,
  ), [tasks, types, order, levels]);
  const names = useMemo(() => new Map(types.map((type) =>
    [type.id, typeDisplayName(type, t)])), [types, t]);
  return <RankedList field="difficultyOrder" ranked={ranked.map((task) => ({
    id: task.id,
    name: task.name,
    typeId: resolveTaskTypeId(task),
    detail: names.get(resolveTaskTypeId(task)),
  }))} />;
}

interface RankedItem {
  id: string;
  name: string;
  detail?: string;
  typeId?: string;
}

const grades = [1, 2, 3, 4, 5] as const;
const dots = ["bg-emerald-500", "bg-sky-500", "bg-amber-400", "bg-orange-500", "bg-rose-500"];
const control = "h-8 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 hover:bg-[var(--state-hover)] disabled:opacity-50";

export function RankedList({ ranked, field }: {
  ranked: RankedItem[];
  field: "difficultyOrder" | "todoDifficultyOrder";
}) {
  const t = useT();
  const update = useSettingsStore((state) => state.update);
  const levelField = field === "difficultyOrder" ? "difficultyLevels" : "todoDifficultyLevels";
  const levels = useSettingsStore((state) => state.settings[levelField]);
  const order = useSettingsStore((state) => state.settings[field]);
  const [selected, setSelected] = useState(new Set<string>());
  const anchor = useRef<string | null>(null);
  const [targetRank, setTargetRank] = useState("");
  const [undo, setUndo] = useState<Partial<Settings> | null>(null);
  const level = (item: RankedItem) => levelOf(levels, item.id);
  const chosen = ranked.filter((item) => selected.has(item.id));
  const mixed = chosen.some((item) => level(item) !== level(chosen[0]));
  const types = new Map(ranked.flatMap((item) => item.typeId ? [[item.typeId, item.detail] as const] : []));
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<Drag | null>(null);
  const [marker, setMarker] = useState<{ from: number; to: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  function cancel() {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setMarker(null);
  }

  useEffect(() => () => {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
  }, []);

  function save(patch: Partial<Settings>, previous: Partial<Settings> | null) {
    setUndo(previous);
    setFailed(false);
    void update(patch).catch(() => {
      setUndo(null);
      setNotice("");
      setFailed(true);
    });
  }

  useEffect(() => {
    if (!undo) return;
    function key(event: KeyboardEvent) {
      if (!undo || !event.ctrlKey || event.shiftKey || event.key.toLowerCase() !== "z" ||
          event.target instanceof HTMLInputElement && event.target.type !== "checkbox") return;
      event.preventDefault();
      save(undo, null);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  function assign(value: number) {
    if (!chosen.some((item) => level(item) !== value)) return;
    const next = { ...levels };
    for (const { id } of chosen) next[id] = value;
    save({ [levelField]: next }, { [levelField]: levels });
    setSelected(new Set());
    anchor.current = null;
  }

  function select(index: number, range: boolean, checked: boolean) {
    const start = range ? ranked.findIndex((item) => item.id === anchor.current) : -1;
    const next = new Set(selected);
    for (const { id } of start < 0 ? [ranked[index]] : ranked.slice(Math.min(start, index), Math.max(start, index) + 1)) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    if (start < 0) anchor.current = ranked[index].id;
    setSelected(next);
  }

  // position 是移除选中项后，在同一等级中的插入位置。
  function place(items: RankedItem[], position: number) {
    if (!items.length || items.some((item) => level(item) !== level(items[0]))) return;
    const start = ranked.findIndex((item) => level(item) === level(items[0]));
    const moving = new Set(items.map((item) => item.id));
    const rest = ranked.filter((item) => !moving.has(item.id));
    const max = rest.filter((item) => level(item) === level(items[0])).length;
    const index = start + Math.max(0, Math.min(max, position));
    const ids = rest.map((item) => item.id);
    ids.splice(index, 0, ...moving);
    if (ids.every((id, i) => ranked[i].id === id)) return;
    setNotice(t("sort.position", { name: items[0].name, index: index + 1 }));
    save({ [field]: ids }, { [field]: order });
  }

  function move(from: number, to: number, handle: HTMLButtonElement, keyboard = false) {
    const source = ranked[from];
    if (!source || from === to || to < 0 || to >= ranked.length) return;
    const batch = selected.has(source.id) ? chosen : [source];
    const first = ranked.indexOf(batch[0]);
    const boundary = keyboard ? first : to + Number(to > from);
    const moving = new Set(batch.map((item) => item.id));
    const position = ranked.slice(0, boundary).filter((item) =>
      level(item) === level(source) && !moving.has(item.id)).length;
    place(batch, position + (keyboard ? to - from : 0));
    requestAnimationFrame(() => {
      handle.focus({ preventScroll: true });
      handle.scrollIntoView?.({ block: "nearest" });
    });
  }

  function locate(active: Drag) {
    const element = list.current;
    if (!element || drag.current !== active) return;
    let to = 0;
    for (const [index, row] of Array.from(element.children).entries()) {
      if (index === active.from) continue;
      const rect = row.getBoundingClientRect();
      if (active.y < rect.top + rect.height / 2) break;
      to++;
    }
    if (active.to !== to) {
      active.to = to;
      setMarker({ from: active.from, to });
    }
    const { top, bottom, height } = element.getBoundingClientRect();
    const edge = Math.min(36, height / 3);
    const speed = Math.max(-12, Math.min(12,
      Math.min(0, active.y - top - edge) + Math.max(0, active.y - bottom + edge),
    ));
    if (speed && active.frame === undefined) {
      active.frame = requestAnimationFrame(() => {
        active.frame = undefined;
        if (drag.current !== active) return;
        const previous = element.scrollTop;
        element.scrollTop += speed;
        if (element.scrollTop !== previous) locate(active);
      });
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
      <div className="space-y-2 px-4 py-3 text-xs">
        <p className="text-[var(--color-text-muted)]">{t("sort.hint")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={control} onClick={() => {
            anchor.current = null;
            setSelected(new Set(chosen.length ? [] : ranked.map((item) => item.id)));
          }}>{t(chosen.length ? "sort.clear" : "sort.all")}</button>
          {types.size > 0 && (
            <select className={`${control} max-w-36`} aria-label={t("sort.typeSelect")} value=""
              onChange={(event) => {
                anchor.current = null;
                setSelected(new Set(ranked.filter((item) => item.typeId === event.target.value).map((item) => item.id)));
              }}>
              <option value="" disabled>{t("sort.typeSelect")}</option>
              {[...types].map(([id, name]) => <option key={id} value={id}>{name ?? id}</option>)}
            </select>
          )}
          <span aria-live="polite">{t("sort.count", { count: chosen.length })}</span>
          <button type="button" className={`${control} ml-auto`} disabled={!undo}
            title="Ctrl + Z" onClick={() => undo && save(undo, null)}>{t("sort.undo")}</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {grades.map((grade) => (
            <button key={grade} type="button" disabled={!chosen.length}
              className={`${control} inline-flex items-center gap-1.5`} onClick={() => assign(grade)}>
              <span className={`size-2 rounded-full ${dots[grade - 1]}`} />
              {t(`sort.level${grade}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={control} disabled={mixed || !chosen.length}
            onClick={() => place(chosen, 0)}>{t("sort.top")}</button>
          <button type="button" className={control} disabled={mixed || !chosen.length}
            onClick={() => place(chosen, ranked.length)}>{t("sort.bottom")}</button>
          <label>{t("sort.target")} <input className={`${control} w-16`} type="number" min={1}
            disabled={mixed || !chosen.length} value={targetRank} onChange={(event) => setTargetRank(event.target.value)} /></label>
          <button type="button" className={control}
            disabled={mixed || !chosen.length || !Number.isInteger(+targetRank) || +targetRank < 1}
            onClick={() => place(chosen, +targetRank - 1)}>{t("sort.go")}</button>
          {mixed && <span>{t("sort.same")}</span>}
        </div>
      </div>
      <span role="status" className="sr-only">{notice}</span>
      {failed && <p role="alert" className="px-4 text-sm">{t("types.error.saveFailed")}</p>}
      <ol ref={list} className="min-h-0 overflow-y-auto">
        {ranked.map((task, index) => {
          const target = marker?.to === index && marker.from !== index;
          return (
            <li
              key={task.id}
              data-task-id={task.id}
              className={`flex min-h-11 items-center gap-3 border-t border-[var(--color-border)] px-3 text-sm hover:bg-[var(--state-hover)] ${
                marker?.from === index || selected.has(task.id) ? "bg-[var(--state-active)]" : ""
              }`}
              style={target ? {
                boxShadow: `inset 0 ${marker.from > index ? 2 : -2}px var(--color-green-solid)`,
              } : undefined}
            >
              <input type="checkbox" className="size-4 shrink-0 accent-[var(--color-green-solid)]"
                aria-label={t("sort.select", { name: task.name })} checked={selected.has(task.id)}
                onChange={(event) => select(index, (event.nativeEvent as MouseEvent).shiftKey, event.target.checked)} />
              <button
                type="button"
                aria-label={t("sort.move", { name: task.name })}
                disabled={mixed && selected.has(task.id)}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                className="size-8 shrink-0 cursor-grab touch-none select-none rounded-[var(--radius-control)] text-lg text-[var(--color-text-muted)] hover:bg-[var(--state-active)] active:cursor-grabbing"
                onPointerDown={(event) => {
                  if (event.button !== 0 || drag.current) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  drag.current = { pointer: event.pointerId, from: index, to: index, y: event.clientY };
                  setMarker({ from: index, to: index });
                }}
                onPointerMove={(event) => {
                  const active = drag.current;
                  if (!active || active.pointer !== event.pointerId) return;
                  active.y = event.clientY;
                  locate(active);
                }}
                onPointerUp={(event) => {
                  const active = drag.current;
                  if (!active || active.pointer !== event.pointerId) return;
                  cancel();
                  move(active.from, active.to, event.currentTarget);
                }}
                onLostPointerCapture={(event) => {
                  if (drag.current?.pointer === event.pointerId) cancel();
                }}
                onPointerCancel={(event) => {
                  if (drag.current?.pointer === event.pointerId) cancel();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") cancel();
                  if (!event.altKey || drag.current) return;
                  const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                  if (!step) return;
                  event.preventDefault();
                  move(index, index + step, event.currentTarget, true);
                }}
              >⠿</button>
              <span className="w-7 text-right text-xs tabular-nums text-[var(--color-text-muted)]">{index + 1}</span>
              <span className="min-w-0 flex-1 wrap-anywhere">{task.name}</span>
              <span className="max-w-1/3 truncate text-xs text-[var(--color-text-muted)]">{task.detail}</span>
              <span className="inline-flex w-24 shrink-0 items-center gap-2 text-xs">
                <span className={`size-2 rounded-full ${dots[level(task) - 1]}`} />
                {t(`sort.level${grades[level(task) - 1]}`)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
