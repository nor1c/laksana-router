import openaiCompatNode from "./openaiCompatNode.js";

export function getEmbeddingAdapter(provider) {
  if (provider?.startsWith?.("openai-compatible-") || provider?.startsWith?.("custom-embedding-")) {
    return openaiCompatNode;
  }
  return null;
}
