import { invalidateAllowedModelsCache } from "@/sse/services/allowedModels.js";
import { NextResponse } from "next/server";
import {
  getProviderConnections,
  createProviderConnection,
  getProviderNodeById,
  getProviderNodes,
} from "@/models";
import { isCustomProvider, isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";

export const dynamic = "force-dynamic";

// GET /api/providers - List all connections
export async function GET() {
  try {
    const [connections, nodes] = await Promise.all([getProviderConnections(), getProviderNodes()]);
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const safeConnections = connections.flatMap((connection) => {
      const node = nodesById.get(connection.provider);
      if (!node || !isCustomProvider(connection.provider)) return [];
      return [{
        ...toProviderConnectionResponse(connection),
        name: connection.name || node.name || connection.provider,
        alias: node.prefix || null,
        apiKey: undefined,
        accessToken: undefined,
        refreshToken: undefined,
        idToken: undefined,
      }];
    });
    return NextResponse.json({ connections: safeConnections });
  } catch (error) {
    console.log("Error fetching providers:", error);
    return NextResponse.json({ error: "Failed to fetch providers" }, { status: 500 });
  }
}

// POST /api/providers - Create new connection (API Key only, OAuth via separate flow)
export async function POST(request) {
  try {
    const body = await request.json();
    const provider = typeof body.provider === "string" ? body.provider.trim() : null;
    const { apiKey, name, displayName, priority, globalPriority, defaultModel, testStatus } = body;
    if (!isCustomProvider(provider)) {
      return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    }
    if (!apiKey) {
      return NextResponse.json({ error: "API Key is required" }, { status: 400 });
    }
    const connectionName = name || displayName;
    if (!connectionName) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }

    let providerSpecificData = body.providerSpecificData;

    // Compatible/embedding nodes: allow multiple connections per node for
    // round-robin/sticky routing across accounts (multi-key load balancing).
    if (isOpenAICompatibleProvider(provider)) {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: "OpenAI Compatible node not found" }, { status: 404 });
      }
      providerSpecificData = {
        ...(providerSpecificData || {}),
        prefix: node.prefix,
        apiType: node.apiType,
        baseUrl: node.baseUrl,
        nodeName: node.name,
      };
    } else if (isAnthropicCompatibleProvider(provider)) {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: "Anthropic Compatible node not found" }, { status: 404 });
      }
      providerSpecificData = {
        ...(providerSpecificData || {}),
        prefix: node.prefix,
        baseUrl: node.baseUrl,
        nodeName: node.name,
      };
    } else {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: "Custom Embedding node not found" }, { status: 404 });
      }
      providerSpecificData = {
        ...(providerSpecificData || {}),
        prefix: node.prefix,
        baseUrl: node.baseUrl,
        nodeName: node.name,
      };
    }

    const newConnection = await createProviderConnection({
      provider,
      authType: "apikey",
      name: connectionName,
      apiKey: apiKey || "",
      priority: priority || 1,
      globalPriority: globalPriority || null,
      defaultModel: defaultModel || null,
      providerSpecificData,
      isActive: true,
      testStatus: testStatus || "unknown",
    });

    invalidateAllowedModelsCache();
    return NextResponse.json(
      { connection: toProviderConnectionResponse(newConnection) },
      { status: 201 },
    );
  } catch (error) {
    console.log("Error creating provider:", error);
    return NextResponse.json({ error: "Failed to create provider" }, { status: 500 });
  }
}
