import { BadgeInfo, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { IndicatorRisk } from "../../types";
import { readFocusFromLocation } from "../../navigation";
import {
  DetailRows,
  GuideList,
  MetricGrid,
  ResponsiveTable,
  StackedTableCell,
  SurfaceHeader
} from "../shared/panelHelpers";
import { indicatorsContent } from "./content";
import { useIndicatorsViewModel } from "./useIndicatorsViewModel";

export default function IndicatorsView({ indicators }: { indicators: IndicatorRisk[] }) {
  // 批次 3 / 建议 9a：跨视图跳转携带 focus 时，高亮并滚动到对应指标行。
  const [focusId] = useState(() => readFocusFromLocation());
  const { summaryMetrics, focusRows, tableRows } = useIndicatorsViewModel({ indicators });

  useEffect(() => {
    if (!focusId) {
      return;
    }
    const row = document.getElementById(`indicator-row-${focusId}`);
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusId]);

  return (
    <section className="workspace">
      <section className="band-grid">
        <section className="surface">
          <SurfaceHeader title="当前指标摘要" icon={Table2} />
          <MetricGrid items={summaryMetrics} />
          <div className="driver-preview">
            <strong>近端最需盯的指标</strong>
            <DetailRows items={focusRows} compact />
          </div>
        </section>

        <section className="surface">
          <SurfaceHeader title="怎么看这页" icon={BadgeInfo} />
          <GuideList rows={indicatorsContent.guideRows} />
        </section>
      </section>

      <section className="surface">
        <SurfaceHeader title="指标细项" icon={Table2} />
        <ResponsiveTable
          className="wide-table xwide-table"
          columns={["指标", "最近读数", "评分依据", "风险分", "历史位置", "指标级质量"]}
          note={indicatorsContent.tableNote}
        >
          {tableRows.map((risk) => (
            <tr
              className={focusId === risk.id ? "table-row-focus" : undefined}
              id={`indicator-row-${risk.id}`}
              key={risk.id}
            >
              <StackedTableCell title={risk.indicatorTitle} details={risk.indicatorDetails} />
              <StackedTableCell title={risk.latestValueTitle} details={risk.latestValueDetail} />
              <StackedTableCell title={risk.basisTitle} details={risk.basisDetails} />
              <StackedTableCell title={risk.scoreTitle} details={risk.scoreDetail} />
              <StackedTableCell
                title={risk.percentileTitle}
                details={risk.percentileDetail}
              />
              <StackedTableCell title={risk.qualityTitle} details={risk.qualityDetails} />
            </tr>
          ))}
        </ResponsiveTable>
      </section>
    </section>
  );
}
