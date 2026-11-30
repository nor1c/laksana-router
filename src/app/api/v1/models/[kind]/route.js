import { buildModelsList } from "@/sse/services/allowedModels.js";
import { isValidApiKey, extractApiKey, isProviderAllowed, isKindAllowed } from "@/sse/services/auth.js";

import { getSettings } from "@/lib/localDb";
import { isCustomerApiKey } from "@/sse/services/customerKeyAuth.js";

const KIND_SLUG_MAP = {
  "embedding": ["embedding"],
};

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

export async function GET(request, { params }) {
  try {
    const { kind } = await params;
    const kindFilter = kind === "embedding" ? KIND_SLUG_MAP.embedding : undefined;

    if (!kindFilter) {
      return Response.json(
        {
          error: {
            message: `Unknown model kind: ${kind}. Supported: ${Object.keys(KIND_SLUG_MAP).join(", ")}`,
            type: "invalid_request_error",
          },
        },
        { status: 404, headers: { "Access-Control-Allow-Origin": "*" } }
      );
    }

    const settings = await getSettings();
    let apiKeyInfo = null;

    const requestApiKey = extractApiKey(request);
    const prevalidatedCustomerKey = !settings.requireApiKey && await isCustomerApiKey(requestApiKey) ? await isValidApiKey(requestApiKey) : null;
    if (settings.requireApiKey || requestApiKey?.startsWith("skc_") || prevalidatedCustomerKey?.customerId) {
      const apiKey = requestApiKey;
      if (!apiKey) {
        return Response.json(
          { error: { message: "Missing API key", type: "authentication_error" } },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
        );
      }
      apiKeyInfo = prevalidatedCustomerKey || await isValidApiKey(apiKey);
      if (!apiKeyInfo) {
        return Response.json(
          { error: { message: "Invalid API key", type: "authentication_error" } },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
        );
      }
    }

    if (apiKeyInfo && !kindFilter.some(k => isKindAllowed(apiKeyInfo, k))) {
      return Response.json({ object: "list", data: [] }, { headers: { "Access-Control-Allow-Origin": "*" } });
    }

    let data = (await buildModelsList(kindFilter)).filter((model) => model.owned_by !== "combo");

    if (apiKeyInfo) {
      const allowedOwners = new Map();
      for (const model of data) {
        const key = model.id.includes("/") ? model.id.split("/")[0] : model.owned_by;
        if (!allowedOwners.has(key)) {
          const allowed = await isProviderAllowed(apiKeyInfo, key);
          allowedOwners.set(key, allowed);
        }
      }
      data = data.filter((model) => {
        const key = model.id.includes("/") ? model.id.split("/")[0] : model.owned_by;
        return allowedOwners.get(key);
      });
    }


    return Response.json({ object: "list", data }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  } catch (error) {
    console.log("Error fetching models by kind:", error);
    return Response.json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 }
    );
  }
}
