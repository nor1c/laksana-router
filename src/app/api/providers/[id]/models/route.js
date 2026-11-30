import { NextResponse } from "next/server";
import { getProviderConnectionById } from "@/models";
import { isCustomProvider } from "@/shared/constants/providers.js";
import { compatibleModelsRequest, parseCompatibleModels } from "@/lib/compatibleProviderModels.js";

export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    const connection = await getProviderConnectionById(id);
    if (!isCustomProvider(connection?.provider)) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const baseUrl = connection.providerSpecificData?.baseUrl;
    if (!baseUrl) {
      return NextResponse.json({ error: "Missing provider base URL" }, { status: 400 });
    }
    const { url, headers } = compatibleModelsRequest(connection.provider, baseUrl, connection.apiKey);
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      return NextResponse.json({ error: "Failed to fetch models: " + response.status }, { status: response.status });
    }
    const models = parseCompatibleModels(await response.json());
    return NextResponse.json({ provider: connection.provider, connectionId: id, models });
  } catch (error) {
    console.error("Error fetching provider models:", error);
    return NextResponse.json({ error: "Failed to fetch provider models" }, { status: 500 });
  }
}
