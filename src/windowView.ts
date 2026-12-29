import type { WindowTarget } from "./windows/windowTarget";

export async function loadWindowView(target: WindowTarget) {
  switch (target) {
    case "widget-menu":
      return (await import("./windows/widget/WidgetMenuWindow")).WidgetMenuWindow;
    case "widget":
      return (await import("./windows/widget/Widget")).Widget;
    case "main":
      return (await import("./App")).default;
  }
}
