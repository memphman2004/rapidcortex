/**
 * NexCort iQ Field v2 — responder / supervisor API client (Android).
 *
 * Contract source of truth: `packages/shared/src/responder/schemas.ts` and
 * `apps/api/src/handlers/field/responderRouter.ts`. Request bodies are `.strict()`
 * on the server — do not add fields that are not in the shared schemas.
 */
import axios from 'axios';
import { get, post, put } from './client';

export type FieldOperationalMode = 'command' | 'responder' | 'installer' | 'supervisor';
export type CadAuthorityMode = 'CAD_AUTHORITATIVE' | 'LOCAL_AUTHORITATIVE' | 'CAD_READ_ONLY';
export type CadSyncState =
  | 'NOT_APPLICABLE'
  | 'READ_ONLY_NO_WRITEBACK'
  | 'PENDING_CAD_CONFIRMATION'
  | 'BRIDGE_ACCEPTED'
  | 'CAD_CONFIRMED'
  | 'CAD_REJECTED'
  | 'CAD_TIMEOUT'
  | 'RECONCILIATION_REQUIRED';
export type AuthorityScope = 'CAD' | 'RC_LOCAL';
export type UnitAvailabilityState =
  | 'available'
  | 'unavailable'
  | 'out_of_service'
  | 'off_duty'
  | 'meal_break'
  | 'training';
export type ResponderAssignmentState =
  | 'offered'
  | 'acknowledged'
  | 'en_route'
  | 'on_scene'
  | 'cleared'
  | 'declined'
  | 'cancelled'
  | 'reassigned';
export type TransitionTarget = 'en_route' | 'on_scene' | 'cleared' | 'declined';

export interface ResponderMemberProfile {
  agencyId: string;
  userId: string;
  displayName?: string;
  baseRole: string;
  responderSubtype: string;
  assignedUnitId?: string;
  badgeNumber?: string;
  status: 'active' | 'suspended' | 'revoked';
  sessionEpoch: number;
  version: number;
}

export interface UnitAvailability {
  agencyId: string;
  unitId: string;
  callSign: string;
  unitType?: string;
  availability: UnitAvailabilityState;
  requestedAvailability?: UnitAvailabilityState;
  cadReportedAvailability?: string;
  authorityScope: AuthorityScope;
  cadSyncState: CadSyncState;
  personnelUserIds: string[];
  activeAssignmentCount: number;
  reason?: string;
  updatedAt: string;
  version: number;
}

export interface ResponderAssignment {
  agencyId: string;
  assignmentId: string;
  incidentId: string;
  incidentNumber?: string;
  unitId: string;
  callSign?: string;
  assignedUserIds: string[];
  confirmedState: ResponderAssignmentState;
  requestedState?: ResponderAssignmentState;
  cadReportedStatus?: string;
  authorityMode: CadAuthorityMode;
  authorityScope: AuthorityScope;
  cadSyncState: CadSyncState;
  cadRejectReason?: string;
  declineReason?: string;
  cancelReason?: string;
  dispatcherNote?: string;
  priority?: string;
  incidentType?: string;
  locationSummary?: string;
  offeredAt: string;
  deviceReceivedAt?: string;
  ackedAt?: string;
  enRouteAt?: string;
  onSceneAt?: string;
  clearedAt?: string;
  cadConfirmedAt?: string;
  updatedAt: string;
  version: number;
}

export interface FieldBootstrap {
  authorizedModes: FieldOperationalMode[];
  defaultMode: FieldOperationalMode | null;
  agencyId: string;
  agencyAuthorityMode: CadAuthorityMode;
  inactivityLockSec: number;
  sessionEpoch: number;
  permissionsGranted: string[];
  memberProfile: ResponderMemberProfile | null;
  unitAvailability: UnitAvailability | null;
  activeAssignments: ResponderAssignment[];
  serverTime: string;
}

