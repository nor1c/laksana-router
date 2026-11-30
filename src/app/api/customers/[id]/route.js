import { NextResponse } from "next/server";
import { deleteCustomer, getCustomerById, updateCustomer } from "@/lib/db/repos/customersRepo.js";
import { CUSTOMER_ACCESS_FIELDS, CUSTOMER_INPUT_ERROR } from "@/shared/constants/apiKeys.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { id } = await params;
  const customer = await getCustomerById(id, { includeTokenPacks: true });
  return customer ? NextResponse.json({ customer }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Customer not found" }, { status: 404 });
}

export async function PUT(request, { params }) {
  const { id } = await params;
  try {
    const body = await request.json();
    const allowedFields = ["name", "email", ...CUSTOMER_ACCESS_FIELDS];
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !allowedFields.includes(key))) {
      return NextResponse.json({ error: "Invalid customer update" }, { status: 400 });
    }
    const customer = await updateCustomer(id, body);
    return customer ? NextResponse.json({ customer }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Customer not found" }, { status: 404 });
  } catch (error) {
    const status = CUSTOMER_INPUT_ERROR.test(error.message) ? 400 : /UNIQUE constraint/i.test(error.message) ? 409 : 500;
    if (status === 500) console.error("[customers] update failed:", error.message);
    return NextResponse.json({ error: status === 500 ? "Failed to update customer" : (status === 409 ? "Email already exists" : error.message) }, { status });
  }
}

export async function DELETE(_request, { params }) {
  const { id } = await params;
  const deleted = await deleteCustomer(id);
  return deleted ? NextResponse.json({ success: true }) : NextResponse.json({ error: "Customer not found" }, { status: 404 });
}
