import { format, parseISO } from "date-fns";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import type { MessageKey } from "../../../shared/i18n";
import { logicalToday } from "../../../domain/date";
import { byDifficulty } from "../../../domain/difficulty";
import { useSettingsStore } from "../../../stores/settingsStore";
import { RankedList } from "./DifficultyList";
import {
  useTodoGroups,
  type TodoGroup,
  type TodoGroupKey,
  type TodoItem,
} from "../../../stores/selectors/todos";
import { useTodosStore } from "../../../stores/todosStore";
import { useUiStore } from "../../../stores/uiStore";
import { Chip } from "../../../ui/Chip";
import { ConfirmDeleteButton } from "../../../ui/ConfirmDeleteButton";
import { DateField } from "../../../ui/DateField";
import {
  MenuHeading,
  MenuSeparator,
  MenuSurface,
} from "../../../ui/MenuSurface";
import { useT } from "../../../ui/useT";
import { isPanelScroll } from "../../../ui/useViewportPanel";

const CARD =
  "rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]";

const GROUP_META: Record<TodoGroupKey, { labelKey: MessageKey; color: string }> =
  {
    overdue: { labelKey: "todos.group.overdue", color: "var(--color-missed)" },
    today: { labelKey: "todos.group.today", color: "var(--color-warning)" },
    thisWeek: {
      labelKey: "todos.group.week",
      color: "var(--color-border-strong)",
    },
    later: { labelKey: "todos.group.later", color: "var(--color-border-strong)" },
    done: { labelKey: "todos.group.done", color: "var(--color-voluntary)" },
  };

