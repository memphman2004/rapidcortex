/**
 * Field app destinations. Keep in lockstep with `apps/ios-mobile/.../RCRouter.swift`.
 * JWT `custom:role` plus `custom:agencyVertical` (agencyadmin) — never a user picker.
 */

import { migrateLegacyRapidCortexRoleTokenValue } from "../auth/rapid-cortex-roles.js";
import {
  FIELD_OPERATIONAL_MODES,
  parseResponderSubtype,
  type FieldOperationalMode,
} from "../responder/schemas.js";

export const FIELD_WORKSPACE_IDS = ["campus", "venue", "911-dispatch", "transit", "responder"] as const;
export type FieldWorkspaceId = (typeof FIELD_WORKSPACE_IDS)[number];

export const FIELD_ACCESS_TOOL_IDS = ["qr_nfc", "dispatch_ops", "responder_ops"] as const;
export type FieldAccessToolId = (typeof FIELD_ACCESS_TOOL_IDS)[number];

export type FieldDestination = "qr_nfc" | "dispatch" | "responder" | "agency_select" | "no_access";

function normalizeRole(role: string): string {
  const migrated = migrateLegacyRapidCortexRoleTokenValue(role) ?? role.trim();
  const lower = migrated.toLowerCase().replace(/-/g, "_");
  if (lower.endsWith("_highered")) {
    return lower.slice(0, -"_highered".length);
  }
  if (lower.endsWith("_k12")) {
    return lower.slice(0, -"_k12".length);
  }
  return lower;
}

export function fieldDestinationForAgencyVertical(vertical: string | null | undefined): Exclude<
  FieldDestination,
  "agency_select" | "no_access" | "responder"
> {
  const v = String(vertical ?? "")
    .trim()
    .toLowerCase();
  if (
    v === "911" ||
    v === "psap" ||
    v === "city" ||
    v === "county" ||
    v === "municipality" ||
    v === "regional_center" ||
    v === "pilot" ||
    v === "state_agency"
  ) {
    return "dispatch";
  }
  return "qr_nfc";
}

/**
 * Post-login Field destination. `director` is not a role. Leftover `commsupervisor` JWTs
 * canonicalize to supervisor via `migrateLegacyRapidCortexRoleTokenValue`.
 */
export function fieldDestinationForRole(
  role: string,
  agencyVertical?: string | null,
): FieldDestination {
  switch (normalizeRole(role)) {
    case "campus_admin":
    case "campus_supervisor":
    case "campus_security":
    case "campus_dispatch":
    case "venue_admin":
    case "venue_supervisor":
    case "venue_operator":
    case "venue_security":
    case "venue_guest_services":
    case "transit_admin":
    case "transit_supervisor":
    case "transit_security":
    case "transit_operator":
      return "qr_nfc";
    case "supervisor":
    case "dispatcher":
    case "analyst":
    case "auditor":
    case "agencyit":
      return "dispatch";
    case "field_responder":
      return "responder";
    case "agencyadmin":
      return fieldDestinationForAgencyVertical(agencyVertical);
    case "rcsuperadmin":
    case "rcadmin":
    case "rcitadmin":
      return "agency_select";
    default:
      return "no_access";
  }
}

export function normalizeFieldAccessToolId(raw: string): FieldAccessToolId | null {
  const v = raw.trim().toLowerCase();
  if (v === "qr_nfc" || v === "campus" || v === "venue" || v === "transit") return "qr_nfc";
  if (v === "dispatch_ops" || v === "911-dispatch") return "dispatch_ops";
  if (v === "responder_ops" || v === "responder") return "responder_ops";
  return null;
}

export function fieldAccessToolsRequestable(
  role: string,
  agencyVertical?: string | null,
): FieldAccessToolId[] {
  const dest = fieldDestinationForRole(role, agencyVertical);
  if (dest === "agency_select" || dest === "no_access") return [];
  const tools: FieldAccessToolId[] = [];
  if (dest !== "qr_nfc") tools.push("qr_nfc");
  if (dest !== "dispatch") tools.push("dispatch_ops");
  return tools;
}

/**
 * Workspaces granted to a Cognito role for Command API checks.
 * Agency admins keep Command API access; iOS routes them by agencyVertical instead.
 */
export function fieldWorkspacesForRole(role: string): FieldWorkspaceId[] {
  switch (normalizeRole(role)) {
    case "campus_admin":
    case "campus_supervisor":
      return ["campus"];
    case "venue_admin":
    case "venue_supervisor":
    case "venue_operator":
      return ["venue"];
    case "transit_admin":
    case "transit_supervisor":
      return ["transit"];
    case "supervisor":
    case "dispatcher":
    case "analyst":
    case "auditor":
    case "agencyit":
      return ["911-dispatch"];
    case "field_responder":
      return ["responder"];
    case "agencyadmin":
      return ["campus", "venue", "911-dispatch", "responder"];
    case "rcsuperadmin":
    case "rcadmin":
    case "rcitadmin":
      return ["campus", "venue", "911-dispatch", "transit", "responder"];
    default:
      return [];
  }
}

