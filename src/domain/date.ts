import {
  addDays as addDaysFns,
  differenceInCalendarDays,
  format,
  parseISO,
} from "date-fns";
import type { Settings } from "./types";

export const DATE_FORMAT = "yyyy-MM-dd";

/** 本地时区的 YYYY-MM-DD，禁止直接 toISOString()（会跳 UTC 日期）。 */
export function formatDate(date: Date): string {
  const year = date.getFullYear();
  if (!(year >= 1000 && year <= 9999)) return format(date, DATE_FORMAT);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year}-${month < 10 ? "0" : ""}${month}-${day < 10 ? "0" : ""}${day}`;
}

/** 是否为真实存在的 YYYY-MM-DD；2026-13-01、2026/12/14 都返回 false。 */
export function isDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = parseISO(value);
  return !Number.isNaN(date.getTime()) && formatDate(date) === value;
}

export type DayStart = Pick<Settings, "dayStartHour" | "dayStartMinute">;

/** 正午及以前是当天的开始，下午和晚上是次日的开始。 */
export function startsTomorrow(start: DayStart): boolean {
  return start.dayStartHour * 60 + start.dayStartMinute > 12 * 60;
}

/** 按本地钟表时间比较，避免夏令时改变一天的实际时长。 */
export function logicalToday(now: Date, start: DayStart): string {
  const minute = now.getHours() * 60 + now.getMinutes();
  const reached = minute >= start.dayStartHour * 60 + start.dayStartMinute;
  if (startsTomorrow(start)) {
    return formatDate(reached ? addDaysFns(now, 1) : now);
  }
  return formatDate(reached ? now : addDaysFns(now, -1));
}

export function addDays(date: string, days: number): string {
  return formatDate(addDaysFns(parseISO(date), days));
}

// 只缓存日历序号，不共享可变 Date。每次跨过上限清空，避免浏览历史时无界增长。
const dayNumbers = new Map<string, number>();
const epoch = new Date(1970, 0, 1);
function dayNumber(date: string): number {
  const cached = dayNumbers.get(date);
  if (cached !== undefined) return cached;
  const value = differenceInCalendarDays(parseISO(date), epoch);
  if (dayNumbers.size >= 2048) dayNumbers.clear();
  dayNumbers.set(date, value);
  return value;
}

/** later - earlier，按日历天算，不受时分秒影响。 */
export function diffDays(later: string, earlier: string): number {
  return dayNumber(later) - dayNumber(earlier);
}

/** 闭区间 [start, end] 的日期列表。 */
export function range(start: string, end: string): string[] {
  const dates: string[] = [];
  const cursor = parseISO(start);
  for (let date = start; date <= end; date = formatDate(cursor)) {
    dates.push(date);
    if (date === end) break;
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}
