import { clsx } from "clsx";
import { format, parseISO } from "date-fns";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { addDays, logicalToday } from "../../../domain/date";
import {
  normalizeEveryDays,
  validateInterval,
  type IntervalError,
} from "../../../domain/intervals";
import {
  MAX_ROTATION_MEMBERS,
  MIN_ROTATION_MEMBERS,
  buildRotationIndex,
  normalizePerDay,
  previewPlan,
  rotationNextCycle,
  validatePlan,
  validateRotationNames,
  type PlanError,
  type PlanSpec,
  type RotationEditMember,
  type RotationMembership,
} from "../../../domain/plan";
import { createPlan, updateRotationPlan } from "../../../app/plan";
import {
  deleteTaskWithRotationCleanup,
  pruneOrphanRotationGroups,
} from "../../../app/rotation";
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
  RotationGroup,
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
import { Chip, chipClass, type ChipVariant } from "../../../ui/Chip";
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
  "has-tasks": "types.error.hasTasks",
  "has-children": "types.error.hasChildren",
  "last-type": "types.error.lastType",
  "not-found": "types.error.notFound",
};

type TypeDialogState =
  | { mode: "create"; parentId: string | null }
  | { mode: "edit"; type: TaskType }
  | null;

interface GroupMenu {
  typeId: string;
  x: number;
  y: number;
}

