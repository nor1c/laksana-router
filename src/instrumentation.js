export const runtime = "nodejs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    installCatalogSource();

    const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync");
    startModelCatalogSync();
  }

}
