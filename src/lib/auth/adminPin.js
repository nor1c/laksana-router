import bcrypt from "bcryptjs";

// Second factor for dashboard sign-in: a 6-digit PIN that is checked alongside
// the password. The default is documented and meant to be replaced in Settings.
export const DEFAULT_ADMIN_PIN = "123456";
export const ADMIN_PIN_LENGTH = 6;

const PIN_PATTERN = new RegExp(`^\\d{${ADMIN_PIN_LENGTH}}$`);

export function isValidAdminPin(pin) {
  return typeof pin === "string" && PIN_PATTERN.test(pin);
}

export function hasCustomAdminPin(settings) {
  return typeof settings?.adminPinHash === "string" && settings.adminPinHash.length > 0;
}

export async function hashAdminPin(pin) {
  return bcrypt.hash(pin, await bcrypt.genSalt(10));
}

export async function verifyAdminPin(pin, settings) {
  if (!isValidAdminPin(pin)) return false;
  if (hasCustomAdminPin(settings)) return bcrypt.compare(pin, settings.adminPinHash);
  return pin === DEFAULT_ADMIN_PIN;
}