export default function Todos() {
  const t = useT();
  const data = useTodoGroups();
  const update = useTodosStore((state) => state.update);
  const remove = useTodosStore((state) => state.remove);
  const [doneOpen, setDoneOpen] = useState(false);
  const [ranking, setRanking] = useState(false);
  const settings = useSettingsStore((state) => state.settings);
  const { todoDifficultyOrder, todoDifficultyLevels } = settings;
  const [menu, setMenu] = useState<{
    todo: TodoItem["todo"];
    x: number;
    y: number;
  } | null>(null);
  const [dueDraft, setDueDraft] = useState("");

  const done = data.groups.find((group) => group.key === "done");
  const open = data.groups.filter((group) => group.key !== "done");
  const hasTodos = data.groups.some((group) => group.items.length > 0);
  const rankable = data.groups.flatMap((group) => group.items).filter(({ todo }) =>
    !todo.done || (todo.completedAt && logicalToday(new Date(todo.completedAt), settings) === data.today),
  );

  const openMenu = (item: TodoItem, event: ReactMouseEvent) => {
    event.preventDefault();
    setDueDraft(item.todo.dueDate ?? "");
    setMenu({
      todo: item.todo,
      x: event.clientX,
      y: event.clientY,
    });
  };

  const saveDueDate = (dueDate: string | null) => {
    if (!menu) {
      return;
    }
    void update(menu.todo.id, { dueDate });
    setMenu(null);
  };

  // 右键菜单只开一个：Esc / 点遮罩 / 滚动都关掉。
  useEffect(() => {
    if (!menu) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
      }
    };
    const onScroll = (event: Event) => {
      if (!isPanelScroll(event)) setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);

  return (
    <>
      <header className="flex items-baseline gap-3">
        <h1 className="m-0 text-lg font-semibold tracking-[.2px]">
          {t("todos.title")}
        </h1>
        <span className="text-sm text-[var(--color-text-muted)]">
          {t("todos.pending", { count: data.pendingCount })}
        </span>
        <button
          type="button"
          className="ml-auto h-8 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-xs font-medium hover:bg-[var(--state-hover)] disabled:opacity-50"
          disabled={!ranking && rankable.length === 0}
          onClick={() => setRanking(!ranking)}
        >
          {t(ranking ? "sort.backTodos" : "sort.rank")}
        </button>
      </header>

      <TodoForm />

      {ranking && rankable.length > 0 ? (
        <RankedList
          field="todoDifficultyOrder"
          ranked={byDifficulty(rankable, todoDifficultyOrder, (item) => item.todo, todoDifficultyLevels)
            .map(({ todo }) => ({
              id: todo.id,
              name: todo.title,
              detail: `${todo.done ? "✓ " : ""}${todo.dueDate ?? t("todos.noDue")}`,
            }))}
        />
      ) : !hasTodos ? (
        <section
          data-todos-empty
          aria-live="polite"
          className={`${CARD} flex min-h-0 flex-1 items-center justify-center`}
        >
          <p className="text-sm text-[var(--color-text-muted)]">
            {t("todos.empty")}
          </p>
        </section>
      ) : (
        <section
          data-todo-list
          className={`${CARD} flex min-h-0 flex-1 flex-col overflow-y-auto p-2`}
        >
          {open
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <TodoSection
                key={group.key}
                group={group}
                today={data.today}
                onContextMenu={openMenu}
              />
            ))}

          {done && done.items.length > 0 ? (
            <section
              data-todo-group="done"
              className="flex flex-col"
            >
              <button
                type="button"
                data-done-toggle
                aria-expanded={doneOpen}
                onClick={() => setDoneOpen((current) => !current)}
                className="flex h-[34px] w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-left text-xs font-semibold text-[var(--color-text-tertiary)] hover:bg-[var(--state-hover)]"
              >
                <span aria-hidden="true" className="w-2 shrink-0">
                  {doneOpen ? "▾" : "▸"}
                </span>
                <i
                  aria-hidden="true"
                  className="h-3 w-[3px] rounded-[2px]"
                  style={{ background: GROUP_META.done.color }}
                />
                {t(GROUP_META.done.labelKey)}
                <span className="ml-auto font-normal tabular-nums">
                  {done.items.length}
                </span>
              </button>
              {doneOpen
                ? done.items.map((item) => (
                    <TodoRow
                      key={item.todo.id}
                      item={item}
                      today={data.today}
                      onContextMenu={openMenu}
                    />
                  ))
                : null}
            </section>
          ) : null}
        </section>
      )}

      {menu ? (
        <>
          <button
            type="button"
            aria-label={t("todos.menu.close")}
            tabIndex={-1}
            onClick={() => setMenu(null)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <MenuSurface
            data-todo-menu
            label={t("todos.menu")}
            anchor={menu}
            className="w-[216px]"
          >
            <MenuHeading onClose={() => setMenu(null)}>
              {menu.todo.title}
            </MenuHeading>
            <label className="flex items-center gap-1.5 px-1 text-xs text-[var(--color-text-muted)]">
              {t("todos.menu.date")}
              <DateField
                data-menu-date
                portal
                autoFocus
                value={dueDraft || null}
                onChange={(next) => setDueDraft(next ?? "")}
                aria-label={t("todos.menu.date")}
                align="right"
                className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-1 py-0.5 text-xs text-[var(--color-text)]"
              />
            </label>
            <div className="mt-1.5 flex justify-end gap-1">
              <button
                type="button"
                data-menu-clear
                onClick={() => saveDueDate(null)}
                className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
              >
                {t("todos.menu.clear")}
              </button>
              <button
                type="button"
                data-menu-save
                onClick={() => saveDueDate(dueDraft || null)}
                className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)]"
              >
                {t("todos.menu.save")}
              </button>
            </div>
            <MenuSeparator />
            <ConfirmDeleteButton
              role="menuitem"
              data-menu-delete
              name={menu.todo.title}
              aria-label={t("todos.deleteAria", { title: menu.todo.title })}
              onConfirm={async (confirmation) => {
                await remove(menu.todo.id, confirmation);
                setMenu(null);
              }}
              className="mt-1 w-full rounded-[var(--radius-control)] px-2 py-1 text-left text-xs text-[var(--color-missed)] hover:bg-[var(--state-hover)]"
            >
              {t("todos.menu.delete")}
            </ConfirmDeleteButton>
          </MenuSurface>
        </>
      ) : null}
    </>
  );
}

