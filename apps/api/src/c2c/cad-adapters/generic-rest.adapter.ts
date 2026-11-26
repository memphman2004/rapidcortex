/**
 * Generic REST CAD adapter for all 8 hub slots.
 * Makes real HTTP calls when the slot secret contains baseUrl + credentials.
 * Slot stays dark (health OFFLINE, no poll, webhook no-op) until that secret exists.
 * Partner CAD writes remain fail-closed via assertCadWritebackEnabled.
 */

import type { CADVendor } from "rapid-cortex-shared";
import { resolvePlainOrSecretArn } from "../../lib/runtimeSecrets.js";
import type {
  EidoDispatchConfirmation,
  EidoEnvelope,
  EidoUnitStatusUpdate,
  ISO8601,
} from "../eido/index.js";
import { EidoBuilder } from "../eido/builder.js";
import type {
  AdapterHealthStatus,
  AddressValidationResult,
  AVLPosition,
  CreateIncidentRequest,
  CreateIncidentResult,
  ICadAdapter,
  IncidentQuery,
  IncidentQueryResult,
  UnitQuery,
} from "./adapter.interface.js";
import { AdapterError, CADConnectionError } from "./adapter.interface.js";
import { CadHttpClient, AdapterDisabledError } from "./http-client.js";
import { assertCadWritebackEnabled } from "./writeback-gate.js";
import type { C2cSlotRecord } from "../slots.js";

export interface VendorEndpoints {
  incidents: string;
  incidentById: string;
  createIncident: string;
  updateIncident: string;
  closeIncident: string;
  confirmDispatch: string;
  units: string;
  avl: string;
  health: string;
}

// G07 — per-vendor endpoint maps.  7 vendors served by GenericRest; Southern Software and
// CentralSquare have dedicated adapters but keep entries here as reference documentation.
const ENDPOINTS: Record<string, VendorEndpoints> = {
  SOUTHERN_SOFTWARE: {
    incidents: "v1/incidents",
    incidentById: "v1/incidents/{id}",
    createIncident: "v1/incidents",
    updateIncident: "v1/incidents/{id}",
    closeIncident: "v1/incidents/{id}/close",
    confirmDispatch: "v1/incidents/{id}/crossagency-confirm",
    units: "v1/units",
    avl: "v1/avl",
    health: "v1/health",
  },
  CENTRALSQUARE: {
    incidents: "v1/incidents",
    incidentById: "v1/incidents/{id}",
    createIncident: "v1/incidents",
    updateIncident: "v1/incidents/{id}",
    closeIncident: "v1/incidents/{id}/close",
    confirmDispatch: "v1/incidents/{id}/external-update",
    units: "v1/resources",
    avl: "v1/avl/positions",
    health: "v1/health",
  },
  MOTOROLA: {
    incidents: "cad/api/v1/incidents",
    incidentById: "cad/api/v1/incidents/{id}",
    createIncident: "cad/api/v1/incidents",
    updateIncident: "cad/api/v1/incidents/{id}",
    closeIncident: "cad/api/v1/incidents/{id}/close",
    confirmDispatch: "cad/api/v1/incidents/{id}/external",
    units: "cad/api/v1/units",
    avl: "cad/api/v1/avl",
    health: "cad/api/v1/health",
  },
  TYLER: {
    incidents: "api/calls",
    incidentById: "api/calls/{id}",
    createIncident: "api/calls",
    updateIncident: "api/calls/{id}",
    closeIncident: "api/calls/{id}/close",
    confirmDispatch: "api/calls/{id}/notes",
    units: "api/units",
    avl: "api/avl",
    health: "api/health",
  },
  HEXAGON: {
    incidents: "api/incidents",
    incidentById: "api/incidents/{id}",
    createIncident: "api/incidents",
    updateIncident: "api/incidents/{id}",
    closeIncident: "api/incidents/{id}/close",
    confirmDispatch: "api/incidents/{id}/external",
    units: "api/units",
    avl: "api/avl",
    health: "api/health",
  },
  SPILLMAN: {
    incidents: "api/incidents",
    incidentById: "api/incidents/{id}",
    createIncident: "api/incidents",
    updateIncident: "api/incidents/{id}",
    closeIncident: "api/incidents/{id}/close",
    confirmDispatch: "api/incidents/{id}/external",
    units: "api/units",
    avl: "api/avl",
    health: "api/health",
  },
  LOGIS: {
    incidents: "api/v1/incidents",
    incidentById: "api/v1/incidents/{id}",
    createIncident: "api/v1/incidents",
    updateIncident: "api/v1/incidents/{id}",
    closeIncident: "api/v1/incidents/{id}/close",
    confirmDispatch: "api/v1/incidents/{id}/acknowledge",
    units: "api/v1/units",
    avl: "api/v1/avl",
    health: "api/v1/health",
  },
  TRITECH: {
    incidents: "cad/incidents",
    incidentById: "cad/incidents/{id}",
    createIncident: "cad/incidents",
    updateIncident: "cad/incidents/{id}",
    closeIncident: "cad/incidents/{id}/close",
    confirmDispatch: "cad/incidents/{id}/crossagency",
    units: "cad/units",
    avl: "cad/avl",
    health: "cad/health",
  },
};

