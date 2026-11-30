import { NextResponse } from "next/server";
import { buildModelsList } from "@/sse/services/allowedModels.js";

export async function GET() {
  try {
    const entries = await buildModelsList(["llm", "embedding"], { skipDynamicFetch: true });
    const models = entries.filter((entry) => entry.owned_by !== "combo").map((entry) => {
      const model = entry.id.slice(entry.id.indexOf("/") + 1);
      return { provider: entry.owned_by, model, name: model, fullModel: entry.id, routedModel: entry.id, caps: entry.capabilities };
    });
    return NextResponse.json({ models });
  } catch (error) {
    console.error("Error fetching models:", error);
    return NextResponse.json({ error: "Failed to fetch models" }, { status: 500 });
  }
}
