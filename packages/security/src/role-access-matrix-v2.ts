import type { UserRole } from "rapid-cortex-shared/types";
import type { Permission } from "./permissions.js";

/**
 * Canonical grants from NexCort iQ Role Access Matrix v2.0 (PDF).
 * `o` (immutable) rows resolve to rcsuperadmin-only at enforcement time.
 * Hospital roles are maintained separately — not defined in the PDF matrix.
 */
export type MatrixRole = Exclude<
  UserRole,
  "hospitaladmin" | "hospitalstaff" | "rcsuperadmin" | "salescontractor"
>;

export const CAMPUS_ROLE_BASE_MAP = {
  CAMPUS_ADMIN: "agencyadmin",
  CAMPUS_SUPERVISOR: "supervisor",
  CAMPUS_SECURITY: "dispatcher",
  CAMPUS_DISPATCH: "dispatcher",
  CAMPUS_COUNSELOR: "analyst",
  CAMPUS_FACULTY: "auditor",
} as const satisfies Record<string, MatrixRole>;

export type CampusRoleAlias = keyof typeof CAMPUS_ROLE_BASE_MAP;

// ── CAMPUS ROLES ──────────────────────────────────────────────────────────
// Campus safety staff for universities, colleges, and K-12 campuses.
// These roles are scoped to a single campus (campusCode).
// They do NOT have access to Core (911) dispatch workflows.
export const CAMPUS_ROLES = [
  "CAMPUS_ADMIN",
  "CAMPUS_SUPERVISOR",
  "CAMPUS_SECURITY",
  "CAMPUS_DISPATCH",
  "CAMPUS_COUNSELOR",
  "CAMPUS_FACULTY",
] as const;

export type CampusRole = (typeof CAMPUS_ROLES)[number];

export function isCampusRole(role: string): role is CampusRole {
  return (CAMPUS_ROLES as readonly string[]).includes(role);
}

/** NexCort iQ Video DVR — playback/export vs recording cost-gate. */
const VIDEO_PLAYBACK: readonly Permission[] = ["video.playback.view", "video.clips.create"];
const VIDEO_CLIPS_MANAGE: readonly Permission[] = [
  "video.clips.export",
  "video.clips.delete",
  "video.clips.lock",
];
const VIDEO_RECORDING: readonly Permission[] = ["video.recording.configure"];
const VIDEO_PTZ: readonly Permission[] = ["video.ptz.control"];

const ASL_VIEW: readonly Permission[] = [
  "asl.session.view",
  "asl.usage.view",
] as const;

const ASL_OPERATE: readonly Permission[] = [
  "asl.session.create",
  "asl.session.view",
  "asl.session.manage",
  "asl.interpreter.request",
  "asl.escalate",
] as const;

const ASL_SUPERVISOR: readonly Permission[] = [
  ...ASL_OPERATE,
  "asl.usage.view",
  "asl.announcements.approve",
] as const;

const ASL_ADMIN: readonly Permission[] = [
  ...ASL_SUPERVISOR,
  "asl.policy.manage",
] as const;

