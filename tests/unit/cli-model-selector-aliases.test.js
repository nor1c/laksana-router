import { describe, expect, it } from "vitest";

import { buildActiveAliases } from "../../cli/src/cli/utils/modelSelector.js";

describe("CLI model selector aliases", () => {
  it("uses the active connection ID and server-provided alias", () => {
    const active = buildActiveAliases({
      connections: [
        { provider: "openai-compatible-chat-one", alias: "custom", isActive: true },
        { provider: "anthropic-compatible-two", providerSpecificData: { prefix: "other" } },
      ],
    });

    expect([...active]).toEqual(["openai-compatible-chat-one", "custom", "anthropic-compatible-two", "other"]);
  });

  it("ignores inactive connections and legacy no-auth catalogs", () => {
    expect([...buildActiveAliases({
      connections: [null, { provider: "anthropic-compatible-test", isActive: false }],
      providers: [{ id: "opencode", alias: "oc", noAuth: true }],
    })]).toEqual([]);
    expect([...buildActiveAliases()]).toEqual([]);
  });
});
