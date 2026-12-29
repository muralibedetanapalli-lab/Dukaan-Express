/** What an outlet staff login can do: the ticks an owner or admin sets, and the ready-made roles that fill them in. */
export type StaffPermissions = { bill: boolean; stock: boolean; wait: boolean; kitchen: boolean; manage: boolean };
export type PermissionKey = keyof StaffPermissions;

/** The ready-made roles. */
export const STAFF_ACCESS = ["BILLING", "STOCK", "BOTH", "WAITER", "KITCHEN", "MANAGER"] as const;
export type StaffAccessKind = (typeof STAFF_ACCESS)[number];

/** `module`: the plan module a permission needs. */
export const PERMISSIONS: { key: PermissionKey; label: string; hint: string; module: "inventory" | "waiters" | "kitchen" | null }[] = [
  { key: "bill", label: "Billing", hint: "Bills from the menu, today's bills, khata and close day. Can also take table orders and use the kitchen screen.", module: null },
  { key: "stock", label: "Inventory & transfers", hint: "Stock in, use, wastage, counts, and sending stock to other outlets.", module: "inventory" },
  { key: "wait", label: "Waiter", hint: "Takes table orders, sends them to the kitchen, and is listed as a waiter.", module: "waiters" },
  { key: "kitchen", label: "Kitchen", hint: "Sees new kitchen orders and marks them preparing and ready.", module: "kitchen" },
  { key: "manage", label: "Manager", hint: "Approves refunds and discounts up to the owner's limit (never their own), checks shifts, and sees this outlet's bill checks and reports. Includes billing.", module: null },
];

const none: StaffPermissions = { bill: false, stock: false, wait: false, kitchen: false, manage: false };
export const ROLE_PERMISSIONS: Record<StaffAccessKind, StaffPermissions> = {
  BILLING: { ...none, bill: true },
  STOCK: { ...none, stock: true },
  BOTH: { ...none, bill: true, stock: true },
  WAITER: { ...none, wait: true },
  KITCHEN: { ...none, kitchen: true },
  MANAGER: { ...none, bill: true, stock: true, manage: true },
};
export const ROLE_LABEL: Record<StaffAccessKind, string> = {
  BILLING: "Billing only",
  STOCK: "Inventory & transfers",
  BOTH: "Billing + inventory",
  WAITER: "Waiter",
  KITCHEN: "Kitchen",
  MANAGER: "Manager",
};

const KEYS = PERMISSIONS.map((p) => p.key);
export const samePermissions = (a: StaffPermissions, b: StaffPermissions) => KEYS.every((k) => a[k] === b[k]);
/** A manager works from the billing screens, so managing always includes billing. */
export const normalizePermissions = (p: StaffPermissions): StaffPermissions => ({ ...p, bill: p.bill || p.manage });
export const hasAnyPermission = (p: StaffPermissions) => KEYS.some((k) => p[k]);

/** The ready-made role these ticks make up, or null for a mix of their own. */
export const roleOf = (p: StaffPermissions): StaffAccessKind | null => STAFF_ACCESS.find((r) => samePermissions(ROLE_PERMISSIONS[r], p)) ?? null;

/** "Waiter", or for a mix "Waiter + Kitchen". */
export function permissionsLabel(p: StaffPermissions) {
  const role = roleOf(p);
  if (role) return ROLE_LABEL[role];
  const parts = PERMISSIONS.filter((x) => p[x.key] && !(p.manage && ["bill", "stock", "manage"].includes(x.key))).map((x) => x.label);
  if (p.manage) parts.unshift(p.stock ? "Manager" : "Manager (no inventory)");
  return parts.join(" + ") || "No access";
}
