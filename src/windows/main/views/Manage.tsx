import { clsx } from "clsx";
import { format, parseISO } from "date-fns";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { addDays, logicalToday } from "../../../domain/date";
import {
  MAX_CYCLE_DAYS,
  cycleDayIndex,
  cycleTasksOn,
  cycleVersionAt,
  previewCycleSchedule,
  validateCycleDays,
  type CycleItemDraft,
  type CyclePlanError,
} from "../../../domain/cycle";
import {
  normalizeEveryDays,
  validateInterval,
  type IntervalError,
} from "../../../domain/intervals";
import { validatePlan, type PlanError, type PlanSpec } from "../../../domain/plan";
import { createPlan } from "../../../app/plan";
import {
  assignTasksToTypeWithCycle,
  createCycleType,
  deleteTaskWithCycleCleanup,
  updateCyclePlan,
} from "../../../app/cycle";
import {
  MANAGE_COLUMNS,
  resetColumnWidth,
  sanitizeManageColumnWidths,
  type ManageColumnKey,
} from "../../../domain/manageColumns";
import { isRetired } from "../../../domain/grid";
import { namePeriodsOf } from "../../../domain/names";
import {
  descendantTypeIds,
  flattenTypeTree,
  isTypeDescendant,
  resolveTaskTypeId,
  resolveTaskTypes,
  sortedTasksByType,
} from "../../../domain/taskTypes";
import type { MessageKey } from "../../../shared/i18n";
import type {
  Task,
  TaskType,
  TaskTypeColor,
} from "../../../domain/types";
import {
  planTypeMove,
  typeDropZone,
  type TypeDropPosition,
} from "../../../domain/typeDrop";
import {
  buildManageGroups,
  splitManageRows,
  useManageRows,
  type ManageGroup,
  type ManageRow,
  type ManageStatus,
} from "../../../stores/selectors/manage";
import { useDayNow } from "../../../stores/dayStore";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useTaskTypesStore } from "../../../stores/taskTypesStore";
import { useTasksStore } from "../../../stores/tasksStore";
import { Chip, type ChipVariant } from "../../../ui/Chip";
import { ConfirmDeleteButton } from "../../../ui/ConfirmDeleteButton";
import { DateField } from "../../../ui/DateField";
import {
  MenuHeading,
  MenuItem,
  MenuSeparator,
  MenuSurface,
} from "../../../ui/MenuSurface";
import {
  nextTypeColor,
  TYPE_COLORS,
  typeColorVar,
  typeColorVarForKey,
  typeDisplayName,
} from "../../../ui/taskType";
import { useT } from "../../../ui/useT";
import { TaskTypePicker } from "./TaskTypePicker";
import { DifficultyList } from "./DifficultyList";
import { useColumnResize } from "./useColumnResize";

const CARD =
  "rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]";

/** 按住这么久才进入抓取状态；短按只折叠，不拖动。 */
const DRAG_HOLD_MS = 300;
/** 移动超过这个距离才算拖动，避免手抖把单击变成拖动。 */
const DRAG_THRESHOLD_PX = 4;

const STATUS_META: Record<
  ManageStatus,
  { labelKey: MessageKey; variant: ChipVariant }
> = {
  active: { labelKey: "manage.status.active", variant: "success" },
  scheduled: { labelKey: "manage.status.scheduled", variant: "warning" },
  endingToday: { labelKey: "manage.status.endingToday", variant: "warning" },
  endingLater: { labelKey: "manage.status.endingLater", variant: "warning" },
  disabled: { labelKey: "manage.status.disabled", variant: "neutral" },
};

const COLUMN_LABEL_KEY: Record<ManageColumnKey, MessageKey> = {
  task: "manage.col.task",
  start: "manage.col.start",
  end: "manage.col.end",
  status: "manage.col.status",
  actions: "manage.col.actions",
};

const ERROR_KEYS: Record<string, MessageKey> = {
  "empty-name": "types.error.emptyName",
  "duplicate-name": "types.error.duplicateName",
  cycle: "types.error.cycle",
  "parent-is-cycle": "types.error.parentIsCycle",
  "invalid-cycle": "types.error.invalidCycle",
  "has-tasks": "types.error.hasTasks",
  "has-children": "types.error.hasChildren",
  "last-type": "types.error.lastType",
  "not-found": "types.error.notFound",
};

const CYCLE_ERROR_KEYS: Record<CyclePlanError, MessageKey> = {
  "empty-cycle": "manage.error.cycleEmpty",
  "too-many-days": "manage.error.cycleTooManyDays",
  "too-many-tasks": "manage.error.cycleTooManyTasks",
  "empty-name": "manage.error.cycleEmptyName",
  "duplicate-name": "manage.error.cycleDuplicateName",
  "duplicate-task-day": "manage.error.cycleDuplicateTaskDay",
};

type TypeDialogState =
  | { mode: "create"; parentId: string | null }
  | { mode: "edit"; type: TaskType }
  | null;

interface GroupMenu {
  typeId: string;
  trigger: HTMLButtonElement;
}

