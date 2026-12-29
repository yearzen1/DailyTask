interface Rankable {
  id: string;
  createdAt: string;
  order?: number;
}

/** 未初始化时沿用原顺序；新增条目按创建时间追加。 */
export function byDifficulty<T>(
  items: readonly T[],
  order: readonly string[] | null,
  itemOf: (item: T) => Rankable,
): T[] {
  if (order === null) return [...items];
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((left, right) => {
    const a = itemOf(left);
    const b = itemOf(right);
    return (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length)
      || a.createdAt.localeCompare(b.createdAt)
      || (a.order ?? 0) - (b.order ?? 0)
      || a.id.localeCompare(b.id);
  });
}
