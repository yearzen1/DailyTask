import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS } from "../domain/types";
import type { SqlDatabase } from "./client";
import {
  getSettings,
  sanitizeSettings,
  setSetting,
} from "./settings";

const noopDb: SqlDatabase = {
  select: async <T>() => [] as T,
  execute: async () => ({ rowsAffected: 0 }),
};

describe("sanitizeSettings", () => {
  it("distinguishes a legacy minute-only setting from an explicit 00:30", () => {
    expect(sanitizeSettings({ dayStartMinute: 30 }).dayStartHour).toBe(4);
    expect(sanitizeSettings({ dayStartHour: 0, dayStartMinute: 30 }).dayStartHour).toBe(0);
  });
  it("preserves legacy hours and accepts only whole minutes from 0 to 59", () => {
    expect(sanitizeSettings({ dayStartHour: 21 })).toMatchObject({
      dayStartHour: 21, dayStartMinute: 0,
    });
    expect(sanitizeSettings({ dayStartMinute: 59 }).dayStartMinute).toBe(59);
    for (const dayStartMinute of [-1, 60, 2.5, "30", null]) {
      expect(sanitizeSettings({ dayStartMinute }).dayStartMinute).toBe(0);
    }
  });
  it("keeps only integer levels in range", () => {
    expect(sanitizeSettings({
      difficultyLevels: { a: 1, b: 0, c: 6, d: "2", e: 2.5, f: 5 },
      todoDifficultyLevels: [1],
    })).toMatchObject({ difficultyLevels: { a: 1, f: 5 }, todoDifficultyLevels: {} });
  });
  it("restores independent sort modes and validates the shared ranking", () => {
    expect(sanitizeSettings({
      todaySort: "difficulty", widgetSort: "invalid", difficultyOrder: ["b", "a"],
    })).toMatchObject({ todaySort: "difficulty", widgetSort: "type", difficultyOrder: ["b", "a"] });
    expect(sanitizeSettings({ widgetSort: "difficulty", difficultyOrder: [1] }))
      .toMatchObject({ widgetSort: "difficulty", todaySort: "type", difficultyOrder: null });
  });
  it("falls back to defaults when storage is empty", () => {
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it("merges valid fields and ignores unknown or bad values", () => {
    const settings = sanitizeSettings({
      theme: "dark",
      language: "en",
      gridZoom: 40,
      autoSettleMissed: false,
      dayStartHour: 25,
      unknown: "ignored",
    });

    expect(settings.theme).toBe("dark");
    expect(settings.language).toBe("en");
    expect(settings.gridZoom).toBe(40);
    expect(settings.autoSettleMissed).toBe(false);
    expect(settings.dayStartHour).toBe(DEFAULT_SETTINGS.dayStartHour);
    expect(settings.autoLaunch).toBe(DEFAULT_SETTINGS.autoLaunch);
  });

  it("falls back for an unsupported language", () => {
    expect(sanitizeSettings({ language: "fr" }).language).toBe(
      DEFAULT_SETTINGS.language,
    );
  });

  it("clamps gridZoom into [14, 44]", () => {
    expect(sanitizeSettings({ gridZoom: 4 }).gridZoom).toBe(14);
    expect(sanitizeSettings({ gridZoom: 100 }).gridZoom).toBe(44);
  });

  it("keeps a string navOrder and rejects mixed values", () => {
    const order = ["settings", "today", "grid", "todos", "manage", "stats"];

    expect(sanitizeSettings({ navOrder: order }).navOrder).toEqual(order);
    expect(sanitizeSettings({ navOrder: ["today", 3] }).navOrder).toEqual([]);
  });

  it("keeps a valid manage column layout and rejects broken ones", () => {
    const widths = [25, 14, 14, 17, 30];

    expect(sanitizeSettings({ manageColumnWidths: widths }).manageColumnWidths)
      .toEqual(widths);
    expect(
      sanitizeSettings({ manageColumnWidths: [20, 11, 15] })
        .manageColumnWidths,
    ).toEqual(DEFAULT_SETTINGS.manageColumnWidths);
    expect(
      sanitizeSettings({ manageColumnWidths: "20,11,15,15,16,23" })
        .manageColumnWidths,
    ).toEqual(DEFAULT_SETTINGS.manageColumnWidths);
  });

  it("scales drifted manage column widths back to 100", () => {
    const settings = sanitizeSettings({
      manageColumnWidths: [40, 22, 30, 30, 32, 46],
    });

    expect(
      settings.manageColumnWidths.reduce((sum, width) => sum + width, 0),
    ).toBeCloseTo(100, 5);
  });

  it("ignores legacy rotationGroups from old settings", () => {
    const settings = sanitizeSettings({
      rotationGroups: [
        {
          id: "g1",
          anchor: "2026-12-14",
          perDay: 2,
          taskIds: ["a", "b", "c"],
        },
      ],
    }) as unknown as Record<string, unknown>;

    expect(settings.rotationGroups).toBeUndefined();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });
});

describe("getSettings", () => {
  it("parses stored JSON and tolerates a broken row", async () => {
    const db: SqlDatabase = {
      select: async <T>() =>
        [
          { key: "theme", value: '"light"' },
          { key: "gridZoom", value: "28" },
          { key: "dayStartHour", value: "not-json" },
        ] as T,
      execute: async () => ({ rowsAffected: 0 }),
    };

    const settings = await getSettings(db);

    expect(settings.theme).toBe("light");
    expect(settings.gridZoom).toBe(28);
    expect(settings.dayStartHour).toBe(DEFAULT_SETTINGS.dayStartHour);
  });
});

describe("setSetting", () => {
  it("upserts the JSON encoded value", async () => {
    const executed: unknown[][] = [];
    const db: SqlDatabase = {
      ...noopDb,
      execute: async (_query, values = []) => {
        executed.push(values);
        return { rowsAffected: 1 };
      },
    };

    await setSetting(db, "dayStartHour", 6);

    expect(executed[0]).toEqual(["dayStartHour", "6"]);
  });
});