export const CAMPUS_ROLE_PERMISSIONS: Record<CampusRole, string[]> = {
  CAMPUS_ADMIN: [
    ...ASL_ADMIN,
    "campus.dashboard.view",
    "campus.incidents.view",
    "campus.incidents.create",
    "campus.incidents.update",
    "campus.incidents.assign",
    "campus.incidents.resolve",
    "campus.incidents.escalate",
    "campus.incidents.refer",
    "campus.reports.view",
    "campus.reports.export",
    "campus.wellness.view",
    "campus.wellness.create",
    "campus.analytics.view",
    "campus.buildings.view",
    "campus.buildings.manage",
    "campus.zones.manage",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "campus.cameras.view",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    ...VIDEO_RECORDING,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "vision.observations_verify",
    "vision.admin",
    "campus.settings.view",
    "campus.settings.manage",
    "campus.clery.view",
    "campus.clery.manage",
    "clery.record.view",
    "clery.record.create",
    "clery.record.review",
    "clery.record.unfound",
    "clery.daily-crime-log.view",
    "clery.daily-crime-log.manage",
    "clery.asr.view",
    "clery.asr.generate",
    "clery.asr.approve",
    "clery.zones.configure",
    "clery.csa.manage",
    "clery.compliance.view",
    "campus.eap.view",
    "campus.eap.manage",
    "campus.staff.manage",
    "alerts.recipients.manage",
    "alerts.templates.manage",
    "alerts.dispatch",
    "alerts.dispatch.critical",
    "alerts.history.view",
    "alerts.ens.manage",
    "alerts.ens.run",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
  ],
  CAMPUS_SUPERVISOR: [
    ...ASL_SUPERVISOR,
    "campus.dashboard.view",
    "campus.incidents.view",
    "campus.incidents.create",
    "campus.incidents.update",
    "campus.incidents.assign",
    "campus.incidents.resolve",
    "campus.incidents.escalate",
    "campus.incidents.refer",
    "campus.reports.view",
    "campus.reports.export",
    "campus.wellness.view",
    "campus.wellness.create",
    "campus.analytics.view",
    "campus.buildings.view",
    "campus.zones.manage",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "campus.cameras.view",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "vision.observations_verify",
    "campus.settings.view",
    "campus.clery.view",
    "clery.record.view",
    "clery.record.create",
    "clery.daily-crime-log.view",
    "clery.asr.view",
    "clery.compliance.view",
    "campus.eap.view",
    "campus.eap.manage",
    "alerts.dispatch",
    "alerts.history.view",
    "alerts.ens.run",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
  ],
  CAMPUS_SECURITY: [
    ...ASL_OPERATE,
    "campus.dashboard.view",
    "campus.incidents.view",
    "campus.incidents.create",
    "campus.incidents.update",
    "campus.incidents.assign",
    "campus.incidents.resolve",
    "campus.incidents.escalate",
    "campus.reports.view",
    "campus.buildings.view",
    "locations.qrcodes.view",
    "campus.cameras.view",
    "video.wall.view",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "campus.eap.view",
    "clery.record.create",
    "alerts.history.view",
    "physical.event.view",
  ],
  CAMPUS_DISPATCH: [
    ...ASL_OPERATE,
    "campus.dashboard.view",
    "campus.incidents.view",
    "campus.incidents.create",
    "campus.incidents.update",
    "campus.incidents.escalate",
    "campus.reports.view",
    "campus.buildings.view",
    "campus.eap.view",
    "alerts.history.view",
    "physical.event.view",
    "video.wall.view",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "vision.observations_verify",
  ],
  CAMPUS_COUNSELOR: [
    ...ASL_OPERATE,
    "campus.dashboard.view",
    "campus.wellness.view",
    "campus.wellness.create",
    "campus.reports.view",
    "alerts.history.view",
  ],
  CAMPUS_FACULTY: ["campus.dashboard.view", "campus.reports.view", "alerts.history.view", "asl.session.view", "asl.escalate"],
};