export function fieldWorkspaceSingle(role: string): FieldWorkspaceId | null {
  const all = fieldWorkspacesForRole(role);
  return all.length === 1 ? (all[0] ?? null) : null;
}

/** @deprecated Prefer {@link fieldAccessToolsRequestable} — tools are described by function, not vertical. */
export function fieldWorkspacesRequestable(role: string, agencyVertical?: string | null): FieldWorkspaceId[] {
  return fieldAccessToolsRequestable(role, agencyVertical).map((tool) =>
    tool === "dispatch_ops" ? "911-dispatch" : "campus",
  );
}

export function isFieldWorkspaceId(value: string): value is FieldWorkspaceId {
  return (FIELD_WORKSPACE_IDS as readonly string[]).includes(value);
}

/** True when the Cognito role is granted the operational (dispatch) Field Command APIs. */
export function fieldRoleHasDispatch911(role: string): boolean {
  return fieldWorkspacesForRole(role).includes("911-dispatch");
}

/**
 * Resolve which of the four NexCort iQ Field operational modes (`command`, `responder`,
 * `installer`, `supervisor`) are authorized for a verified user context.
 */
export function resolveFieldOperationalModes(params: {
  role: string;
  responderSubtype?: string | null;
  agencyVertical?: string | null;
  grantedPermissions?: ReadonlySet<string> | readonly string[];
}): FieldOperationalMode[] {
  const r = normalizeRole(params.role);
  const subtype = parseResponderSubtype(params.responderSubtype);
  const perms =
    params.grantedPermissions instanceof Set
      ? params.grantedPermissions
      : new Set(params.grantedPermissions ?? []);

  const modes = new Set<FieldOperationalMode>();

  // 1. Responder Mode
  if (
    r === "field_responder" ||
    r === "campus_security" ||
    r === "campus_security_k12" ||
    r === "campus_security_highered" ||
    r === "venue_security" ||
    r === "transit_security" ||
    perms.has("responder.assignments.view")
  ) {
    modes.add("responder");
  }

  // 2. Supervisor Mode
  if (
    r === "supervisor" ||
    r === "campus_supervisor" ||
    r === "campus_supervisor_k12" ||
    r === "campus_supervisor_highered" ||
    r === "venue_supervisor" ||
    r === "transit_supervisor" ||
    r === "rcsuperadmin" ||
    r === "rcadmin" ||
    subtype === "field_supervisor" ||
    perms.has("responder.supervisor.view")
  ) {
    modes.add("supervisor");
  }

  // 3. Command Mode (911 / dispatch console)
  if (
    r === "dispatcher" ||
    r === "supervisor" ||
    r === "campus_dispatch" ||
    r === "campus_dispatch_k12" ||
    r === "campus_dispatch_highered" ||
    r === "rcsuperadmin" ||
    r === "rcadmin" ||
    (r === "agencyadmin" && fieldDestinationForAgencyVertical(params.agencyVertical) === "dispatch") ||
    perms.has("field.command.view")
  ) {
    if (r !== "field_responder") {
      modes.add("command");
    }
  }

  // 4. Installer Mode (QR & NFC — PSAP roles excluded per .cursorrules)
  if (
    r === "campus_admin" ||
    r === "campus_admin_k12" ||
    r === "campus_admin_highered" ||
    r === "campus_supervisor" ||
    r === "campus_supervisor_k12" ||
    r === "campus_supervisor_highered" ||
    r === "venue_admin" ||
    r === "venue_supervisor" ||
    r === "venue_operator" ||
    r === "transit_admin" ||
    r === "transit_supervisor" ||
    r === "rcsuperadmin" ||
    r === "rcadmin" ||
    (r === "agencyadmin" && fieldDestinationForAgencyVertical(params.agencyVertical) === "qr_nfc") ||
    perms.has("locations.qrcodes.manage")
  ) {
    modes.add("installer");
  }

  return FIELD_OPERATIONAL_MODES.filter((m) => modes.has(m));
}

export function defaultFieldOperationalMode(params: {
  role: string;
  responderSubtype?: string | null;
  agencyVertical?: string | null;
  authorizedModes: readonly FieldOperationalMode[];
}): FieldOperationalMode | null {
  const { authorizedModes } = params;
  if (authorizedModes.length === 0) return null;
  const r = normalizeRole(params.role);
  const subtype = parseResponderSubtype(params.responderSubtype);

  if (r === "field_responder") {
    if (subtype === "field_supervisor" && authorizedModes.includes("supervisor")) {
      return "supervisor";
    }
    return authorizedModes.includes("responder") ? "responder" : (authorizedModes[0] ?? null);
  }
  if (
    (r === "supervisor" ||
      r === "campus_supervisor" ||
      r === "venue_supervisor" ||
      r === "transit_supervisor") &&
    authorizedModes.includes("supervisor")
  ) {
    return "supervisor";
  }
  const dest = fieldDestinationForRole(params.role, params.agencyVertical);
  if (dest === "qr_nfc" && authorizedModes.includes("installer")) return "installer";
  if (dest === "dispatch" && authorizedModes.includes("command")) return "command";
  return authorizedModes[0] ?? null;
}