// G07 — per-vendor field name maps for EIDO conversion fidelity.
// When a vendor returns known field names, we use them directly instead of
// guessing through the generic firstString() fallback chain.
interface VendorFieldMap {
  /** Native incident ID field */
  incidentId: string[];
  callType: string[];
  priority: string[];
  address: string[];
  city: string[];
  state: string[];
  county: string[];
  latitude: string[];
  longitude: string[];
  receivedAt: string[];
  unitId: string[];
  unitStatus: string[];
  avlLat: string[];
  avlLon: string[];
  avlHeading: string[];
  avlSpeed: string[];
  avlTimestamp: string[];
}

const VENDOR_FIELDS: Record<string, VendorFieldMap> = {
  MOTOROLA: {
    incidentId: ["incidentId", "cfsId", "callId"],
    callType: ["callType", "natureCode", "cfsType"],
    priority: ["priority", "priorityCode", "cfsP"],
    address: ["address", "locationAddress", "streetAddress"],
    city: ["city", "locationCity"],
    state: ["state", "locationState"],
    county: ["county", "countyName"],
    latitude: ["latitude", "gisLat"],
    longitude: ["longitude", "gisLon"],
    receivedAt: ["receivedAt", "dateTimeCallReceived", "callReceivedTime"],
    unitId: ["unitId", "resourceId"],
    unitStatus: ["status", "resourceStatus", "apcoStatus"],
    avlLat: ["latitude", "lat"],
    avlLon: ["longitude", "lon"],
    avlHeading: ["heading", "direction"],
    avlSpeed: ["speedMph", "speed"],
    avlTimestamp: ["timestamp", "avlDateTime", "positionTime"],
  },
  TYLER: {
    incidentId: ["callNumber", "cfsId", "id"],
    callType: ["callType", "problemType", "callTypeCode"],
    priority: ["priority", "callPriority"],
    address: ["address", "locationText", "fullAddress"],
    city: ["city", "locationCity"],
    state: ["state"],
    county: ["county"],
    latitude: ["latitude", "yCoord"],
    longitude: ["longitude", "xCoord"],
    receivedAt: ["receivedAt", "callDateTime", "dateCreated"],
    unitId: ["unitId", "unit"],
    unitStatus: ["status", "unitStatus"],
    avlLat: ["lat", "latitude", "yCoord"],
    avlLon: ["lon", "longitude", "xCoord"],
    avlHeading: ["heading"],
    avlSpeed: ["speed", "speedMph"],
    avlTimestamp: ["timestamp", "posTime"],
  },
  HEXAGON: {
    incidentId: ["incidentId", "eventId", "callForServiceId"],
    callType: ["callType", "eventType", "callTypeCode"],
    priority: ["priority", "eventPriority"],
    address: ["address", "locationAddress", "FullAddress"],
    city: ["city"],
    state: ["state"],
    county: ["county"],
    latitude: ["latitude", "lat"],
    longitude: ["longitude", "lon"],
    receivedAt: ["receivedAt", "eventDateTime", "createDateTime"],
    unitId: ["unitId", "resourceId"],
    unitStatus: ["status", "resourceStatus"],
    avlLat: ["lat", "latitude"],
    avlLon: ["lon", "longitude"],
    avlHeading: ["heading", "direction"],
    avlSpeed: ["speed", "speedMph"],
    avlTimestamp: ["timestamp", "positionDateTime"],
  },
  SPILLMAN: {
    incidentId: ["incidentId", "callId", "id"],
    callType: ["callType", "natureOfCall"],
    priority: ["priority", "callPriority"],
    address: ["address", "streetAddress"],
    city: ["city"],
    state: ["state"],
    county: ["county"],
    latitude: ["latitude", "lat"],
    longitude: ["longitude", "lon"],
    receivedAt: ["receivedAt", "callDateTime"],
    unitId: ["unitId", "unit"],
    unitStatus: ["status"],
    avlLat: ["lat", "latitude"],
    avlLon: ["lon", "longitude"],
    avlHeading: ["heading"],
    avlSpeed: ["speed"],
    avlTimestamp: ["timestamp"],
  },
  // Generic fallback — used when no vendor-specific map is defined
  _DEFAULT: {
    incidentId: ["incidentId", "incidentNumber", "id", "callId"],
    callType: ["callType", "callTypeCode", "CallType"],
    priority: ["priority", "priorityCode"],
    address: ["address", "locationAddress", "FullAddress"],
    city: ["city", "locationCity", "City"],
    state: ["state", "locationState"],
    county: ["county"],
    latitude: ["latitude", "gisLatitude", "lat"],
    longitude: ["longitude", "gisLongitude", "lon", "lng"],
    receivedAt: ["receivedAt", "createDateTime"],
    unitId: ["unitId", "id"],
    unitStatus: ["status", "currentStatus"],
    avlLat: ["latitude", "lat"],
    avlLon: ["longitude", "lon", "lng"],
    avlHeading: ["heading"],
    avlSpeed: ["speedMph", "speed"],
    avlTimestamp: ["timestamp", "avlDateTime"],
  },
};

