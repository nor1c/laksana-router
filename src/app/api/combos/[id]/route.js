import { getConfiguredProviderRoutes, filterConfiguredCombos } from "@/lib/configuredProviderModels.js";
import { NextResponse } from "next/server";
import { getComboById, getCombos, getModelAliases, updateCombo, deleteCombo, getComboByName } from "@/lib/localDb";
import { invalidateAllowedModelsCache } from "@/sse/services/allowedModels.js";
import { isComboModelList, validateContextLength, VALID_COMBO_NAME } from "../validation.js";

// GET /api/combos/[id] - Get combo by ID
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const combo = await getComboById(id);
    
    if (!combo) {
      return NextResponse.json({ error: "Combo not found" }, { status: 404 });
    }
    
    const [combos, routes, aliases] = await Promise.all([getCombos(), getConfiguredProviderRoutes(), getModelAliases()]);
    const view = filterConfiguredCombos(combos, routes, aliases).find((entry) => entry.id === combo.id);
    return NextResponse.json(view || { ...combo, models: [] });
  } catch (error) {
    console.log("Error fetching combo:", error);
    return NextResponse.json({ error: "Failed to fetch combo" }, { status: 500 });
  }
}

// PUT /api/combos/[id] - Update combo
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Expected a JSON object" }, { status: 400 });
    }
    if ("models" in body && !isComboModelList(body.models)) {
      return NextResponse.json({ error: "Models must be an array of non-empty model IDs" }, { status: 400 });
    }
    
    // Validate name format if provided
    if ("name" in body) {
      if (typeof body.name !== "string" || !VALID_COMBO_NAME.test(body.name)) {
        return NextResponse.json({ error: "Name can only contain letters, numbers, -, _ and ." }, { status: 400 });
      }
      
      // Check if name already exists (exclude current combo)
      const existing = await getComboByName(body.name);
      if (existing && existing.id !== id) {
        return NextResponse.json({ error: "Combo name already exists" }, { status: 400 });
      }
    }
    
    if ("context_length" in body) {
      const v = validateContextLength(body.context_length);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      body.context_length = v.value;
    }

    const combo = await updateCombo(id, body);
    
    if (!combo) {
      return NextResponse.json({ error: "Combo not found" }, { status: 404 });
    }

    invalidateAllowedModelsCache();

    return NextResponse.json(combo);
  } catch (error) {
    console.log("Error updating combo:", error);
    return NextResponse.json({ error: "Failed to update combo" }, { status: 500 });
  }
}

// DELETE /api/combos/[id] - Delete combo
export async function DELETE(request, { params }) {
  try {
    const { id } = await params;
    const success = await deleteCombo(id);
    
    if (!success) {
      return NextResponse.json({ error: "Combo not found" }, { status: 404 });
    }

    invalidateAllowedModelsCache();
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error deleting combo:", error);
    return NextResponse.json({ error: "Failed to delete combo" }, { status: 500 });
  }
}
