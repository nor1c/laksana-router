import { NextResponse } from "next/server";
import { getDistinctProviders } from "@/lib/requestDetailsDb";
import { getProviderNodes } from "@/lib/localDb";
import { isCustomProvider } from "@/shared/constants/providers.js";

/**
 * GET /api/usage/providers
 * Returns list of unique providers from request details
 */
export async function GET(request) {
  try {
    // Query DISTINCT provider column directly — avoids parsing every row's
    // full JSON blob (can be hundreds of MB), which previously caused OOM.
    const providerIds = await getDistinctProviders(new URL(request.url).searchParams.get("customerId"));

    const providerNodes = await getProviderNodes();
    const names = new Map(providerNodes.filter((node) => isCustomProvider(node.id)).map((node) => [node.id, node.name]));
    const providers = providerIds.map((id) => ({ id, name: names.get(id) || "Retired provider" }));

    return NextResponse.json({ providers });
  } catch (error) {
    console.error("[API] Failed to get providers:", error);
    return NextResponse.json(
      { error: "Failed to fetch providers" },
      { status: 500 }
    );
  }
}
