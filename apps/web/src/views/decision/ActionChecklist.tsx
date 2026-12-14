import { ListChecks } from "lucide-react";

import { humanizeNarrativeCopy } from "../../format";
import { scrollToAnchor } from "../../navigation";
import type { AssessmentSnapshot, PostureGuidance } from "../../types";
import { BulletList, RuleBox, SurfaceHeader } from "../shared/panelHelpers";
import { displayedUpgradeCondition } from "./panels";
import { currentMvpRiskState, mvpProbabilityInputIsAuditOnly } from "./mvpRiskState";

/**
 * 批次 3 / 建议 11：把"现在该做什么"聚合成一张清单卡——盯什么 / 备什么 / 什么条件下改口。
 * 全部复用现有数据（changeWatchList、position_guidance.actions、MVP next_actions、
 * upgrade/downgrade condition），不引入新后端字段；参考态下自动切换为 MVP 规则层文案。
 */

function firstSentence(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const match = trimmed.match(/^[^。！？]+[。！？]?/u);
  return match ? match[0].trim() : trimmed;
}

export function DecisionActionChecklist({
  assessment,
  posture,
  nextWatchItems
}: {
  assessment: AssessmentSnapshot;
  posture: PostureGuidance;
  nextWatchItems: string[];
}) {
  const auditOnly = mvpProbabilityInputIsAuditOnly(assessment);
  const mvpState = currentMvpRiskState(assessment);
  // 批次 4 / 建议 10a：原 OperatorBrief"现在做什么"卡的治理模式文案落点。
  const governanceCopy = auditOnly
    ? "观察，不自动交易"
    : assessment.position_guidance.governance.auto_execution_allowed
      ? "可执行前复核"
      : "人工复核后执行";
  const watchItems = nextWatchItems.slice(0, 3);
  const prepareItems = (
    auditOnly ? mvpState.next_actions : assessment.position_guidance.actions
  )
    .slice(0, 3)
    .map(humanizeNarrativeCopy);
  const upgradeLine = firstSentence(
    humanizeNarrativeCopy(displayedUpgradeCondition(assessment, posture))
  );
  const downgradeLine = firstSentence(humanizeNarrativeCopy(posture.downgrade_condition));

  return (
    <section className="surface action-checklist-surface" id="action-checklist">
      <SurfaceHeader title="本周行动清单" icon={ListChecks} />
      <p className="action-checklist-intro">
        把“现在该做什么”聚合成三组：盯什么、备什么、什么条件下改口。这里是各面板结论的导航汇总，
        不是新增判断；执行细节以对应面板原文和人工确认为准。
      </p>
      <p className="action-checklist-governance">
        当前治理模式：<strong>{governanceCopy}</strong>。
      </p>

      {auditOnly ? (
        <RuleBox label="参考态">
          当前正式概率只作参考，本清单按 MVP 规则层生成：主看规则层结论、关键数据新鲜度和事件确认。
        </RuleBox>
      ) : null}

      <div className="action-checklist-group">
        <div className="action-checklist-group-head">
          <strong>盯什么</strong>
          <button
            onClick={() => {
              scrollToAnchor("today-week-changes");
            }}
            title="跳到“今日与本周变化”看明细"
            type="button"
          >
            看变化明细 →
          </button>
        </div>
        {watchItems.length > 0 ? (
          <BulletList compact items={watchItems} />
        ) : (
          <RuleBox label="当前状态">当前没有需要单独盯的变化项。</RuleBox>
        )}
      </div>

      <div className="action-checklist-group">
        <div className="action-checklist-group-head">
          <strong>备什么</strong>
          <button
            onClick={() => {
              scrollToAnchor("action-plan");
            }}
            title="跳到“组合动作建议”看预算与边界"
            type="button"
          >
            看组合动作建议 →
          </button>
        </div>
        {prepareItems.length > 0 ? (
          <BulletList compact items={prepareItems} />
        ) : (
          <RuleBox label="当前状态">当前没有额外的准备动作。</RuleBox>
        )}
      </div>

      <div className="action-checklist-group">
        <div className="action-checklist-group-head">
          <strong>什么条件下改口</strong>
          <button
            onClick={() => {
              scrollToAnchor("execution-clauses");
            }}
            title="跳到“当前执行条款”看触发与阻断"
            type="button"
          >
            看执行条款 →
          </button>
        </div>
        <ul className="action-checklist-conditions">
          {upgradeLine ? <li>升级：{upgradeLine}</li> : null}
          {downgradeLine ? <li>降级：{downgradeLine}</li> : null}
          {!upgradeLine && !downgradeLine ? <li>当前没有给出明确的升降级条件。</li> : null}
        </ul>
      </div>

      <small className="action-checklist-footnote">
        清单是聚合导航，不是自动交易信号；任何动作仍需人工确认，当前版本不自动执行。
      </small>
    </section>
  );
}