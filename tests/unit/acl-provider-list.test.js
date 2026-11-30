import { expect, it } from "vitest";
import { buildProviderList } from "../../src/shared/utils/aclProviderList.js";

it("lists only configured nodes with connections and keeps their user-defined prefixes", () => {
  const nodes = [
    { id: "openai-compatible-chat-a", name: "Gateway A", prefix: "ga" },
    { id: "custom-embedding-b", name: "Embeddings", prefix: "vec" },
    { id: "openai-compatible-chat-c", name: "Unused" },
  ];
  const connections = [
    { provider: nodes[0].id }, { provider: nodes[0].id },
    { provider: nodes[1].id }, { provider: "opencode" },
  ];
  expect(buildProviderList(connections, nodes)).toEqual([
    { id: nodes[1].id, displayName: "Embeddings", prefix: "vec", alias: "vec", count: 1, serviceKinds: ["embedding"] },
    { id: nodes[0].id, displayName: "Gateway A", prefix: "ga", alias: "ga", count: 2, serviceKinds: ["llm"] },
  ]);
});
