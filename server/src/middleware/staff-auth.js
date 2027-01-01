import { StaffProfile } from "../models/index.js";
import { profilePermissions } from "../utils/admin-fields.js";
import { AppError } from "../utils/app-error.js";

/**
 * Computes effective permissions from an explicit profile document (or legacy bootstrap fallback).
 * Pure function exported for deterministic unit tests.
 */
export function effectivePermissions(staffRecord, hasAnyStaffProfile) {
  if (staffRecord) {
    if (!staffRecord.active) {
      return { profile: staffRecord.profile, permissions: [], active: false, hasRecord: true, isBootstrapOwner: false };
    }
    const base = staffRecord.permissions?.length
      ? [...new Set(staffRecord.permissions)]
      : [...(profilePermissions[staffRecord.profile] ?? [])];
    return { profile: staffRecord.profile, permissions: base, active: true, hasRecord: true, isBootstrapOwner: false };
  }
  // Once any StaffProfile record exists, ADMIN accounts without an active profile are denied by default.
  if (hasAnyStaffProfile) {
    return { profile: null, permissions: [], active: false, hasRecord: false, isBootstrapOwner: false };
  }
  // Before staff profiles are initialized, bootstrapped ADMIN accounts retain OWNER access for backwards compatibility.
  return { profile: "OWNER", permissions: [...profilePermissions.OWNER], active: true, hasRecord: false, isBootstrapOwner: true };
}

export async function resolveStaffAccess(userId) {
  const [record, anyProfile] = await Promise.all([
    StaffProfile.findOne({ user: userId }).lean(),
    StaffProfile.exists({}),
  ]);
  return effectivePermissions(record, Boolean(anyProfile));
}

export function attachStaffContext() {
  return async (req, res, next) => {
    const access = await resolveStaffAccess(req.auth.user.id);
    if (!access.active) {
      await req.securityEvent?.("ACCESS_DENIED", { user: req.auth.user.id, detail: "staff_inactive" });
      throw new AppError(403, "FORBIDDEN", "Your staff profile is inactive or lacks assigned permissions.");
    }
    req.staff = access;
    next();
  };
}

export function requirePermission(...needed) {
  return async (req, res, next) => {
    const granted = req.staff?.permissions ?? [];
    if (!needed.every((permission) => granted.includes(permission))) {
      await req.securityEvent?.("ACCESS_DENIED", { user: req.auth.user.id, detail: "permission" });
      throw new AppError(403, "FORBIDDEN", "You do not have permission to perform this action.");
    }
    next();
  };
}