function fieldsFor(vendor: string): VendorFieldMap {
  return VENDOR_FIELDS[vendor] ?? VENDOR_FIELDS["_DEFAULT"]!;
}

function endpointsFor(vendor: CADVendor): VendorEndpoints {
  return ENDPOINTS[vendor] ?? {
    incidents: "api/incidents",
    incidentById: "api/incidents/{id}",
    createIncident: "api/incidents",
    updateIncident: "api/incidents/{id}",
    closeIncident: "api/incidents/{id}/close",
    confirmDispatch: "api/incidents/{id}/external",
    units: "api/units",
    avl: "api/avl",
    health: "api/health",
  };
}

function withId(template: string, id: string): string {
  return template.replace("{id}", encodeURIComponent(id));
}

export interface SlotCredentials {
  baseUrl: string;
  apiKey: string;
  clientId: string;
  clientSecret: string;
  authTokenUrl: string;
  webhookSecret: string;
  agencyCode: string;
}

export async function loadSlotCredentials(slot: C2cSlotRecord): Promise<SlotCredentials> {
  const empty: SlotCredentials = {
    baseUrl: slot.baseUrl?.trim() ?? "",
    apiKey: "",
    clientId: "",
    clientSecret: "",
    authTokenUrl: "",
    webhookSecret: "",
    agencyCode: "",
  };
  const arn = slot.credentialsSecretArn?.trim();
  if (!arn) return empty;
  try {
    const apiKey = await resolvePlainOrSecretArn("", arn, { preferredField: "apiKey" });
    const baseUrl =
      (await resolvePlainOrSecretArn("", arn, { preferredField: "baseUrl" })) || empty.baseUrl;
    const clientId = await resolvePlainOrSecretArn("", arn, { preferredField: "clientId" });
    const clientSecret = await resolvePlainOrSecretArn("", arn, { preferredField: "clientSecret" });
    const authTokenUrl = await resolvePlainOrSecretArn("", arn, { preferredField: "authTokenUrl" });
    const webhookSecret = await resolvePlainOrSecretArn("", arn, { preferredField: "webhookSecret" });
    const agencyCode = await resolvePlainOrSecretArn("", arn, { preferredField: "agencyCode" });
    return {
      baseUrl: baseUrl || empty.baseUrl,
      apiKey,
      clientId,
      clientSecret,
      authTokenUrl,
      webhookSecret,
      agencyCode,
    };
  } catch {
    return empty;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
  }
  return "";
}

