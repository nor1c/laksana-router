import { invalidateAllowedModelsCache } from "@/sse/services/allowedModels.js";
import { getConfiguredProviderRoutes, hasConfiguredModelProvider } from "@/lib/configuredProviderModels.js";
import { NextResponse } from "next/server";
import { getModelAliases, setModelAlias, deleteModelAlias } from "@/models";

export const dynamic = "force-dynamic";

// GET /api/models/alias - Get all aliases
export async function GET() {
  try {
    const [saved, routes] = await Promise.all([getModelAliases(), getConfiguredProviderRoutes()]);
    const aliases = Object.fromEntries(Object.entries(saved).filter(([, model]) => hasConfiguredModelProvider(model, routes)));
    return NextResponse.json({ aliases });
  } catch (error) {
    console.log("Error fetching aliases:", error);
    return NextResponse.json({ error: "Failed to fetch aliases" }, { status: 500 });
  }
}

// PUT /api/models/alias - Set model alias
export async function PUT(request) {
  try {
    const body = await request.json();
    const { model, alias } = body;

    if (!alias || !hasConfiguredModelProvider(model, await getConfiguredProviderRoutes())) {
      return NextResponse.json({ error: "Configured provider model and alias required" }, { status: 400 });
    }

    await setModelAlias(alias, model);
    invalidateAllowedModelsCache();

    return NextResponse.json({ success: true, model, alias });
  } catch (error) {
    console.log("Error updating alias:", error);
    return NextResponse.json({ error: "Failed to update alias" }, { status: 500 });
  }
}

// DELETE /api/models/alias?alias=xxx - Delete alias
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const alias = searchParams.get("alias");

    if (!alias) {
      return NextResponse.json({ error: "Alias required" }, { status: 400 });
    }

    await deleteModelAlias(alias);
    invalidateAllowedModelsCache();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error deleting alias:", error);
    return NextResponse.json({ error: "Failed to delete alias" }, { status: 500 });
  }
}
