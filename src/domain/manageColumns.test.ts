import { describe, expect, it } from "vitest";

import {
  DEFAULT_MANAGE_COLUMN_WIDTHS,
  MANAGE_COLUMNS,
  MAX_MANAGE_COLUMN_WIDTHS,
  MIN_MANAGE_COLUMN_WIDTHS,
  resetColumnWidth,
  resizeBoundary,
  sanitizeManageColumnWidths,
} from "./manageColumns";

const DEFAULTS = [...DEFAULT_MANAGE_COLUMN_WIDTHS];
const total = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0);

describe("manageColumnWidths", () => {
  it("keeps five columns, sums to 100, and defaults inside the limits", () => {
    expect(MANAGE_COLUMNS).toEqual([
      "task",
      "start",
      "end",
      "status",
      "actions",
    ]);
    expect(DEFAULTS).toHaveLength(5);
    expect(total(DEFAULTS)).toBe(100);
    DEFAULTS.forEach((width, index) => {
      expect(width).toBeGreaterThanOrEqual(MIN_MANAGE_COLUMN_WIDTHS[index]);
      expect(width).toBeLessThanOrEqual(MAX_MANAGE_COLUMN_WIDTHS[index]);
    });
  });

  it("accepts a valid stored array", () => {
    expect(sanitizeManageColumnWidths([25, 14, 14, 17, 30])).toEqual([
      25, 14, 14, 17, 30,
    ]);
  });

  it("migrates the old six-column array by dropping the type column", () => {
    expect(sanitizeManageColumnWidths([20, 11, 15, 15, 16, 23])).toEqual([
      22.47, 16.85, 16.85, 17.98, 25.85,
    ]);
  });

  it("falls back to defaults for wrong shapes and bad values", () => {
    expect(sanitizeManageColumnWidths(undefined)).toEqual(DEFAULTS);
    expect(sanitizeManageColumnWidths("20,11,15,15,16,23")).toEqual(DEFAULTS);
    expect(sanitizeManageColumnWidths([20, 11, 15, 15])).toEqual(DEFAULTS);
    expect(sanitizeManageColumnWidths([20, 11, 15, 15, Number.NaN])).toEqual(
      DEFAULTS,
    );
    expect(sanitizeManageColumnWidths([20, 11, 15, 15, 2])).toEqual(DEFAULTS);
  });

  it("scales a drifted sum back to 100", () => {
    const scaled = sanitizeManageColumnWidths([48, 32, 32, 36, 52]);

    expect(total(scaled)).toBeCloseTo(100, 5);
    expect(scaled).toEqual([24, 16, 16, 18, 26]);
  });

  it("moves width across one boundary and leaves the rest alone", () => {
    const next = resizeBoundary(DEFAULTS, 1, 2);

    expect(next).toEqual([24, 18, 14, 18, 26]);
    expect(total(next)).toBe(100);
  });

  it("stops at the right column minimum", () => {
    expect(resizeBoundary(DEFAULTS, 1, -100)).toEqual([24, 20, 12, 18, 26]);
  });

  it("stops the left column when the right column hits its minimum", () => {
    expect(resizeBoundary([20, 30, 20, 14, 16], 0, 100)).toEqual([
      38, 12, 20, 14, 16,
    ]);
  });

  it("ignores boundaries outside the table", () => {
    expect(resizeBoundary(DEFAULTS, -1, 4)).toEqual(DEFAULTS);
    expect(resizeBoundary(DEFAULTS, MANAGE_COLUMNS.length - 1, 4)).toEqual(
      DEFAULTS,
    );
  });

  it("ignores a non-finite drag delta", () => {
    expect(resizeBoundary(DEFAULTS, 1, Number.NaN)).toEqual(DEFAULTS);
  });

  it("resets a column to its default and spreads the difference", () => {
    const dragged = [24, 20, 12, 18, 26];

    const next = resetColumnWidth(dragged, 1);

    expect(next[1]).toBe(DEFAULT_MANAGE_COLUMN_WIDTHS[1]);
    expect(total(next)).toBeCloseTo(100, 5);
    next.forEach((width, index) => {
      expect(width).toBeGreaterThanOrEqual(MIN_MANAGE_COLUMN_WIDTHS[index]);
      expect(width).toBeLessThanOrEqual(MAX_MANAGE_COLUMN_WIDTHS[index]);
    });
    expect(next[0]).toBeGreaterThan(dragged[0]);
    expect(next[4]).toBeGreaterThan(dragged[4]);
  });

  it("leaves defaults untouched when resetting an unchanged column", () => {
    expect(resetColumnWidth(DEFAULTS, 3)).toEqual(DEFAULTS);
  });

  it("keeps the reset column exact even when it is the widest", () => {
    const wideActions = [12, 12, 12, 13, 51];

    const next = resetColumnWidth(wideActions, 4);

    expect(next[4]).toBe(DEFAULT_MANAGE_COLUMN_WIDTHS[4]);
    expect(total(next)).toBeCloseTo(100, 5);
  });

  it("takes the difference from the only column with room left", () => {
    const squeezed = [12, 12, 12, 13, 51];

    const next = resetColumnWidth(squeezed, 0);

    expect(next[0]).toBe(DEFAULT_MANAGE_COLUMN_WIDTHS[0]);
    expect(next[4]).toBeLessThan(squeezed[4]);
    expect(total(next)).toBeCloseTo(100, 5);
  });
});
