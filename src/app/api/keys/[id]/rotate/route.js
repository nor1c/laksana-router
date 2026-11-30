import { NextResponse } from "next/server";
import { getApiKeyById, rotateApiKey } from "@/lib/localDb";

export async function POST(_request, { params }) {
  try {
    const { id } = await params;
    const existing = await getApiKeyById(id);
    if (!existing) return NextResponse.json({ error: "Key not found" }, { status: 404 });

    const key = await rotateApiKey(id);
    if (!key) return NextResponse.json({ error: "Key not found" }, { status: 404 });

    return NextResponse.json({ key }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.log("Error rotating API key:", error);
    return NextResponse.json({ error: "Failed to rotate API key" }, { status: 500 });
  }
}