export class GenericRestCadAdapter implements ICadAdapter {
  readonly agencyId: string;
  readonly agencyName: string;
  readonly cadSystem: string;
  readonly slot: C2cSlotRecord;

  private client: CadHttpClient | null = null;
  private creds: SlotCredentials | null = null;
  private lastPollAt: ISO8601 = new Date(0).toISOString();
  private initialized = false;
  private oauthToken: string | null = null;
  private oauthExpiresAt = 0;
  private readonly inlineCreds?: Partial<SlotCredentials>;

  constructor(
    private readonly tenantAgencyId: string,
    slot: C2cSlotRecord,
    inlineCreds?: Partial<SlotCredentials>,
  ) {
    this.slot = slot;
    this.agencyId = `${tenantAgencyId}:${slot.slot}`;
    this.agencyName = slot.label;
    this.cadSystem = slot.vendor;
    this.inlineCreds = inlineCreds;
  }

  private paths(): VendorEndpoints {
    return endpointsFor(this.slot.vendor);
  }

  async initialize(): Promise<void> {
    const loaded = await loadSlotCredentials(this.slot);
    this.creds = {
      ...loaded,
      ...Object.fromEntries(
        Object.entries(this.inlineCreds ?? {}).filter(([, v]) => typeof v === "string" && v.trim()),
      ),
    } as SlotCredentials;
    const timeoutMs = 10_000;
    this.client = new CadHttpClient({
      agencyId: this.agencyId,
      baseUrl: this.creds.baseUrl,
      timeoutMs,
      headers: () => this.authHeaders(),
    });
    this.initialized = true;
  }

