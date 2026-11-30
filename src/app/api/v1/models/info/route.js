import { buildModelsList } from "@/sse/services/allowedModels.js";

const KIND_ENDPOINT = {
  llm: "/v1/chat/completions",
  embedding: "/v1/embeddings",
};

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}

// GET /v1/models/info?id={alias}/{modelId} — metadata for a single model
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const kind = searchParams.get("kind");
  if (!id) {
    return Response.json(
      { error: { message: "Missing required query param: id", type: "invalid_request_error" } },
      { status: 400, headers: { "Access-Control-Allow-Origin": "*" } },
    );
  }
  const kinds = kind ? [kind] : Object.keys(KIND_ENDPOINT);
  const info = (await buildModelsList(kinds, { skipDynamicFetch: true }))
    .find((entry) => entry.id === id && entry.owned_by !== "combo");
  if (!info) {
    return Response.json(
      { error: { message: `Model not found: ${id}`, type: "not_found" } },
      { status: 404, headers: { "Access-Control-Allow-Origin": "*" } },
    );
  }
  return Response.json({ ...info, name: id.slice(id.indexOf("/") + 1), endpoint: KIND_ENDPOINT[info.kind] }, { headers: { "Access-Control-Allow-Origin": "*" } });
}
