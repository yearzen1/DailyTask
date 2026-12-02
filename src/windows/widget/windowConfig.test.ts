import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { CAPSULE_HEIGHT, CAPSULE_WIDTH } from "./capsule";

interface WindowConfig {
  label: string;
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  decorations?: boolean;
  transparent?: boolean;
  alwaysOnTop?: boolean;
  skipTaskbar?: boolean;
  dragDropEnabled?: boolean;
  url?: string;
}

const readJson = (path: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8")) as {
    app: { windows: WindowConfig[] };
  };

const readRust = (...paths: string[]) =>
  paths
    .map((path) => readFileSync(resolve(process.cwd(), path), "utf8"))
    .join("\n")
    .replace(/\r\n/g, "\n");

describe("widget window config", () => {
  it("keeps the main window size budget", () => {
    const main = readJson("src-tauri/tauri.conf.json").app.windows.find(
      (window) => window.label === "main",
    );

    expect(main).toMatchObject({
      width: 1080,
      height: 720,
      minWidth: 900,
      minHeight: 640,
    });
  });

  it("disables Tauri's native drag drop so HTML5 drag works on Windows", () => {
    const main = readJson("src-tauri/tauri.conf.json").app.windows.find(
      (window) => window.label === "main",
    );

    expect(main?.dragDropEnabled).toBe(false);
  });

  it("creates the widget on demand instead of keeping a second WebView alive", () => {
    const widget = readJson("src-tauri/tauri.conf.json").app.windows.find(
      (window) => window.label === "widget",
    );
    const rust = readFileSync(
      resolve(process.cwd(), "src-tauri/src/lib.rs"),
      "utf8",
    ).replace(/\r\n/g, "\n");

    expect(widget).toBeUndefined();
    expect(rust).toContain('WIDGET_WINDOW,\n            WebviewUrl::App("index.html?window=widget".into())');
    expect(rust).toContain(`.inner_size(${CAPSULE_WIDTH}.0, ${CAPSULE_HEIGHT}.0)`);
    expect(rust).toContain(".resizable(false)");
    expect(rust).toContain(".decorations(false)");
    expect(rust).toContain(".transparent(true)");
    expect(rust).toContain(".always_on_top(true)");
    expect(rust).toContain(".skip_taskbar(true)");
  });

  it("grants the widget and menu windows the same capabilities as main", () => {
    const capabilities = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "src-tauri/capabilities/default.json"),
        "utf8",
      ),
    ) as { windows: string[] };

    expect(capabilities.windows).toEqual(["main", "widget", "widget-menu"]);
  });

  it("keeps the widget menu in its own transparent window", () => {
    const rust = readRust(
      "src-tauri/src/lib.rs",
      "src-tauri/src/widget_menu/mod.rs",
      "src-tauri/src/widget_menu/window.rs",
    );

    expect(rust).toContain(
      'WebviewUrl::App("index.html?window=widget-menu".into())',
    );
    expect(rust).toContain(".transparent(true)");
    expect(rust).toContain(".always_on_top(true)");
    expect(rust).toContain(".skip_taskbar(true)");
    // 窗口只建一次：预热时隐藏，之后复用并推送新请求。
    expect(rust).toContain(".visible(false)");
    expect(rust).toContain("fn ensure_widget_menu");
    expect(rust).toContain("fn destroy_widget_menu");
    expect(rust).toContain("WIDGET_MENU_OPEN_EVENT");
  });

  it("keeps the menu request machine free of the window framework", () => {
    const session = readRust("src-tauri/src/widget_menu/session.rs");
    const service = readRust("src-tauri/src/widget_menu/mod.rs");

    // 纯状态机不碰框架，可脱离窗口单测。
    expect(session).not.toContain("use tauri");
    expect(session).not.toContain("tauri::");
    // 端口定义不泄漏外层类型。
    expect(service).toContain("trait MenuHost");
    expect(service).not.toContain("WebviewWindow");
    expect(service).not.toContain("PhysicalPosition");
  });

  it("drops the old read-the-last-payload entry points", () => {
    const rust = readRust("src-tauri/src/lib.rs");

    expect(rust).not.toContain("read_widget_menu");
    expect(rust).not.toContain("fn create_widget_menu_window");
    expect(rust).toContain("fn widget_menu_ready");
  });
});
