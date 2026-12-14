import type { View } from "./viewRegistry";

/**
 * 跨视图 focus 跳转联动（task-20 批次 3 / 评审建议 9a+9c）。
 *
 * - navigateToView：写入 ?view=&focus= 并广播事件，App 监听后切换视图；
 * - 目标视图在挂载时自行 readFocusFromLocation() 消费 focus（高亮相关面板）；
 * - scrollToAnchor：同视图锚点跳转（决策页内部"现在做什么/离风险多远"等）。
 *
 * 跳转保留上下文：as_of_date 已由顶栏 meta-strip 全局展示，URL 里不重复；
 * focus 参数承载"高亮哪个面板/哪一行"。
 */

const NAVIGATE_EVENT = "fc-navigate-to-view";

export interface ViewNavigationTarget {
  view: View;
  focus?: string | null;
}

export function buildViewUrl(view: View, focus?: string | null): string {
  const params = new URLSearchParams();
  if (view !== "decision") {
    params.set("view", view);
  }
  if (focus) {
    params.set("focus", focus);
  }
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function navigateToView(target: ViewNavigationTarget): void {
  window.history.replaceState(null, "", buildViewUrl(target.view, target.focus));
  window.dispatchEvent(new CustomEvent<ViewNavigationTarget>(NAVIGATE_EVENT, { detail: target }));
}

export function readFocusFromLocation(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const focus = new URLSearchParams(window.location.search).get("focus");
  return focus && focus.trim().length > 0 ? focus.trim() : null;
}

export function onNavigateToView(listener: (target: ViewNavigationTarget) => void): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<ViewNavigationTarget>).detail);
  };
  window.addEventListener(NAVIGATE_EVENT, handler);
  return () => {
    window.removeEventListener(NAVIGATE_EVENT, handler);
  };
}

export function scrollToAnchor(anchorId: string): void {
  const element = document.getElementById(anchorId);
  if (!element) {
    return;
  }
  if (typeof element.scrollIntoView === "function") {
    element.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  window.history.replaceState(null, "", `#${anchorId}`);
}

/** 驱动行 → 指标细项聚焦跳转（评审建议 9a 的 driver→indicator 联动）。 */
export function navigateToIndicatorFocus(indicatorId: string): void {
  navigateToView({ view: "indicators", focus: indicatorId });
}