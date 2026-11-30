export function removeRetiredSettings(settings) {
  const active = { ...settings };
  for (const key of [
    "rtkEnabled", "cavemanEnabled", "cavemanLevel", "ponytailEnabled", "ponytailLevel",
    "outboundProxyEnabled", "outboundProxyUrl", "outboundNoProxy",
    "headroomEnabled", "headroomUrl", "headroomCompressUserMessages", "headroomTimeoutMs",
    "mitmEnabled", "mitmRouterBaseUrl", "dnsToolEnabled",
    "pxpipeEnabled", "pxpipeUrl", "enableTranslator", "claudeAutoPing", "codexAutoPing",
    "authMode", "oidcIssuerUrl", "oidcClientId", "oidcClientSecret", "oidcScopes", "oidcLoginLabel",
    "fallbackStrategy", "stickyRoundRobinLimit", "comboStrategy", "comboStickyRoundRobinLimit", "comboStrategies",
  ]) delete active[key];

  if (active.providerStrategies && typeof active.providerStrategies === "object") {
    active.providerStrategies = Object.fromEntries(
      Object.entries(active.providerStrategies).map(([id, settings]) => {
        const { fallbackStrategy, stickyRoundRobinLimit, ...remaining } = settings || {};
        return [id, remaining];
      })
    );
  }
  return active;
}
