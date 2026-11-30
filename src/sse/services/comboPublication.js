export function isSameNamedProviderModel(modelId, name) {
  const separator = modelId.indexOf("/");
  return separator > 0 && !modelId.startsWith("combo/") && modelId.slice(separator + 1) === name;
}

export function getOriginalComboModel(name, models) {
  return Array.isArray(models)
    ? models.find((model) => typeof model === "string" && isSameNamedProviderModel(model, name))
    : undefined;
}
