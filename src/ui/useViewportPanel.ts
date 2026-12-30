import { useLayoutEffect, useRef, type RefObject } from "react";

export type PanelAnchor =
  | { x: number; y: number }
  | HTMLElement
  | RefObject<HTMLElement | null>;

/** 按钮右对齐，右键菜单优先从鼠标位置向右下展开。 */
export function useViewportPanel(anchor?: PanelAnchor, gap = 4) {
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !anchor) return;
    const trigger = "current" in anchor ? anchor.current : anchor;
    if (!trigger) return;
    const position = (event?: Event) => {
      if (event?.type === "scroll" && event.target instanceof Node && panel.contains(event.target)) return;
      const margin = 8;
      const right = window.innerWidth - margin;
      const bottom = window.innerHeight - margin;
      const rect = trigger instanceof HTMLElement
        ? trigger.getBoundingClientRect()
        : new DOMRect(trigger.x, trigger.y, 0, 0);
      // 先解除上次缩放施加的高度限制，测量完整内容。
      panel.style.maxHeight = "";
      const { width, height } = panel.getBoundingClientRect();
      const offset = trigger instanceof HTMLElement ? gap : 0;
      const upperEnd = Math.min(rect.top - offset, bottom);
      const lowerStart = Math.max(rect.bottom + offset, margin);
      const above = upperEnd - margin;
      const below = bottom - lowerStart;
      const flip = height > below && above > below;
      const available = Math.max(0, flip ? above : below);
      const top = flip ? upperEnd - Math.min(height, available) : lowerStart;
      const left = !(trigger instanceof HTMLElement) && rect.left + width <= right
        ? rect.left
        : Math.min(rect.right, right) - width;
      panel.style.maxHeight = `${available}px`;
      panel.style.left = `${Math.max(margin, left)}px`;
      panel.style.top = `${top}px`;
    };
    position();
    window.addEventListener("resize", position);
    if (trigger instanceof HTMLElement) {
      window.addEventListener("scroll", position, true);
    }
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor, gap]);
  return panelRef;
}

export const viewportPanelClass = "fixed max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain";

export function isPanelScroll(event: Event) {
  return event.target instanceof Element &&
    !!event.target.closest("[data-viewport-panel]");
}
