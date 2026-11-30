import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import { ADMIN_LOGIN_SECRET_HEADER, hasAdminLoginSecret } from "@/lib/auth/adminLogin.js";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET(request) {
  if (!hasAdminLoginSecret(request.headers.get(ADMIN_LOGIN_SECRET_HEADER))) {
    return NextResponse.json({ error: "Not found" }, { status: 404, ...NO_STORE });
  }

  try {
    const settings = await getSettings();

    return NextResponse.json({
      requireLogin: settings.requireLogin !== false,
      hasPassword: !!settings.password,
    }, NO_STORE);
  } catch {
    return NextResponse.json({
      requireLogin: true,
      hasPassword: false,
    }, NO_STORE);
  }
}