export default function Manage() {
  const t = useT();
  const { today, rows } = useManageRows();
  const types = useTaskTypesStore((state) => state.types);
  const moveType = useTaskTypesStore((state) => state.move);
  const tasks = useTasksStore((state) => state.tasks);
  const rotationGroups = useSettingsStore(
    (state) => state.settings.rotationGroups,
  );
  const rotationIndex = useMemo(
    () => buildRotationIndex(rotationGroups, tasks),
    [rotationGroups, tasks],
  );
  const rotationGroupByTask = useMemo(() => {
    const map = new Map<string, RotationGroup>();
    for (const group of rotationGroups) {
      for (const taskId of group.taskIds) {
        if (!map.has(taskId)) {
          map.set(taskId, group);
        }
      }
    }
    return map;
  }, [rotationGroups]);
  const tree = useMemo(() => resolveTaskTypes(types), [types]);
  const flat = useMemo(() => flattenTypeTree(tree), [tree]);

  const { visible, disabled } = splitManageRows(rows);
  const groups = buildManageGroups(visible, tree);

  const [creating, setCreating] = useState<"single" | "rotation" | null>(null);
  const [editingRotation, setEditingRotation] =
    useState<RotationGroup | null>(null);

  useEffect(() => {
    // 打开任务管理时顺手清掉「现存成员 < 2」的孤儿组；有变化才写库。
    void pruneOrphanRotationGroups();
  }, []);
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

  const defaultTypeId = flat[0]?.type.id ?? "";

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
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({
      typeId: type.id,
      x: Math.max(8, rect.right - 190),
      y: rect.bottom + 4,
    });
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
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            data-manage-new
            onClick={() => setCreating("single")}
            className="rounded-[var(--radius-pill)] bg-[var(--color-voluntary)] px-3 py-1 text-[11px] font-semibold text-white"
          >
            ＋ {t("manage.new")}
          </button>
          <button
            type="button"
            data-manage-new-rotation
            onClick={() => setCreating("rotation")}
            className="rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--color-text)] hover:bg-[var(--state-hover)]"
          >
            ＋ {t("manage.newRotation")}
          </button>
          <button
            type="button"
            data-manage-new-type
            onClick={() => setTypeDialog({ mode: "create", parentId: null })}
            className="rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--color-text)] hover:bg-[var(--state-hover)]"
          >
            ＋ {t("manage.newType")}
          </button>
        </div>
      </header>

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
                />

                {!collapsed.has(group.type.id) ? (
                  group.rows.length > 0 ? (
                    group.rows.map((row) => (
                      <ManageTableRow
                        key={row.task.id}
                        row={row}
                        today={today}
                        rotation={rotationIndex.get(row.task.id)}
                        rotationGroup={rotationGroupByTask.get(row.task.id)}
                        onEditRotation={setEditingRotation}
                      />
                    ))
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
                      className="inline-flex h-4 items-center rounded-[var(--radius-pill)] bg-[var(--state-active)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--color-text-muted)]"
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
                    rotation={rotationIndex.get(row.task.id)}
                    rotationGroup={rotationGroupByTask.get(row.task.id)}
                    onEditRotation={setEditingRotation}
                  />
                ))
              : null}
          </tbody>
        </table>
      </section>

      {menu && menuType ? (
        <MenuSurface
          data-group-menu-panel
          label={t("manage.group.menu")}
          className="fixed z-50 w-[190px]"
          style={{ left: menu.x, top: menu.y }}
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
          <MenuItem
            data-group-action="add-child"
            onClick={() => {
              setTypeDialog({ mode: "create", parentId: menuType.id });
              setMenu(null);
            }}
          >
            {t("manage.group.addChild")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            data-group-action="add-tasks"
            onClick={() => {
              setAssignTarget(menuType);
              setMenu(null);
            }}
          >
            {t("manage.group.addTasks")}
          </MenuItem>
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

      {creating !== null ? (
        <CreatePlanDialog
          kind={creating}
          today={today}
          defaultTypeId={defaultTypeId}
          onClose={() => setCreating(null)}
        />
      ) : null}

      {editingRotation ? (
        <EditRotationDialog
          group={editingRotation}
          tasks={tasks}
          today={today}
          onClose={() => setEditingRotation(null)}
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
}) {
  const t = useT();
  const name = typeDisplayName(group.type, t);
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
            className="inline-flex h-4 shrink-0 items-center rounded-[var(--radius-pill)] bg-[var(--state-active)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--color-text-muted)]"
          >
            {group.count}
          </span>
          {drop === "inside" ? (
            <span className="shrink-0 rounded-[var(--radius-pill)] bg-[var(--color-voluntary)] px-1.5 py-px text-[10px] font-semibold text-white">
              {t("types.dropInside")}
            </span>
          ) : null}
          {drop === "invalid" ? (
            <span className="shrink-0 text-[10px] text-[var(--color-missed)]">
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
  kind,
  today,
  defaultTypeId,
  onClose,
}: {
  kind: "single" | "rotation";
  today: string;
  defaultTypeId: string;
  onClose: () => void;
}) {
  const t = useT();
  const types = useTaskTypesStore((state) => state.types);
  const flat = flattenTypeTree(resolveTaskTypes(types));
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
  const [names, setNames] = useState<string[]>(["", "", ""]);
  const [perDay, setPerDay] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  const spec: PlanSpec =
    kind === "single"
      ? {
          kind: "single",
          typeId,
          anchor,
          name,
          everyDays: normalizeEveryDays(Number(everyDays)),
          end: endDate || null,
        }
      : {
          kind: "rotation",
          typeId,
          anchor,
          names,
          perDay: normalizePerDay(Number(perDay), names.length),
        };

  const planError = validatePlan(spec);
  // 空名字只禁用提交，不立刻飘红；用户只开弹窗时不该看到错误。
  const visibleError =
    planError === null
      ? null
      : planError === "empty-name" &&
          (kind === "single"
            ? name.trim() === ""
            : names.every((item) => item.trim() === ""))
        ? null
        : planError;
  const canSubmit = planError === null && !submitting;

  const preview =
    kind === "rotation" &&
    names.length >= MIN_ROTATION_MEMBERS &&
    names.every((item) => item.trim() !== "")
      ? previewPlan(
          spec,
          Math.min(
            Math.ceil(
              names.length / normalizePerDay(Number(perDay), names.length),
            ) * 2,
            8,
          ),
        )
      : [];

  const updateName = (index: number, value: string) => {
    setNames((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? value : item)),
    );
  };

  const addName = () => {
    setNames((current) =>
      current.length >= MAX_ROTATION_MEMBERS ? current : [...current, ""],
    );
  };

  const removeName = (index: number) => {
    setNames((current) =>
      current.length <= MIN_ROTATION_MEMBERS
        ? current
        : current.filter((_, itemIndex) => itemIndex !== index),
    );
  };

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
        aria-label={t(
          kind === "rotation" ? "manage.rotationTitle" : "manage.newTitle",
        )}
        data-new-task
        data-plan-kind={kind}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[360px] flex-col gap-3 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <h2 className="m-0 text-sm font-semibold">
          {t(kind === "rotation" ? "manage.rotationTitle" : "manage.newTitle")}
        </h2>
        {kind === "rotation" ? (
          <p className="m-0 text-[11px] leading-relaxed text-[var(--color-text-muted)]">
            {t("manage.rotation.subtitle")}
          </p>
        ) : null}

        {kind === "single" ? (
          <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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
        ) : null}

        <label className="flex flex-col gap-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
          {t("manage.field.category")}
          <TaskTypePicker
            value={typeId}
            onChange={setTypeId}
            types={types}
            dataAttribute="new"
          />
        </label>

        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
          {t(
            kind === "rotation"
              ? "manage.rotation.anchor"
              : "manage.field.start",
          )}
          <DateField
            data-new-start
            value={anchor || null}
            onChange={(next) => setAnchor(next ?? "")}
            aria-label={t(
              kind === "rotation"
                ? "manage.rotation.anchor"
                : "manage.field.start",
            )}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
          />
        </label>

        {kind === "rotation" ? (
          <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
            {t("manage.rotation.perDay")}
            <input
              type="number"
              min={1}
              max={Math.max(1, names.length)}
              step={1}
              data-rotation-per-day
              value={perDay}
              onChange={(event) => setPerDay(event.target.value)}
              className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm tabular-nums text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
            />
            <span className="leading-tight">
              {t("manage.rotation.perDayHint")}
            </span>
          </label>
        ) : null}

        {kind === "single" ? (
          <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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
        ) : null}

        {kind === "rotation" ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--color-text-muted)]">
              {t("manage.rotation.names")}
            </span>
            {names.map((item, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <span className="w-3 shrink-0 text-center text-[11px] tabular-nums text-[var(--color-text-muted)]">
                  {index + 1}
                </span>
                <input
                  autoFocus={index === 0}
                  data-rotation-name={index}
                  value={item}
                  placeholder={t("manage.rotation.placeholder")}
                  aria-label={t("manage.rotation.names")}
                  onChange={(event) => updateName(index, event.target.value)}
                  className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                />
                <button
                  type="button"
                  data-rotation-remove={index}
                  aria-label={t("manage.rotation.removeAria", {
                    index: index + 1,
                  })}
                  disabled={names.length <= MIN_ROTATION_MEMBERS}
                  onClick={() => removeName(index)}
                  className="shrink-0 rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
                >
                  ×
                </button>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-rotation-add
                disabled={names.length >= MAX_ROTATION_MEMBERS}
                onClick={addName}
                className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
              >
                {t("manage.rotation.add")}
              </button>
              <span className="text-[11px] leading-tight text-[var(--color-text-muted)]">
                {t("manage.rotation.maxHint")}
              </span>
            </div>
          </div>
        ) : null}

        {preview.length > 0 ? (
          <div
            data-rotation-preview
            className="rounded-[var(--radius-control)] bg-[var(--color-surface-2)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--color-text-muted)]"
          >
            <span className="mr-1">{t("manage.rotation.preview")}</span>
            {preview.map((day, index) => (
              <span key={day.date} className="whitespace-nowrap">
                {index > 0 ? " · " : ""}
                <span className="tabular-nums">
                  {format(parseISO(day.date), "MM/dd")}
                </span>{" "}
                {day.label}
              </span>
            ))}
          </div>
        ) : null}

        {visibleError ? (
          <p
            data-new-error
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {t(PLAN_ERROR_KEY[visibleError])}
          </p>
        ) : null}
        {failed ? (
          <p
            data-new-failed
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {t("manage.error.createFailed")}
          </p>
        ) : null}

        {kind === "single" ? (
          <EveryDaysField
            value={everyDays}
            onChange={setEveryDays}
            dataAttribute="new"
          />
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-new-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-new-submit
            disabled={!canSubmit}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
          >
            {t("manage.submit")}
          </button>
        </div>
      </form>
    </div>
  );
}

function EditRotationDialog({
  group,
  tasks,
  today,
  onClose,
}: {
  group: RotationGroup;
  tasks: Task[];
  today: string;
  onClose: () => void;
}) {
  const t = useT();
  const initial = useMemo(
    () =>
      group.taskIds
        .map((taskId) => tasks.find((task) => task.id === taskId))
        .filter((task): task is Task => task !== undefined)
        .map((task) => ({ taskId: task.id, name: task.name })),
    [group.taskIds, tasks],
  );
  const [members, setMembers] = useState<RotationEditMember[]>(initial);
  const [perDay, setPerDay] = useState(() =>
    String(normalizePerDay(group.perDay, initial.length)),
  );
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  const names = members.map((member) => member.name);
  const error = validateRotationNames(names);
  // 全部空白时不立刻飘红；用户清空某一行后才提示。
  const visibleError =
    error === "empty-name" && names.every((name) => name.trim() === "")
      ? null
      : error;
  const canSave = error === null && !submitting;
  const valid = buildRotationIndex([group], tasks).size > 0;
  const perDayValue = normalizePerDay(Number(perDay), members.length);

  const effective = rotationNextCycle(group, today);
  const isFutureGroup = today < group.anchor;

  const preview =
    names.every((name) => name.trim() !== "") &&
    members.length >= MIN_ROTATION_MEMBERS
      ? previewPlan(
          {
            kind: "rotation",
            typeId: "preview",
            anchor: effective,
            names,
            perDay: perDayValue,
          },
          Math.min(Math.ceil(members.length / perDayValue) * 2, 6),
        )
      : [];

  const move = (index: number, offset: number) => {
    setMembers((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) {
        return current;
      }
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const updateName = (index: number, value: string) => {
    setMembers((current) =>
      current.map((member, memberIndex) =>
        memberIndex === index ? { ...member, name: value } : member,
      ),
    );
  };

  const addMember = () => {
    setMembers((current) =>
      current.length >= MAX_ROTATION_MEMBERS
        ? current
        : [...current, { taskId: null, name: "" }],
    );
  };

  const removeMember = (index: number) => {
    setMembers((current) =>
      current.length <= MIN_ROTATION_MEMBERS
        ? current
        : current.filter((_, memberIndex) => memberIndex !== index),
    );
  };

  const stopped = (member: RotationEditMember) => {
    if (member.taskId === null) {
      return false;
    }
    const task = tasks.find((item) => item.id === member.taskId);
    return (
      task !== undefined &&
      !task.intervals.some((interval) => interval.end === null)
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    setSubmitting(true);
    setFailed(false);
    void updateRotationPlan({
      groupId: group.id,
      members,
      perDay: perDayValue,
      today,
    })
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
        aria-label={t("manage.rotation.editTitle")}
        data-edit-rotation
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-[420px] flex-col gap-3 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-popover)]"
      >
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-sm font-semibold">
            {t("manage.rotation.editTitle")}
          </h2>
          <p className="m-0 text-[11px] leading-relaxed text-[var(--color-text-muted)]">
            {t("manage.rotation.editSubtitle")}
          </p>
        </div>

        {!valid ? (
          <p
            data-rotation-invalid
            className="m-0 rounded-[var(--radius-control)] bg-[color-mix(in_srgb,var(--color-warning)_12%,transparent)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--color-warning)]"
          >
            {t("manage.rotation.invalid")}
          </p>
        ) : null}

        <p
          data-rotation-effective
          className="m-0 text-[11px] tabular-nums leading-relaxed text-[var(--color-text-muted)]"
        >
          {isFutureGroup
            ? t("manage.rotation.effectiveFrom", {
                date: format(parseISO(effective), "MM/dd"),
              })
            : t("manage.rotation.effective", {
                date: format(parseISO(effective), "MM/dd"),
                end: format(parseISO(addDays(effective, -1)), "MM/dd"),
              })}
        </p>

        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
          {t("manage.rotation.perDay")}
          <input
            type="number"
            min={1}
            max={Math.max(1, members.length)}
            step={1}
            data-rotation-edit-per-day
            value={perDay}
            onChange={(event) => setPerDay(event.target.value)}
            className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm tabular-nums text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          />
          <span className="leading-tight">
            {t("manage.rotation.perDayHint")}
          </span>
        </label>

        {preview.length > 0 ? (
          <div
            data-edit-rotation-preview
            className="rounded-[var(--radius-control)] bg-[var(--color-surface-2)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--color-text-muted)]"
          >
            <span className="mr-1">{t("manage.rotation.preview")}</span>
            {preview.map((day, index) => (
              <span key={day.date} className="whitespace-nowrap">
                {index > 0 ? " · " : ""}
                <span className="tabular-nums">
                  {format(parseISO(day.date), "MM/dd")}
                </span>{" "}
                {day.label}
              </span>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-[var(--color-text-muted)]">
            {t("manage.rotation.names")}
          </span>
          {members.map((member, index) => (
            <div
              key={index}
              className="flex items-center gap-1"
              data-rotation-edit-row={index}
            >
              <span className="w-3 shrink-0 text-center text-[11px] tabular-nums text-[var(--color-text-muted)]">
                {index + 1}
              </span>
              <input
                data-rotation-edit-name={index}
                value={member.name}
                placeholder={t("manage.rotation.placeholder")}
                aria-label={t("manage.rotation.names")}
                onChange={(event) => updateName(index, event.target.value)}
                className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
              />
              {stopped(member) ? (
                <Chip
                  variant="neutral"
                  data-rotation-stopped={index}
                  title={t("manage.rotation.stopped")}
                >
                  {t("manage.rotation.stoppedShort")}
                </Chip>
              ) : null}
              <button
                type="button"
                data-rotation-up={index}
                aria-label={t("manage.rotation.moveUp", { index: index + 1 })}
                disabled={index === 0}
                onClick={() => move(index, -1)}
                className="shrink-0 rounded-[var(--radius-control)] px-1 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                data-rotation-down={index}
                aria-label={t("manage.rotation.moveDown", { index: index + 1 })}
                disabled={index === members.length - 1}
                onClick={() => move(index, 1)}
                className="shrink-0 rounded-[var(--radius-control)] px-1 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
              >
                ↓
              </button>
              <button
                type="button"
                data-rotation-edit-remove={index}
                aria-label={t("manage.rotation.removeAria", {
                  index: index + 1,
                })}
                disabled={members.length <= MIN_ROTATION_MEMBERS}
                onClick={() => removeMember(index)}
                className="shrink-0 rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
              >
                ×
              </button>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-rotation-edit-add
              disabled={members.length >= MAX_ROTATION_MEMBERS}
              onClick={addMember}
              className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] disabled:opacity-30"
            >
              {t("manage.rotation.add")}
            </button>
            <span className="text-[11px] leading-tight text-[var(--color-text-muted)]">
              {t("manage.rotation.maxHint")}
            </span>
          </div>
        </div>

        {visibleError ? (
          <p
            data-edit-rotation-error
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {t(PLAN_ERROR_KEY[visibleError])}
          </p>
        ) : null}
        {failed ? (
          <p
            data-edit-rotation-failed
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {t("manage.error.rotationSaveFailed")}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-edit-rotation-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-edit-rotation-save
            disabled={!canSave}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
          >
            {t("manage.rotation.save")}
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
    <label className="flex min-w-0 flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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
  "empty-name": "manage.error.rotationEmpty",
  "duplicate-name": "manage.error.rotationDuplicate",
  "too-few-members": "manage.error.rotationTooFew",
  "too-many-members": "manage.error.rotationTooMany",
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
  const update = useTasksStore((state) => state.update);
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
    if (typeId !== (task.typeId ?? task.category)) {
      void update(task.id, { typeId });
    }
    if (latest) {
      void updateInterval(latest.id, {
        start,
        end: openEnded ? null : end || null,
        everyDays: normalizeEveryDays(Number(everyDays)),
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

        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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

        <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
          <input
            type="checkbox"
            data-edit-name-typo
            checked={typoOnly}
            onChange={(event) => setTypoOnly(event.target.checked)}
          />
          {t("manage.nameHistory.typo")}
        </label>

        <div className="text-[11px] text-[var(--color-text-muted)]">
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

        <label className="flex flex-col gap-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
          {t("manage.field.category")}
          <TaskTypePicker
            value={typeId}
            onChange={setTypeId}
            types={types}
            dataAttribute="edit"
          />
        </label>

        {sorted.length > 1 ? (
          <div className="text-[11px] text-[var(--color-text-muted)]">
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
          <label className="flex min-w-0 flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
            {t("manage.field.start")}
            <DateField
              data-edit-start
              value={start || null}
              onChange={(next) => setStart(next ?? "")}
              aria-label={t("manage.field.start")}
              className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)]"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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

        <EveryDaysField
          value={everyDays}
          onChange={setEveryDays}
          dataAttribute="edit"
        />

        <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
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
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {t(INTERVAL_ERROR_KEY[error])}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-edit-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-edit-submit
            disabled={!canSubmit}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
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

        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-text-muted)]">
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

        <p className="m-0 text-[11px] text-[var(--color-text-muted)]">
          {t(mode === "stop" ? "manage.stopHint" : "manage.resumeHint")}
        </p>
        {!valid || error ? (
          <p
            data-interval-error
            className="m-0 text-[11px] text-[var(--color-missed)]"
          >
            {error ?? t("manage.dateInvalid")}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-interval-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-interval-submit
            disabled={!valid}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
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

function ManageTableRow({
  row,
  today,
  rotation,
  rotationGroup,
  onEditRotation,
}: {
  row: ManageRow;
  today: string;
  rotation?: RotationMembership;
  rotationGroup?: RotationGroup;
  onEditRotation: (group: RotationGroup) => void;
}) {
  const t = useT();
  const meta = STATUS_META[row.status];
  const retired = row.status === "disabled";
  const [dialog, setDialog] = useState<"stop" | "resume" | "edit" | null>(
    null,
  );

  const deleteHint = rotationGroup
    ? t(
        rotationGroup.taskIds.length >= 3
          ? "manage.deleteHintGroup"
          : rotationGroup.taskIds.length === 2
            ? "manage.deleteHintDissolve"
            : "manage.deleteHintLastGroup",
        {
          date: format(
            parseISO(rotationNextCycle(rotationGroup, today)),
            "MM/dd",
          ),
        },
      )
    : t("manage.deleteHint");

  return (
    <tr
      data-manage-row={row.task.id}
      data-status={row.status}
      className="border-b border-[var(--color-border)] last:border-b-0 hover:bg-[var(--state-hover)]"
    >
      <td className="px-3 py-2 align-middle">
        <div className="flex min-w-0 items-center gap-2">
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
          {rotation ? (
            <button
              type="button"
              data-rotation-edit={rotation.group.id}
              onClick={() => onEditRotation(rotation.group)}
              className={chipClass(
                "info",
                "md",
                "cursor-pointer hover:opacity-80 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]",
              )}
              title={t("manage.rotation.badgeHint", {
                day: rotation.day + 1,
                days: rotation.dayCount,
              })}
            >
              {t("manage.rotation.badge", {
                index: rotation.index + 1,
                count: rotation.size,
              })}
            </button>
          ) : rotationGroup ? (
            <button
              type="button"
              data-rotation-repair={rotationGroup.id}
              onClick={() => onEditRotation(rotationGroup)}
              className={chipClass(
                "warning",
                "md",
                "cursor-pointer hover:opacity-80 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]",
              )}
              title={t("manage.rotation.invalid")}
            >
              {t("manage.rotation.repair")}
            </button>
          ) : row.everyDays > 1 ? (
            <Chip variant="info" data-every-days={row.everyDays}>
              {t("manage.everyDays", { count: row.everyDays })}
            </Chip>
          ) : null}
          {rotation && rotation.perDay > 1 ? (
            <Chip
              variant="neutral"
              data-rotation-per-day-badge={rotation.perDay}
            >
              {t("manage.rotation.perDayBadge", { count: rotation.perDay })}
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
              className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-active)]"
            >
              {t(row.canStop ? "manage.stop" : "manage.resume")}
            </button>
          ) : null}
          <button
            type="button"
            data-manage-action="edit"
            onClick={() => setDialog("edit")}
            className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-active)]"
          >
            {t("manage.edit")}
          </button>
          <ConfirmDeleteButton
            data-manage-action="delete"
            name={row.task.name}
            description={deleteHint}
            errorMessage={t("manage.deleteFailed")}
            onConfirm={(confirmation) =>
              deleteTaskWithRotationCleanup(
                row.task.id,
                confirmation,
                today,
              )
            }
            className="rounded-[var(--radius-control)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)] hover:text-[var(--color-missed)]"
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

        <label className="flex flex-col gap-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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

        <label className="flex flex-col gap-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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
          <legend className="mb-1 p-0 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
            {t("types.field.color")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {TYPE_COLORS.map((option) => (
              <label
                key={option}
                className={clsx(
                  "flex cursor-pointer items-center gap-1 rounded-[var(--radius-pill)] border px-2 py-0.5 text-[var(--text-2xs)]",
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
            className="m-0 text-[var(--text-2xs)] text-[var(--color-missed)]"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex justify-end gap-1.5">
          <button
            type="button"
            data-type-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[var(--text-2xs)] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-type-submit
            disabled={!canSubmit || pending}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[var(--text-2xs)] font-semibold text-white disabled:opacity-40"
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
  const assignType = useTasksStore((state) => state.assignType);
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
      await assignType([...selected], targetId);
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
        <p className="m-0 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
          {t("types.moveOutHint")}
        </p>

        <div className="flex items-center gap-2 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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
          <p className="m-0 py-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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
                    <span className="shrink-0 text-[10px] text-[var(--color-text-muted)]">
                      {t("manage.status.disabled")}
                    </span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
        )}

        <label className="flex flex-col gap-1 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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

        <div className="flex items-start gap-1 rounded-[var(--radius-control)] bg-[var(--color-surface-2)] p-2 text-[var(--text-2xs)] leading-normal text-[var(--color-text-tertiary)]">
          <span aria-hidden="true">ⓘ</span>
          <span>{t("types.moveOutNote")}</span>
        </div>

        {error ? (
          <p className="m-0 text-[var(--text-2xs)] text-[var(--color-missed)]">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-[var(--text-2xs)] tabular-nums text-[var(--color-text-muted)]">
            {t("types.selectedCount", { count: selected.size })}
          </span>
          <button
            type="button"
            data-move-out-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[var(--text-2xs)] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="submit"
            data-move-out-submit
            disabled={selected.size === 0 || targetId === "" || pending}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[var(--text-2xs)] font-semibold text-white disabled:opacity-40"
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
  const assignType = useTasksStore((state) => state.assignType);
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
      await assignType([...selected], target.id);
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
        <p className="m-0 text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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
            className="shrink-0 rounded-[var(--radius-control)] px-2 py-1 text-[var(--text-2xs)] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {allSelected ? t("types.clearAll") : t("types.selectAll")}
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border)]">
          {filtered.length === 0 ? (
            <p className="m-0 px-3 py-6 text-center text-[var(--text-2xs)] text-[var(--color-text-muted)]">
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
                  <span className="shrink-0 text-[10px] text-[var(--color-text-muted)]">
                    {currentType}
                  </span>
                </label>
              );
            })
          )}
        </div>

        {error ? (
          <p className="m-0 text-[var(--text-2xs)] text-[var(--color-missed)]">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-[var(--text-2xs)] tabular-nums text-[var(--color-text-muted)]">
            {t("types.selectedCount", { count: selected.size })}
          </span>
          <button
            type="button"
            data-assign-cancel
            onClick={onClose}
            className="rounded-[var(--radius-control)] px-2.5 py-1 text-[var(--text-2xs)] text-[var(--color-text-muted)] hover:bg-[var(--state-hover)]"
          >
            {t("manage.cancel")}
          </button>
          <button
            type="button"
            data-assign-submit
            disabled={selected.size === 0 || pending}
            onClick={() => void submit()}
            className="rounded-[var(--radius-control)] bg-[var(--color-voluntary)] px-2.5 py-1 text-[var(--text-2xs)] font-semibold text-white disabled:opacity-40"
          >
            {t("types.addSelected", { count: selected.size })}
          </button>
        </div>
      </div>
    </div>
  );
}
