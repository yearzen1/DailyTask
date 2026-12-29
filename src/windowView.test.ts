import { expect, it, vi } from "vitest";
import { loadWindowView } from "./windowView";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./App", () => ({ default: loaded("main") }));
vi.mock("./windows/widget/Widget", () => ({ Widget: loaded("widget") }));
vi.mock("./windows/widget/WidgetMenuWindow", () => ({ WidgetMenuWindow: loaded("widget-menu") }));

it("imports only the requested window until another view is requested", async () => {
  loaded.mockImplementation((name) => () => name);
  for (const target of ["widget-menu", "widget", "main"] as const) {
    const component = await loadWindowView(target);
    expect(component).toBeTypeOf("function");
    expect(loaded).toHaveBeenCalledExactlyOnceWith(target);
    loaded.mockClear();
  }
});
