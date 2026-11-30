import { NextResponse } from "next/server";
import { deleteApiKey, getApiKeyById, updateApiKey, updateCustomer } from "@/lib/localDb";
import { CUSTOMER_ACCESS_FIELDS, CUSTOMER_INPUT_ERROR } from "@/shared/constants/apiKeys.js";

// GET /api/keys/[id] - Get single key
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const key = await getApiKeyById(id);
    if (!key) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }
    return NextResponse.json({ key }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.log("Error fetching key:", error);
    return NextResponse.json({ error: "Failed to fetch key" }, { status: 500 });
  }
}

// PUT /api/keys/[id] - Update key
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { isActive, allowedProviders, allowedCombos, name } = body;

    const existing = await getApiKeyById(id);
    if (!existing) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }
    const updateData = {};
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") return NextResponse.json({ error: "isActive must be a boolean" }, { status: 400 });
      updateData.isActive = isActive;
    }
    // Name is optional on update; ignore blank/whitespace-only values.
    if ("name" in body && typeof name === "string" && name.trim()) {
      updateData.name = name.trim();
    }
    // null = all allowed, [] = none, [x] = specific. Only update if key present in body.
    if ("allowedProviders" in body) {
      updateData.allowedProviders = allowedProviders === null ? null : (Array.isArray(allowedProviders) ? allowedProviders : null);
    }
    if ("allowedCombos" in body) {
      if (allowedCombos !== null && (!Array.isArray(allowedCombos) || allowedCombos.some((name) => typeof name !== "string" || !name.trim()))) {
        return NextResponse.json({ error: "allowedCombos must be null or an array of combo names" }, { status: 400 });
      }
      updateData.allowedCombos = allowedCombos;
    }
    if ("customer" in body) {
      const { customer } = body;
      const fields = ["name", "email", ...CUSTOMER_ACCESS_FIELDS];
      if (!customer || typeof customer !== "object" || Array.isArray(customer) ||
          Object.keys(customer).some((field) => !fields.includes(field))) {
        return NextResponse.json({ error: "Invalid customer settings" }, { status: 400 });
      }
      const updated = await updateCustomer(existing.customerId, customer, { id, settings: updateData });
      return updated
        ? NextResponse.json(updated)
        : NextResponse.json({ error: "Customer key not found" }, { status: 404 });
    }

    if (existing.customerId && isActive !== undefined) {
      const updated = await updateCustomer(existing.customerId, { isActive }, { id, settings: updateData, onlyKey: true });
      return updated
        ? NextResponse.json({ key: updated.key })
        : NextResponse.json({ error: "Customer key not found" }, { status: 404 });
    }
    const updated = await updateApiKey(id, updateData);
    return NextResponse.json({ key: updated });
  } catch (error) {
    if (CUSTOMER_INPUT_ERROR.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (/UNIQUE constraint/i.test(error.message)) {
      return NextResponse.json({ error: "Email already exists" }, { status: 409 });
    }
    console.log("Error updating key:", error);
    return NextResponse.json({ error: "Failed to update key" }, { status: 500 });
  }
}

// DELETE /api/keys/[id] - Delete API key
export async function DELETE(request, { params }) {
  try {
    const { id } = await params;
    const existing = await getApiKeyById(id);
    if (!existing) return NextResponse.json({ error: "Key not found" }, { status: 404 });

    const deleted = await deleteApiKey(id);
    if (!deleted) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    return NextResponse.json({ message: "Key deleted successfully" });
  } catch (error) {
    console.log("Error deleting key:", error);
    return NextResponse.json({ error: "Failed to delete key" }, { status: 500 });
  }
}