export default function Manage() {
  const t = useT();
  const { today, rows } = useManageRows();
  const types = useTaskTypesStore((state) => state.types);
  const moveType = useTaskTypesStore((state) => state.move);
  const tasks = useTasksStore((state) => state.tasks);
  const tree = useMemo(() => resolveTaskTypes(types), [types]);
  const flat = useMemo(() => flattenTypeTree(tree), [tree]);

  const { visible, disabled } = splitManageRows(rows);
  const groups = buildManageGroups(visible, tree);

  const [creating, setCreating] = useState<"single" | "cycle" | null>(null);
  const [editingCycle, setEditingCycle] = useState<TaskType | null>(null);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const typeMenuRef = useRef<HTMLDivElement | null>(null);
  const [typeDialog, setTypeDialog] = useState<TypeDialogState>(null);
  const [assignTarget, setAssignTarget] = useState<TaskType | null>(null);
  const [moveOutTarget, setMoveOutTarget] = useState<TaskType | null>(null);
  const [menu, setMenu] = useState<GroupMenu | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    position: TypeDropPosition;
  } | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [disabledOpen, setDisabledOpen] = useState(false);
  const [ranking, setRanking] = useState(false);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const holdTimer = useRef<number | null>(null);
  const pressRef = useRef<{
    typeId: string;
    pointerId: number;
    startX: number;
    startY: number;
    armed: boolean;
    moved: boolean;
  } | null>(null);
  const dropRef = useRef<{
    id: string;
    position: TypeDropPosition;
  } | null>(null);
  const suppressClick = useRef(false);

  const storedWidths = useSettingsStore(
    (state) => state.settings.manageColumnWidths,
  );
  const saveSettings = useSettingsStore((state) => state.update);
  const [widths, setWidths] = useState(() =>
    sanitizeManageColumnWidths(storedWidths),
  );

  // 落库后（或其它窗口改了设置）以 settings 为准。
  useEffect(() => {
    setWidths(sanitizeManageColumnWidths(storedWidths));
  }, [storedWidths]);

  useEffect(() => {
    if (!typeMenuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!typeMenuRef.current?.contains(event.target as Node)) {
        setTypeMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setTypeMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [typeMenuOpen]);

  useEffect(() => {
    if (menu === null) {
      return;
    }
    const close = (event: PointerEvent) => {
      if (
        (event.target as HTMLElement).closest("[data-group-menu-panel]") ||
        (event.target as HTMLElement).closest("[data-group-menu]")
      ) {
        return;
      }
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const persistWidths = (next: number[]) => {
    void saveSettings({ manageColumnWidths: next }).catch((error: unknown) => {
      console.error("[manage] 保存列宽失败", error);
    });
  };

  const resize = useColumnResize({
    widths,
    onChange: setWidths,
    onCommit: persistWidths,
  });

  const resetWidth = (index: number) => {
    const next = resetColumnWidth(widths, index);
    setWidths(next);
    persistWidths(next);
  };

  const defaultTypeId =
    flat.find((node) => !node.type.cycle)?.type.id ?? "";

  const toggleCollapse = (typeId: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(typeId)) {
        next.delete(typeId);
      } else {
        next.add(typeId);
      }
      return next;
    });
  };

  const dropOn = (
    sourceId: string,
    target: TaskType,
    position: TypeDropPosition,
  ) => {
    const plan = planTypeMove(tree, sourceId, target.id, position);
    if (!plan) {
      return;
    }
    void moveType(sourceId, plan.parentId, plan.index);
    if (position === "inside") {
      setCollapsed((current) => {
        if (!current.has(target.id)) {
          return current;
        }
        const next = new Set(current);
        next.delete(target.id);
        return next;
      });
    }
  };

  const clearHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  useEffect(
    () => () => {
      if (holdTimer.current !== null) {
        window.clearTimeout(holdTimer.current);
      }
    },
    [],
  );

  const updateDrop = (
    next: { id: string; position: TypeDropPosition } | null,
  ) => {
    dropRef.current = next;
    setDropTarget(next);
  };

  const suppressNextClick = () => {
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  };

  const groupHeaderAt = (y: number): HTMLElement | null => {
    const table = tableRef.current;
    if (!table) {
      return null;
    }
    for (const node of table.querySelectorAll<HTMLElement>(
      "[data-manage-group-header]",
    )) {
      const rect = node.getBoundingClientRect();
      if (y >= rect.top && y <= rect.bottom) {
        return node;
      }
    }
    return null;
  };

  const beginGroupPress = (
    event: ReactPointerEvent<HTMLTableRowElement>,
    typeId: string,
  ) => {
    if (event.button > 0) {
      return;
    }
    if ((event.target as HTMLElement).closest("button")) {
      return;
    }
    clearHold();
    suppressClick.current = false;
    pressRef.current = {
      typeId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      armed: false,
      moved: false,
    };
    setArmedId(null);
    updateDrop(null);
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      const press = pressRef.current;
      if (!press || press.typeId !== typeId) {
        return;
      }
      press.armed = true;
      setArmedId(typeId);
    }, DRAG_HOLD_MS);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveGroupPress = (
    event: ReactPointerEvent<HTMLTableRowElement>,
  ) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - press.startX;
    const dy = event.clientY - press.startY;
    if (!press.armed) {
      // 长按尚未成立就移动：视为误触，不再折叠，也不拖动。
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        press.moved = true;
        suppressNextClick();
        clearHold();
        setArmedId(null);
      }
      return;
    }
    if (!press.moved) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) {
        return;
      }
      press.moved = true;
      suppressNextClick();
      setDraggingId(press.typeId);
    }

    const target = groupHeaderAt(event.clientY);
    const targetId = target?.getAttribute("data-manage-group-header") ?? null;
    if (!target || targetId === null || targetId === press.typeId) {
      updateDrop(null);
      return;
    }
    const rect = target.getBoundingClientRect();
    const raw = typeDropZone(event.clientY, rect.top, rect.height);
    const valid = planTypeMove(tree, press.typeId, targetId, raw) !== null;
    updateDrop({ id: targetId, position: valid ? raw : "invalid" });
  };

  const endGroupPress = (
    event: ReactPointerEvent<HTMLTableRowElement>,
  ) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) {
      return;
    }
    pressRef.current = null;
    clearHold();
    setArmedId(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (press.armed && press.moved) {
      suppressNextClick();
      const drop = dropRef.current;
      const target = drop
        ? (flat.find((node) => node.type.id === drop.id)?.type ?? null)
        : null;
      if (drop && target) {
        dropOn(press.typeId, target, drop.position);
      }
    }
    updateDrop(null);
    setDraggingId(null);
  };

  const cancelGroupPress = () => {
    pressRef.current = null;
    clearHold();
    setArmedId(null);
    setDraggingId(null);
    updateDrop(null);
  };

  useEffect(() => {
    if (draggingId === null) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      pressRef.current = null;
      if (holdTimer.current !== null) {
        window.clearTimeout(holdTimer.current);
        holdTimer.current = null;
      }
      setArmedId(null);
      setDraggingId(null);
      dropRef.current = null;
      setDropTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draggingId]);

  const openMenu = (
    event: ReactMouseEvent<HTMLButtonElement>,
    type: TaskType,
  ) => {
    event.stopPropagation();
    setMenu({ typeId: type.id, trigger: event.currentTarget });
  };

  const menuType = menu
    ? (flat.find((node) => node.type.id === menu.typeId)?.type ?? null)
    : null;

  const visibleGroups = groups.filter(
    (group) =>
      !group.path
        .slice(0, -1)
        .some((ancestor) => collapsed.has(ancestor.id)),
  );

  const directTasksOf = (typeId: string) =>
    tasks.filter((task) => resolveTaskTypeId(task) === typeId);

  return (
    <>
      <header className="flex items-baseline gap-3">
        <h1 className="m-0 text-lg font-semibold tracking-[.2px]">
          {t("manage.title")}
        </h1>
        <span className="text-sm text-[var(--color-text-muted)]">
          {t("manage.count", { count: rows.length })}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRanking(!ranking)}
            className="h-8 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-xs font-medium hover:bg-[var(--state-hover)]"
          >
            {t(ranking ? "sort.back" : "sort.rank")}
          </button>
          <button
            type="button"
            data-manage-new
            onClick={() => setCreating("single")}
            className="inline-flex h-8 items-center rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] hover:brightness-95 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          >
            ＋ {t("manage.new")}
          </button>
          <div ref={typeMenuRef} className="relative">
            <button
              type="button"
              data-manage-new-type
              aria-haspopup="menu"
              aria-expanded={typeMenuOpen}
              onClick={() => setTypeMenuOpen((open) => !open)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
            >
              ＋ {t("manage.newType")}
              <span aria-hidden="true" className="text-xs">
                ▾
              </span>
            </button>
            {typeMenuOpen ? (
              <MenuSurface
                data-manage-type-menu
                label={t("manage.newType")}
                anchor={typeMenuRef}
                gap={6}
                className="w-40"
              >
                <MenuItem
                  data-manage-new-type-option
                  onClick={() => {
                    setTypeMenuOpen(false);
                    setTypeDialog({ mode: "create", parentId: null });
                  }}
                >
                  {t("manage.newType.plain")}
                </MenuItem>
                <MenuItem
                  data-manage-new-cycle
                  onClick={() => {
                    setTypeMenuOpen(false);
                    setCreating("cycle");
                  }}
                >
                  {t("manage.newCycle")}
                </MenuItem>
              </MenuSurface>
            ) : null}
          </div>
        </div>
      </header>

      {ranking ? (
        <DifficultyList tasks={visible.map((row) => row.task)} types={tree} />
      ) : (
      <section className={`${CARD} min-h-0 flex-1 overflow-auto`}>
        <table
          ref={tableRef}
          data-manage-table
          className={clsx(
            "w-full table-fixed border-collapse text-sm",
            resize.resizing !== null && "cursor-col-resize select-none",
          )}
        >
          <colgroup>
            {MANAGE_COLUMNS.map((column, index) => (
              <col key={column} style={{ width: `${widths[index]}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr className="sticky top-0 z-10 select-none bg-[var(--color-surface)] text-left text-xs text-[var(--color-text-muted)]">
              {MANAGE_COLUMNS.map((column, index) => (
                <Th
                  key={column}
                  column={column}
                  resizable={index < MANAGE_COLUMNS.length - 1}
                  resizing={resize.resizing === index}
                  onReset={() => resetWidth(index)}
                  onResizeStart={(event) => resize.begin(index, event)}
                  onResizeMove={resize.move}
                  onResizeEnd={resize.end}
                >
                  {t(COLUMN_LABEL_KEY[column])}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleGroups.map((group) => (
              <Fragment key={group.type.id}>
                <TypeGroupHeaderRow
                  group={group}
                  open={!collapsed.has(group.type.id)}
                  armed={armedId === group.type.id}
                  dragging={draggingId === group.type.id}
                  drop={
                    dropTarget?.id === group.type.id
                      ? dropTarget.position
                      : null
                  }
                  onToggle={() => toggleCollapse(group.type.id)}
                  onRowClick={() => {
                    if (suppressClick.current) {
                      suppressClick.current = false;
                      return;
                    }
                    toggleCollapse(group.type.id);
                  }}
                  onOpenMenu={(event) => openMenu(event, group.type)}
                  onPointerDown={(event) =>
                    beginGroupPress(event, group.type.id)
                  }
                  onPointerMove={moveGroupPress}
                  onPointerUp={endGroupPress}
                  onPointerCancel={cancelGroupPress}
                  onLostPointerCapture={cancelGroupPress}
                  today={today}
                  tasks={tasks}
                  onEditCycle={
                    group.type.cycle
                      ? () => setEditingCycle(group.type)
                      : undefined
                  }
                />

                {!collapsed.has(group.type.id) ? (
                  group.rows.length > 0 ? (
                    <SortableTaskRows group={group} allRows={rows} today={today} />
                  ) : group.hasChildren ? null : (
                    <EmptyGroupRow group={group} />
                  )
                ) : null}
              </Fragment>
            ))}

            {disabled.length > 0 ? (
              <tr data-manage-group="disabled">
                <th
                  scope="rowgroup"
                  colSpan={MANAGE_COLUMNS.length}
                  className={`p-0 bg-[var(--color-surface-2)] ${
                    disabledOpen ? "border-b border-[var(--color-border)]" : ""
                  }`}
                >
                  <button
                    type="button"
                    data-disabled-toggle
                    aria-expanded={disabledOpen}
                    aria-label={t(
                      disabledOpen
                        ? "manage.group.collapse"
                        : "manage.group.expand",
                    )}
                    onClick={() => setDisabledOpen((open) => !open)}
                    className="flex h-[34px] w-full items-center gap-2 px-3 text-left text-xs font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
                  >
                    <span
                      aria-hidden="true"
                      className="w-2.5 shrink-0 text-[9px] text-[var(--color-text-tertiary)]"
                    >
                      {disabledOpen ? "▾" : "▸"}
                    </span>
                    <span>{t("manage.status.disabled")}</span>
                    <span
                      data-group-count
                      className="inline-flex h-4 items-center rounded-[var(--radius-pill)] bg-[var(--state-active)] px-1.5 text-xs font-semibold tabular-nums text-[var(--color-text-muted)]"
                    >
                      {disabled.length}
                    </span>
                  </button>
                </th>
              </tr>
            ) : null}

            {disabledOpen
              ? disabled.map((row) => (
                  <ManageTableRow
                    key={row.task.id}
                    row={row}
                    today={today}
                  />
                ))
              : null}
          </tbody>
        </table>
      </section>
      )}

      {menu && menuType ? (
        <MenuSurface
          data-group-menu-panel
          anchor={menu.trigger}
          label={t("manage.group.menu")}
          className="w-[190px]"
        >
          <MenuHeading>{typeDisplayName(menuType, t)}</MenuHeading>
          <MenuItem
            data-group-action="edit"
            onClick={() => {
              setTypeDialog({ mode: "edit", type: menuType });
              setMenu(null);
            }}
          >
            {t("manage.edit")}
          </MenuItem>
          {menuType.cycle ? (
            <MenuItem
              data-group-action="edit-cycle"
              onClick={() => {
                setEditingCycle(menuType);
                setMenu(null);
              }}
            >
              {t("manage.cycle.editMenu")}
            </MenuItem>
          ) : (
            <MenuItem
              data-group-action="add-child"
              onClick={() => {
                setTypeDialog({ mode: "create", parentId: menuType.id });
                setMenu(null);
              }}
            >
              {t("manage.group.addChild")}
            </MenuItem>
          )}
          <MenuSeparator />
          {!menuType.cycle ? (
            <MenuItem
              data-group-action="add-tasks"
              onClick={() => {
                setAssignTarget(menuType);
                setMenu(null);
              }}
            >
              {t("manage.group.addTasks")}
            </MenuItem>
          ) : null}
          <MenuItem
            data-group-action="move-out"
            disabled={directTasksOf(menuType.id).length === 0}
            onClick={() => {
              setMoveOutTarget(menuType);
              setMenu(null);
            }}
          >
            {t("manage.group.moveOutTasks")}
          </MenuItem>
          <MenuSeparator />
          <ConfirmDeleteButton
            data-group-action="delete"
            name={typeDisplayName(menuType, t)}
            description={t("types.deleteHint")}
            errorMessage={t("types.deleteFailed")}
            onConfirm={async (confirmation) => {
              await useTaskTypesStore
                .getState()
                .remove(menuType.id, confirmation);
              setMenu(null);
            }}
            className="flex h-7 w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-left text-xs text-[var(--color-missed)] hover:bg-[var(--state-hover)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          >
            {t("manage.delete")}
          </ConfirmDeleteButton>
        </MenuSurface>
      ) : null}

      {creating === "single" ? (
        <CreatePlanDialog
          today={today}
          defaultTypeId={defaultTypeId}
          onClose={() => setCreating(null)}
        />
      ) : null}

      {creating === "cycle" ? (
        <CycleEditorDialog
          mode="create"
          today={today}
          types={tree}
          tasks={tasks}
          onClose={() => setCreating(null)}
        />
      ) : null}

      {editingCycle ? (
        <CycleEditorDialog
          mode="edit"
          type={editingCycle}
          today={today}
          types={tree}
          tasks={tasks}
          onClose={() => setEditingCycle(null)}
        />
      ) : null}

      {typeDialog ? (
        <TypeDialog
          mode={typeDialog.mode}
          type={typeDialog.mode === "edit" ? typeDialog.type : null}
          parentId={typeDialog.mode === "create" ? typeDialog.parentId : null}
          types={tree}
          onClose={() => setTypeDialog(null)}
        />
      ) : null}

      {assignTarget !== null ? (
        <AssignTasksDialog
          target={assignTarget}
          types={tree}
          tasks={tasks}
          onClose={() => setAssignTarget(null)}
        />
      ) : null}

      {moveOutTarget !== null ? (
        <MoveTasksDialog
          source={moveOutTarget}
          directTasks={directTasksOf(moveOutTarget.id)}
          types={tree}
          onClose={() => setMoveOutTarget(null)}
        />
      ) : null}
    </>
  );
}

function TypeGroupHeaderRow({
  group,
  open,
  armed,
  dragging,
  drop,
  onToggle,
  onRowClick,
  onOpenMenu,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  today,
  tasks,
  onEditCycle,
}: {
  group: ManageGroup;
  open: boolean;
  armed: boolean;
  dragging: boolean;
  drop: TypeDropPosition | null;
  onToggle: () => void;
  onRowClick: () => void;
  onOpenMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLTableRowElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLTableRowElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLTableRowElement>) => void;
  onPointerCancel: () => void;
  onLostPointerCapture: () => void;
  today: string;
  tasks: readonly Task[];
  onEditCycle?: () => void;
}) {
  const t = useT();
  const name = typeDisplayName(group.type, t);
  const cycle = group.type.cycle ?? null;
  const cycleSummary = (() => {
    if (!cycle) {
      return null;
    }
    const version = cycleVersionAt(cycle, today);
    if (!version) {
      return t("manage.cycle.headerStarts", {
        date: format(parseISO(cycle.anchor), "MM/dd"),
      });
    }
    const day = cycleDayIndex(cycle, today) + 1;
    const names = cycleTasksOn(cycle, today)
      .map((taskId) => tasks.find((task) => task.id === taskId)?.name)
      .filter((value): value is string => Boolean(value));
    return t("manage.cycle.headerToday", {
      day,
      days: version.days.length,
      tasks:
        names.length > 0 ? names.join(" + ") : t("manage.cycle.rest"),
    });
  })();
  const dropStyle =
    drop === "before"
      ? "inset 0 2px 0 var(--color-voluntary)"
      : drop === "after"
        ? "inset 0 -2px 0 var(--color-voluntary)"
        : drop === "inside"
          ? "inset 0 0 0 1px var(--color-voluntary)"
          : drop === "invalid"
            ? "inset 0 0 0 1px var(--color-missed)"
            : undefined;

  return (
    <tr
      data-manage-group-header={group.type.id}
      data-depth={group.depth}
      data-armed={armed ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-drop-position={drop ?? undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) {
          return;
        }
        onRowClick();
      }}
      className={clsx(
        "group/type select-none border-b border-[var(--color-border)] bg-[var(--color-surface-2)]",
        group.type.cycle &&
          "bg-[color-mix(in_srgb,var(--color-voluntary)_4%,var(--color-surface-2))]",
        dragging && "opacity-60",
      )}
    >
      <th
        scope="rowgroup"
        colSpan={MANAGE_COLUMNS.length}
        className="p-0"
        style={{ boxShadow: dropStyle }}
      >
        <div
          data-group-label
          className={clsx(
            "relative flex h-[34px] select-none items-center gap-2 px-3 text-xs font-semibold text-[var(--color-text-secondary)]",
            drop === "invalid"
              ? "cursor-no-drop"
              : dragging
                ? "cursor-grabbing"
                : armed
                  ? "cursor-grab"
                  : "cursor-pointer",
            drop === "inside" &&
              "bg-[color-mix(in_srgb,var(--color-voluntary)_8%,var(--color-surface-2))]",
          )}
          style={{ paddingLeft: 12 + group.depth * 16 }}
        >
          {Array.from({ length: group.depth }, (_, index) => (
            <span
              key={index}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 h-full w-px bg-[var(--color-border)]"
              style={{ left: 14 + index * 16 }}
            />
          ))}
          <span
            aria-hidden="true"
            title={t("manage.group.dragHint")}
            className={clsx(
              "shrink-0 cursor-grab text-[9px] leading-none text-[var(--color-border-strong)] transition-opacity",
              armed || dragging
                ? "opacity-100"
                : "opacity-0 group-hover/type:opacity-100",
            )}
          >
            ⋮⋮
          </span>
          <button
            type="button"
            aria-label={t(
              open ? "common.collapseSection" : "common.expandSection",
              { section: name },
            )}
            aria-expanded={open}
            data-group-collapse={group.type.id}
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
            className="grid size-6 shrink-0 place-items-center rounded-[4px] text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-active)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          >
            {open ? "▾" : "▸"}
          </button>
          <i
            aria-hidden="true"
            className="size-[7px] shrink-0 rounded-full"
            style={{ background: typeColorVar(group.type) }}
          />
          <span className="min-w-0 truncate">{name}</span>
          <span
            data-group-count
            className="inline-flex h-4 shrink-0 items-center rounded-[var(--radius-pill)] bg-[var(--state-active)] px-1.5 text-xs font-semibold tabular-nums text-[var(--color-text-muted)]"
          >
            {group.count}
          </span>
          {cycle && cycleSummary ? (
            <button
              type="button"
              data-cycle-badge={group.type.id}
              onClick={(event) => {
                event.stopPropagation();
                onEditCycle?.();
              }}
              title={t("manage.cycle.badgeHint")}
              className="inline-flex min-w-0 max-w-[min(380px,42vw)] shrink-0 items-center truncate rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs font-normal text-[var(--color-text-tertiary)] hover:bg-[var(--state-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
            >
              <span className="truncate">{cycleSummary}</span>
            </button>
          ) : null}
          {drop === "inside" ? (
            <span className="shrink-0 rounded-[var(--radius-pill)] bg-[var(--color-green-solid)] px-2 py-0.5 text-xs font-semibold text-[var(--color-on-green)]">
              {t("types.dropInside")}
            </span>
          ) : null}
          {drop === "invalid" ? (
            <span className="shrink-0 text-xs text-[var(--color-missed)]">
              {t("types.dropInvalid")}
            </span>
          ) : null}
          <button
            type="button"
            data-group-menu={group.type.id}
            aria-label={t("manage.group.menu")}
            onClick={onOpenMenu}
            className="ml-auto grid size-5 shrink-0 place-items-center rounded-[4px] text-xs text-[var(--color-text-muted)] opacity-0 hover:bg-[var(--state-active)] hover:text-[var(--color-text)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)] group-hover/type:opacity-100"
          >
            ⋯
          </button>
        </div>
      </th>
    </tr>
  );
}

function EmptyGroupRow({ group }: { group: ManageGroup }) {
  const t = useT();

  return (
    <tr
      data-group-empty={group.type.id}
      className="border-b border-[var(--color-border)] last:border-b-0"
    >
      <td
        colSpan={MANAGE_COLUMNS.length}
        className="py-1 text-xs text-[var(--color-text-muted)]"
        style={{ paddingLeft: 12 + group.depth * 16 + 28 }}
      >
        {t("manage.group.empty")}
      </td>
    </tr>
  );
}

function CreatePlanDialog({
  today,
  defaultTypeId,
  onClose,
}: {
  today: string;
  defaultTypeId: string;
  onClose: () => void;
}) {
  const t = useT();
  const types = useTaskTypesStore((state) => state.types);
  const flat = useMemo(
    () => flattenTypeTree(resolveTaskTypes(types)).filter((node) => !node.type.cycle),
    [types],
  );
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState(() => {
    const fallback = flat[0]?.type.id ?? "";
    return defaultTypeId !== "" &&
      flat.some((node) => node.type.id === defaultTypeId)
      ? defaultTypeId
      : fallback;
  });
  const [anchor, setAnchor] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [everyDays, setEveryDays] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  const spec: PlanSpec = {
    kind: "single",
    typeId,
    anchor,
    name,
    everyDays: normalizeEveryDays(Number(everyDays)),
    end: endDate || null,
  };

  const planError = validatePlan(spec);
  // 空名字只禁用提交，不立刻飘红；用户只开弹窗时不该看到错误。
  const visibleError =
    planError === "empty-name" && name.trim() === "" ? null : planError;
  const canSubmit = planError === null && !submitting;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setFailed(false);
    void createPlan(spec)
      .then(onClose)
      .catch(() => {
        setFailed(true);
        setSubmitting(false);
      });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("manage.newTitle")}
        data-new-task
        data-plan-kind="single"
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[360px] flex-col gap-3 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">{t("manage.newTitle")}</h2>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.field.name")}
          <input
            autoFocus
            data-new-name
            value={name}
            placeholder={t("manage.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.field.category")}
          <TaskTypePicker
            value={typeId}
            onChange={setTypeId}
            types={types}
            dataAttribute="new"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.field.start")}
          <DateField
            data-new-start
            value={anchor || null}
            onChange={(next) => setAnchor(next ?? "")}
            aria-label={t("manage.field.start")}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.field.end")}
          <DateField
            data-new-end
            value={endDate || null}
            min={anchor || undefined}
            allowClear
            onChange={(next) => setEndDate(next ?? "")}
            aria-label={t("manage.field.end")}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
          />
          <span className="leading-tight">{t("manage.deadlineHint")}</span>
        </label>

        {visibleError ? (
          <p
            data-new-error
            className="m-0 text-xs text-[var(--color-missed)]"
          >
            {t(PLAN_ERROR_KEY[visibleError])}
          </p>
        ) : null}
        {failed ? (
          <p
            data-new-failed
            className="m-0 text-xs text-[var(--color-missed)]"
          >
            {t("manage.error.createFailed")}
          </p>
        ) : null}

        <EveryDaysField
          value={everyDays}
          onChange={setEveryDays}
          dataAttribute="new"
        />

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-new-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-new-submit
            disabled={!canSubmit}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t("manage.submit")}
          </button>
        </div>
      </form>
    </div>
  );
}

interface CycleDraftItem {
  key: string;
  taskId: string | null;
  name: string;
}

type CycleDraftDay = CycleDraftItem[];

let cycleDraftSeq = 0;
function nextDraftKey(): string {
  cycleDraftSeq += 1;
  return `cycle-draft-${cycleDraftSeq}`;
}

function initialCycleDays(
  type: TaskType | null,
  tasks: readonly Task[],
): CycleDraftDay[] {
  if (!type?.cycle) {
    return [[]];
  }
  const latest = type.cycle.versions[type.cycle.versions.length - 1];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return latest.days.map((day) =>
    day.flatMap((taskId) => {
      const task = byId.get(taskId);
      return task
        ? [{ key: nextDraftKey(), taskId, name: task.name }]
        : [];
    }),
  );
}

function CycleEditorDialog({
  mode,
  type,
  today,
  types,
  tasks,
  onClose,
}: {
  mode: "create" | "edit";
  type?: TaskType;
  today: string;
  types: readonly TaskType[];
  tasks: readonly Task[];
  onClose: () => void;
}) {
  const t = useT();
  const flat = useMemo(
    () => flattenTypeTree(resolveTaskTypes(types)).filter((node) => !node.type.cycle),
    [types],
  );
  const [name, setName] = useState(type?.name ?? "");
  const [parent, setParent] = useState(
    mode === "create" ? "" : (type?.parentId ?? ""),
  );
  const [anchor, setAnchor] = useState(today);
  const [days, setDays] = useState<CycleDraftDay[]>(() =>
    mode === "edit" ? initialCycleDays(type ?? null, tasks) : [[]],
  );
  const [newInputs, setNewInputs] = useState<Record<number, string>>({});
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [selectedExisting, setSelectedExisting] = useState<
    Record<number, string[]>
  >({});
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const taskById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks],
  );
  const typeById = useMemo(
    () => new Map(types.map((item) => [item.id, item])),
    [types],
  );
  const availableTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (isRetired(task, today)) {
          return false;
        }
        const typeId = resolveTaskTypeId(task);
        const ownType = typeById.get(typeId);
        if (!ownType) {
          return false;
        }
        if (mode === "edit" && type && typeId === type.id) {
          return true;
        }
        return !ownType.cycle;
      }),
    [tasks, typeById, mode, type, today],
  );

  const tomorrow = addDays(today, 1);
  const effective =
    mode === "edit" && type?.cycle
      ? tomorrow < type.cycle.anchor
        ? type.cycle.anchor
        : tomorrow
      : anchor;
  const phaseAnchor =
    mode === "edit" && type?.cycle ? type.cycle.anchor : anchor;

  const draftItems: CycleItemDraft[][] = days.map((day) =>
    day.map((item) => ({ taskId: item.taskId, name: item.name })),
  );
  const tasksMap = useMemo(
    () => new Map(tasks.map((task) => [task.id, { name: task.name }])),
    [tasks],
  );
  const cycleError = validateCycleDays(draftItems, tasksMap);
  const canSubmit =
    (mode === "edit" || name.trim().length > 0) &&
    anchor.length > 0 &&
    cycleError === null &&
    !submitting;

  const previewIds = days.map((day) =>
    day.map((item) => item.taskId ?? item.key),
  );
  const previewLabels = new Map<string, string>();
  for (const day of days) {
    for (const item of day) {
      const id = item.taskId ?? item.key;
      previewLabels.set(
        id,
        item.taskId ? (taskById.get(item.taskId)?.name ?? item.name) : item.name,
      );
    }
  }
  const preview = previewCycleSchedule(
    phaseAnchor,
    previewIds,
    effective,
    7,
  );

  const touch = () => setTouched(true);

  const addNewAction = (dayIndex: number) => {
    const value = (newInputs[dayIndex] ?? "").trim();
    if (value === "") {
      return;
    }
    setDays((current) =>
      current.map((day, index) =>
        index === dayIndex
          ? [...day, { key: nextDraftKey(), taskId: null, name: value }]
          : day,
      ),
    );
    setNewInputs((current) => ({ ...current, [dayIndex]: "" }));
    touch();
  };

  const toggleExisting = (dayIndex: number, taskId: string) => {
    setSelectedExisting((current) => {
      const list = current[dayIndex] ?? [];
      return {
        ...current,
        [dayIndex]: list.includes(taskId)
          ? list.filter((id) => id !== taskId)
          : [...list, taskId],
      };
    });
  };

  const addSelectedExisting = (dayIndex: number) => {
    const ids = selectedExisting[dayIndex] ?? [];
    const items = ids
      .map((taskId) => taskById.get(taskId))
      .filter((task): task is Task => task !== undefined)
      .map((task) => ({
        key: nextDraftKey(),
        taskId: task.id,
        name: task.name,
      }));
    if (items.length === 0) {
      return;
    }
    setDays((current) =>
      current.map((day, index) =>
        index === dayIndex ? [...day, ...items] : day,
      ),
    );
    setSelectedExisting((current) => ({ ...current, [dayIndex]: [] }));
    setAddingDay(null);
    touch();
  };

  const updateNewName = (dayIndex: number, key: string, value: string) => {
    setDays((current) =>
      current.map((day, index) =>
        index === dayIndex
          ? day.map((item) => (item.key === key ? { ...item, name: value } : item))
          : day,
      ),
    );
    touch();
  };

  const removeAction = (dayIndex: number, key: string) => {
    setDays((current) =>
      current.map((day, index) =>
        index === dayIndex ? day.filter((item) => item.key !== key) : day,
      ),
    );
    touch();
  };

  const moveDay = (index: number, offset: number) => {
    setAddingDay(null);
    setDays((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) {
        return current;
      }
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    touch();
  };

  const removeDay = (index: number) => {
    setAddingDay(null);
    setDays((current) =>
      current.length <= 1 ? current : current.filter((_, itemIndex) => itemIndex !== index),
    );
    touch();
  };

  const addDay = () => {
    setAddingDay(null);
    setDays((current) =>
      current.length >= MAX_CYCLE_DAYS ? current : [...current, []],
    );
    touch();
  };

  const visibleError =
    touched && cycleError
      ? t(CYCLE_ERROR_KEYS[cycleError])
      : touched && mode === "create" && name.trim() === ""
        ? t("types.error.emptyName")
        : serverError;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setServerError(null);
    const request =
      mode === "create"
        ? createCycleType({
            name: name.trim(),
            parentId: parent === "" ? null : parent,
            color: nextTypeColor(types.length),
            anchor,
            days: draftItems,
          })
        : updateCyclePlan({
            typeId: (type as TaskType).id,
            days: draftItems,
            today,
          });
    void request
      .then(onClose)
      .catch((cause: unknown) => {
        const code = cause instanceof Error ? cause.message : "";
        setServerError(
          code in ERROR_KEYS
            ? t(ERROR_KEYS[code])
            : code in CYCLE_ERROR_KEYS
              ? t(CYCLE_ERROR_KEYS[code as CyclePlanError])
              : t("manage.error.cycleSaveFailed"),
        );
        setSubmitting(false);
      });
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t(
          mode === "create" ? "manage.cycle.createTitle" : "manage.cycle.editTitle",
        )}
        data-cycle-dialog={mode}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[520px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-popover)]"
      >
        <div className="flex shrink-0 flex-col gap-1 border-b border-[var(--color-border)] px-5 py-4">
          <div className="flex items-baseline gap-2">
            <h2 className="m-0 text-base font-semibold">
              {t(
                mode === "create"
                  ? "manage.cycle.createTitle"
                  : "manage.cycle.editTitle",
              )}
            </h2>
            {mode === "edit" && type ? (
              <span className="text-xs text-[var(--color-text-tertiary)]">
                {typeDisplayName(type, t)}
              </span>
            ) : null}
          </div>
          <p className="m-0 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            {t("manage.cycle.subtitle")}
          </p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {mode === "create" ? (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">
                {t("manage.cycle.typeName")}
                <input
                  autoFocus
                  data-cycle-name
                  value={name}
                  placeholder={t("types.namePlaceholder")}
                  onChange={(event) => {
                    setName(event.target.value);
                    touch();
                  }}
                  className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">
                  {t("types.field.parent")}
                  <select
                    data-cycle-parent
                    value={parent}
                    onChange={(event) => setParent(event.target.value)}
                    className="min-w-0 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                  >
                    <option value="">{t("types.parentNone")}</option>
                    {flat.map((node) => (
                      <option key={node.type.id} value={node.type.id}>
                        {`${"\u3000".repeat(node.depth)}${typeDisplayName(node.type, t)}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">
                  {t("manage.cycle.start")}
                  <DateField
                    data-cycle-start
                    value={anchor || null}
                    onChange={(next) => setAnchor(next ?? "")}
                    aria-label={t("manage.cycle.start")}
                    className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-sm text-[var(--color-text)]"
                  />
                </label>
              </div>
            </div>
          ) : (
            <p
              data-cycle-effective
              className="m-0 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] px-3 py-2 text-xs tabular-nums leading-relaxed text-[var(--color-text-secondary)]"
            >
              {t(
                effective === tomorrow
                  ? "manage.cycle.effectiveFrom"
                  : "manage.cycle.effectiveOn",
                { date: format(parseISO(effective), "MM/dd") },
              )}
            </p>
          )}

          <div className="flex flex-col gap-3">
            {days.map((day, dayIndex) => {
              const selectedToday = new Set(
                day
                  .map((item) => item.taskId)
                  .filter((taskId): taskId is string => taskId !== null),
              );
              const options = availableTasks.filter(
                (task) => !selectedToday.has(task.id),
              );
              const selectedForDay = selectedExisting[dayIndex] ?? [];
              return (
                <div
                  key={dayIndex}
                  data-cycle-day={dayIndex}
                  className={clsx(
                    "flex flex-col gap-2 rounded-[var(--radius-card)] border p-3",
                    day.length === 0
                      ? "border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-2)]"
                      : "border-[var(--color-border)] bg-[var(--color-surface)]",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      data-cycle-rest={day.length === 0 ? dayIndex : undefined}
                      className={clsx(
                        "text-xs font-semibold",
                        day.length === 0
                          ? "text-[var(--color-text-tertiary)]"
                          : "text-[var(--color-text)]",
                      )}
                      title={day.length === 0 ? t("manage.cycle.restHint") : undefined}
                    >
                      {day.length > 0
                        ? t("manage.cycle.dayWithCount", {
                            index: dayIndex + 1,
                            count: day.length,
                          })
                        : t("manage.cycle.dayRestTitle", {
                            index: dayIndex + 1,
                          })}
                    </span>
                    <div className="ml-auto flex items-center gap-0.5">
                      <button
                        type="button"
                        data-cycle-day-up={dayIndex}
                        aria-label={t("manage.cycle.moveDayUp", {
                          index: dayIndex + 1,
                        })}
                        disabled={dayIndex === 0}
                        onClick={() => moveDay(dayIndex, -1)}
                        className="grid size-6 place-items-center rounded-[var(--radius-control)] text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        data-cycle-day-down={dayIndex}
                        aria-label={t("manage.cycle.moveDayDown", {
                          index: dayIndex + 1,
                        })}
                        disabled={dayIndex === days.length - 1}
                        onClick={() => moveDay(dayIndex, 1)}
                        className="grid size-6 place-items-center rounded-[var(--radius-control)] text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        data-cycle-remove-day={dayIndex}
                        aria-label={t("manage.cycle.removeDay", {
                          index: dayIndex + 1,
                        })}
                        disabled={days.length <= 1}
                        onClick={() => removeDay(dayIndex)}
                        className="grid size-6 place-items-center rounded-[var(--radius-control)] text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  {day.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      {day.map((item) => (
                        <div
                          key={item.key}
                          data-cycle-action={item.taskId ?? item.key}
                          className="flex min-h-[32px] items-center gap-2 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] pl-3 pr-1"
                        >
                          {item.taskId !== null ? (
                            <span className="min-w-0 flex-1 wrap-anywhere py-1 text-xs font-medium">
                              {taskById.get(item.taskId)?.name ?? item.name}
                            </span>
                          ) : (
                            <input
                              data-cycle-new-name={item.key}
                              value={item.name}
                              aria-label={t("manage.cycle.newPlaceholder")}
                              onChange={(event) =>
                                updateNewName(dayIndex, item.key, event.target.value)
                              }
                              className="min-w-0 flex-1 rounded-[var(--radius-control)] border-0 bg-transparent py-1 text-xs font-medium text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                            />
                          )}
                          <button
                            type="button"
                            data-cycle-remove-action={`${dayIndex}-${item.key}`}
                            aria-label={t("manage.cycle.removeAction")}
                            onClick={() => removeAction(dayIndex, item.key)}
                            className="grid size-6 shrink-0 place-items-center rounded-[var(--radius-control)] text-xs text-[var(--color-text-muted)] hover:bg-[color-mix(in_srgb,var(--color-missed)_10%,transparent)] hover:text-[var(--color-missed)]"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <button
                    type="button"
                    data-cycle-add-task={dayIndex}
                    aria-expanded={addingDay === dayIndex}
                    onClick={() =>
                      setAddingDay((current) =>
                        current === dayIndex ? null : dayIndex,
                      )
                    }
                    className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-dashed border-[var(--color-border)] bg-transparent text-xs font-medium text-[var(--color-text-secondary)] hover:border-[var(--color-voluntary)] hover:text-[var(--color-voluntary)] hover:bg-[color-mix(in_srgb,var(--color-voluntary)_6%,transparent)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                  >
                    {t("manage.cycle.addTask")}
                  </button>

                  {addingDay === dayIndex ? (
                    <div
                      data-cycle-add-panel={dayIndex}
                      className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] p-3"
                    >
                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                          {t("manage.cycle.pickExisting")}
                        </span>
                        {options.length === 0 ? (
                          <span className="text-xs text-[var(--color-text-muted)]">
                            {t("manage.cycle.existingNone")}
                          </span>
                        ) : (
                          <div className="flex max-h-[132px] flex-col overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                            {options.map((task) => (
                              <label
                                key={task.id}
                                className="flex min-h-[30px] cursor-pointer items-center gap-2 border-b border-[var(--color-border)] px-2.5 py-1 text-xs last:border-b-0 hover:bg-[var(--state-hover)]"
                              >
                                <input
                                  type="checkbox"
                                  data-cycle-existing-option={task.id}
                                  checked={selectedForDay.includes(task.id)}
                                  onChange={() =>
                                    toggleExisting(dayIndex, task.id)
                                  }
                                  className="size-3.5 cursor-pointer accent-[var(--color-voluntary)]"
                                />
                                <span className="min-w-0 flex-1 wrap-anywhere">
                                  {task.name}
                                </span>
                              </label>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          data-cycle-add-selected={dayIndex}
                          disabled={selectedForDay.length === 0}
                          onClick={() => addSelectedExisting(dayIndex)}
                          className="self-start rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-2.5 py-1 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
                        >
                          {t("manage.cycle.addSelected", {
                            count: selectedForDay.length,
                          })}
                        </button>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                          {t("manage.cycle.newTask")}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <input
                            data-cycle-new-input={dayIndex}
                            value={newInputs[dayIndex] ?? ""}
                            aria-label={t("manage.cycle.newPlaceholder")}
                            placeholder={t("manage.cycle.newPlaceholder")}
                            onChange={(event) =>
                              setNewInputs((current) => ({
                                ...current,
                                [dayIndex]: event.target.value,
                              }))
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                addNewAction(dayIndex);
                              }
                            }}
                            className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-xs text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                          />
                          <button
                            type="button"
                            data-cycle-add-new={dayIndex}
                            disabled={(newInputs[dayIndex] ?? "").trim() === ""}
                            onClick={() => addNewAction(dayIndex)}
                            className="h-7 shrink-0 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)] disabled:opacity-40"
                          >
                            {t("manage.cycle.addAction")}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}

            <div>
              <button
                type="button"
                data-cycle-add-day
                disabled={days.length >= MAX_CYCLE_DAYS}
                onClick={addDay}
                className="rounded-[var(--radius-control)] px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)] disabled:opacity-30"
              >
                {t("manage.cycle.addDay")}
              </button>
            </div>
          </div>

          <div
            data-cycle-preview
            className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3"
          >
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              {t("manage.cycle.preview")}
            </span>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              {preview.map((day, index) => {
                const names = day.taskIds
                  .map((id) => previewLabels.get(id) ?? "")
                  .filter((label) => label !== "");
                return (
                  <div
                    key={day.date}
                    data-cycle-preview-day={day.date}
                    className={clsx(
                      "flex items-start gap-1.5 text-xs leading-relaxed",
                      names.length === 0
                        ? "text-[var(--color-text-muted)]"
                        : index === 0
                          ? "font-medium text-[var(--color-text)]"
                          : "text-[var(--color-text-secondary)]",
                    )}
                  >
                    <span className="shrink-0 tabular-nums text-[var(--color-text-muted)]">
                      {format(parseISO(day.date), "MM/dd")}
                    </span>
                    {names.length > 0 ? (
                      <span className="min-w-0 wrap-anywhere">
                        {names.join(" + ")}
                      </span>
                    ) : (
                      <span className="italic">
                        {t("manage.cycle.rest")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-3">
          {visibleError ? (
            <p
              data-cycle-error
              className="m-0 mr-auto min-w-0 text-xs leading-tight text-[var(--color-missed)]"
            >
              {visibleError}
            </p>
          ) : (
            <span className="mr-auto" />
          )}
          <button
            type="button"
            data-cycle-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-cycle-submit
            disabled={!canSubmit}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t(mode === "edit" ? "manage.save" : "manage.submit")}
          </button>
        </div>
      </form>
    </div>
  );
}


/** 间隔天数：1 = 每天；N = 以启用日为第 1 天，每 N 天一次。 */
function EveryDaysField({
  value,
  onChange,
  dataAttribute,
}: {
  value: string;
  onChange: (value: string) => void;
  dataAttribute: string;
}) {
  const t = useT();

  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--color-text-muted)]">
      {t("manage.field.everyDays")}
      <input
        type="number"
        min={1}
        max={365}
        step={1}
        data-every-days={dataAttribute}
        value={value}
        aria-label={t("manage.field.everyDays")}
        onChange={(event) => onChange(event.target.value)}
        className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm tabular-nums text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
      />
      <span className="leading-tight">{t("manage.everyDaysHint")}</span>
    </label>
  );
}

const INTERVAL_ERROR_KEY: Record<IntervalError, MessageKey> = {
  emptyStart: "manage.error.emptyStart",
  endBeforeStart: "manage.error.endBeforeStart",
  overlapsPrevious: "manage.error.overlapsPrevious",
};

const PLAN_ERROR_KEY: Record<PlanError, MessageKey> = {
  "empty-name": "manage.error.cycleEmptyName",
  "bad-anchor": "manage.error.badAnchor",
  "missing-type": "manage.error.missingType",
  "end-before-start": "manage.error.endBeforeStart",
};

/** 编辑任务：名称/类型 + 最新一段区间；更早区间只读，历史打卡不碰。 */
function EditTaskDialog({
  task,
  today,
  onClose,
}: {
  task: Task;
  today: string;
  onClose: () => void;
}) {
  const t = useT();
  const types = useTaskTypesStore((state) => state.types);
  const rename = useTasksStore((state) => state.rename);
  const updateInterval = useTasksStore((state) => state.updateInterval);
  const sorted = [...task.intervals].sort((a, b) =>
    a.start.localeCompare(b.start),
  );
  const latest = sorted[sorted.length - 1] ?? null;
  const previousEnd = sorted.length > 1 ? sorted[sorted.length - 2].end : null;
  const periods = namePeriodsOf(task);

  const [name, setName] = useState(task.name);
  const [typeId, setTypeId] = useState(task.typeId ?? task.category);
  const [typoOnly, setTypoOnly] = useState(true);
  const [start, setStart] = useState(latest?.start ?? "");
  const [end, setEnd] = useState(latest?.end ?? "");
  const [openEnded, setOpenEnded] = useState(latest?.end === null);
  const sourceTypeId = task.typeId ?? task.category;
  const sourceIsCycle = Boolean(
    types.find((item) => item.id === sourceTypeId)?.cycle,
  );
  const sourceType = types.find((item) => item.id === sourceTypeId);
  const [everyDays, setEveryDays] = useState(
    String(latest?.everyDays ?? 1),
  );

  const error = validateInterval(
    start,
    openEnded ? null : end || null,
    previousEnd,
  );
  const canSubmit = name.trim().length > 0 && error === null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    const trimmed = name.trim();
    if (trimmed !== task.name) {
      void rename(
        task.id,
        trimmed,
        today,
        typoOnly ? "rewrite-current" : "from-today",
      );
    }
    if (!sourceIsCycle && typeId !== (task.typeId ?? task.category)) {
      void assignTasksToTypeWithCycle([task.id], typeId, today);
    }
    if (latest) {
      void updateInterval(latest.id, {
        start,
        end: openEnded ? null : end || null,
        everyDays: sourceIsCycle
          ? 1
          : normalizeEveryDays(Number(everyDays)),
      });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("manage.editTitle", { name: task.name })}
        data-edit-task
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-32px)] w-[420px] max-w-[calc(100vw-32px)] flex-col gap-3 overflow-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t("manage.editTitle", { name: task.name })}
        </h2>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.field.name")}
          <input
            autoFocus
            data-edit-name
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          />
          <span className="leading-tight">
            {t(typoOnly ? "manage.renameHintTypo" : "manage.renameHint")}
          </span>
        </label>

        <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
          <input
            type="checkbox"
            data-edit-name-typo
            checked={typoOnly}
            onChange={(event) => setTypoOnly(event.target.checked)}
          />
          {t("manage.nameHistory.typo")}
        </label>

        <div className="text-xs text-[var(--color-text-muted)]">
          <p className="m-0 mb-1">{t("manage.nameHistory")}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 tabular-nums">
            {periods.map((period) => (
              <li key={period.id} data-name-history={period.id}>
                <span className="mr-2 text-[var(--color-text)]">
                  {period.name}
                </span>
                {format(parseISO(period.start), "MM/dd")} –{" "}
                {period.end
                  ? format(parseISO(period.end), "MM/dd")
                  : t("manage.ongoing")}
              </li>
            ))}
          </ul>
        </div>

        {sourceIsCycle ? (
          <p
            data-edit-cycle-type={sourceTypeId}
            className="m-0 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] px-2 py-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]"
          >
            {t("manage.field.category")}：{sourceType ? typeDisplayName(sourceType, t) : sourceTypeId}
          </p>
        ) : (
          <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
            {t("manage.field.category")}
            <TaskTypePicker
              value={typeId}
              onChange={setTypeId}
              types={types}
              dataAttribute="edit"
            />
          </label>
        )}

        {sorted.length > 1 ? (
          <div className="text-xs text-[var(--color-text-muted)]">
            <p className="m-0 mb-1">{t("manage.history")}</p>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 tabular-nums">
              {sorted.slice(0, -1).map((interval) => (
                <li key={interval.id} data-history-interval={interval.id}>
                  {format(parseISO(interval.start), "MM/dd")} –{" "}
                  {interval.end
                    ? format(parseISO(interval.end), "MM/dd")
                    : t("manage.ongoing")}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--color-text-muted)]">
            {t("manage.field.start")}
            <DateField
              data-edit-start
              value={start || null}
              onChange={(next) => setStart(next ?? "")}
              aria-label={t("manage.field.start")}
              className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--color-text-muted)]">
            {t("manage.field.end")}
            <DateField
              data-edit-end
              value={end || null}
              min={start || undefined}
              disabled={openEnded}
              onChange={(next) => setEnd(next ?? "")}
              aria-label={t("manage.field.end")}
              align="right"
              className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] disabled:opacity-40"
            />
          </label>
        </div>

        {!sourceIsCycle ? (
          <EveryDaysField
            value={everyDays}
            onChange={setEveryDays}
            dataAttribute="edit"
          />
        ) : null}

        <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
          <input
            type="checkbox"
            data-edit-open
            checked={openEnded}
            onChange={(event) => {
              const open = event.target.checked;
              setOpenEnded(open);
              if (!open && !end) {
                setEnd(start);
              }
            }}
          />
          {t("manage.field.openEnded")}
        </label>

        {error ? (
          <p
            data-edit-error
            className="m-0 text-xs text-[var(--color-missed)]"
          >
            {t(INTERVAL_ERROR_KEY[error])}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-edit-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-edit-submit
            disabled={!canSubmit}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t("manage.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

function IntervalDialog({
  task,
  mode,
  today,
  onClose,
}: {
  task: ManageRow["task"];
  mode: "stop" | "resume";
  today: string;
  onClose: () => void;
}) {
  const t = useT();
  const closeInterval = useTasksStore((state) => state.closeInterval);
  const appendInterval = useTasksStore((state) => state.appendInterval);
  const sorted = [...task.intervals].sort((a, b) =>
    a.start.localeCompare(b.start),
  );
  const latest = sorted[sorted.length - 1] ?? null;
  const latestStart = latest?.start ?? today;
  const latestEnd = latest?.end ?? null;

  // 停用不得早于区间启用日；重新启用不得早于上一段结束日的次日。
  const minDate =
    mode === "stop"
      ? today > latestStart
        ? today
        : latestStart
      : latestEnd && latestEnd >= today
        ? addDays(latestEnd, 1)
        : today;

  const [date, setDate] = useState(minDate);
  const [everyDays, setEveryDays] = useState(
    String(latest?.everyDays ?? 1),
  );
  const [error, setError] = useState<string | null>(null);
  const valid = date.length > 0 && date >= minDate;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid) {
      return;
    }
    setError(null);
    try {
      if (mode === "stop") {
        await closeInterval(task.id, date);
      } else {
        await appendInterval(
          task.id,
          date,
          normalizeEveryDays(Number(everyDays)),
        );
      }
      onClose();
    } catch {
      setError(t("manage.error.intervalFailed"));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t(
          mode === "stop" ? "manage.stopTitle" : "manage.resumeTitle",
          { name: task.name },
        )}
        data-interval-dialog={mode}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex w-[340px] flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t(mode === "stop" ? "manage.stopTitle" : "manage.resumeTitle", {
            name: task.name,
          })}
        </h2>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("manage.effectiveDate")}
          <DateField
            data-interval-date
            min={minDate || undefined}
            value={date || null}
            onChange={(next) => setDate(next ?? "")}
            aria-label={t("manage.effectiveDate")}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
          />
        </label>

        {mode === "resume" ? (
          <EveryDaysField
            value={everyDays}
            onChange={setEveryDays}
            dataAttribute="resume"
          />
        ) : null}

        <p className="m-0 text-xs text-[var(--color-text-muted)]">
          {t(mode === "stop" ? "manage.stopHint" : "manage.resumeHint")}
        </p>
        {!valid || error ? (
          <p
            data-interval-error
            className="m-0 text-xs text-[var(--color-missed)]"
          >
            {error ?? t("manage.dateInvalid")}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-interval-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-interval-submit
            disabled={!valid}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t(
              mode === "stop" ? "manage.confirmStop" : "manage.confirmResume",
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

function Th({
  column,
  resizable,
  resizing,
  onReset,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  children,
}: {
  column: ManageColumnKey;
  resizable: boolean;
  resizing: boolean;
  onReset: () => void;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeEnd: (event: ReactPointerEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  const t = useT();

  return (
    <th
      scope="col"
      data-manage-col={column}
      onDoubleClick={onReset}
      className="relative h-9 border-b border-[var(--color-border)] px-3 font-medium"
    >
      {children}
      {resizable ? (
        <span
          role="separator"
          aria-orientation="vertical"
          aria-label={t("manage.resizeColumn")}
          data-manage-col-resize={column}
          onPointerDown={onResizeStart}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeEnd}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onReset();
          }}
          className={clsx(
            "absolute -right-1 top-0 z-20 h-full w-2 cursor-col-resize touch-none",
            resizing
              ? "bg-[var(--color-border-strong)]"
              : "hover:bg-[var(--color-border-strong)]",
          )}
        />
      ) : null}
    </th>
  );
}

function SortableTaskRows({
  group, allRows, today,
}: {
  group: ManageGroup;
  allRows: ManageRow[];
  today: string;
}) {
  const t = useT();
  const reorder = useTasksStore((state) => state.reorder);
  const [source, setSource] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const rows = group.rows;
  const from = rows.findIndex(({ task }) => task.id === source);

  function move(start: number, end: number) {
    if (start < 0 || end < 0 || end >= rows.length || start === end) return;
    const ids = rows.map(({ task }) => task.id);
    ids.splice(end, 0, ...ids.splice(start, 1));
    // Only replace this group's slots in the global order.
    const members = new Set(ids);
    let next = 0;
    const order = allRows.map(({ task }) =>
      members.has(task.id) ? ids[next++] : task.id,
    );
    void reorder(order).catch((error: unknown) => {
      console.error("[manage] 保存任务顺序失败", error);
    });
  }

  function clearDrag() {
    setSource(null);
    setSlot(null);
  }

  function destination(event: DragEvent<HTMLTableRowElement>, index: number) {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const gap = event.clientY < top + height / 2 ? index : index + 1;
    return gap > from ? gap - 1 : gap;
  }

  return rows.map((row, index) => {
    const drop = slot === index ? (index < from ? "before" : "after") : undefined;
    return (
      <ManageTableRow
        key={row.task.id}
        row={row}
        today={today}
        drop={drop}
        dragEvents={from < 0 ? undefined : {
          onDragOver(event) {
            event.preventDefault();
            const end = destination(event, index);
            setSlot(end === from ? null : end);
          },
          onDragLeave(event) {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setSlot(null);
            }
          },
          onDrop(event) {
            event.preventDefault();
            move(from, destination(event, index));
            clearDrag();
          },
        }}
        handle={rows.length > 1 && (
          <button
            type="button"
            draggable
            title={t("nav.dragHint")}
            aria-label={`${row.task.name} · ${t("nav.dragHint")}`}
            className="-ml-2 w-5 shrink-0 cursor-grab select-none text-[var(--color-text-muted)] hover:text-[var(--color-text)] active:cursor-grabbing"
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-dailytask-id", row.task.id);
              setSource(row.task.id);
            }}
            onDragEnd={clearDrag}
            onKeyDown={(event) => {
              if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              move(index, index + (event.key === "ArrowUp" ? -1 : 1));
            }}
          >
            ⠿
          </button>
        )}
      />
    );
  });
}

function ManageTableRow({
  row,
  today,
  handle,
  drop,
  dragEvents,
}: {
  row: ManageRow;
  today: string;
  handle?: ReactNode;
  drop?: "before" | "after";
  dragEvents?: HTMLAttributes<HTMLTableRowElement>;
}) {
  const t = useT();
  const meta = STATUS_META[row.status];
  const retired = row.status === "disabled";
  const [dialog, setDialog] = useState<"stop" | "resume" | "edit" | null>(
    null,
  );

  const deleteHint = t("manage.deleteHint");

  return (
    <tr
      data-manage-row={row.task.id}
      {...dragEvents}
      data-task-drop={drop}
      style={drop && {
        boxShadow: `inset 0 ${drop === "before" ? 2 : -2}px 0 var(--color-voluntary)`,
      }}
      data-status={row.status}
      className="border-b border-[var(--color-border)] last:border-b-0 hover:bg-[var(--state-hover)]"
    >
      <td className="px-3 py-2 align-middle">
        <div className="flex min-w-0 items-center gap-2">
          {handle}
          <i
            aria-hidden="true"
            className="size-[5px] shrink-0 rounded-full"
            style={{
              background: typeColorVar(row.type),
              opacity: retired ? 0.35 : 1,
            }}
          />
          <span
            className={
              retired
                ? "min-w-0 flex-1 wrap-anywhere text-[var(--color-text-muted)]"
                : "min-w-0 flex-1 wrap-anywhere"
            }
          >
            {row.task.name}
          </span>
          {row.intervalCount > 1 ? (
            <Chip
              variant="neutral"
              data-interval-count={row.intervalCount}
              title={t("manage.intervalsHint")}
            >
              {t("manage.intervals", { count: row.intervalCount })}
            </Chip>
          ) : null}
          {!row.type.cycle && row.everyDays > 1 ? (
            <Chip variant="info" data-every-days={row.everyDays}>
              {t("manage.everyDays", { count: row.everyDays })}
            </Chip>
          ) : null}
        </div>
      </td>
      <td className="px-3 tabular-nums text-[var(--color-text-muted)]">
        {row.start ? format(parseISO(row.start), "MM/dd") : t("manage.never")}
      </td>
      <td className="px-3 tabular-nums text-[var(--color-text-muted)]">
        {row.end ? format(parseISO(row.end), "MM/dd") : t("manage.never")}
      </td>
      <td className="px-3">
        <div className="flex items-center gap-1">
          <Chip variant={meta.variant}>{t(meta.labelKey)}</Chip>
        </div>
      </td>
      <td className="px-3">
        <div className="flex items-center gap-1">
          {row.canStop || row.canResume ? (
            <button
              type="button"
              data-manage-action={row.canStop ? "stop" : "resume"}
              onClick={() => setDialog(row.canStop ? "stop" : "resume")}
              className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-active)]"
            >
              {t(row.canStop ? "manage.stop" : "manage.resume")}
            </button>
          ) : null}
          <button
            type="button"
            data-manage-action="edit"
            onClick={() => setDialog("edit")}
            className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-active)]"
          >
            {t("manage.edit")}
          </button>
          <ConfirmDeleteButton
            data-manage-action="delete"
            name={row.task.name}
            description={deleteHint}
            errorMessage={t("manage.deleteFailed")}
            onConfirm={(confirmation) =>
              deleteTaskWithCycleCleanup(
                row.task.id,
                confirmation,
                today,
              )
            }
            className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] hover:text-[var(--color-missed)]"
          >
            {t("manage.delete")}
          </ConfirmDeleteButton>
        </div>

        {dialog === "stop" || dialog === "resume" ? (
          <IntervalDialog
            task={row.task}
            mode={dialog}
            today={today}
            onClose={() => setDialog(null)}
          />
        ) : dialog === "edit" ? (
          <EditTaskDialog
            task={row.task}
            today={today}
            onClose={() => setDialog(null)}
          />
        ) : null}
      </td>
    </tr>
  );
}

function TypeDialog({
  mode,
  type,
  parentId,
  types,
  onClose,
}: {
  mode: "create" | "edit";
  type: TaskType | null;
  parentId: string | null;
  types: TaskType[];
  onClose: () => void;
}) {
  const t = useT();
  const create = useTaskTypesStore((state) => state.create);
  const update = useTaskTypesStore((state) => state.update);
  const [name, setName] = useState(type?.name ?? "");
  const [parent, setParent] = useState(type?.parentId ?? parentId ?? "");
  const [color, setColor] = useState<TaskTypeColor | null>(
    type ? (type.color ?? null) : nextTypeColor(types.length),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const flat = useMemo(() => flattenTypeTree(types), [types]);
  const parentOptions = flat.filter((node) => {
    if (node.type.cycle) {
      return false;
    }
    if (type === null) {
      return true;
    }
    return (
      node.type.id !== type.id &&
      !isTypeDescendant(types, type.id, node.type.id)
    );
  });

  const canSubmit = type?.name === null || name.trim().length > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (mode === "create") {
        await create({
          name: name.trim(),
          parentId: parent === "" ? null : parent,
          color,
        });
      } else if (type) {
        const trimmed = name.trim();
        await update(type.id, {
          name: trimmed === "" && type.name === null ? null : trimmed,
          parentId: parent === "" ? null : parent,
          color,
        });
      }
      onClose();
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "";
      setError(ERROR_KEYS[code] ?? t("types.error.saveFailed"));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t(mode === "create" ? "types.newTitle" : "types.editTitle", {
          name: type ? typeDisplayName(type, t) : "",
        })}
        data-type-dialog={mode}
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex w-[380px] max-w-[calc(100vw-32px)] flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t(mode === "create" ? "types.newTitle" : "types.editTitle", {
            name: type ? typeDisplayName(type, t) : "",
          })}
        </h2>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("types.field.name")}
          <input
            autoFocus
            data-type-name
            value={name}
            placeholder={
              type && type.name === null
                ? typeDisplayName(type, t)
                : t("types.namePlaceholder")
            }
            onChange={(event) => setName(event.target.value)}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("types.field.parent")}
          <select
            data-type-parent
            value={parent}
            onChange={(event) => setParent(event.target.value)}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          >
            <option value="">{t("types.parentNone")}</option>
            {parentOptions.map((node) => (
              <option key={node.type.id} value={node.type.id}>
                {`${"\u3000".repeat(node.depth)}${typeDisplayName(node.type, t)}`}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-1 p-0 text-xs text-[var(--color-text-muted)]">
            {t("types.field.color")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {TYPE_COLORS.map((option) => (
              <label
                key={option}
                className={clsx(
                  "flex cursor-pointer items-center gap-1 rounded-[var(--radius-pill)] border px-2 py-0.5 text-xs",
                  color === option
                    ? "border-[var(--color-border-strong)] bg-[var(--state-active)] font-semibold"
                    : "border-[var(--color-border)]",
                )}
              >
                <input
                  type="radio"
                  name="type-color"
                  value={option}
                  data-type-color-option={option}
                  checked={color === option}
                  onChange={() => setColor(option)}
                  className="sr-only"
                />
                <i
                  aria-hidden="true"
                  className="size-2.5 rounded-full"
                  style={{ background: typeColorVarForKey(option) }}
                />
                {t(`types.color.${option}` as MessageKey)}
              </label>
            ))}
          </div>
        </fieldset>

        {error ? (
          <p
            data-type-error
            className="m-0 text-xs text-[var(--color-missed)]"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-type-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-type-submit
            disabled={!canSubmit || pending}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t(mode === "create" ? "types.submit" : "types.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

function MoveTasksDialog({
  source,
  directTasks,
  types,
  onClose,
}: {
  source: TaskType;
  directTasks: Task[];
  types: TaskType[];
  onClose: () => void;
}) {
  const t = useT();
  const now = useDayNow();
  const dayStartHour = useSettingsStore(
    (state) => state.settings.dayStartHour,
  );
  const today = useMemo(
    () => logicalToday(now, dayStartHour),
    [now, dayStartHour],
  );
  const excluded = useMemo(
    () => descendantTypeIds(types, source.id),
    [types, source.id],
  );
  const targets = useMemo(
    () =>
      flattenTypeTree(types).filter(
        (node) => !excluded.has(node.type.id),
      ),
    [types, excluded],
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [targetId, setTargetId] = useState(() => targets[0]?.type.id ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allSelected =
    directTasks.length > 0 &&
    directTasks.every((task) => selected.has(task.id));
  const canMoveOut = targets.length > 0;

  const toggle = (taskId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(
      allSelected
        ? new Set()
        : new Set(directTasks.map((task) => task.id)),
    );
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (selected.size === 0 || targetId === "" || pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await assignTasksToTypeWithCycle([...selected], targetId, today);
      onClose();
    } catch {
      setError(t("types.moveOutFailed"));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("types.moveOutTitle", {
          name: typeDisplayName(source, t),
        })}
        data-move-out-dialog
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[440px] max-w-[calc(100vw-32px)] flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t("types.moveOutTitle", { name: typeDisplayName(source, t) })}
        </h2>
        <p className="m-0 text-xs text-[var(--color-text-muted)]">
          {t("types.moveOutHint")}
        </p>

        <div className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
          <span>{t("manage.group.directTasks")}</span>
          <span className="tabular-nums">{directTasks.length}</span>
          {directTasks.length > 0 ? (
            <label className="ml-auto inline-flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                data-move-out-select-all
                checked={allSelected}
                onChange={toggleAll}
                aria-label={t("types.selectAll")}
                className="size-4 cursor-pointer accent-[var(--color-voluntary)]"
              />
              {t("types.selectAll")}
            </label>
          ) : null}
        </div>

        {directTasks.length === 0 ? (
          <p className="m-0 py-1 text-xs text-[var(--color-text-muted)]">
            {t("types.detailEmpty")}
          </p>
        ) : (
          <ul
            data-move-out-task-list
            className="m-0 flex max-h-[240px] min-h-0 list-none flex-col overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border)] p-0"
          >
            {directTasks.map((task) => (
              <li
                key={task.id}
                className="border-b border-[var(--color-border)] last:border-b-0"
              >
                <label className="flex min-h-[34px] cursor-pointer items-center gap-2 px-3 py-1 hover:bg-[var(--state-hover)]">
                  <input
                    type="checkbox"
                    data-move-out-task-check={task.id}
                    checked={selected.has(task.id)}
                    onChange={() => toggle(task.id)}
                    aria-label={t("types.selectTask", { name: task.name })}
                    className="size-4 cursor-pointer accent-[var(--color-voluntary)]"
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere text-xs">
                    {task.name}
                  </span>
                  {isRetired(task, today) ? (
                    <span className="shrink-0 text-xs text-[var(--color-text-muted)]">
                      {t("manage.status.disabled")}
                    </span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
        )}

        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t("types.field.targetType")}
          <TaskTypePicker
            value={targetId}
            onChange={setTargetId}
            types={types}
            excludeIds={excluded}
            disabled={!canMoveOut}
            dataAttribute="move-out"
            ariaLabel={t("types.field.targetType")}
          />
        </label>

        <div className="flex items-start gap-1 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] p-2 text-xs leading-normal text-[var(--color-text-tertiary)]">
          <span aria-hidden="true">ⓘ</span>
          <span>{t("types.moveOutNote")}</span>
        </div>

        {error ? (
          <p className="m-0 text-xs text-[var(--color-missed)]">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs tabular-nums text-[var(--color-text-muted)]">
            {t("types.selectedCount", { count: selected.size })}
          </span>
          <button
            type="button"
            data-move-out-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-move-out-submit
            disabled={selected.size === 0 || targetId === "" || pending}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t("types.moveOutSelected", { count: selected.size })}
          </button>
        </div>
      </form>
    </div>
  );
}

function AssignTasksDialog({
  target,
  types,
  tasks,
  onClose,
}: {
  target: TaskType;
  types: TaskType[];
  tasks: Task[];
  onClose: () => void;
}) {
  const t = useT();
  const now = useDayNow();
  const dayStartHour = useSettingsStore(
    (state) => state.settings.dayStartHour,
  );
  const today = useMemo(
    () => logicalToday(now, dayStartHour),
    [now, dayStartHour],
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pathById = useMemo(
    () => new Map(flattenTypeTree(types).map((node) => [node.type.id, node.path])),
    [types],
  );
  const candidates = useMemo(() => {
    const excluded = descendantTypeIds(types, target.id);
    return sortedTasksByType(
      tasks.filter(
        (task) =>
          !excluded.has(resolveTaskTypeId(task)) && !isRetired(task, today),
      ),
      types,
    );
  }, [tasks, types, target.id, today]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return candidates;
    }
    return candidates.filter((task) =>
      task.name.toLowerCase().includes(needle),
    );
  }, [candidates, query]);
  const allSelected =
    filtered.length > 0 && filtered.every((task) => selected.has(task.id));

  const toggle = (taskId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allSelected) {
        filtered.forEach((task) => next.delete(task.id));
      } else {
        filtered.forEach((task) => next.add(task.id));
      }
      return next;
    });
  };

  const submit = async () => {
    if (selected.size === 0 || pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await assignTasksToTypeWithCycle([...selected], target.id, today);
      onClose();
    } catch {
      setError(t("types.addTaskFailed"));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label={t("manage.cancel")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("types.addTasksTitle", {
          name: typeDisplayName(target, t),
        })}
        data-assign-dialog
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[440px] max-w-[calc(100vw-32px)] flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t("types.addTasksTitle", { name: typeDisplayName(target, t) })}
        </h2>
        <p className="m-0 text-xs text-[var(--color-text-muted)]">
          {t("types.addTasksHint")} · {t("types.disabledHiddenHint")}
        </p>

        <div className="flex items-center gap-2">
          <input
            autoFocus
            data-assign-search
            value={query}
            aria-label={t("types.searchTasks")}
            placeholder={t("types.searchTasks")}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          />
          <button
            type="button"
            data-assign-toggle-all
            onClick={toggleAll}
            className="shrink-0 rounded-[var(--radius-control)] px-2 py-1 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {allSelected ? t("types.clearAll") : t("types.selectAll")}
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border)]">
          {filtered.length === 0 ? (
            <p className="m-0 px-3 py-6 text-center text-xs text-[var(--color-text-muted)]">
              {t("types.noAvailableTasks")}
            </p>
          ) : (
            filtered.map((task) => {
              const path = pathById.get(resolveTaskTypeId(task));
              const currentType = path
                ? path.map((type) => typeDisplayName(type, t)).join(" / ")
                : "";
              return (
                <label
                  key={task.id}
                  data-assign-task={task.id}
                  className="flex min-h-[34px] cursor-pointer items-center gap-2 border-b border-[var(--color-border)] px-3 py-1 last:border-b-0 hover:bg-[var(--state-hover)]"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(task.id)}
                    onChange={() => toggle(task.id)}
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere text-xs">
                    {task.name}
                  </span>
                  <span className="shrink-0 text-xs text-[var(--color-text-muted)]">
                    {currentType}
                  </span>
                </label>
              );
            })
          )}
        </div>

        {error ? (
          <p className="m-0 text-xs text-[var(--color-missed)]">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs tabular-nums text-[var(--color-text-muted)]">
            {t("types.selectedCount", { count: selected.size })}
          </span>
          <button
            type="button"
            data-assign-cancel
            onClick={onClose}
            className="h-8 rounded-[var(--radius-control)] px-3 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="button"
            data-assign-submit
            disabled={selected.size === 0 || pending}
            onClick={() => void submit()}
            className="h-8 rounded-[var(--radius-control)] bg-[var(--color-green-solid)] px-3 text-xs font-semibold text-[var(--color-on-green)] disabled:opacity-40"
          >
            {t("types.addSelected", { count: selected.size })}
          </button>
        </div>
      </div>
    </div>
  );
}
