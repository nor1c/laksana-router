import { DefaultExecutor } from "./default.js";

const executors = new Map();

export function getExecutor(provider) {
  if (!executors.has(provider)) executors.set(provider, new DefaultExecutor(provider));
  return executors.get(provider);
}

export { DefaultExecutor };
export { BaseExecutor } from "./base.js";
