import { NextResponse } from "next/server";
import { getProviderNodeById } from "@/models";
import { isCustomProvider } from "@/shared/constants/providers.js";
import { probeCompatibleConnection } from "../[id]/test/testUtils.js";

export async function POST(request) {
  try {
    const { provider, apiKey, defaultModel } = await request.json();
    if (!isCustomProvider(provider) || typeof apiKey !== "string" || !apiKey.trim()) {
      return NextResponse.json({ error: "Custom provider and API key required" }, { status: 400 });
    }
    const node = await getProviderNodeById(provider);
    if (!node) return NextResponse.json({ error: "Provider not found" }, { status: 404 });
    return NextResponse.json(await probeCompatibleConnection(provider, node.baseUrl, apiKey, defaultModel));
  } catch (error) {
    console.error("Error validating provider:", error);
    return NextResponse.json({ error: "Validation failed" }, { status: 500 });
  }
}
