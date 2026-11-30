import { isCustomProvider, isCustomEmbeddingProvider } from "../constants/providers.js";

export function buildProviderList(connections = [], nodes = []) {
  const counts = new Map();
  for (const connection of connections) {
    counts.set(connection.provider, (counts.get(connection.provider) || 0) + 1);
  }
  return nodes
    .filter((node) => isCustomProvider(node.id) && counts.has(node.id))
    .map(({ id, name, prefix }) => ({
      id, displayName: name || id, prefix: prefix || null, alias: prefix || null, count: counts.get(id),
      serviceKinds: [isCustomEmbeddingProvider(id) ? "embedding" : "llm"],
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}
