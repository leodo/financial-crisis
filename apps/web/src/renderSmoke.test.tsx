import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";

/**
 * task-19 批次 1+2 渲染回归 + task-20 批次 3 联动/聚合回归（jsdom + 本地 API）。
 *
 * 覆盖：8 视图可渲染、生产态/参考态双路径、恢复面板路径、
 * 红绿灯芯片 / 阈值位置条挂载点，以及批次 3 的行动清单卡、
 * 四问跳转联动（锚点 + 跨视图 + focus 高亮）与轨迹参考线。
 * 本地 API 不可达时自动跳过（与纯函数测试基线解耦）。
 */

const API_BASE = "http://127.0.0.1:18080";
const VIEW_IDS = [
  "decision",
  "drivers",
  "events",
  "backtests",
  "audit",
  "indicators",
  "sources",
  "method"
] as const;

async function apiReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

// describe.skipIf 在收集期求值，因此用顶层 await 先探测本地 API。
const apiOk = await apiReachable();

// 保留真实 fetch，避免 stub 内递归调用自身。
const realFetch = globalThis.fetch.bind(globalThis);

type FetchHandler = (path: string) => Response | null | Promise<Response | null>;

function installFetchMock(handler: FetchHandler) {
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as { url?: string }).url ?? "";
    const parsed = new URL(rawUrl, `${API_BASE}/`);
    const path = `${parsed.pathname}${parsed.search}`;
    const handled = await handler(path);
    if (handled) {
      return handled;
    }
    return realFetch(`${API_BASE}${path}`, init);
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function renderAppAt(view?: string, focus?: string | null) {
  const params = new URLSearchParams();
  if (view && view !== "decision") {
    params.set("view", view);
  }
  if (focus) {
    params.set("focus", focus);
  }
  const query = params.toString();
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  installFetchMock(() => null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.skipIf(!apiOk)("8 视图渲染回归（生产态/ demo 数据路径）", () => {
  it.each(VIEW_IDS)("view=%s renders operational strip and view content", async (view) => {
    renderAppAt(view);

    await waitFor(
      () => {
        expect(screen.getByLabelText("顶部运营状态总览")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );

    // 主结论卡带统一芯片（批次 1 接入点 ①）
    const mainCard = await waitFor(
      () => {
        const card = document.querySelector(".operational-status-card");
        if (!card || !card.querySelector(".risk-level-chip")) {
          throw new Error("主结论卡芯片未挂载");
        }
        return card;
      },
      { timeout: 10000, interval: 100 }
    );
    expect(mainCard.querySelector(".risk-level-chip")).toBeInTheDocument();

    // 批次 4 / 建议 9b：sticky 档位条仅在三个长页视图挂载（jsdom 未滚动 → 隐藏态）
    const longView = view === "decision" || view === "drivers" || view === "indicators";
    if (longView) {
      await waitFor(
        () => {
          expect(document.querySelector(".sticky-stage-bar")).toBeInTheDocument();
        },
        { timeout: 10000, interval: 100 }
      );
      const stickyBar = document.querySelector(".sticky-stage-bar");
      expect(stickyBar?.className).not.toContain("visible");
      expect(stickyBar?.querySelector(".risk-level-chip")).toBeInTheDocument();
    } else {
      expect(document.querySelector(".sticky-stage-bar")).toBeNull();
    }

    if (view === "decision") {
      await waitFor(
        () => {
          expect(document.querySelectorAll(".hero-chip-row .risk-level-chip").length).toBe(2);
          expect(document.querySelectorAll(".tile-head-badges .risk-level-chip").length).toBe(3);
          // 三张概率卡 + 最近动作线卡各带阈值位置条（建议 3）
          expect(document.querySelectorAll(".threshold-position-bar").length).toBeGreaterThanOrEqual(3);
        },
        { timeout: 15000, interval: 200 }
      );

      // 批次 2：总分历史定位（建议 4）+ 最近档位变化卡（建议 5）+ 类比参照语境（建议 6）
      await waitFor(
        () => {
          expect(document.querySelector(".score-history-position")).toBeInTheDocument();
          const postureCard = document.querySelector(".change-insight-card-posture");
          expect(postureCard).toBeInTheDocument();
          expect(postureCard?.textContent).toContain("最近档位变化");
          const mainCardText = document.querySelector(".operational-status-card")?.textContent ?? "";
          expect(mainCardText).toContain("最近档位变化");
          expect(document.body.textContent).toContain("模板参照口径");
        },
        { timeout: 10000, interval: 100 }
      );

      // 批次 4：首屏合一（10a）+ 左列分组（10b）+ 默认折叠（10c）
      await waitFor(
        () => {
          // OperatorBrief 已删除，信息并入 hero 最近变化行与行动清单治理行
          expect(document.querySelector(".operator-brief-surface")).toBeNull();
          const changeRow = document.querySelector(".hero-recent-changes");
          expect(changeRow).toBeInTheDocument();
          expect(changeRow?.querySelectorAll(".hero-recent-change-item").length).toBe(3);
          expect(changeRow?.textContent).toContain("看明细");
          expect(document.querySelector(".action-checklist-governance")).toBeInTheDocument();

          const groupHeaders = Array.from(
            document.querySelectorAll(".group-header strong")
          ).map((element) => element.textContent);
          expect(groupHeaders).toContain("① 为什么");
          expect(groupHeaders).toContain("② 离多远");
          expect(groupHeaders).toContain("③ 多可信");

          const collapsibles = Array.from(
            document.querySelectorAll("details.collapsible-surface")
          ) as HTMLDetailsElement[];
          expect(collapsibles.length).toBe(2);
          // Q2：默认折叠且不做状态记忆
          expect(collapsibles.every((element) => !element.open)).toBe(true);

          // Q1=B：离风险还有多远保留右列（含 3 张概率卡）
          const horizon = document.querySelector("#risk-horizon");
          expect(horizon).toBeInTheDocument();
          expect(horizon?.querySelectorAll(".probability-tile").length).toBe(3);
        },
        { timeout: 10000, interval: 100 }
      );
    }

    if (view === "indicators") {
      await waitFor(
        () => {
          const chips = Array.from(document.querySelectorAll("td .risk-level-chip"));
          expect(chips.length).toBeGreaterThanOrEqual(1);
          expect(chips.some((chip) => /L\d/.test(chip.textContent ?? ""))).toBe(true);
        },
        { timeout: 15000, interval: 200 }
      );

      // 批次 2：30d 箭头/颜色 + 分位位置条（建议 7）
      await waitFor(
        () => {
          expect(document.querySelectorAll(".percentile-bar").length).toBeGreaterThanOrEqual(1);
          const changes = Array.from(document.querySelectorAll(".indicator-change"));
          expect(changes.length).toBeGreaterThanOrEqual(1);
          expect(
            changes.some((element) =>
              /indicator-change-(up|down|flat)/.test(element.className)
            )
          ).toBe(true);
        },
        { timeout: 10000, interval: 100 }
      );
    }

    if (view === "drivers") {
      await waitFor(
        () => {
          const metrics = Array.from(document.querySelectorAll(".metric"));
          const conclusion = metrics.find((metric) =>
            metric.querySelector("span")?.textContent?.includes("执行结论")
          );
          expect(conclusion?.querySelector(".risk-level-chip")).toBeInTheDocument();
        },
        { timeout: 15000, interval: 200 }
      );
    }

    expect(screen.queryByText("本地评估服务当前不可用")).not.toBeInTheDocument();
    expect(screen.queryByText(/渲染失败/)).not.toBeInTheDocument();
  });
});

describe.skipIf(!apiOk)("参考态（probabilityAuditOnly）路径", () => {
  it("renders audit-only notice, audit chip marks, and rule-layer conclusion", async () => {
    installFetchMock(async (path) => {
      if (path.startsWith("/api/assessment/current")) {
        const response = await realFetch(`${API_BASE}/api/assessment/current`);
        const data = (await response.json()) as Record<string, unknown>;
        const mvp = { ...(data.mvp_risk_state as Record<string, unknown>) };
        mvp.probability_input_status = "reference_only";
        return jsonResponse({ ...data, mvp_risk_state: mvp });
      }
      return null;
    });

    renderAppAt("decision");

    await waitFor(
      () => {
        expect(screen.getByText("当前处于参考态")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );

    await waitFor(
      () => {
        // 参考态角标内建在芯片组件里（批次 1 约定）
        const auditChips = document.querySelectorAll(".risk-chip-audit");
        expect(auditChips.length).toBeGreaterThanOrEqual(1);
        expect(document.querySelector(".risk-chip-audit-mark")).toBeInTheDocument();
        // 批次 3：参考态下行动清单切换为 MVP 规则层口径
        const checklist = document.querySelector("#action-checklist");
        expect(checklist?.textContent).toContain("本清单按 MVP 规则层生成");
        // 批次 4：sticky 档位条在参考态下同样带角标（与顶栏主结论芯片同源）
        expect(document.querySelector(".sticky-stage-bar .risk-chip-audit")).toBeInTheDocument();
      },
      { timeout: 10000, interval: 100 }
    );
  });
});

describe.skipIf(!apiOk)("恢复面板路径", () => {
  it("shows assessment-unavailable recovery panel when the snapshot request fails", async () => {
    installFetchMock(async (path) => {
      if (path.startsWith("/api/assessment/current")) {
        return jsonResponse({ detail: "boom" }, 500);
      }
      return null;
    });

    renderAppAt("decision");

    await waitFor(
      () => {
        expect(screen.getByText("本地评估服务当前不可用")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );
    expect(
      screen.getByText(/避免把空数据误当成低风险/)
    ).toBeInTheDocument();
    // 批次 4：assessment 未就绪时 sticky 档位条不渲染（不破坏恢复面板路径）
    expect(document.querySelector(".sticky-stage-bar")).toBeNull();
  });

  it("shows view-level recovery panel when a required dataset fails", async () => {
    installFetchMock(async (path) => {
      if (path.startsWith("/api/indicators")) {
        return jsonResponse({ detail: "boom" }, 500);
      }
      return null;
    });

    renderAppAt("indicators");

    await waitFor(
      () => {
        expect(screen.getByText(/指标细项 当前无法完整显示/)).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );
  });
});

describe.skipIf(!apiOk)("批次 3：行动清单 / 跳转联动 / 轨迹参考线", () => {
  function findAnswerLink(labelPart: string) {
    return Array.from(document.querySelectorAll(".decision-answer-link")).find(
      (button) => button.textContent?.includes(labelPart)
    );
  }

  it("decision view renders action checklist, answer links, quick links and trend reference lines", async () => {
    renderAppAt("decision");

    await waitFor(
      () => {
        expect(document.querySelector("#action-checklist")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );

    const checklist = document.querySelector("#action-checklist");
    expect(checklist?.textContent).toContain("本周行动清单");
    expect(checklist?.textContent).toContain("盯什么");
    expect(checklist?.textContent).toContain("备什么");
    expect(checklist?.textContent).toContain("什么条件下改口");
    // 建议 11：三组各带面板跳转
    expect(checklist?.querySelectorAll(".action-checklist-group-head button").length).toBe(3);

    // 建议 9a/9c：四问可点击 + 快速跳转排
    expect(document.querySelectorAll(".decision-answer-link").length).toBe(4);
    expect(document.querySelectorAll(".hero-quick-links button").length).toBe(4);

    // 建议 12：轨迹参考线标签进入 DOM（生产态概率轨迹图）
    await waitFor(
      () => {
        expect(document.body.textContent).toContain("对冲线");
        expect(document.body.textContent).toContain("准备线");
        expect(document.body.textContent).toContain("防守线");
      },
      { timeout: 15000, interval: 200 }
    );
  });

  it("anchor link stays in decision view and updates the URL hash", async () => {
    renderAppAt("decision");

    await waitFor(
      () => {
        expect(findAnswerLink("看现在做什么")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );

    fireEvent.click(findAnswerLink("看现在做什么")!);

    await waitFor(
      () => {
        expect(window.location.hash).toBe("#action-plan");
      },
      { timeout: 5000, interval: 100 }
    );
    // 同视图锚点跳转不改变视图
    expect(document.querySelector("#action-checklist")).toBeInTheDocument();
  });

  it("cross-view link jumps from decision to drivers keeping context", async () => {
    renderAppAt("decision");

    await waitFor(
      () => {
        expect(findAnswerLink("看为什么")).toBeInTheDocument();
      },
      { timeout: 20000, interval: 200 }
    );

    fireEvent.click(findAnswerLink("看为什么")!);

    await waitFor(
      () => {
        expect(screen.getByText("近端风险驱动")).toBeInTheDocument();
        expect(document.querySelector("#action-checklist")).toBeNull();
      },
      { timeout: 20000, interval: 200 }
    );
    expect(window.location.search).toContain("view=drivers");
  });

  it("focus parameter highlights the matching indicator row", async () => {
    const response = await realFetch(`${API_BASE}/api/indicators`);
    const data = (await response.json()) as Array<{ indicator: { indicator_id: string } }>;
    const focusId = data[0]?.indicator?.indicator_id;
    expect(focusId).toBeTruthy();

    renderAppAt("indicators", focusId);

    await waitFor(
      () => {
        const row = document.getElementById(`indicator-row-${focusId}`);
        expect(row).toBeInTheDocument();
        expect(row?.className).toContain("table-row-focus");
      },
      { timeout: 20000, interval: 200 }
    );
  });
});