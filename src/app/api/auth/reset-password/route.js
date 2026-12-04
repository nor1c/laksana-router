import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { updateSettings } from "@/lib/localDb";
import { isStrongInitialPassword } from "@/lib/auth/password";
import { hashAdminPin, isValidAdminPin, ADMIN_PIN_LENGTH } from "@/lib/auth/adminPin";

// Set a strong replacement password and/or a new admin PIN. Reset is local-only
// (enforced by dashboardGuard), so it is the recovery path for both factors.
export async function POST(request) {
  try {
    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const updates = {};
    if (body?.newPassword !== undefined) {
      if (!isStrongInitialPassword(body.newPassword)) {
        return NextResponse.json(
          { error: "New password must be at least 12 characters and not a placeholder" },
          { status: 400 },
        );
      }
      updates.password = await bcrypt.hash(body.newPassword, await bcrypt.genSalt(10));
    }
    if (body?.newPin !== undefined) {
      if (!isValidAdminPin(body.newPin)) {
        return NextResponse.json(
          { error: `Admin PIN must be exactly ${ADMIN_PIN_LENGTH} digits` },
          { status: 400 },
        );
      }
      updates.adminPinHash = await hashAdminPin(body.newPin);
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "Provide newPassword or newPin" }, { status: 400 });
    }

    await updateSettings(updates);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
