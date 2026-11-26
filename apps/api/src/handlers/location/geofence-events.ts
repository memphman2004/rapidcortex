import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from "@aws-sdk/client-apigatewaymanagementapi";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { EventBridgeHandler } from "aws-lambda";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { AuditRepository } from "../../repositories/auditRepository.js";

const auditRepo = new AuditRepository();
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

type GeofenceDetail = {
  EventType?: string;
  GeofenceId?: string;
  DeviceId?: string;
  SampleTime?: string;
  Position?: number[];
};

/**
 * G12 — ALS fires EventBridge events when a tracked device enters or exits a geofence.
 * Agency is derived from the `{agencyId}--{zoneId}` geofence id prefix.
 *
 * On ENTER/EXIT:
 *   1. Writes audit record (unchanged from before).
 *   2. Pushes a `location.geofence_alert` WebSocket event to all open WS connections
 *      for this agency so dispatchers see the alert in real time.
 *
 * WS push is best-effort: failures are logged but never propagate to EventBridge
 * (which would trigger infinite retries / DLQ storms).
 */
export const handler: EventBridgeHandler<"Location Geofence Event", GeofenceDetail, void> = async (
  event,
) => {
  const detail = event.detail ?? {};
  const geofenceId = typeof detail.GeofenceId === "string" ? detail.GeofenceId : "";
  const agencyId = geofenceId.split("--")[0] || "unknown";
  const zoneId = geofenceId.split("--").slice(1).join("--") || geofenceId;
  const eventType = typeof detail.EventType === "string" ? detail.EventType : "UNKNOWN";
  const now = new Date().toISOString();

  // 1. Audit
  try {
    await auditRepo.create({
      eventId: makeId("audit"),
      agencyId,
      actorId: "als-geofence",
      type: AUDIT_EVENT_TYPES.LOCATION_GEOFENCE_EVENT,
      details: {
        eventType,
        geofenceId,
        deviceId: detail.DeviceId,
        sampleTime: detail.SampleTime,
        position: detail.Position,
      },
      createdAt: now,
      resourceType: "agency",
      resourceId: geofenceId || "geofence",
    });
  } catch {
    /* never throw from EventBridge — audit failures must not cause retries */
  }

  // 2. WebSocket push — G12 alert wiring
  const wsTable = env.websocketConnectionsTable;
  const wsEndpoint = env.websocketApiEndpoint;
  if (!wsTable || !wsEndpoint || agencyId === "unknown") return;

  const alert = {
    type: "location.geofence_alert",
    data: {
      agencyId,
      geofenceId,
      zoneId,
      deviceId: detail.DeviceId ?? null,
      eventType,
      position: detail.Position ?? null,
      sampleTime: detail.SampleTime ?? now,
      timestamp: now,
    },
  };

  let connectionIds: string[] = [];
  try {
    // Query WebSocket connections for this agency.  Try ByAgencyIncident GSI first;
    // fall back to GSI2 if the GSI doesn't exist in this environment (ADR-002).
    let items: Array<{ connectionId?: string }> = [];
    for (const indexName of ["ByAgencyIncident", "GSI2"]) {
      try {
        const result = await ddb.send(
          new QueryCommand({
            TableName: wsTable,
            IndexName: indexName,
            KeyConditionExpression: "agencyId = :a",
            ExpressionAttributeValues: { ":a": agencyId },
            ProjectionExpression: "connectionId",
          }),
        );
        items = (result.Items as Array<{ connectionId?: string }>) ?? [];
        if (items.length > 0) break;
      } catch {
        // GSI may not exist in this environment — continue to fallback
      }
    }
    connectionIds = items.map((i) => i.connectionId ?? "").filter(Boolean);
  } catch (err) {
    console.error(
      JSON.stringify({
        type: "location.geofence_alert.ws_query_failed",
        agencyId,
        geofenceId,
        err: err instanceof Error ? err.message : String(err),
      }),
    );
    return;
  }

  if (connectionIds.length === 0) return;

  const mgmt = new ApiGatewayManagementApiClient({ endpoint: wsEndpoint });
  const payload = Buffer.from(JSON.stringify(alert));
  await Promise.allSettled(
    connectionIds.map((cid) =>
      mgmt.send(new PostToConnectionCommand({ ConnectionId: cid, Data: payload })).catch((err) =>
        console.warn(
          JSON.stringify({
            type: "location.geofence_alert.ws_push_failed",
            connectionId: cid,
            agencyId,
            err: err instanceof Error ? err.message : String(err),
          }),
        ),
      ),
    ),
  );
};
