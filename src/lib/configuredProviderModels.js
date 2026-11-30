import { getProviderNodes } from "@/lib/localDb";
import { isCustomProvider } from "@/shared/constants/providers.js";

export async function getConfiguredProviderRoutes() {
  return new Set((await getProviderNodes())
    .filter((node) => isCustomProvider(node.id))
    .flatMap((node) => [node.id, node.prefix].filter(Boolean)));
}

export function hasConfiguredModelProvider(value, routes) {
  if (typeof value === "string") {
    const separator = value.indexOf("/");
    return separator > 0 && separator < value.length - 1 && routes.has(value.slice(0, separator));
  }
  return Boolean(value?.model && routes.has(value.provider));
}

export function filterConfiguredCombos(combos, routes, aliases) {
  const llmCombos = combos.filter((combo) => !combo.kind || combo.kind === "llm");
  const names = new Set(llmCombos.map((combo) => combo.name));
  return llmCombos.map((combo) => ({
    ...combo,
    models: combo.models.filter((model) => {
      if (typeof model !== "string") return false;
      if (model.startsWith("combo/")) return names.has(model.slice(6));
      return names.has(model) || hasConfiguredModelProvider(model, routes)
        || hasConfiguredModelProvider(aliases[model], routes);
    }),
  }));
}
