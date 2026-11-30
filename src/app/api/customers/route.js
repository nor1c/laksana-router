import { NextResponse } from "next/server";
import { createCustomer, listCustomers, setAllCustomerRequestLimits } from "@/lib/db/repos/customersRepo.js";
import { CUSTOMER_INPUT_ERROR } from "@/shared/constants/apiKeys.js";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ customers: await listCustomers() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[customers] list failed:", error.message);
    return NextResponse.json({ error: "Failed to fetch customers" }, { status: 500 });
  }
}

export async function PATCH(request) {
  const body = await request.json().catch(() => null);
  if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, "requestsPerMinute")) {
    return NextResponse.json({ error: "Provide a requests per minute limit or null for unlimited" }, { status: 400 });
  }
  try {
    const updated = await setAllCustomerRequestLimits(body.requestsPerMinute);
    return NextResponse.json({ updated });
  } catch (error) {
    if (CUSTOMER_INPUT_ERROR.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("[customers] bulk limit update failed:", error.message);
    return NextResponse.json({ error: "Failed to update customer limits" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const created = await createCustomer(body || {});
    const { apiKey, ...customer } = created;
    return NextResponse.json({ customer, apiKey }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = CUSTOMER_INPUT_ERROR.test(error.message) ? 400 : /UNIQUE constraint/i.test(error.message) ? 409 : 500;
    if (status === 500) console.error("[customers] create failed:", error.message);
    return NextResponse.json({ error: status === 500 ? "Failed to create customer" : (status === 409 ? "Email already exists" : error.message) }, { status });
  }
}