export function canCampusRolePerform(role: CampusRole, permission: string): boolean {
  return CAMPUS_ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

// ── VENUE ROLES ───────────────────────────────────────────────────────────
export const VENUE_ROLES = [
  "VENUE_ADMIN",
  "VENUE_SUPERVISOR",
  "VENUE_SECURITY",
  "VENUE_OPERATOR",
  "VENUE_GUEST_SERVICES",
] as const;

export type VenueRole = (typeof VENUE_ROLES)[number];

export function isVenueRole(role: string): role is VenueRole {
  return (VENUE_ROLES as readonly string[]).includes(role);
}

export const VENUE_ROLE_PERMISSIONS: Record<VenueRole, string[]> = {
  VENUE_ADMIN: [
    ...ASL_ADMIN,
    "venue.dashboard.view",
    "venue.incidents.view",
    "venue.incidents.escalate",
    "venue.sections.view",
    "venue.sections.manage",
    "venue.sections.status",
    "venue.settings.view",
    "venue.settings.manage",
    "locations.qrcodes.manage",
    "locations.qrcodes.view",
    "alerts.recipients.manage",
    "alerts.templates.manage",
    "alerts.dispatch",
    "alerts.dispatch.critical",
    "alerts.history.view",
    "alerts.ens.manage",
    "alerts.ens.run",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    ...VIDEO_RECORDING,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "vision.observations_verify",
    "vision.admin",
  ],
  VENUE_SUPERVISOR: [
    ...ASL_SUPERVISOR,
    "venue.dashboard.view",
    "venue.incidents.view",
    "venue.incidents.escalate",
    "venue.sections.view",
    "venue.sections.status",
    "venue.settings.view",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "alerts.dispatch",
    "alerts.history.view",
    "alerts.ens.run",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
    "vision.observations_verify",
  ],
  VENUE_SECURITY: [
    ...ASL_OPERATE,
    "venue.dashboard.view",
    "venue.incidents.view",
    "venue.incidents.escalate",
    "venue.sections.view",
    "venue.sections.status",
    "venue.settings.view",
    "alerts.history.view",
    "physical.event.view",
    "video.wall.view",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    "vision.cameras_view",
    "vision.request_access",
    "vision.observations_view",
  ],
  VENUE_OPERATOR: [
    ...ASL_OPERATE,
    "venue.dashboard.view",
    "venue.incidents.view",
    "venue.incidents.escalate",
    "venue.sections.view",
    "venue.sections.status",
    "venue.settings.view",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "alerts.history.view",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    "vision.cameras_view",
    "vision.observations_view",
  ],
  VENUE_GUEST_SERVICES: ["venue.dashboard.view"],
};

export function canVenueRolePerform(role: VenueRole, permission: string): boolean {
  return VENUE_ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

// ── TRANSIT ROLES ─────────────────────────────────────────────────────────
export const TRANSIT_ROLES = [
  "TRANSIT_ADMIN",
  "TRANSIT_SUPERVISOR",
  "TRANSIT_SECURITY",
  "TRANSIT_OPERATOR",
] as const;

export type TransitRole = (typeof TRANSIT_ROLES)[number];

export function isTransitRole(role: string): role is TransitRole {
  return (TRANSIT_ROLES as readonly string[]).includes(role);
}

const TRANSIT_OPS_VIEW: readonly string[] = [
  "transit.dashboard.view",
  "transit.fleet.view",
  "transit.incidents.view",
  "transit.reports.view",
  "transit.operators.view",
  "transit.routes.view",
  "transit.cameras.view",
  "video.wall.view",
  ...VIDEO_PLAYBACK,
  ...VIDEO_PTZ,
  "vision.cameras_view",
  "vision.observations_view",
];

export const TRANSIT_ROLE_PERMISSIONS: Record<TransitRole, string[]> = {
  TRANSIT_ADMIN: [
    ...ASL_ADMIN,
    ...TRANSIT_OPS_VIEW,
    "transit.fleet.manage",
    "transit.incidents.create",
    "transit.incidents.update",
    "transit.incidents.escalate",
    "transit.operators.manage",
    "transit.routes.manage",
    "transit.settings.view",
    "transit.settings.manage",
    "transit.cameras.manage",
    "transit.alert.manage",
    "transit.broadcast.send",
    "vision.request_access",
    "vision.observations_verify",
    "vision.admin",
    "video.wall.configure",
    ...VIDEO_CLIPS_MANAGE,
    ...VIDEO_RECORDING,
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "alerts.recipients.manage",
    "alerts.templates.manage",
    "alerts.dispatch",
    "alerts.dispatch.critical",
    "alerts.history.view",
    "alerts.ens.manage",
    "alerts.ens.run",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
  ],
  TRANSIT_SUPERVISOR: [
    ...ASL_SUPERVISOR,
    ...TRANSIT_OPS_VIEW,
    "transit.incidents.create",
    "transit.incidents.update",
    "transit.incidents.escalate",
    "transit.settings.view",
    "transit.cameras.manage",
    "video.wall.configure",
    ...VIDEO_CLIPS_MANAGE,
    "transit.alert.manage",
    "transit.broadcast.send",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "alerts.dispatch",
    "alerts.history.view",
    "physical.event.view",
    "physical.command.propose",
    "physical.command.approve",
  ],
  TRANSIT_SECURITY: [
    ...ASL_OPERATE,
    ...TRANSIT_OPS_VIEW,
    "transit.incidents.create",
    "transit.incidents.update",
    "alerts.history.view",
    "physical.event.view",
  ],
  TRANSIT_OPERATOR: [
    ...ASL_OPERATE,
    "transit.dashboard.view",
    "transit.fleet.view",
    "transit.incidents.view",
    "transit.incidents.create",
    "transit.reports.view",
    "transit.cameras.view",
    "video.wall.view",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    "alerts.history.view",
  ],
};

export function canTransitRolePerform(role: TransitRole, permission: string): boolean {
  return TRANSIT_ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export const CALL_ASSIST_ROLES = [
  "CALL_ASSIST_ADMIN",
  "CALL_ASSIST_SUPERVISOR",
  "CALL_ASSIST_OPERATOR",
] as const;

export type CallAssistRole = (typeof CALL_ASSIST_ROLES)[number];

export function isCallAssistRole(role: string): role is CallAssistRole {
  return (CALL_ASSIST_ROLES as readonly string[]).includes(role);
}

/** Hospital + emergency-connect grants (product modules outside the PDF matrix). */
const EMERGENCY_CONNECT_VIEW: readonly Permission[] = ["emergency_connect.view"] as const;

const EMERGENCY_CONNECT_MANAGE: readonly Permission[] = [
  "emergency_connect.manage",
  "emergency_connect.hospital_manage",
  "emergency_connect.prealert_acknowledge",
  "emergency_connect.prealert_create",
  "emergency_connect.prealert_send",
] as const;

const EMERGENCY_CONNECT_OPERATIONS: readonly Permission[] = [
  "emergency_connect.prealert_acknowledge",
  "emergency_connect.prealert_create",
  "emergency_connect.prealert_send",
] as const;

const HOSPITAL_ROUTING_VIEW: readonly Permission[] = ["hospital_routing.view"] as const;

const HOSPITAL_ROUTING_MANAGE: readonly Permission[] = [
  "hospital_routing.manage",
  "hospital_routing.capacity_manage",
  "hospital_routing.mci_plan",
] as const;

const HOSPITAL_ROUTING_FULL: readonly Permission[] = [
  ...HOSPITAL_ROUTING_VIEW,
  ...HOSPITAL_ROUTING_MANAGE,
  "hospital_routing.analytics_view",
] as const;

const HOSPITAL_ROUTING_VIEW_ANALYTICS: readonly Permission[] = [
  ...HOSPITAL_ROUTING_VIEW,
  "hospital_routing.analytics_view",
] as const;

/** Response Continuity System — full intelligence + ops surface. */
const RCS_ALL: readonly Permission[] = [
  "rcs.call.manage",
  "rcs.call.override",
  "rcs.summary.view",
  "rcs.summary.trigger",
  "rcs.handoff.request",
  "rcs.handoff.accept",
  "rcs.floor.view",
  "rcs.rules.manage",
] as const;

/** Dispatcher frontline: manage calls, summaries, request soft handoff. */
const RCS_DISPATCHER: readonly Permission[] = [
  "rcs.call.manage",
  "rcs.summary.view",
  "rcs.summary.trigger",
  "rcs.handoff.request",
  "rcs.handoff.accept",
] as const;

/** Analyst/auditor RCS read of summaries (no call manage). */
const RCS_SUMMARY_VIEW: readonly Permission[] = ["rcs.summary.view"] as const;

/** Multi-CAD Connector — dispatcher feed + submit write-back. */
const CAD_CONNECTOR_DISPATCHER: readonly Permission[] = [
  "cad.incidents.view",
  "cad.writeback.submit",
  "cad.writeback.view_queue",
] as const;

/** Supervisor: approve/reject write-back, health, audit. */
const CAD_CONNECTOR_SUPERVISOR: readonly Permission[] = [
  ...CAD_CONNECTOR_DISPATCHER,
  "cad.writeback.approve",
  "cad.writeback.reject",
  "cad.health.view",
  "cad.audit.view",
] as const;

/**
 * Agency admin: connector + mapping + routing + approve/reject + queue.
 * Intentionally omits cad.writeback.submit — floor write-back is Dispatcher /
 * Supervisor / Agency IT only (Role Access Matrix v2).
 */
const CAD_CONNECTOR_ADMIN: readonly Permission[] = [
  "cad.incidents.view",
  "cad.writeback.view_queue",
  "cad.writeback.approve",
  "cad.writeback.reject",
  "cad.health.view",
  "cad.audit.view",
  "cad.connector.view",
  "cad.connector.manage",
  "cad.fieldmapping.manage",
  "cad.routing.manage",
] as const;

/** Agency IT: admin + submit + connector delete. */
const CAD_CONNECTOR_IT: readonly Permission[] = [
  ...CAD_CONNECTOR_ADMIN,
  "cad.writeback.submit",
  "cad.connector.delete",
] as const;

/** Analyst / auditor read of unified feed and audit. */
const CAD_CONNECTOR_AUDIT: readonly Permission[] = [
  "cad.incidents.view",
  "cad.audit.view",
  "cad.writeback.view_queue",
] as const;

/** RMS / AI Report Writer — dispatcher generate & edit (no finalize/push). */
const RMS_DISPATCHER: readonly Permission[] = [
  "rms.generate_report",
  "rms.view_report",
  "rms.edit_report",
  "rms.export_report",
  "rms.view_nibrs",
  "rms.confirm_nibrs",
  "rms.view_context",
] as const;

/** RMS — supervisor finalize / push / records list. */
const RMS_SUPERVISOR: readonly Permission[] = [
  ...RMS_DISPATCHER,
  "rms.finalize_report",
  "rms.push_to_rms",
  "rms.view_records_list",
] as const;

/** RMS — agency admin full including legal hold. */
const RMS_AGENCY_ADMIN: readonly Permission[] = [
  ...RMS_SUPERVISOR,
  "rms.legal_hold",
] as const;

const CALL_ASSIST_DISPATCHER: readonly Permission[] = [
  "call_assist.session.view",
  "call_assist.cad.push",
] as const;

const CALL_ASSIST_OPERATOR: readonly Permission[] = [
  "call_assist.session.view",
  "call_assist.session.takeover",
  "call_assist.transfer.force",
  "call_assist.cad.push",
  ...ASL_OPERATE,
] as const;

const CALL_ASSIST_SUPERVISOR: readonly Permission[] = [
  ...CALL_ASSIST_DISPATCHER,
  "call_assist.session.takeover",
  "call_assist.transfer.force",
  "call_assist.qa.view",
  "call_assist.qa.review",
  "call_assist.analytics.view",
  ...ASL_SUPERVISOR,
] as const;

const CALL_ASSIST_ADMIN: readonly Permission[] = [
  ...CALL_ASSIST_SUPERVISOR,
  "call_assist.knowledge.manage",
  "call_assist.prompts.manage",
  "call_assist.admin.config",
  "call_assist.retention.manage",
  "call_assist.legal_hold.manage",
  "call_assist.records.request",
  "call_assist.demo.run",
  "users.view",
  "users.create",
  "users.update",
  "users.deactivate",
  "users.manage_roles",
  ...ASL_ADMIN,
] as const;

const CALL_ASSIST_ANALYST: readonly Permission[] = [
  "call_assist.session.view",
  "call_assist.qa.view",
  "call_assist.analytics.view",
] as const;

const CALL_ASSIST_AUDITOR: readonly Permission[] = [
  "call_assist.session.view",
  "call_assist.qa.view",
  "call_assist.legal_hold.manage",
  "call_assist.records.request",
] as const;

const VISION_VIEW: readonly Permission[] = [
  "vision.cameras_view",
  "vision.observations_view",
] as const;

const VISION_OPERATE: readonly Permission[] = [
  ...VISION_VIEW,
  "vision.request_access",
  "vision.observations_verify",
] as const;

const VISION_ADMIN: readonly Permission[] = [
  ...VISION_OPERATE,
  "vision.admin",
] as const;

const FIELD_COMMAND_VIEW: readonly Permission[] = ["field.command.view"];
const FIELD_COMMAND_ACT: readonly Permission[] = ["field.command.view", "field.command.act"];

export const RESPONDER_UNIT_BASE_PERMISSIONS: readonly Permission[] = [
  "responder.assignments.view",
  "responder.assignments.acknowledge",
  "responder.status.update",
  "responder.unit.availability.update",
  "responder.messages.send",
  ...ASL_OPERATE,
] as const;

const RESPONDER_DISPATCH_MANAGE: readonly Permission[] = [
  "responder.assignments.view",
  "responder.assignments.manage",
  "responder.incidents.unassigned.view",
] as const;

const RESPONDER_SUPERVISOR_MANAGE: readonly Permission[] = [
  ...RESPONDER_UNIT_BASE_PERMISSIONS,
  "responder.assignments.manage",
  "responder.supervisor.view",
  "responder.incidents.unassigned.view",
] as const;

/** Features suite — read-only across all 13 modules. */
const FEATURES_VIEW: readonly Permission[] = [
  "features.citizens.view",
  "features.address_intel.view",
  "features.alt_response.view",
  "features.mutual_aid.view",
  "features.mci.view",
  "features.infra.view",
  "features.interpreter.view",
  "features.evidence.view",
  "features.assessment.view",
  "features.learning.view",
  "features.surge.view",
  "features.checkin.view",
  "features.social.view",
] as const;

/** Dispatcher: views + operational manage for alt response, check-in, interpreter, evidence. */
const FEATURES_DISPATCHER: readonly Permission[] = [
  ...FEATURES_VIEW,
  "features.alt_response.decide",
  "features.checkin.manage",
  "features.interpreter.manage",
  "features.evidence.manage",
] as const;

/** Supervisor: all views + decide + mutual aid / MCI / check-in / social manage. */
const FEATURES_SUPERVISOR: readonly Permission[] = [
  ...FEATURES_VIEW,
  "features.alt_response.decide",
  "features.mutual_aid.manage",
  "features.mci.manage",
  "features.checkin.manage",
  "features.social.manage",
] as const;

/** Agency admin: full manage including assessment. */
const FEATURES_ADMIN: readonly Permission[] = [
  ...FEATURES_VIEW,
  "features.citizens.manage",
  "features.address_intel.manage",
  "features.alt_response.decide",
  "features.mutual_aid.manage",
  "features.mci.manage",
  "features.infra.manage",
  "features.interpreter.manage",
  "features.evidence.manage",
  "features.assessment.manage",
  "features.learning.manage",
  "features.surge.manage",
  "features.checkin.manage",
  "features.social.manage",
] as const;

/** Agency IT: citizens + infra + evidence manage (plus views). */
const FEATURES_IT: readonly Permission[] = [
  ...FEATURES_VIEW,
  "features.citizens.manage",
  "features.infra.manage",
  "features.evidence.manage",
] as const;

/** Analyst / auditor: view-only on features suite. */
const FEATURES_AUDIT: readonly Permission[] = [...FEATURES_VIEW] as const;

/** RMS — analyst/auditor read + export (+ nibrs for analyst). */
const RMS_ANALYST: readonly Permission[] = [
  "rms.view_report",
  "rms.export_report",
  "rms.view_nibrs",
  "rms.view_records_list",
] as const;

const RMS_AUDITOR: readonly Permission[] = [
  "rms.view_report",
  "rms.export_report",
  "rms.view_records_list",
] as const;

/** Core PSAP matrix roles from the v2.0 PDF (vertical product roles inherit below). */
const CORE_ROLE_ACCESS_MATRIX_V2 = {
  rcadmin: [
    "system.tenant_mgmt",
    "system.platform_health",
    "system.agreements",
    "system.dev_portal",
    "billing.manage",
    "billing.addons",
    "billing.usage_view",
    "agency.onboard",
    "onboarding.packets.view",
    "agency.notices",
    "agency.api_keys",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "audit.view",
    "audit.export",
    "audit.access_reports",
    "grants.view",
    "users.view_activity",
    ...HOSPITAL_ROUTING_VIEW_ANALYTICS,
    ...RCS_ALL,
    ...CAD_CONNECTOR_IT,
    ...CALL_ASSIST_ADMIN,
    "call_assist.bots.manage",
    "sop_intelligence.view",
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    ...VIDEO_RECORDING,
    ...FIELD_COMMAND_ACT,
    ...RESPONDER_SUPERVISOR_MANAGE,
    ...ASL_VIEW,
    "asl.policy.manage",
  ],
  rcitadmin: [
    "system.tenant_mgmt",
    "system.infra_diagnostics",
    "system.platform_health",
    "system.settings_view",
    "system.mfa_policy",
    "agency.onboard",
    "onboarding.packets.view",
    "billing.usage_view",
    "locations.qrcodes.view",
    "locations.qrcodes.manage",
    "users.reset_password",
    "users.unlock",
    "users.reset_mfa",
    "users.resend_invite",
    "users.view_activity",
    "users.deactivate_emergency",
    "users.view",
    "users.create",
    "users.update",
    "users.deactivate",
    "users.manage_roles",
    "users.manage_permissions",
    "users.provision_dispatcher",
    "integrations.view",
    "integrations.manage",
    "integrations.test",
    "audit.view",
    "audit.export",
    "transcripts.redact",
    ...CALL_ASSIST_ADMIN,
    "call_assist.bots.manage",
    ...FIELD_COMMAND_VIEW,
    ...ASL_VIEW,
    "asl.policy.manage",
  ],
  agencyadmin: [
    "users.view",
    "users.create",
    "users.update",
    "users.deactivate",
    "users.manage_roles",
    "users.manage_permissions",
    "users.provision_dispatcher",
    "users.view_activity",
    "incidents.view",
    "incidents.view_all",
    "incidents.create",
    "incidents.update",
    "incidents.close",
    "incidents.reassign",
    "incidents.escalate",
    "incidents.delete",
    "analysis.view",
    "analysis.request",
    "analysis.export",
    "analysis.delete",
    "analysis.override",
    "cad.approve",
    "cad.reject",
    "cad.queue_view",
    "cad.audit_view",
    "reports.create",
    "reports.export",
    "reports.schedule",
    "reports.sla_config",
    "sop_intelligence.view",
    "sop_intelligence.submit",
    "sop_intelligence.manage",
    "agency.settings.channels",
    "onboarding.packets.view",
    "integrations.view",
    "integrations.manage",
    "integrations.test",
    "integrations.api_keys",
    "integrations.webhooks",
    "system.settings_view",
    "system.settings_edit",
    "system.compliance",
    "system.retention",
    "audit.view",
    "audit.cad_writeback",
    "audit.access_reports",
    "billing.addons",
    "billing.usage_view",
    "command.war_room_create",
    "command.war_room_join",
    ...EMERGENCY_CONNECT_MANAGE,
    ...EMERGENCY_CONNECT_VIEW,
    ...HOSPITAL_ROUTING_FULL,
    ...RCS_ALL,
    ...RMS_AGENCY_ADMIN,
    ...CAD_CONNECTOR_ADMIN,
    ...CALL_ASSIST_ADMIN,
    ...VISION_ADMIN,
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    ...VIDEO_RECORDING,
    ...FIELD_COMMAND_ACT,
    ...RESPONDER_SUPERVISOR_MANAGE,
    ...FEATURES_ADMIN,
    ...ASL_ADMIN,
  ],
  agencyit: [
    "users.view",
    "users.view_activity",
    "integrations.view",
    "integrations.manage",
    "integrations.test",
    "integrations.api_keys",
    "integrations.webhooks",
    "agency.settings.channels",
    "onboarding.packets.view",
    "system.settings_view",
    "system.mfa_policy",
    "reports.view",
    "audit.view",
    "audit.access_reports",
    "billing.addons",
    "billing.usage_view",
    ...HOSPITAL_ROUTING_VIEW_ANALYTICS,
    ...EMERGENCY_CONNECT_VIEW,
    ...RCS_DISPATCHER,
    ...CAD_CONNECTOR_IT,
    ...CALL_ASSIST_ADMIN,
    ...VISION_ADMIN,
    ...VIDEO_RECORDING,
    ...FIELD_COMMAND_VIEW,
    ...FEATURES_IT,
    ...ASL_VIEW,
    "asl.policy.manage",
  ],
  supervisor: [
    "users.view",
    "users.create",
    "users.update",
    "users.deactivate",
    "incidents.view",
    "incidents.view_all",
    "incidents.create",
    "incidents.update",
    "incidents.close",
    "incidents.reassign",
    "incidents.escalate",
    "analysis.view",
    "analysis.request",
    "analysis.export",
    "analysis.override",
    "transcripts.view",
    "transcripts.download",
    "cad.submit",
    "cad.approve",
    "cad.reject",
    "cad.queue_view",
    "cad.audit_view",
    "workspace.live_call",
    "workspace.silent_monitor",
    "workspace.supervisor_assist",
    "workspace.transcription",
    "workspace.translation",
    "workspace.caller_media",
    "workspace.live_video",
    "qa.scorecards_view",
    "qa.scorecards_create",
    "qa.coaching_create",
    "qa.coaching_view",
    "qa.trends",
    "sop_intelligence.view",
    "sop_intelligence.submit",
    "sop_intelligence.manage",
    "command.war_room_create",
    "command.war_room_join",
    "command.status_pages",
    "command.pir_create",
    "command.pir_view",
    "command.timeline_view",
    "reports.view",
    "reports.create",
    "reports.export",
    "reports.schedule",
    "audit.view",
    "audit.cad_writeback",
    ...EMERGENCY_CONNECT_MANAGE,
    ...EMERGENCY_CONNECT_VIEW,
    ...EMERGENCY_CONNECT_OPERATIONS,
    ...HOSPITAL_ROUTING_VIEW_ANALYTICS,
    ...RCS_ALL,
    ...RMS_SUPERVISOR,
    ...CAD_CONNECTOR_SUPERVISOR,
    ...CALL_ASSIST_SUPERVISOR,
    ...VISION_OPERATE,
    "video.wall.view",
    "video.wall.configure",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...VIDEO_CLIPS_MANAGE,
    ...FIELD_COMMAND_ACT,
    ...RESPONDER_SUPERVISOR_MANAGE,
    ...FEATURES_SUPERVISOR,
    ...ASL_SUPERVISOR,
  ],
  dispatcher: [
    "incidents.view",
    "incidents.create",
    "incidents.update",
    "incidents.close",
    "incidents.reassign",
    "incidents.escalate",
    "analysis.view",
    "analysis.request",
    "analysis.override",
    "transcripts.view",
    "transcripts.download",
    "cad.submit",
    "workspace.live_call",
    "workspace.transcription",
    "workspace.translation",
    "workspace.caller_media",
    "workspace.live_video",
    "qa.scorecards_ack",
    "command.war_room_join",
    "command.timeline_view",
    "reports.view",
    ...EMERGENCY_CONNECT_VIEW,
    ...EMERGENCY_CONNECT_OPERATIONS,
    ...HOSPITAL_ROUTING_VIEW,
    ...RCS_DISPATCHER,
    ...RMS_DISPATCHER,
    ...CAD_CONNECTOR_DISPATCHER,
    ...CALL_ASSIST_DISPATCHER,
    ...VISION_OPERATE,
    "video.wall.view",
    ...VIDEO_PLAYBACK,
    ...VIDEO_PTZ,
    ...FIELD_COMMAND_VIEW,
    ...RESPONDER_DISPATCH_MANAGE,
    ...FEATURES_DISPATCHER,
    ...ASL_OPERATE,
  ],
  analyst: [
    "incidents.view",
    "incidents.view_all",
    "analysis.view",
    "analysis.export",
    "transcripts.view",
    "transcripts.download",
    "qa.trends",
    "sop_intelligence.view",
    "command.pir_view",
    "command.timeline_view",
    "reports.view",
    "reports.create",
    "reports.export",
    "reports.schedule",
    "audit.view",
    ...HOSPITAL_ROUTING_VIEW_ANALYTICS,
    ...RCS_SUMMARY_VIEW,
    ...RMS_ANALYST,
    ...CAD_CONNECTOR_AUDIT,
    ...CALL_ASSIST_ANALYST,
    ...VISION_VIEW,
    ...FIELD_COMMAND_VIEW,
    ...FEATURES_AUDIT,
    ...ASL_VIEW,
  ],
  auditor: [
    "users.view",
    "users.view_activity",
    "incidents.view",
    "incidents.view_all",
    "transcripts.view",
    "transcripts.download",
    "command.pir_view",
    "command.timeline_view",
    "reports.view",
    "audit.view",
    "audit.export",
    "audit.cad_writeback",
    "audit.access_reports",
    ...HOSPITAL_ROUTING_VIEW_ANALYTICS,
    ...RCS_SUMMARY_VIEW,
    ...RMS_AUDITOR,
    ...CAD_CONNECTOR_AUDIT,
    ...CALL_ASSIST_AUDITOR,
    ...VISION_VIEW,
    ...FIELD_COMMAND_VIEW,
    ...FEATURES_AUDIT,
    ...ASL_VIEW,
  ],
} as const satisfies Record<
  "rcadmin" | "rcitadmin" | "agencyadmin" | "agencyit" | "supervisor" | "dispatcher" | "analyst" | "auditor",
  readonly Permission[]
>;

type CoreMatrixRole = keyof typeof CORE_ROLE_ACCESS_MATRIX_V2;

/** Vertical product roles inherit grants from the closest core matrix role. */
const VERTICAL_ROLE_MATRIX_BASE: Record<Exclude<MatrixRole, CoreMatrixRole>, CoreMatrixRole> = {
  campus_admin_k12: "agencyadmin",
  campus_admin_highered: "agencyadmin",
  campus_supervisor_k12: "supervisor",
  campus_supervisor_highered: "supervisor",
  campus_security_k12: "dispatcher",
  campus_security_highered: "dispatcher",
  campus_dispatch_k12: "dispatcher",
  campus_dispatch_highered: "dispatcher",
  campus_counselor_k12: "analyst",
  campus_counselor_highered: "analyst",
  campus_faculty_k12: "auditor",
  campus_faculty_highered: "auditor",
  venue_admin: "agencyadmin",
  venue_supervisor: "supervisor",
  venue_security: "dispatcher",
  venue_operator: "dispatcher",
  venue_guest: "auditor",
  hospital_admin: "agencyadmin",
  hospital_supervisor: "supervisor",
  hospital_staff: "auditor",
  hospital_coord: "analyst",
  transit_admin: "agencyadmin",
  transit_supervisor: "supervisor",
  transit_security: "dispatcher",
  transit_operator: "dispatcher",
  call_assist_admin: "agencyadmin",
  call_assist_supervisor: "supervisor",
  call_assist_operator: "dispatcher",
  /** Least-privilege field unit — grants overridden in ROLE_ACCESS_MATRIX_V2. */
  field_responder: "auditor",
};

function inheritVerticalMatrix(
  core: typeof CORE_ROLE_ACCESS_MATRIX_V2,
  bases: typeof VERTICAL_ROLE_MATRIX_BASE,
): Record<MatrixRole, readonly Permission[]> {
  const vertical = {} as Record<Exclude<MatrixRole, CoreMatrixRole>, readonly Permission[]>;
  for (const role of Object.keys(bases) as Exclude<MatrixRole, CoreMatrixRole>[]) {
    vertical[role] = core[bases[role]];
  }
  return { ...core, ...vertical };
}

const inheritedRoleAccessMatrix = inheritVerticalMatrix(
  CORE_ROLE_ACCESS_MATRIX_V2,
  VERTICAL_ROLE_MATRIX_BASE,
);

/**
 * Guest-services staff must never inherit PSAP `auditor` grants (e.g. `incidents.view`).
 * Vertical matrix base maps `venue_guest` → `auditor` for historical compatibility only;
 * explicit least-privilege venue product grants override that inheritance here.
 */
export const ROLE_ACCESS_MATRIX_V2: Record<MatrixRole, readonly Permission[]> = {
  ...inheritedRoleAccessMatrix,
  venue_guest: [...VENUE_ROLE_PERMISSIONS.VENUE_GUEST_SERVICES] as readonly Permission[],
  hospital_admin: [...inheritedRoleAccessMatrix.hospital_admin, ...ASL_ADMIN] as readonly Permission[],
  hospital_supervisor: [
    ...inheritedRoleAccessMatrix.hospital_supervisor,
    ...ASL_SUPERVISOR,
  ] as readonly Permission[],
  hospital_staff: [...inheritedRoleAccessMatrix.hospital_staff, ...ASL_OPERATE] as readonly Permission[],
  hospital_coord: [...inheritedRoleAccessMatrix.hospital_coord, ...ASL_OPERATE] as readonly Permission[],
  call_assist_admin: CALL_ASSIST_ADMIN,
  call_assist_supervisor: CALL_ASSIST_SUPERVISOR,
  call_assist_operator: CALL_ASSIST_OPERATOR,
  /** Field units: baseline unit workflow only — never inherit auditor or 911 dispatcher workspace grants. */
  field_responder: ["incidents.view", ...RESPONDER_UNIT_BASE_PERMISSIONS] as const,
};

/** rcsuperadmin-only immutable permissions (matrix `o` column). */
export const RCSUPERADMIN_ONLY_PERMISSIONS: readonly Permission[] = [
  "system.feature_flags",
  "system.impersonate",
  "billing.revenue_view",
  "billing.export",
  "grants.issue",
  "grants.revoke",
  "transcripts.delete",
];
