import type { MessageKey } from "../shared/i18n";
import type { TodayData } from "../stores/selectors/today";
import { typeColorVar, typeDisplayName } from "../ui/taskType";

// 与任务管理的难度色点一致。
const levels = [
  ["sort.level1", "var(--color-emerald-500)"],
  ["sort.level2", "var(--color-sky-500)"],
  ["sort.level3", "var(--color-amber-400)"],
  ["sort.level4", "var(--color-orange-500)"],
  ["sort.level5", "var(--color-rose-500)"],
] as const;

/** 今日和挂件的组头与顶部小计使用相同的名称、颜色和折叠键。 */
export function todaySections(data: TodayData, t: (key: MessageKey) => string, collapsed: Set<string>) {
  if (data.difficultyGroups) {
    return data.difficultyGroups.map((group) => {
      const [label, color] = levels[group.level - 1];
      return {
        id: `difficulty:${group.level}`, group, title: t(label), color,
        hidden: false, cycle: null,
      };
    });
  }
  return data.groups.map((group) => ({
    id: group.type.id, group, title: typeDisplayName(group.type, t),
    color: typeColorVar(group.type), cycle: group.type.cycle,
    hidden: group.path.slice(0, -1).some((ancestor) => collapsed.has(ancestor.id)),
  }));
}
