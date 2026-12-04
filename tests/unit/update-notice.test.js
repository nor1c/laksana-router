import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";

import { buildUpdateSteps } from "../../src/lib/updateInstructions.js";
import { UPDATER_CONFIG } from "../../src/shared/constants/config.js";
import { UpdateNoticeBanner } from "../../src/shared/components/UpdateNotice.js";

const ORIGINAL_PM2_ENV = process.env.pm2_env;

beforeEach(() => {
  delete process.env.pm2_env;
});

afterEach(() => {
  if (ORIGINAL_PM2_ENV === undefined) delete process.env.pm2_env;
  else process.env.pm2_env = ORIGINAL_PM2_ENV;
});

const updateInfo = {
  currentVersion: "0.91.92",
  latestVersion: "0.91.93",
  hasUpdate: true,
  runtime: "pm2",
  steps: buildUpdateSteps("pm2"),
};

describe("update instructions", () => {
  it("installs the new version and restarts the supervised process", () => {
    const steps = buildUpdateSteps("pm2");

    expect(steps).toHaveLength(1);
    expect(steps[0].command).toContain(UPDATER_CONFIG.installCmdLatest);
    expect(steps[0].command).toContain("pm2 restart");
  });

  it("uses the detected pm2 process name when the environment provides one", () => {
    process.env.pm2_env = JSON.stringify({ name: "laksana-prod" });

    expect(buildUpdateSteps("pm2")[0].command).toContain("pm2 restart laksana-prod");
  });

  it("restarts systemd, screen, and tmux the way those supervisors expect", () => {
    expect(buildUpdateSteps("systemd")[0].command).toContain("systemctl restart");
    expect(buildUpdateSteps("screen")[0].command).toContain("screen -dmS laksana-router");
    expect(buildUpdateSteps("tmux")[0].command).toContain("tmux new-session -d -s laksana-router");
  });

  it("tells a Docker operator to pull the image instead of installing the package", () => {
    const steps = buildUpdateSteps("docker");

    expect(steps.map((step) => step.command)).toEqual(["docker compose pull", "docker compose up -d"]);
    expect(steps.map((step) => step.command).join(" ")).not.toContain("npm i -g");
  });

  it("gives a foreground run an install command plus a manual restart", () => {
    const steps = buildUpdateSteps("direct");

    expect(steps).toHaveLength(2);
    expect(steps[0].command).toBe(UPDATER_CONFIG.installCmdLatest);
    // A foreground server cannot restart itself: the command would kill the
    // process that printed it.
    expect(steps[1].command).toContain("start it again");
    expect(steps[1].command).not.toContain("&&");
  });
});

describe("update notice banner", () => {
  it("shows both versions and every command to copy", () => {
    const html = renderToStaticMarkup(createElement(UpdateNoticeBanner, { info: updateInfo }));

    expect(html).toContain("Update available: v0.91.93");
    expect(html).toContain("You are running v0.91.92");
    expect(html).toContain("detected: pm2");
    expect(html).toContain(UPDATER_CONFIG.installCmdLatest);
    expect(html).toContain("pm2 restart");
    expect(html).toContain("Copy");
    expect(html).toContain("Dismiss update notice");
  });

  it("renders nothing when the install is already current", () => {
    const html = renderToStaticMarkup(createElement(UpdateNoticeBanner, {
      info: { currentVersion: "0.91.93", latestVersion: "0.91.93", hasUpdate: false, steps: [] },
    }));

    expect(html).toBe("");
  });

  it("renders nothing before the first check resolves", () => {
    expect(renderToStaticMarkup(createElement(UpdateNoticeBanner, { info: null }))).toBe("");
  });
});

describe("update check wiring", () => {
  it("mounts the notice in the dashboard layout, behind the dashboard session", () => {
    const layout = fs.readFileSync("src/shared/components/layouts/DashboardLayout.js", "utf8");

    expect(layout).toContain('import UpdateNotice from "../UpdateNotice"');
    expect(layout).toContain("<UpdateNotice />");
  });

  it("reads the authenticated instructions endpoint, not the public version endpoint", () => {
    const source = fs.readFileSync("src/shared/components/UpdateNotice.js", "utf8");

    expect(source).toContain('fetch("/api/version/update"');
    expect(source).not.toContain('fetch("/api/version"');
  });

  it("keeps the instructions endpoint behind dashboard authentication", () => {
    const guard = fs.readFileSync("src/dashboardGuard.js", "utf8");
    const alwaysProtected = guard.slice(guard.indexOf("const ALWAYS_PROTECTED = ["));

    expect(alwaysProtected).toContain('"/api/version/update"');
  });
});
