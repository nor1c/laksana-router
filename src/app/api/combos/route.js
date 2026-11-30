import { filterConfiguredCombos, getConfiguredProviderRoutes } from "@/lib/configuredProviderModels.js";
import { NextResponse } from "next/server";
import { getCombos, createCombo, getComboByName, getModelAliases } from "@/lib/localDb";
import { invalidateAllowedModelsCache } from "@/sse/services/allowedModels.js";
import { isComboModelList, validateContextLength, VALID_COMBO_NAME } from "./validation.js";

export const dynamic = "force-dynamic";

// GET /api/combos - Get all combos
export async function GET() {
  try {
    const [records, routes, aliases] = await Promise.all([getCombos(), getConfiguredProviderRoutes(), getModelAliases()]);
    return NextResponse.json({ combos: filterConfiguredCombos(records, routes, aliases) });
  } catch (error) {
    console.log("Error fetching combos:", error);
    return NextResponse.json({ error: "Failed to fetch combos" }, { status: 500 });
  }
}

// POST /api/combos - Create new combo
export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Expected a JSON object" }, { status: 400 });
    }
    const { name, models = [], kind, context_length } = body;

    if (!name) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }

    // Validate name format
    if (typeof name !== "string" || !VALID_COMBO_NAME.test(name)) {
      return NextResponse.json({ error: "Name can only contain letters, numbers, -, _ and ." }, { status: 400 });
    }
    if (!isComboModelList(models)) {
      return NextResponse.json({ error: "Models must be an array of non-empty model IDs" }, { status: 400 });
    }
    const contextLength = validateContextLength(context_length);
    if (!contextLength.ok) return NextResponse.json({ error: contextLength.error }, { status: 400 });

    // Check if name already exists
    const existing = await getComboByName(name);
    if (existing) {
      return NextResponse.json({ error: "Combo name already exists" }, { status: 400 });
    }

    const combo = await createCombo({ name, models, kind: kind || null, context_length: contextLength.value });
    invalidateAllowedModelsCache();

    return NextResponse.json(combo, { status: 201 });
  } catch (error) {
    console.log("Error creating combo:", error);
    return NextResponse.json({ error: "Failed to create combo" }, { status: 500 });
  }
}
