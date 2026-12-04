import { describe, expect, it, vi, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import pkg from "../../package.json" with { type: "json" };

// The version route reads the npm registry over https.get with a module-level
// cache. Mocking the transport keeps this test off the network.
const mocks = vi.hoisted(() => ({ latest: "0.0.1" }));

vi.mock("node:https", () => ({
  default: {
    get(_url, _options, onResponse) {
      const response = new EventEmitter();
      onResponse(response);
      process.nextTick(() => {
        response.emit("data", JSON.stringify({ version: mocks.latest }));
        response.emit("end");
      });
      const request = new EventEmitter();
      request.destroy = () => {};
      return request;
    },
  },
}));

const { GET } = await import("../../src/app/api/version/update/route.js");

const ORIGINAL_PM2_ENV = process.env.pm2_env;
const ORIGINAL_SKIP = process.env.VANROUTER_SKIP_UPDATE_CHECK;

// The route keeps one registry cache per process (global.__npmVersionCache) and
// re-reads it for up to 5 minutes, so each case starts from an empty cache.
function resetVersionCache() {
  const cache = global.__npmVersionCache;
  if (!cache) return;
  cache.value = null;
  cache.fetchedAt = 0;
  cache.lastFailureAt = 0;
  cache.inFlight = null;
}

afterEach(() => {
  resetVersionCache();
  if (ORIGINAL_PM2_ENV === undefined) delete process.env.pm2_env;
  else process.env.pm2_env = ORIGINAL_PM2_ENV;
  if (ORIGINAL_SKIP === undefined) delete process.env.VANROUTER_SKIP_UPDATE_CHECK;
  else process.env.VANROUTER_SKIP_UPDATE_CHECK = ORIGINAL_SKIP;
});

describe("GET /api/version/update", () => {
  it("returns the running version and no instructions when the registry has nothing newer", async () => {
    delete process.env.VANROUTER_SKIP_UPDATE_CHECK;
    mocks.latest = pkg.version;

    const body = await (await GET()).json();

    expect(body.currentVersion).toBe(pkg.version);
    expect(body.hasUpdate).toBe(false);
    expect(body.steps).toEqual([]);
  });

  it("returns the update steps for the detected runtime when a newer version exists", async () => {
    delete process.env.VANROUTER_SKIP_UPDATE_CHECK;
    process.env.pm2_env = JSON.stringify({ name: "laksana-ci" });
    mocks.latest = "99.0.0";

    const body = await (await GET()).json();

    expect(body.hasUpdate).toBe(true);
    expect(body.latestVersion).toBe("99.0.0");
    expect(body.runtime).toBe("pm2");
    expect(body.steps).toHaveLength(1);
    expect(body.steps[0].command).toContain("pm2 restart laksana-ci");
  });

  it("reports no update when the release smoke flag disables the registry check", async () => {
    process.env.VANROUTER_SKIP_UPDATE_CHECK = "1";
    mocks.latest = "99.0.0";

    const body = await (await GET()).json();

    expect(body.latestVersion).toBeNull();
    expect(body.hasUpdate).toBe(false);
    expect(body.steps).toEqual([]);
  });
});