/** 新增：标题必填，截止日期可空（空 = 「以后」）。 */
function TodoForm() {
  const t = useT();
  const create = useTodosStore((state) => state.create);
  const title = useUiStore((state) => state.todoDraft.title);
  const dueDate = useUiStore((state) => state.todoDraft.dueDate);
  const setTodoDraft = useUiStore((state) => state.setTodoDraft);
  const resetTodoDraft = useUiStore((state) => state.resetTodoDraft);
  const canSubmit = title.trim().length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    // 创建成功才清空草稿；失败时保留，避免用户重输。
    void create({ title: title.trim(), dueDate: dueDate || null })
      .then(() => resetTodoDraft())
      .catch((error: unknown) => {
        console.error("[todos] 新增待办失败", error);
      });
  };

  return (
    <form
      data-todo-form
      onSubmit={submit}
      className={`${CARD} flex flex-none items-center gap-2 px-3 py-2`}
    >
      <textarea
        data-todo-input
        rows={1}
        value={title}
        aria-label={t("todos.addPlaceholder")}
        placeholder={t("todos.addPlaceholder")}
        onChange={(event) => setTodoDraft({ title: event.target.value })}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        className="field-sizing-content min-h-[20px] max-h-24 min-w-0 flex-1 resize-none bg-transparent text-sm leading-5 text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus-visible:outline-none"
      />
      <DateField
        data-todo-due
        value={dueDate || null}
        onChange={(next) => setTodoDraft({ dueDate: next ?? "" })}
        aria-label={t("todos.dueLabel")}
        allowClear
        className="w-[132px] rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-0.5 text-xs text-[var(--color-text)]"
      />
      <button
        type="submit"
        data-todo-add
        disabled={!canSubmit}
        className="h-8 shrink-0 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
      >
        {t("todos.add")}
      </button>
    </form>
  );
}

function TodoSection({
  group,
  today,
  onContextMenu,
}: {
  group: TodoGroup;
  today: string;
  onContextMenu: (item: TodoItem, event: ReactMouseEvent) => void;
}) {
  const t = useT();
  const meta = GROUP_META[group.key];

  return (
    <section
      data-todo-group={group.key}
      className="flex flex-col border-b border-[var(--color-divider)] pb-1 last:border-b-0"
      aria-label={t(meta.labelKey)}
    >
      <div className="flex h-[34px] items-center gap-2 px-2 text-xs font-semibold text-[var(--color-text-tertiary)]">
        <i
          aria-hidden="true"
          className="h-3 w-[3px] rounded-[2px]"
          style={{ background: meta.color }}
        />
        {t(meta.labelKey)}
        <span className="ml-auto font-normal tabular-nums">
          {group.items.length}
        </span>
      </div>
      {group.items.map((item) => (
        <TodoRow
          key={item.todo.id}
          item={item}
          today={today}
          onContextMenu={onContextMenu}
        />
      ))}
    </section>
  );
}

