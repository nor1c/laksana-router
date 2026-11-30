import { invalidateAllowedModelsCache } from "@/sse/services/allowedModels.js";
import { getConfiguredProviderRoutes } from "@/lib/configuredProviderModels.js";
import { NextResponse } from "next/server";
import { getCustomModels, addCustomModel, addCustomModelsBulk, deleteCustomModel } from "@/models";
import { CAPACITY_META } from "@/shared/constants/models";

export const dynamic = "force-dynamic";

// Whitelist capability keys to boolean values — ignore anything else
function sanitizeCaps(caps) {
  if (!caps || typeof caps !== "object") return null;
  const clean = {};
  for (const key of Object.keys(CAPACITY_META)) {
    if (typeof caps[key] === "boolean") clean[key] = caps[key];
  }
  return Object.keys(clean).length ? clean : null;
}

// GET /api/models/custom - List all custom models
export async function GET() {
  try {
    const [saved, routes] = await Promise.all([getCustomModels(), getConfiguredProviderRoutes()]);
    const models = saved.filter((model) => routes.has(model.providerAlias) && ["llm", "embedding"].includes(model.type || "llm"));
    return NextResponse.json({ models });
  } catch (error) {
    console.log("Error fetching custom models:", error);
    return NextResponse.json({ error: "Failed to fetch custom models" }, { status: 500 });
  }
}

// POST /api/models/custom - Add custom model (single or bulk)
export async function POST(request) {
  try {
    const body = await request.json();
    const routes = await getConfiguredProviderRoutes();
    const supported = (model) => routes.has(model?.providerAlias) && ["llm", "embedding"].includes(model.type || "llm");
    if (Array.isArray(body?.models)) {
      if (!body.models.every(supported)) return NextResponse.json({ error: "A configured provider is required" }, { status: 400 });
      const addedCount = await addCustomModelsBulk(body.models);
      invalidateAllowedModelsCache();
      return NextResponse.json({ success: true, count: addedCount });
    }
    const { providerAlias, id, type, name, caps } = body || {};
    if (!supported(body) || !id) {
      return NextResponse.json({ error: "providerAlias and id required" }, { status: 400 });
    }
    const cleanCaps = sanitizeCaps(caps);
    const added = await addCustomModel({ providerAlias, id, type: type || "llm", name, ...(cleanCaps ? { caps: cleanCaps } : {}) });
    invalidateAllowedModelsCache();
    return NextResponse.json({ success: true, added });
  } catch (error) {
    console.log("Error adding custom model:", error);
    return NextResponse.json({ error: "Failed to add custom model" }, { status: 500 });
  }
}

// DELETE /api/models/custom?providerAlias=xxx&id=yyy&type=zzz
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const providerAlias = searchParams.get("providerAlias");
    const id = searchParams.get("id");
    const type = searchParams.get("type") || "llm";
    if (!providerAlias || !id) {
      return NextResponse.json({ error: "providerAlias and id required" }, { status: 400 });
    }
    await deleteCustomModel({ providerAlias, id, type });
    invalidateAllowedModelsCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error deleting custom model:", error);
    return NextResponse.json({ error: "Failed to delete custom model" }, { status: 500 });
  }
}
