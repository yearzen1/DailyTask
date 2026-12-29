import { useEffect, useMemo, useRef, useState } from "react";
import { byDifficulty } from "../../../domain/difficulty";
import { resolveTaskTypeId, sortedTasksByType } from "../../../domain/taskTypes";
import type { Task, TaskType } from "../../../domain/types";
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
  const ranked = useMemo(() => byDifficulty(
    order === null ? sortedTasksByType(tasks, types) : tasks,
    order,
    (task) => task,
  ), [tasks, types, order]);
  const names = useMemo(() => new Map(types.map((type) =>
    [type.id, typeDisplayName(type, t)])), [types, t]);
  return <RankedList field="difficultyOrder" ranked={ranked.map((task) => ({
    id: task.id,
    name: task.name,
    detail: names.get(resolveTaskTypeId(task)),
  }))} />;
}

interface RankedItem {
  id: string;
  name: string;
  detail?: string;
}

export function RankedList({ ranked, field }: {
  ranked: RankedItem[];
  field: "difficultyOrder" | "todoDifficultyOrder";
}) {
  const t = useT();
  const update = useSettingsStore((state) => state.update);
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

  function move(from: number, to: number, handle: HTMLButtonElement) {
    if (from === to || to < 0 || to >= ranked.length) return;
    const ids = ranked.map((task) => task.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    setFailed(false);
    setNotice(t("sort.position", { name: ranked[from].name, index: to + 1 }));
    void update({ [field]: ids }).catch(() => {
      setNotice("");
      setFailed(true);
    });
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
      <p className="px-4 py-3 text-xs text-[var(--color-text-muted)]">{t("sort.hint")}</p>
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
                marker?.from === index ? "bg-[var(--state-active)]" : ""
              }`}
              style={target ? {
                boxShadow: `inset 0 ${marker.from > index ? 2 : -2}px var(--color-green-solid)`,
              } : undefined}
            >
              <button
                type="button"
                aria-label={t("sort.move", { name: task.name })}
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
                  move(index, index + step, event.currentTarget);
                }}
              >⠿</button>
              <span className="w-7 text-right text-xs tabular-nums text-[var(--color-text-muted)]">{index + 1}</span>
              <span className="min-w-0 flex-1 wrap-anywhere">{task.name}</span>
              <span className="max-w-1/3 truncate text-xs text-[var(--color-text-muted)]">{task.detail}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
