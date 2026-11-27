import type { ScheduledHandler, SQSHandler } from "aws-lambda";
import { z } from "zod";
import { cadAuthorityCoordinator } from "../../field/responder/cadAuthorityCoordinator.js";
import { env } from "../../lib/env.js";

const outboxMessageSchema = z.object({
  agencyId: z.string().min(1),
  targetId: z.string().min(1),
  actionId: z.string().min(1),
});

/**
 * SQS consumer for `ResponderCadOutboxQueue` (`CAD_AUTHORITATIVE` asynchronous submissions).
 * Throws only on transient failures when retry via SQS visibility + DLQ is appropriate;
 * validation errors are logged and skipped so poison messages do not wedge a batch.
 */
export const cadOutboxWorkerHandler: SQSHandler = async (event) => {
  if (!env.responderOpsTable?.trim()) return;

  for (const record of event.Records) {
    let raw: unknown;
    try {
      raw = JSON.parse(record.body);
    } catch {
      console.warn(
        JSON.stringify({
          type: "responder.cad_outbox_invalid_json",
          messageId: record.messageId,
        }),
      );
      continue;
    }

    const parsed = outboxMessageSchema.safeParse(raw);
    if (!parsed.success) {
      console.warn(
        JSON.stringify({
          type: "responder.cad_outbox_invalid_schema",
          messageId: record.messageId,
        }),
      );
      continue;
    }

    await cadAuthorityCoordinator.processOutboxRecord(parsed.data);
  }
};

/**
 * EventBridge 1-minute scheduled sweeper that marks expired `PENDING_CAD_CONFIRMATION` /
 * `BRIDGE_ACCEPTED` items as `CAD_TIMEOUT` + `RECONCILIATION_REQUIRED` without ever
 * silently falling back to local authority.
 */
export const cadTimeoutSweeperHandler: ScheduledHandler = async () => {
  if (!env.responderOpsTable?.trim()) return;
  await cadAuthorityCoordinator.sweepAllAgencies(50);
};
