import { clsx } from "clsx";
import type { HTMLAttributes } from "react";

/**
 * 语义 chip：日期、截止、逾期、状态统一走这里。
 * 颜色只用 tokens.css 的语义色，不在各页面手写 color-mix。
 */
export type ChipVariant =
  | "date"
  | "warning"
  | "danger"
  | "success"
  | "info"
  | "neutral";

const VARIANT_CLASS: Record<ChipVariant, string> = {
  date: "bg-[color-mix(in_srgb,var(--color-text)_5%,transparent)] text-[var(--color-text-muted)]",
  warning:
    "bg-[color-mix(in_srgb,var(--color-warning)_14%,transparent)] text-[var(--color-warning)]",
  danger:
    "bg-[color-mix(in_srgb,var(--color-missed)_12%,transparent)] text-[var(--color-missed)]",
  success:
    "bg-[color-mix(in_srgb,var(--color-voluntary)_12%,transparent)] text-[var(--color-voluntary)]",
  info: "bg-[color-mix(in_srgb,var(--color-forced)_12%,transparent)] text-[var(--color-forced)]",
  neutral: "bg-[var(--state-hover)] text-[var(--color-text-muted)]",
};

const BASE_CLASS =
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-pill)] font-semibold leading-none";
const SIZE_CLASS = {
  md: "h-[18px] px-[7px] text-[11px]",
  sm: "h-4 px-[6px] text-[10px]",
} as const;

/** 给需要可点击语义的元素（如轮换徽标按钮）复用同一套 chip 外观。 */
export function chipClass(
  variant: ChipVariant = "neutral",
  size: "sm" | "md" = "md",
  className?: string,
): string {
  return clsx(BASE_CLASS, SIZE_CLASS[size], VARIANT_CLASS[variant], className);
}

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
  /** 挂件内使用更小的一档。 */
  size?: "sm" | "md";
}

export function Chip({
  variant = "neutral",
  size = "md",
  className,
  children,
  ...rest
}: ChipProps) {
  return (
    <span className={chipClass(variant, size, className)} {...rest}>
      {children}
    </span>
  );
}