  async shutdown(): Promise<void> {
    this.initialized = false;
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const base: AdapterHealthStatus = {
      agencyId: this.agencyId,
      adapterType: this.slot.vendor,
      cadSystem: this.cadSystem,
      cadVersion: "live-http",
      status: "OFFLINE",
      lastSuccessfulContact: this.lastPollAt,
      activeIncidentCount: 0,
      availableUnitCount: 0,
    };
    if (!this.slot.enabled) {
      return { ...base, errorMessage: "Slot switched off" };
    }
    if (!this.client?.ready) {
      return {
        ...base,
        status: "UNKNOWN",
        errorMessage: `Waiting for secret ${this.slot.credentialsSecretArn} (baseUrl + apiKey or OAuth client)`,
      };
    }
    try {
      await this.client.request("GET", this.paths().health);
      this.lastPollAt = new Date().toISOString();
      return { ...base, status: "ONLINE", lastSuccessfulContact: this.lastPollAt };
    } catch (err) {
      return {
        ...base,
        status: "DEGRADED",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getActiveIncidents(query?: IncidentQuery): Promise<IncidentQueryResult> {
    if (!this.slot.enabled || !this.slot.inboundEnabled) return { incidents: [], hasMore: false };
    if (!this.client?.ready) return { incidents: [], hasMore: false };
    const data = await this.requireClient().request<unknown>("GET", this.paths().incidents, {
      query: {
        since: query?.since,
        modifiedAfter: query?.since,
        status: query?.statuses?.join(","),
        limit: query?.limit ? String(query.limit) : undefined,
        cursor: query?.cursor,
      },
    });
    this.lastPollAt = new Date().toISOString();
    const rows = Array.isArray(data) ? data : ((asRecord(data).incidents as unknown[]) ?? []);
    const incidents = rows.map((row) => this.toEido(asRecord(row)));
    return { incidents, hasMore: false, totalCount: incidents.length };
  }

  async getIncidentById(nativeIncidentId: string): Promise<EidoEnvelope | null> {
    if (!this.client?.ready) return null;
    try {
      const row = await this.requireClient().request<unknown>("GET", withId(this.paths().incidentById, nativeIncidentId));
      if (!row) return null;
      return this.toEido(asRecord(row));
    } catch {
      return null;
    }
  }

  async createIncident(request: CreateIncidentRequest): Promise<CreateIncidentResult> {
    if (!this.slot.enabled || !this.slot.outboundEnabled) {
      throw new AdapterDisabledError(this.agencyId, "createIncident", "slot outbound is off");
    }
    assertCadWritebackEnabled(this.agencyId, "createIncident");
    const created = asRecord(
      await this.requireClient().request<unknown>("POST", this.paths().createIncident, { body: this.fromEido(request.eido) }),
    );
    const nativeIncidentId =
      firstString(created, ["incidentId", "incidentNumber", "id", "callId", "nativeIncidentId"]) ||
      request.eido.incident.IncidentId;
    return {
      nativeIncidentId,
      created: true,
      dispatched: false,
      confirmedEido: this.toEido(created),
    };
  }

  async updateIncident(nativeIncidentId: string, update: Partial<EidoEnvelope["incident"]>): Promise<void> {
    if (!this.slot.enabled || !this.slot.outboundEnabled) return;
    assertCadWritebackEnabled(this.agencyId, "updateIncident");
    await this.requireClient().request("PATCH", withId(this.paths().updateIncident, nativeIncidentId), { body: update });
  }

  async closeIncident(nativeIncidentId: string, dispositionCode?: string): Promise<void> {
    if (!this.slot.enabled || !this.slot.outboundEnabled) return;
    assertCadWritebackEnabled(this.agencyId, "closeIncident");
    await this.requireClient().request("POST", withId(this.paths().closeIncident, nativeIncidentId), {
      body: { dispositionCode },
    });
  }

  async receiveDispatchConfirmation(confirmation: EidoDispatchConfirmation): Promise<void> {
    if (!this.slot.enabled || !this.slot.outboundEnabled) return;
    assertCadWritebackEnabled(this.agencyId, "receiveDispatchConfirmation");
    await this.requireClient().request("POST", withId(this.paths().confirmDispatch, confirmation.IncidentId), {
      body: confirmation,
    });
  }

  async getUnits(query?: UnitQuery): Promise<EidoUnitStatusUpdate[]> {
    if (!this.slot.enabled || !this.client?.ready) return [];
    const data = await this.requireClient().request<unknown>("GET", this.paths().units, {
      query: { status: query?.statuses?.join(",") },
    });
    const rows = Array.isArray(data) ? data : [];
    const now = new Date().toISOString();
    return rows.map((row) => {
      const rec = asRecord(row);
      return {
        header: {
          MessageId: crypto.randomUUID(),
          DateTimeSent: now,
          SenderAgencyId: this.agencyId,
          SenderAgencyName: this.agencyName,
          RecipientAgencyId: "*",
          SchemaVersion: "APCO-NENA-2.105.1-2017" as const,
          MessageType: "UNIT_STATUS_UPDATE" as const,
        },
        UnitId: firstString(rec, ["unitId", "id"]) || "UNKNOWN",
        AgencyId: this.agencyId,
        NewStatus: firstString(rec, ["status", "currentStatus"]) || "AVAILABLE",
        Timestamp: now,
      };
    });
  }

  async getAVLPositions(): Promise<AVLPosition[]> {
    if (!this.slot.enabled || !this.client?.ready) return [];
    const data = await this.requireClient().request<unknown>("GET", this.paths().avl);
    const rows = Array.isArray(data) ? data : [];
    const f = fieldsFor(this.slot.vendor);
    return rows.map((row) => {
      const rec = asRecord(row);
      return {
        unitId: firstString(rec, f.unitId),
        agencyId: this.agencyId,
        latitude: Number(firstString(rec, f.avlLat)) || 0,
        longitude: Number(firstString(rec, f.avlLon)) || 0,
        heading: Number(firstString(rec, f.avlHeading)) || 0,
        speedMph: Number(firstString(rec, f.avlSpeed)) || 0,
        timestamp: firstString(rec, f.avlTimestamp) || new Date().toISOString(),
      };
    });
  }

  async validateAddress(address: string): Promise<AddressValidationResult> {
    return { valid: Boolean(address.trim()), normalizedAddress: address.trim() };
  }

  ingestWebhookPayload(raw: unknown): EidoEnvelope {
    return this.toEido(asRecord(raw));
  }

  private requireClient(): CadHttpClient {
    if (!this.client) throw new CADConnectionError(this.agencyId, "http", new Error("adapter not initialized"));
    return this.client;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const creds = this.creds;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "RapidCortex-C2C-Hub/1.0",
      "X-RC-Agency": this.tenantAgencyId,
      "X-RC-Slot": this.slot.slot,
    };
    if (creds?.agencyCode) headers["X-CAD-Agency"] = creds.agencyCode;
    if (creds?.apiKey) {
      headers.Authorization = `ApiKey ${creds.apiKey}`;
      return headers;
    }
    if (creds?.clientId && creds.clientSecret && creds.authTokenUrl) {
      const token = await this.oauthTokenFor(creds);
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async oauthTokenFor(creds: SlotCredentials): Promise<string> {
    if (this.oauthToken && Date.now() < this.oauthExpiresAt - 60_000) return this.oauthToken;
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    });
    const res = await fetch(creds.authTokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) throw new AdapterError(`[${this.agencyId}] OAuth2 token request failed HTTP ${res.status}`, this.agencyId, "oauth");
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) throw new AdapterError(`[${this.agencyId}] OAuth2 response missing access_token`, this.agencyId, "oauth");
    this.oauthToken = json.access_token;
    this.oauthExpiresAt = Date.now() + Math.max(60, json.expires_in ?? 3600) * 1000;
    return this.oauthToken;
  }

  private toEido(raw: Record<string, unknown>): EidoEnvelope {
    // G07 — use per-vendor field maps for accurate field extraction.
    const f = fieldsFor(this.slot.vendor);
    const nativeId = firstString(raw, f.incidentId) || crypto.randomUUID();
    return EidoBuilder.fromCADIncident(
      {
        nativeId,
        sourceAgencyId: this.agencyId,
        adapterType: this.slot.vendor,
        rawData: {
          ...raw,
          callType: firstString(raw, f.callType) || "OT-UNKNOWN",
          city: firstString(raw, f.city) || "Unknown",
          state: firstString(raw, f.state) || "SC",
          address: firstString(raw, f.address) || "Unknown",
          county: firstString(raw, f.county) || undefined,
          latitude: Number(firstString(raw, f.latitude)) || undefined,
          longitude: Number(firstString(raw, f.longitude)) || undefined,
          priority: firstString(raw, f.priority) || "3",
          receivedAt: firstString(raw, f.receivedAt) || new Date().toISOString(),
          agencyName: this.agencyName,
        },
        fetchedAt: new Date().toISOString(),
      },
      this.agencyId,
    ).build();
  }

  private fromEido(eido: EidoEnvelope): Record<string, unknown> {
    return {
      callType: eido.incident.CallType,
      callTypeCode: eido.incident.CallType,
      callTypeDescription: eido.incident.CallTypeDescription,
      priority: eido.incident.Priority,
      priorityCode: eido.incident.Priority,
      address: eido.incident.Location.Address.FullAddress,
      locationAddress: eido.incident.Location.Address.FullAddress,
      city: eido.incident.Location.Address.City,
      locationCity: eido.incident.Location.Address.City,
      state: eido.incident.Location.Address.State,
      locationState: eido.incident.Location.Address.State,
      county: eido.incident.Location.Address.County,
      latitude: eido.incident.Location.Coordinates?.Latitude,
      longitude: eido.incident.Location.Coordinates?.Longitude,
      gisLatitude: eido.incident.Location.Coordinates?.Latitude,
      gisLongitude: eido.incident.Location.Coordinates?.Longitude,
      callerName: eido.incident.Caller?.Name,
      callerPhone: eido.incident.Caller?.CallbackNumber,
      externalSource: "RAPID_CORTEX_C2C",
      externalIncidentId: eido.incident.IncidentId,
      externalAgencyName: eido.header.SenderAgencyName,
      externalHubMessageId: eido.header.MessageId,
    };
  }
}
