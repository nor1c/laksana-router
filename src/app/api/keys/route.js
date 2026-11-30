import { NextResponse } from "next/server";
import { createApiKey, createCustomer, getApiKeys } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId.js";
import { CUSTOMER_INPUT_ERROR } from "@/shared/constants/apiKeys.js";

export const dynamic = "force-dynamic";

// GET /api/keys - List API keys
export async function GET() {
  try {
    const keys = await getApiKeys();
    return NextResponse.json({ keys }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.log("Error fetching keys:", error);
    return NextResponse.json({ error: "Failed to fetch keys" }, { status: 500 });
  }
}

// POST /api/keys - Create a customer key; name-only clients keep the original response fields.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    if (body && (body.email !== undefined || body.contact !== undefined || body.tokenQuota !== undefined ||
      body.activeUntil !== undefined || body.activeDays !== undefined || body.firstTokenPack !== undefined)) {
      const created = await createCustomer(body);
      const { apiKey, ...customer } = created;
      return NextResponse.json({ customer, apiKey, key: apiKey }, { status: 201, headers: { "Cache-Control": "no-store" } });
    }
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) return NextResponse.json({ error: "Name is required" }, { status: 400 });
    const apiKey = await createApiKey(name, await getConsistentMachineId());
    return NextResponse.json({ key: apiKey.key, name: apiKey.name, id: apiKey.id, machineId: apiKey.machineId, customerId: apiKey.customerId }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = CUSTOMER_INPUT_ERROR.test(error.message)
      ? 400
      : /UNIQUE constraint/i.test(error.message) ? 409 : 500;
    if (status === 500) console.log("Error creating API key:", error);
    return NextResponse.json({
      error: status === 500 ? "Failed to create API key" : (status === 409 ? "Email already exists" : error.message),
    }, { status });
  }
}
