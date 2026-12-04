import { NextResponse } from "next/server";
import { killAppProcesses, spawnUpdaterAndExit } from "@/lib/appUpdater";
import { getVersionInfo } from "../route.js";
import { buildUpdateSteps } from "@/lib/updateInstructions.js";
import { detectRuntime } from "@/shared/utils/runtime.js";

export const dynamic = "force-dynamic";

// Update instructions for the dashboard banner. Reachable only with a dashboard
// session (dashboardGuard keeps /api/version/update in ALWAYS_PROTECTED), so the
// hosting runtime is not disclosed to unauthenticated callers.
export async function GET() {
  const info = await getVersionInfo();
  const runtime = detectRuntime();

  return NextResponse.json({
    ...info,
    runtime,
    steps: info.hasUpdate ? buildUpdateSteps(runtime) : [],
  });
}

export async function POST() {
  if (process.env.NODE_ENV !== "production") {
    return NextResponse.json(
      { success: false, message: "Update is only available in production build (laksana-router CLI)" },
      { status: 403 }
    );
  }

  try {
    // Kill sibling processes (cloudflared, MITM, stray next-server) to release file locks on Windows
    await killAppProcesses();
  } catch { /* best effort */ }

  // Schedule detached updater then exit current server process
  spawnUpdaterAndExit();

  return NextResponse.json({ success: true, message: "Updater started. This app will exit shortly." });
}
