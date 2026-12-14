import { useEffect, useState } from "react";

import { navigateToView, scrollToAnchor } from "../navigation";
import type { View } from "../viewRegistry";
import { RiskLevelChip, type RiskChipScale } from "./RiskLevelChip";

/**
 * Sticky 档位状态条（task-20 批次 4 / 评审建议 9b，用户确认 Q3=滚过首屏才出现）。
 *
 * - 仅 decision / drivers / indicators 三个长页视图启用；
 * - 滚过首屏锚点（decision=#decision-hero，其它视图=首个 section）后出现，36px 细条；
 * - 内容：档位芯片（参考态带角标）+ 口径日期 + [回到主结论]；不重复顶栏 meta-strip 其它信息；
 * - assessment 未就绪时不渲染（不破坏恢复面板路径）。
 */

const STICKY_BAR_VIEWS: View[] = ["decision", "drivers", "indicators"];

/** 纯函数：滚过首屏锚点底部附近才显示。 */
export function shouldShowStickyStageBar(scrollY: number, anchorBottom: number): boolean {
  return scrollY > anchorBottom - 48;
}

export default function StickyStageBar({
  view,
  chip,
  asOfDate
}: {
  view: View;
  chip?: {
    scale: RiskChipScale;
    level: string;
    label: string;
    auditOnly?: boolean;
  } | null;
  asOfDate?: string | null;
}) {
  const [visible, setVisible] = useState(false);
  const enabled = STICKY_BAR_VIEWS.includes(view);

  useEffect(() => {
    if (!enabled) {
      setVisible(false);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const anchor =
        view === "decision"
          ? document.getElementById("decision-hero")
          : document.querySelector(".workspace > section");
      if (!anchor) {
        setVisible(false);
        return;
      }
      const anchorBottom = anchor.getBoundingClientRect().bottom + window.scrollY;
      if (anchorBottom <= 0) {
        // jsdom / 尚未布局：拿不到真实布局信息时不显示（真实浏览器中 hero 必有正高度）
        setVisible(false);
        return;
      }
      setVisible(shouldShowStickyStageBar(window.scrollY, anchorBottom));
    };
    const schedule = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [enabled, view]);

  if (!enabled || !chip) {
    return null;
  }

  return (
    <div
      aria-hidden={!visible}
      className={`sticky-stage-bar${visible ? " visible" : ""}`}
      role="region"
      aria-label="常驻风险档位条"
    >
      <RiskLevelChip
        auditOnly={chip.auditOnly}
        className="sticky-stage-chip"
        label={chip.label}
        level={chip.level}
        scale={chip.scale}
        title="当前风险档位（与顶栏主结论一致）"
      />
      <span className="sticky-stage-date">评估口径日期 {asOfDate ?? "—"}</span>
      <button
        className="sticky-stage-back"
        onClick={() => {
          if (view === "decision") {
            scrollToAnchor("decision-hero");
          } else {
            navigateToView({ view: "decision" });
          }
        }}
        title={
          view === "decision"
            ? "滚回首屏主结论"
            : "切回决策面板查看主结论"
        }
        type="button"
      >
        回到主结论 ↑
      </button>
    </div>
  );
}