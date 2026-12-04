import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TopModelsChart, { buildModelChartData } from "@/app/(dashboard)/dashboard/usage/components/TopModelsChart.js";

describe("top models chart data", () => {
  it("aggregates one bar per model across providers", () => {
    const byModel = {
      "claude-sonnet-4-5 (anthropic)": { rawModel: "claude-sonnet-4-5", promptTokens: 100, completionTokens: 50, requests: 2 },
      "claude-sonnet-4-5 (openrouter)": { rawModel: "claude-sonnet-4-5", promptTokens: 10, completionTokens: 5, requests: 1 },
      "gpt-5 (openai)": { rawModel: "gpt-5", promptTokens: 30, completionTokens: 20, requests: 4 },
    };

    expect(buildModelChartData(byModel, "tokens")).toEqual([
      { name: "claude-sonnet-4-5", tokens: 165, requests: 3, label: "claude-sonnet-4-5" },
      { name: "gpt-5", tokens: 50, requests: 4, label: "gpt-5" },
    ]);
  });

  it("ranks by the selected measure and keeps the top eight", () => {
    const byModel = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => {
        const model = `model-${i}`;
        return [`${model} (openai)`, { rawModel: model, promptTokens: (i + 1) * 10, completionTokens: 0, requests: 12 - i }];
      })
    );

    const byTokens = buildModelChartData(byModel, "tokens");
    expect(byTokens).toHaveLength(8);
    expect(byTokens.map((d) => d.name)).toEqual([
      "model-11", "model-10", "model-9", "model-8", "model-7", "model-6", "model-5", "model-4",
    ]);

    const byRequests = buildModelChartData(byModel, "requests");
    expect(byRequests[0]).toMatchObject({ name: "model-0", requests: 12 });
  });

  it("drops models with no usage for the selected measure", () => {
    const byModel = {
      "a (openai)": { rawModel: "a", promptTokens: 0, completionTokens: 0, requests: 5 },
      "b (openai)": { rawModel: "b", promptTokens: 10, completionTokens: 0, requests: 0 },
    };

    expect(buildModelChartData(byModel, "tokens").map((d) => d.name)).toEqual(["b"]);
    expect(buildModelChartData(byModel, "requests").map((d) => d.name)).toEqual(["a"]);
  });

  it("truncates long labels but keeps the full model name for tooltips", () => {
    const name = "a-very-long-model-identifier-that-does-not-fit";
    const [row] = buildModelChartData({ [`${name} (openai)`]: { rawModel: name, promptTokens: 1, requests: 1 } }, "tokens");

    expect(row.name).toBe(name);
    expect(row.label.length).toBe(25);
    expect(row.label.endsWith("…")).toBe(true);
  });

  it("returns an empty series for missing data", () => {
    expect(buildModelChartData(undefined, "tokens")).toEqual([]);
    expect(buildModelChartData({}, "requests")).toEqual([]);
  });

  it("mounts and renders its empty state", () => {
    const html = renderToStaticMarkup(createElement(TopModelsChart, { byModel: {} }));

    expect(html).toContain("No model usage yet");
    expect(html).toContain("Tokens");
    expect(html).toContain("Requests");
  });

  it("mounts with data without throwing", () => {
    const byModel = {
      "gpt-5 (openai)": { rawModel: "gpt-5", promptTokens: 10, completionTokens: 5, requests: 1 },
    };

    expect(() => renderToStaticMarkup(createElement(TopModelsChart, { byModel }))).not.toThrow();
  });

  it("is wired into the usage overview as a lazy By model section", () => {
    const source = fs.readFileSync("src/shared/components/UsageStats.js", "utf8");

    expect(source).toContain("const TopModelsChart = dynamic(() => import(\"@/app/(dashboard)/dashboard/usage/components/TopModelsChart\")");
    expect(source).toContain('["usage-by-model", "By model"]');
    expect(source).toContain('id="usage-by-model"');
    expect(source).toContain("<TopModelsChart byModel={stats.byModel} />");
    expect(source).toContain("!modelChartInView");
  });
});
