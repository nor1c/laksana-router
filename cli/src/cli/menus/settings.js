const api = require("../api/client");
const { confirm, pause, promptSecret } = require("../utils/input");
const { showStatus } = require("../utils/display");
const { showMenuWithBack } = require("../utils/menuHelper");

// ANSI colors
const COLORS = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m"
};

/**
 * Show settings menu (tunnel + RTK + reset password)
 * @param {Array<string>} breadcrumb - Breadcrumb path
 */
async function showSettingsMenu(breadcrumb = []) {
  await showMenuWithBack({
    title: "⚙️  Settings",
    breadcrumb,
    headerContent: async (data) => {
      const lines = [];

      // Tunnel section
      const tunnel = data?.tunnel || {};
      if (tunnel.enabled && tunnel.publicUrl) {
        lines.push(`  Endpoint: ${COLORS.green}${tunnel.publicUrl}/v1${COLORS.reset}`);
        lines.push(`  Tunnel:   ${COLORS.green}ON${COLORS.reset} ${COLORS.dim}(${tunnel.shortId})${COLORS.reset}`);
      } else {
        lines.push(`  Endpoint: http://localhost:20128/v1`);
        lines.push(`  Tunnel:   ${COLORS.red}OFF${COLORS.reset} ${COLORS.dim}(local only)${COLORS.reset}`);
      }

      // RTK section

      // Auth mode section

      return lines.join("\n");
    },
    refresh: async () => {
      const [tunnelRes, settingsRes] = await Promise.all([
        api.getTunnelStatus(),
        api.getSettings()
      ]);
      return {
        tunnel: tunnelRes.success ? (tunnelRes.data || {}) : {},
        settings: settingsRes.success ? (settingsRes.data || {}) : {}
      };
    },
    items: [
      {
        label: "Tunnel ON",
        action: async () => { await enableTunnel(); return true; }
      },
      {
        label: "Tunnel OFF",
        action: async () => { await disableTunnel(); return true; }
      },
      {
        label: "🔑 Set/Replace Dashboard Password",
        action: async () => { await resetPassword(); return true; }
      },
      {
        label: "🔢 Set/Replace Dashboard PIN",
        action: async () => { await resetAdminPin(); return true; }
      }
    ]
  });
}


/**
 * Enable tunnel via API
 */
async function enableTunnel() {
  showStatus("Creating tunnel...", "info");
  const result = await api.enableTunnel();

  if (result.success) {
    const { publicUrl, shortId, alreadyRunning } = result.data || {};
    if (alreadyRunning) {
      showStatus(`Tunnel already running: ${publicUrl}`, "success");
    } else {
      showStatus(`Tunnel enabled: ${publicUrl} (${shortId})`, "success");
    }
  } else {
    showStatus(`Failed: ${result.error}`, "error");
  }

  await pause();
}

/**
 * Disable tunnel via API
 */
async function disableTunnel() {
  const result = await api.disableTunnel();

  if (result.success) {
    showStatus("Tunnel disabled", "success");
  } else {
    showStatus(`Failed: ${result.error}`, "error");
  }

  await pause();
}

/**
 * Toggle RTK (Token Saver) via API
 * @param {boolean} currentlyOn
 */
/**
 * Set a strong replacement dashboard password via the local server API.
 */
async function resetPassword() {
  const newPassword = await promptSecret("New dashboard password (12+ characters): ");
  const confirmation = await promptSecret("Confirm new password: ");
  if (!newPassword || newPassword !== confirmation) {
    showStatus("Passwords do not match or password is empty", "error");
    await pause();
    return;
  }

  const result = await api.resetPassword(newPassword);
  if (result.success) {
    showStatus("Dashboard password updated", "success");
  } else {
    showStatus(`Failed to update password: ${result.error}`, "error");
  }
  await pause();
}

async function resetAdminPin() {
  const newPin = await promptSecret("New dashboard PIN (exactly 6 digits): ");
  if (!/^\d{6}$/.test(newPin || "")) {
    showStatus("PIN must be exactly 6 digits", "error");
    await pause();
    return;
  }
  const confirmation = await promptSecret("Confirm new PIN: ");
  if (newPin !== confirmation) {
    showStatus("PINs do not match", "error");
    await pause();
    return;
  }

  const result = await api.resetAdminPin(newPin);
  if (result.success) {
    showStatus("Dashboard PIN updated", "success");
  } else {
    showStatus(`Failed to update PIN: ${result.error}`, "error");
  }
  await pause();
}

module.exports = { showSettingsMenu };
