import { DEFAULT_LANG } from "./languages";

// Navigation structure (slugs are shared). Labels are per-language.
const NAV_STRUCTURE = [
  {
    key: "gettingStarted",
    items: [
      { key: "introduction", slug: "" },
      { key: "quickStart", slug: "getting-started/quick-start" },
      { key: "installation", slug: "getting-started/installation" }
    ]
  },
  {
    key: "providers",
    items: [
      { key: "compatible", slug: "providers/compatible" }
    ]
  },
  {
    key: "features",
    items: [
      { key: "smartRouting", slug: "features/smart-routing" },
      { key: "combos", slug: "features/combos" }
    ]
  },
  {
    key: "integration",
    items: [
      { key: "claudeCode", slug: "integration/claude-code" },
      { key: "codex", slug: "integration/codex" },
      { key: "cursor", slug: "integration/cursor" },
      { key: "cline", slug: "integration/cline" },
      { key: "roo", slug: "integration/roo" },
      { key: "continue", slug: "integration/continue" },
      { key: "otherTools", slug: "integration/other-tools" }
    ]
  },
  {
    key: "deployment",
    items: [
      { key: "localhost", slug: "deployment/localhost" },
      { key: "cloud", slug: "deployment/cloud" }
    ]
  },
  {
    key: "help",
    items: [
      { key: "troubleshooting", slug: "troubleshooting" },
      { key: "faq", slug: "faq" }
    ]
  }
];

// English labels for section and item titles.
const TRANSLATIONS = {
  en: {
    gettingStarted: "Getting Started",
    introduction: "Introduction",
    quickStart: "Quick Start",
    installation: "Installation",
    providers: "Providers",
    compatible: "Compatible Providers",
    features: "Features",
    smartRouting: "Smart Routing",
    combos: "Combos & Fallback",
    integration: "Integration",
    claudeCode: "Claude Code",
    codex: "OpenAI Codex",
    cursor: "Cursor",
    cline: "Cline",
    roo: "Roo",
    continue: "Continue",
    otherTools: "Other Tools",
    deployment: "Deployment",
    localhost: "Localhost",
    cloud: "Cloud (VPS/Docker)",
    help: "Help",
    troubleshooting: "Troubleshooting",
    faq: "FAQ",
    goToApp: "Go to App",
    onThisPage: "On this page"
  },
};

// Translate one key for given language with fallback to default.
export function t(lang, key) {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS[DEFAULT_LANG][key] || key;
}

// Build localized navigation for sidebar.
export function getNavigation(lang) {
  return NAV_STRUCTURE.map(section => ({
    key: section.key,
    title: t(lang, section.key),
    items: section.items.map(item => ({
      key: item.key,
      slug: item.slug,
      title: t(lang, item.key)
    }))
  }));
}

// Static config (logo, urls, default English nav for backward compatibility).
export const DOCS_CONFIG = {
  title: "Laksana Router Documentation",
  description: "Smart AI model router - Maximize subscriptions, minimize costs",
  logo: "Laksana Router",
  appUrl: "http://localhost:20128",
  githubUrl: "https://github.com/Vanszs/VansRouter",
  navigation: getNavigation(DEFAULT_LANG)
};
