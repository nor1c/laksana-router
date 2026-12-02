import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import { getInitialPassword, isPlaceholderPassword } from "@/lib/auth/password.js";
import { isLocalRequest } from "@/dashboardGuard";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET(request) {
  try {
    const settings = await getSettings();

    return NextResponse.json({
      requireLogin: settings.requireLogin !== false,
      hasPassword: !!settings.password,
      showDefaultPassword: !settings.password && isLocalRequest(request) && isPlaceholderPassword(getInitialPassword()),
    }, NO_STORE);
  } catch {
    return NextResponse.json({
      requireLogin: true,
      hasPassword: false,
      showDefaultPassword: false,
    }, NO_STORE);
  }
}
