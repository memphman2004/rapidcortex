import {
  BatchUpdateDevicePositionCommand,
  ListDevicePositionsCommand,
} from "@aws-sdk/client-location";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { alsAgencyPrefix, alsScopedId, type AlsDevicePosition } from "rapid-cortex-shared";
import { env } from "../lib/env.js";
import { ddb } from "../repositories/baseRepository.js";
import { getLocationClient, LocationNotConfiguredError } from "./client.js";

// ─── ALS tracker ─────────────────────────────────────────────────────────────

export async function updateDevicePosition(
  agencyId: string,
  userId: string,
  longitude: number,
  latitude: number,
): Promise<{ deviceId: string; mocked: boolean }> {
  const deviceId = alsScopedId(agencyId, userId);
  if (!env.alsTrackerName) {
    throw new LocationNotConfiguredError("tracker");
  }
  await getLocationClient().send(
    new BatchUpdateDevicePositionCommand({
      TrackerName: env.alsTrackerName,
      Updates: [
        {
          DeviceId: deviceId,
          Position: [longitude, latitude],
          SampleTime: new Date(),
        },
      ],
    }),
  );
  return { deviceId, mocked: false };
}

/**
 * G03 — paginate ListDevicePositions (default page size = 100; keep fetching
 * while NextToken is returned).  The old implementation performed a single
 * request and silently dropped units beyond the first page, leaving agencies
 * with more than 100 active units partially blind on the dispatcher map.
 */
export async function getAgencyDevicePositions(agencyId: string): Promise<AlsDevicePosition[]> {
  const prefix = alsAgencyPrefix(agencyId);
  if (!env.alsTrackerName) {
    return [];
  }

  const all: AlsDevicePosition[] = [];
  let nextToken: string | undefined;

  do {
    const resp = await getLocationClient().send(
      new ListDevicePositionsCommand({
        TrackerName: env.alsTrackerName,
        NextToken: nextToken,
        MaxResults: 100,
      }),
    );

    for (const e of resp.Entries ?? []) {
      if (!e.DeviceId?.startsWith(prefix)) continue;
      all.push({
        userId: e.DeviceId.slice(prefix.length),
        latitude: e.Position?.[1] ?? 0,
        longitude: e.Position?.[0] ?? 0,
        lastUpdatedAt: e.SampleTime?.toISOString() ?? new Date().toISOString(),
      });
    }

    nextToken = resp.NextToken ?? undefined;
  } while (nextToken);

  return all;
}

// ─── AVL Device State (G03) ───────────────────────────────────────────────────

export type AvlDeviceStatus = "active" | "stale" | "unknown";

export interface AvlDeviceStateRecord {
  agencyId: string;
  deviceId: string;
  lastPositionAt: string;
  lastLatitude: number;
  lastLongitude: number;
  deviceStatus: AvlDeviceStatus;
  /** Unix epoch TTL — 24 hours after last seen; DynamoDB auto-expires stale rows. */
  expiresAt: number;
}

/**
 * G03 — Write (or overwrite) the per-device state row in `AvlDeviceStateTable`.
 *
 * - Fail-soft: any error is logged but NOT propagated.  A DynamoDB blip must
 *   never block the ALS tracker write that keeps the dispatcher map current.
 * - Skipped when `AVL_DEVICE_STATE_TABLE` env var is unset (AVL stack not
 *   yet deployed).
 * - TTL is set to 24 hours after last seen; DynamoDB auto-expires rows for
 *   units that go offline.  The ByDeviceStatus GSI is used by the stale-
 *   detection alarm metric path.
 */
export async function writeDeviceState(
  agencyId: string,
  deviceId: string,
  latitude: number,
  longitude: number,
): Promise<void> {
  const table = env.avlDeviceStateTable;
  if (!table) return; // AVL stack not deployed yet — safe skip

  const now = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;

  const record: AvlDeviceStateRecord = {
    agencyId,
    deviceId,
    lastPositionAt: now,
    lastLatitude: latitude,
    lastLongitude: longitude,
    deviceStatus: "active",
    expiresAt,
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: table,
        Item: {
          pk: `AGENCY#${agencyId}`,
          sk: `DEVICE#${deviceId}`,
          ...record,
        },
      }),
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        type: "avl.write_device_state_failed",
        agencyId,
        deviceId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    // Intentionally swallowed — see JSDoc above.
  }
}
