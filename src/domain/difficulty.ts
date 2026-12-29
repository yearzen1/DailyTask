import type { Task } from "./types";

/** 未初始化时沿用输入的类型顺序；新任务按创建时间追加。 */
export function byDifficulty<T>(
  items: readonly T[],
  order: readonly string[] | null,
  taskOf: (item: T) => Task,
): T[] {
  if (order === null) return [...items];
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((left, right) => {
    const a = taskOf(left);
    const b = taskOf(right);
    return (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length)
      || a.createdAt.localeCompare(b.createdAt)
      || a.order - b.order
      || a.id.localeCompare(b.id);
  });
}
