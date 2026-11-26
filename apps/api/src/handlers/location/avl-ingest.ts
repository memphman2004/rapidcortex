/**
 * AVL Position Ingest Handler (G03)
 *
 * Triggered by the AvlIotTopicRule IoT Core rule when a mobile unit publishes to
 *   nexcortiq/{agencyId}/avl/{deviceId}/position
 *
 * The IoT SQL projects:
 *   { agencyId, deviceId, longitude, latitude, sampleTimeEpochMs }
 *
 * This handler:
 *  1. Validates the payload shape.
 *  2. Validates agency isolation: deviceId must start with the agencyId prefix
 *     (alsScopedId format = {agencyId}--{userId}).  A device that publishes to
 *     another agency's topic is rejected and logged — it never reaches ALS.
 *  3. Writes the position to ALS tracker via BatchUpdateDevicePosition.
 *  4. Writes device state to AvlDeviceStateTable (fail-soft).
 *  5. Emits a CloudWatch metric (PositionUpdateCount) for the high-rate alarm.
 *
 * Error policy:
 *  - Validation failures: throw → IoT Rule error action (CloudWatch Logs).
 *  - ALS failures: throw → same error action.
 *  - Device state write failures: logged + swallowed (writeDeviceState is fail-soft).
 */

import { CloudWatchClient, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { alsAgencyPrefix } from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { updateDevicePosition, writeDeviceState } from "../../location/tracker.js";
import { LocationNotConfiguredError } from "../../location/client.js";

// Metric namespace matches the alarm definition in stack-app-sam-avl.yaml.
const CW_NAMESPACE = "rapid-cortex/AVL";

const cw = new CloudWatchClient({ region: env.region || "us-east-1" });

/** Shape projected by the IoT SQL rule. */
interface AvlIotPayload {
  agencyId?: unknown;
  deviceId?: unknown;
  longitude?: unknown;
  latitude?: unknown;
  sampleTimeEpochMs?: unknown;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`avl_ingest: missing or invalid field '${field}'`);
  }
  return value.trim();
}

function requireNumber(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new Error(`avl_ingest: missing or invalid field '${field}'`);
  }
  return n;
}

export const handler = async (event: AvlIotPayload): Promise<void> => {
  // ── 1. Validate payload ────────────────────────────────────────────────
  const agencyId = requireString(event.agencyId, "agencyId");
  const deviceId = requireString(event.deviceId, "deviceId");
  const longitude = requireNumber(event.longitude, "longitude");
  const latitude = requireNumber(event.latitude, "latitude");

  if (longitude < -180 || longitude > 180) {
    throw new Error(`avl_ingest: longitude ${longitude} out of range`);
  }
  if (latitude < -90 || latitude > 90) {
    throw new Error(`avl_ingest: latitude ${latitude} out of range`);
  }

  // ── 2. Agency isolation ────────────────────────────────────────────────
  // The IoT topic pattern nexcortiq/{agencyId}/avl/{deviceId}/position does
  // not prevent a device from publishing to another agency's topic at the IoT
  // Policy level (the per-device policy uses ${iot:ClientId} to scope the
  // deviceId slot only).  This check ensures the agencyId slot also matches.
  const agencyPrefix = alsAgencyPrefix(agencyId);
  if (!deviceId.startsWith(agencyPrefix)) {
    console.error(
      JSON.stringify({
        type: "avl.agency_isolation_violation",
        agencyId,
        deviceId,
        expectedPrefix: agencyPrefix,
        message:
          "deviceId does not start with agencyId prefix — cross-agency publish attempt rejected",
      }),
    );
    // Throw so the error action fires and the event is logged in CloudWatch.
    throw new Error(
      `avl_ingest: agency isolation violation — deviceId '${deviceId}' rejected for agencyId '${agencyId}'`,
    );
  }

  // ── 3. Write ALS tracker position ─────────────────────────────────────
  if (!env.alsTrackerName) {
    throw new LocationNotConfiguredError("tracker");
  }

  // userId is everything after the agency prefix separator.
  const userId = deviceId.slice(agencyPrefix.length);
  await updateDevicePosition(agencyId, userId, longitude, latitude);

  // ── 4. Write device state (fail-soft) ─────────────────────────────────
  await writeDeviceState(agencyId, deviceId, latitude, longitude);

  // ── 5. CloudWatch metric for high-rate alarm ──────────────────────────
  try {
    await cw.send(
      new PutMetricDataCommand({
        Namespace: CW_NAMESPACE,
        MetricData: [
          {
            MetricName: "PositionUpdateCount",
            Dimensions: [{ Name: "Stage", Value: env.deploymentStage ?? "unknown" }],
            Value: 1,
            Unit: "Count",
          },
        ],
      }),
    );
  } catch {
    // Metric emit is best-effort — never block position ingestion.
  }
};