/** One row of the supervisor offer picker (`GET /api/field/responder/incidents`). */
export interface ResponderIncidentSummary {
  incidentId: string;
  /** Short field reference, e.g. `MI-7K3-Q9X` — distinct from the incident ID and CAD number. */
  mobileCode: string;
  incidentNumber?: string;
  incidentType: string;
  priority: string;
  status: string;
  addressLine: string | null;
  assignedUnitCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResponderIncidentProjection {
  incidentId: string;
  mobileCode: string;
  incidentNumber?: string;
  incidentType: string;
  priority: string;
  status: string;
  location: {
    addressLine: string | null;
    crossStreets?: string;
    building?: string;
    floor?: string;
    latitude?: number;
    longitude?: number;
  };
  dispatcherNotes: Array<{ noteId: string; text: string; createdAt: string; authorLabel?: string }>;
  safetyAlerts: string[];
  assignedUnits: Array<{
    assignmentId: string;
    unitId: string;
    callSign?: string;
    confirmedState: ResponderAssignmentState;
    requestedState?: ResponderAssignmentState;
    authorityScope: AuthorityScope;
    cadSyncState: CadSyncState;
    isCurrentUserUnit: boolean;
    updatedAt: string;
  }>;
  preArrival: {
    active: boolean;
    sessionStatus?: string;
    smsDelivered: boolean;
    callerTrackingResponder: boolean;
    instructionsSentCount: number;
    callerReplyCount: number;
    etaMinutes?: number;
    updatedAt?: string;
  };
  callerIdentity?: { name: string | null };
  callerContact?: { callbackPhone: string | null };
  callerLiveLocation?: {
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
    updatedAt?: string;
  };
  authorityMode: CadAuthorityMode;
  updatedAt: string;
}

export interface ResponderIncidentDetail {
  incident: ResponderIncidentProjection;
  assignments: ResponderAssignment[];
  permissionsGranted: string[];
}

export interface ResponderMessage {
  messageId: string;
  incidentId: string;
  actorId: string;
  senderRole?: string;
  text: string;
  createdAt: string;
}

export interface ResponderTranscriptTurn {
  sequence: number;
  speaker: 'caller' | 'dispatcher' | 'rc_ai';
  text: string;
  timestamp?: string;
}

/** Mutation envelope. HTTP 202 means PENDING_CAD_CONFIRMATION — never treat as completed. */
export interface AssignmentMutationResult {
  assignment: ResponderAssignment;
  confirmedState: ResponderAssignmentState;
  requestedState?: ResponderAssignmentState;
  cadSyncState: CadSyncState;
  idempotentReplay: boolean;
  serverTimestamp: string;
  httpStatus: number;
}

export interface UnitAvailabilityMutationResult {
  unitAvailability: UnitAvailability;
  cadSyncState: CadSyncState;
  idempotentReplay: boolean;
  serverTimestamp: string;
  httpStatus: number;
}

// ─── Batch sync (offline outbox) ─────────────────────────────────────────────

export type BatchSyncOperation =
  | {
      seq: number;
      kind: 'acknowledge_assignment';
      assignmentId: string;
      body: AcknowledgeBody;
    }
  | {
      seq: number;
      kind: 'transition_assignment';
      assignmentId: string;
      body: TransitionBody;
    }
  | {
      seq: number;
      kind: 'update_unit_availability';
      unitId: string;
      body: AvailabilityBody;
    }
  | {
      seq: number;
      kind: 'send_incident_message';
      incidentId: string;
      body: MessageBody;
    };

export type BatchSyncOutcome =
  | 'APPLIED'
  | 'PENDING_CAD'
  | 'DUPLICATE_REPLAY'
  | 'CONFLICT'
  | 'EXPIRED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR';

export interface BatchSyncResultItem {
  seq: number;
  actionId: string;
  outcome: BatchSyncOutcome;
  statusCode: number;
  errorCode?: string;
  message?: string;
  serverTimestamp: string;
}

export interface BatchSyncResponse {
  deviceId: string;
  results: BatchSyncResultItem[];
  serverTime: string;
}

// ─── Request bodies (strict on server) ───────────────────────────────────────

export interface AcknowledgeBody {
  actionId: string;
  expectedVersion: number;
  deviceId?: string;
  clientTimestamp: string;
}

export interface TransitionBody {
  actionId: string;
  expectedVersion: number;
  targetState: TransitionTarget;
  declineReason?: string;
  note?: string;
  deviceId?: string;
  clientTimestamp: string;
}

export interface AvailabilityBody {
  actionId: string;
  expectedVersion: number;
  availability: UnitAvailabilityState;
  reason?: string;
  deviceId?: string;
  clientTimestamp: string;
}

export interface MessageBody {
  actionId: string;
  text: string;
  deviceId?: string;
  clientTimestamp: string;
}

export interface RegisterDeviceBody {
  deviceId: string;
  platform: 'android';
  appBundleId: string;
  appVersion?: string;
  osVersion?: string;
  pushChannel?: 'fcm';
  pushToken?: string;
  biometricEnrolled: boolean;
  mdmManaged: boolean;
}

export interface NotificationReceiptBody {
  assignmentId: string;
  attemptNo: number;
  deviceId: string;
  channel: 'fcm' | 'ws';
  clientReceivedAt: string;
}

// ─── Error helpers ───────────────────────────────────────────────────────────

const REVOCATION_CODES = new Set(['SESSION_REVOKED', 'DEVICE_REVOKED', 'MEMBERSHIP_INACTIVE']);

export function extractApiErrorCode(err: unknown): string | null {
  if (!axios.isAxiosError(err)) return null;
  const data = err.response?.data as { errorCode?: unknown; code?: unknown } | undefined;
  const raw = data?.errorCode ?? data?.code;
  return typeof raw === 'string' && raw ? raw : null;
}

export function extractApiErrorMessage(err: unknown): string | null {
  if (!axios.isAxiosError(err)) return err instanceof Error ? err.message : null;
  const data = err.response?.data as { message?: unknown; error?: unknown } | undefined;
  if (typeof data?.message === 'string' && data.message) return data.message;
  if (typeof data?.error === 'string' && data.error) return data.error;
  return err.message || null;
}

export function isRevocationError(err: unknown): boolean {
  if (!axios.isAxiosError(err) || err.response?.status !== 403) return false;
  const code = extractApiErrorCode(err);
  return code !== null && REVOCATION_CODES.has(code);
}

/** True only when no HTTP response was received (offline / timeout / DNS). */
export function isNetworkFailure(err: unknown): boolean {
  return axios.isAxiosError(err) && !err.response;
}

// ─── Endpoints ───────────────────────────────────────────────────────────────

const enc = encodeURIComponent;

export async function fetchFieldBootstrap(): Promise<FieldBootstrap> {
  const res = await get<FieldBootstrap>('/api/field/bootstrap');
  return res.data;
}

export async function registerResponderDevice(body: RegisterDeviceBody): Promise<void> {
  await post('/api/field/devices/register', body);
}

export async function sendNotificationReceipt(body: NotificationReceiptBody): Promise<void> {
  await post('/api/field/responder/notifications/receipt', body);
}

export async function listResponderAssignments(
  includeCompleted = false,
): Promise<{ items: ResponderAssignment[]; unitAvailability: UnitAvailability | null }> {
  const res = await get<{
    items: ResponderAssignment[];
    unitAvailability?: UnitAvailability | null;
  }>('/api/field/responder/assignments', {
    params: includeCompleted ? { includeCompleted: 'true' } : undefined,
  });
  return { items: res.data.items ?? [], unitAvailability: res.data.unitAvailability ?? null };
}

export async function acknowledgeAssignment(
  assignmentId: string,
  body: AcknowledgeBody,
): Promise<AssignmentMutationResult> {
  const res = await post<Omit<AssignmentMutationResult, 'httpStatus'>>(
    `/api/field/responder/assignments/${enc(assignmentId)}/acknowledge`,
    body,
  );
  return { ...res.data, httpStatus: res.status };
}

export async function transitionAssignment(
  assignmentId: string,
  body: TransitionBody,
): Promise<AssignmentMutationResult> {
  const res = await post<Omit<AssignmentMutationResult, 'httpStatus'>>(
    `/api/field/responder/assignments/${enc(assignmentId)}/transition`,
    body,
  );
  return { ...res.data, httpStatus: res.status };
}

export async function reassignAssignment(
  assignmentId: string,
  body: {
    actionId: string;
    expectedVersion: number;
    replacementUnitId: string;
    replacementCallSign?: string;
    reason: string;
    clientTimestamp?: string;
  },
): Promise<{
  originalAssignment: ResponderAssignment;
  replacementAssignment: ResponderAssignment;
  httpStatus: number;
}> {
  const res = await post<{
    originalAssignment: ResponderAssignment;
    replacementAssignment: ResponderAssignment;
  }>(`/api/field/responder/assignments/${enc(assignmentId)}/reassign`, body);
  return { ...res.data, httpStatus: res.status };
}

export async function offerAssignment(
  incidentId: string,
  body: {
    actionId: string;
    unitId: string;
    callSign?: string;
    assignedUserIds?: string[];
    dispatcherNote?: string;
  },
): Promise<AssignmentMutationResult> {
  const res = await post<Omit<AssignmentMutationResult, 'httpStatus'>>(
    `/api/field/responder/incidents/${enc(incidentId)}/assignments`,
    body,
  );
  return { ...res.data, httpStatus: res.status };
}

/** Active incidents a supervisor can offer a unit to (requires `responder.assignments.manage`). */
export async function listOfferableIncidents(): Promise<ResponderIncidentSummary[]> {
  const res = await get<{ items: ResponderIncidentSummary[] }>('/api/field/responder/incidents');
  return res.data.items ?? [];
}

export async function listResponderUnits(): Promise<UnitAvailability[]> {
  const res = await get<{ items: UnitAvailability[] }>('/api/field/responder/units');
  return res.data.items ?? [];
}

export async function updateUnitAvailability(
  unitId: string,
  body: AvailabilityBody,
): Promise<UnitAvailabilityMutationResult> {
  const res = await put<Omit<UnitAvailabilityMutationResult, 'httpStatus'>>(
    `/api/field/responder/units/${enc(unitId)}/availability`,
    body,
  );
  return { ...res.data, httpStatus: res.status };
}

export async function fetchResponderIncident(incidentId: string): Promise<ResponderIncidentDetail> {
  const res = await get<ResponderIncidentDetail>(
    `/api/field/responder/incidents/${enc(incidentId)}`,
  );
  return res.data;
}

export async function listResponderMessages(incidentId: string): Promise<ResponderMessage[]> {
  const res = await get<{ items: ResponderMessage[] }>(
    `/api/field/responder/incidents/${enc(incidentId)}/messages`,
  );
  return res.data.items ?? [];
}

export async function sendResponderMessage(
  incidentId: string,
  body: MessageBody,
): Promise<{ messageId: string; serverTimestamp: string; deliveryState?: string }> {
  const res = await post<{ messageId: string; serverTimestamp: string; deliveryState?: string }>(
    `/api/field/responder/incidents/${enc(incidentId)}/messages`,
    body,
  );
  return res.data;
}

export async function fetchResponderTranscript(
  incidentId: string,
): Promise<ResponderTranscriptTurn[]> {
  const res = await get<{ items: ResponderTranscriptTurn[] }>(
    `/api/field/responder/incidents/${enc(incidentId)}/transcript`,
  );
  return res.data.items ?? [];
}

export async function batchSyncOperations(
  deviceId: string,
  operations: BatchSyncOperation[],
): Promise<BatchSyncResponse> {
  const res = await post<BatchSyncResponse>(
    '/api/field/responder/sync/batch',
    { deviceId, operations },
    { timeout: 25_000 },
  );
  return res.data;
}
