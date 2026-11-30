/**
 * Lambda entrypoints referenced by `infra/nested/stack-app-sam-vehicle-connect.yaml` (staging definition, not deployed).
 *
 * PHASE 1 STATUS: the domain services and handlers are implemented and tested against ports, but the DynamoDB/S3
 * repository adapters are NOT wired yet. Until they are, every entrypoint FAILS CLOSED: HTTP entrypoints answer 503,
 * event/scheduled entrypoints do nothing destructive. This is deliberate. Do not "temporarily" replace these with
 * in-memory stores outside tests.
 */
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { correlationIdFrom, fail } from "../handlers/http.js";

function notWired(component: string): void {
  // Structured, payload-free log line.
  console.warn(JSON.stringify({ level: "warn", msg: "vehicle-connect entrypoint not wired", component }));
}

export const participant = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  notWired("participant");
  return fail(503, "Vehicle Connect is not available.", correlationIdFrom(event));
};

export const agency = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  notWired("agency");
  return fail(503, "Vehicle Connect is not available.", correlationIdFrom(event));
};

/** Scheduled purge. Never deletes until repository adapters are wired and the staging plan is approved. */
export const retention = async (): Promise<{ status: "not_wired"; deleted: 0 }> => {
  notWired("retention");
  return { status: "not_wired", deleted: 0 };
};

/** GuardDuty scan-result consumer. No scan result is acted on until wired; objects stay in ingest and expire. */
export const mediaValidation = async (): Promise<{ status: "not_wired" }> => {
  notWired("mediaValidation");
  return { status: "not_wired" };
};
