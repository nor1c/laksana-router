import { UPDATER_CONFIG } from "@/shared/constants/config.js";
import { updateAndRestartCommand } from "@/shared/utils/runtime.js";

// The dashboard shows these steps after sign-in when npm has a newer version.
// They are built here, not in the browser, because the command depends on how
// this process is supervised (PM2, systemd, screen, tmux, Docker, or plain).
const DIRECT_RESTART_HINT = `Stop the running process, then start it again: ${UPDATER_CONFIG.npmPackageName}`;

/**
 * @param {"pm2"|"systemd"|"screen"|"tmux"|"docker"|"direct"} runtime
 * @returns {{ label: string, command: string }[]}
 */
export function buildUpdateSteps(runtime) {
  // Inside a container `npm i -g` changes nothing that survives the image; the
  // host has to pull the new tag. Recommending the npm install there would send
  // the operator down a path that silently reverts on the next restart.
  if (runtime === "docker") {
    return [
      { label: "Pull the new image on the host:", command: "docker compose pull" },
      { label: "Recreate the container:", command: "docker compose up -d" },
    ];
  }

  const updateCommand = updateAndRestartCommand(runtime, UPDATER_CONFIG.npmPackageName);
  if (updateCommand) {
    return [{ label: `Install the new version and restart (${runtime}):`, command: updateCommand }];
  }

  // A foreground run has no supervisor to restart, so the operator restarts it
  // by hand instead of getting a command that would kill the server printing it.
  return [
    { label: "Install the new version:", command: UPDATER_CONFIG.installCmdLatest },
    { label: "Restart the server:", command: DIRECT_RESTART_HINT },
  ];
}
