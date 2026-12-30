interface Rankable {
  id: string;
  createdAt: string;
  order?: number;
}

export function levelOf(levels: Record<string, number>, id: string): number {
  return Object.hasOwn(levels, id) ? levels[id] : 3;
}

/** 先按等级，同级沿用原顺序；新增条目按创建时间追加。 */
export function byDifficulty<T>(
  items: readonly T[],
  order: readonly string[] | null,
  itemOf: (item: T) => Rankable,
  levels: Record<string, number>,
): T[] {
  const rank = new Map(order?.map((id, index) => [id, index]));
  return [...items].sort((left, right) => {
    const a = itemOf(left);
    const b = itemOf(right);
    const difference = levelOf(levels, a.id) - levelOf(levels, b.id);
    if (difference || order === null) return difference;
    return (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length)
      || a.createdAt.localeCompare(b.createdAt)
      || (a.order ?? 0) - (b.order ?? 0)
      || a.id.localeCompare(b.id);
  });
}
