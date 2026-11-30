import { NextResponse } from "next/server";
import { CUSTOMER_USAGE_PAGE_SIZE, CUSTOMER_USAGE_PERIODS, getCustomerUsage, getUsageCustomerOptions } from "@/lib/db/repos/customerUsageRepo.js";

import { getUsageRequestHistory } from "@/lib/db/repos/usageRepo.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const period = searchParams.get("period") || "7d";
  const page = Number(searchParams.get("page") || 1);
  try {
    if (searchParams.get("view") === "options") {
      return NextResponse.json({ customers: await getUsageCustomerOptions() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!CUSTOMER_USAGE_PERIODS.has(period) || !Number.isSafeInteger(page) || page < 1) {
      return NextResponse.json({ error: "Invalid usage period or page" }, { status: 400 });
    }
    const customerId = searchParams.get("customerId");
    const view = searchParams.get("view");
    if (view === "history") {
      const history = await getUsageRequestHistory({ period, customerId, page, pageSize: CUSTOMER_USAGE_PAGE_SIZE });
      return NextResponse.json(history, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await getCustomerUsage({
      period, page,
      customerId,
      includeUnassigned: view === "analytics",
      keyId: searchParams.get("keyId"),
    });
    const data = view === "analytics" ? { chart: result.chart, totals: result.totals, models: result.models } : result;
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[API] Failed to get customer usage:", error);
    return NextResponse.json({ error: "Failed to load customer usage" }, { status: 500 });
  }
}