function TodoRow({
  item,
  today,
  onContextMenu,
}: {
  item: TodoItem;
  today: string;
  onContextMenu: (item: TodoItem, event: ReactMouseEvent) => void;
}) {
  const t = useT();
  const setDone = useTodosStore((state) => state.setDone);
  const update = useTodosStore((state) => state.update);
  const remove = useTodosStore((state) => state.remove);
  const { todo, overdueDays } = item;
  const overdue = overdueDays > 0;
  const dueToday = todo.dueDate === today;
  const dueMeta = overdue
    ? t("todos.overdueDays", { days: overdueDays })
    : dueToday
      ? t("todos.dueToday")
      : item.daysLeft !== null
        ? t("deadline.inDays", { days: item.daysLeft })
        : null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(todo.title);
  const finished = useRef(false);

  const startEditing = () => {
    finished.current = false;
    setDraft(todo.title);
    setEditing(true);
  };

  const commit = () => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    setEditing(false);
    const next = draft.trim();
    if (!next || next === todo.title) {
      setDraft(todo.title);
      return;
    }
    void update(todo.id, { title: next });
  };

  return (
    <div
      data-todo={todo.id}
      data-overdue={overdue ? "" : undefined}
      data-done={todo.done ? "" : undefined}
      onContextMenu={(event) => onContextMenu(item, event)}
      className={`group relative flex min-h-[34px] items-center gap-3 rounded-[var(--radius-control)] px-2 py-1 hover:bg-[var(--state-hover)] ${
        overdue
          ? "pl-5 before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-[3px] before:rounded-[2px] before:bg-[var(--color-missed)]"
          : ""
      }`}
    >
      <button
        type="button"
        data-toggle-done
        aria-label={t(todo.done ? "todos.markUndone" : "todos.markDone", {
          title: todo.title,
        })}
        aria-pressed={todo.done}
        onClick={() => void setDone(todo.id, !todo.done)}
        className={`grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] text-[10px] leading-none ${
          todo.done
            ? "border-[var(--color-voluntary)] bg-[var(--color-voluntary)] text-white"
            : "border-[var(--color-border-strong)] text-transparent hover:border-[var(--color-voluntary)]"
        }`}
      >
        <span aria-hidden="true">✓</span>
      </button>

      {editing ? (
        <textarea
          autoFocus
          rows={1}
          data-todo-title-input
          value={draft}
          aria-label={t("todos.rename")}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              commit();
            }
            if (event.key === "Escape") {
              finished.current = true;
              setDraft(todo.title);
              setEditing(false);
            }
          }}
          onBlur={commit}
          className="field-sizing-content min-h-[24px] max-h-32 min-w-0 flex-1 resize-none rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-1.5 py-[2px] text-sm leading-5 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
        />
      ) : (
        <span
          className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${
            todo.done ? "text-[var(--color-text-muted)] line-through" : ""
          }`}
        >
          {todo.title}
        </span>
      )}

      <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-[var(--color-text-muted)]">
        {todo.dueDate ? (
          <Chip
            variant={overdue ? "danger" : "warning"}
            data-due={todo.dueDate}
            data-days-left={item.daysLeft ?? undefined}
          >
            <span>{format(parseISO(todo.dueDate), "MM/dd")}</span>
            {dueMeta ? (
              <>
                <span aria-hidden="true" className="opacity-50">
                  ·
                </span>
                <span>{dueMeta}</span>
              </>
            ) : null}
          </Chip>
        ) : (
          <Chip variant="neutral" data-no-due>
            {t("todos.noDue")}
          </Chip>
        )}
      </span>

      <button
        type="button"
        data-todo-rename
        aria-label={t("todos.rename")}
        onClick={startEditing}
        className="shrink-0 rounded-[var(--radius-control)] px-1 text-xs text-[var(--color-text-muted)] opacity-0 hover:bg-[var(--state-active)] focus:opacity-100 group-hover:opacity-100"
      >
        <span aria-hidden="true">✎</span>
      </button>
      <DateField
        variant="icon"
        data-todo-date
        value={todo.dueDate}
        onChange={(next) => void update(todo.id, { dueDate: next })}
        aria-label={t("todos.editDue", { title: todo.title })}
        allowClear
        className="shrink-0 opacity-0 focus-within:opacity-100 group-hover:opacity-100"
      />
      <ConfirmDeleteButton
        data-todo-delete
        name={todo.title}
        aria-label={t("todos.deleteAria", { title: todo.title })}
        onConfirm={(confirmation) => remove(todo.id, confirmation)}
        className="shrink-0 rounded-[var(--radius-control)] px-1 text-xs text-[var(--color-text-muted)] opacity-0 hover:bg-[var(--state-active)] hover:text-[var(--color-missed)] focus:opacity-100 group-hover:opacity-100"
      >
        <span aria-hidden="true">✕</span>
      </ConfirmDeleteButton>
    </div>
  );
}
