// Migration registry — append new entries when schema changes.
// Each migration: { version: number, name: string, up(db): void }
// Versions MUST be unique and monotonically increasing.
import m001 from "./001-initial.js";
import m002 from "./002-fix-empty-allowed-lists.js";
import m003 from "./003-add-allowed-lists-columns.js";
import m004 from "./004-add-request-details-apikey.js";
import m007 from "./007-add-combo-context-length.js";
import m008 from "./008-add-proxy-pool-fitness.js";
import m009 from "./009-add-customers.js";
import m010 from "./010-merge-api-key-customers.js";
import m011 from "./011-remove-customer-passwords.js";
import m012 from "./012-customer-access-and-token-packs.js";
import m013 from "./013-customer-contact-and-ban-reason.js";

import m014 from "./014-remove-retired-settings.js";
import m015 from "./015-token-pack-expiration.js";
import m016 from "./016-token-pack-suspension.js";

import m017 from "./017-customer-request-limits.js";

export const MIGRATIONS = [m001, m002, m003, m004, m007, m008, m009, m010, m011, m012, m013, m014, m015, m016, m017].sort((a, b) => a.version - b.version);

export function latestVersion() {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}
