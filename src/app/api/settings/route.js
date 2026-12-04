import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSettings, updateSettings } from "@/lib/localDb";
import bcrypt from "bcryptjs";
import { getInitialPassword, isStrongInitialPassword } from "@/lib/auth/password";
import { hasCustomAdminPin, hashAdminPin, isValidAdminPin, verifyAdminPin, ADMIN_PIN_LENGTH } from "@/lib/auth/adminPin";
import { verifyDashboardAuthToken, verifyDashboardPassword, verifyPasswordChangeToken } from "@/lib/auth/dashboardSession";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SETTINGS_RESPONSE_HEADERS = {
  "Cache-Control": "no-store"
};

// Secrets must never be mass-assigned from request body (CWE-915)
const PROTECTED_SETTING_KEYS = ["password", "adminPinHash", "mitmSudoEncrypted"];

// The password-change grant may touch these keys and nothing else.
const GRANT_ALLOWED_KEYS = new Set(["newPassword", "currentPassword"]);

export async function GET() {
  try {
    const settings = await getSettings();
    const { password, adminPinHash, mitmSudoEncrypted, ...safeSettings } = settings;
    
    const enableRequestLogs = process.env.ENABLE_REQUEST_LOGS === "true";

    
    return NextResponse.json({ 
      ...safeSettings, 
      enableRequestLogs,
      hasPassword: !!password,
      hasCustomAdminPin: hasCustomAdminPin(settings)
    }, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error getting settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    // Proof for a PIN change. Captured before the strip loop and never persisted.
    const currentPin = body.currentPin;

    // A password-change grant (fresh install, remote, default password) is not a
    // dashboard session: it exists only so the operator can replace that
    // password. Anything else in the body is refused before it reaches the DB.
    const cookieStore = await cookies();
    const hasSession = await verifyDashboardAuthToken(cookieStore.get("auth_token")?.value);
    if (!hasSession && await verifyPasswordChangeToken(cookieStore.get("password_change")?.value)) {
      const keys = Object.keys(body).filter((key) => !PROTECTED_SETTING_KEYS.includes(key));
      const onlyPassword = keys.length > 0 && keys.every((key) => GRANT_ALLOWED_KEYS.has(key));
      if (!onlyPassword || !body.currentPassword) {
        return NextResponse.json(
          { error: "Password change required: set only newPassword and currentPassword" },
          { status: 403, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      const initialPassword = getInitialPassword();
      if (!initialPassword || body.currentPassword !== initialPassword) {
        return NextResponse.json(
          { error: "Invalid current password" },
          { status: 401, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
    }

    // Strip protected secrets before any internal handling sets them
    for (const key of PROTECTED_SETTING_KEYS) delete body[key];

    // If updating password, enforce the production strength policy before hashing it.
    if (body.newPassword && !isStrongInitialPassword(body.newPassword)) {
      return NextResponse.json({ error: "New password must be at least 12 characters and not a placeholder" }, { status: 400 });
    }

    // A 6-digit admin PIN is a second login factor; changing it re-authenticates
    // the operator with both current factors, so a hijacked session plus a known
    // password cannot silently replace the PIN.
    if (body.newPin !== undefined) {
      if (!isValidAdminPin(body.newPin)) {
        return NextResponse.json(
          { error: `Admin PIN must be exactly ${ADMIN_PIN_LENGTH} digits` },
          { status: 400, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      if (!body.currentPassword) {
        return NextResponse.json(
          { error: "Current password required" },
          { status: 400, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      if (!(await verifyDashboardPassword(body.currentPassword))) {
        return NextResponse.json(
          { error: "Invalid current password" },
          { status: 401, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      if (!currentPin) {
        return NextResponse.json(
          { error: "Current PIN required" },
          { status: 400, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      if (!(await verifyAdminPin(currentPin, await getSettings()))) {
        return NextResponse.json(
          { error: "Invalid current PIN" },
          { status: 401, headers: SETTINGS_RESPONSE_HEADERS },
        );
      }
      body.adminPinHash = await hashAdminPin(body.newPin);
      delete body.newPin;
      delete body.currentPin;
    }

    if (body.newPassword) {
      const settings = await getSettings();
      const currentHash = settings.password;

      // Verify current password if it exists
      if (currentHash) {
        if (!body.currentPassword) {
          return NextResponse.json({ error: "Current password required" }, { status: 400 });
        }
        const isValid = await bcrypt.compare(body.currentPassword, currentHash);
        if (!isValid) {
          return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      } else {
        // First time setting password, no current password is needed. Any
        // supplied legacy value must still be accepted for local development.
        if (body.currentPassword && body.currentPassword !== "123456") {
           return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      }

      const salt = await bcrypt.genSalt(10);
      body.password = await bcrypt.hash(body.newPassword, salt);
      delete body.newPassword;
      delete body.currentPassword;
    }

    const settings = await updateSettings(body);

    const { password, adminPinHash, mitmSudoEncrypted, ...safeSettings } = settings;
    return NextResponse.json({ ...safeSettings, hasCustomAdminPin: hasCustomAdminPin(settings) }, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error updating settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
