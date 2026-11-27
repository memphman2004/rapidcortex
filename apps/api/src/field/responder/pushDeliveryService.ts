import { createHash } from "crypto";
import {
  CreatePlatformEndpointCommand,
  PublishCommand,
  SNSClient,
} from "@aws-sdk/client-sns";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import type {
  AssignmentDeliveryAttempt,
  NotificationReceiptBody,
  RegisterResponderDeviceBody,
  ResponderAssignment,
  ResponderDevice,
  ResponderWebSocketEvent,
} from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import {
  ResponderOpsRepository,
  responderOpsRepository,
} from "../../repositories/responderOpsRepository.js";
import { WebSocketConnectionRepository } from "../../repositories/websocketConnectionRepository.js";
import { invalidateResponderAuthzCache, type VerifiedResponderPrincipal } from "./authz.js";

const sns = new SNSClient({});

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export class ResponderPushDeliveryService {
  private readonly wsConnections = new WebSocketConnectionRepository();
  private readonly audits = new AuditRepository();

  constructor(private readonly repo: ResponderOpsRepository = responderOpsRepository) {}

  async registerDevice(params: {
    principal: VerifiedResponderPrincipal;
    body: RegisterResponderDeviceBody;
    correlationId?: string;
  }): Promise<ResponderDevice> {
    const { principal, body, correlationId } = params;
    const nowIso = new Date().toISOString();
    const existing = await this.repo.getDevice(
      principal.agencyId,
      principal.user.userId,
      body.deviceId,
    );

    let snsEndpointArn = existing?.snsEndpointArn;
    if (body.pushToken) {
      snsEndpointArn = await this.ensurePlatformEndpoint(body.platform, body.pushToken);
    }

    const device: ResponderDevice = {
      agencyId: principal.agencyId,
      userId: principal.user.userId,
      deviceId: body.deviceId,
      platform: body.platform,
      appBundleId: body.appBundleId,
      appVersion: body.appVersion,
      osVersion: body.osVersion,
      pushChannel: body.pushChannel ?? (body.platform === "ios" ? "apns" : "fcm"),
      snsEndpointArn,
      pushTokenHash: body.pushToken ? hashToken(body.pushToken) : existing?.pushTokenHash,
      biometricEnrolled: body.biometricEnrolled,
      mdmManaged: body.mdmManaged,
      status: "active",
      lastSeenAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };

    const auditEvent = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.RESPONDER_DEVICE_REGISTERED,
      resourceType: "agency" as const,
      resourceId: device.deviceId,
      details: {
        deviceId: device.deviceId,
        platform: device.platform,
        appBundleId: device.appBundleId,
        biometricEnrolled: device.biometricEnrolled,
        mdmManaged: device.mdmManaged,
        correlationId,
      },
      createdAt: nowIso,
    };

    await this.repo.putDevice(device, auditEvent);
    invalidateResponderAuthzCache(principal.agencyId, principal.user.userId);
    return device;
  }

  async revokeDevice(params: {
    actorPrincipal: VerifiedResponderPrincipal;
    targetUserId: string;
    deviceId: string;
    reason?: string;
    correlationId?: string;
  }): Promise<{ revoked: true; sessionEpoch: number }> {
    const { actorPrincipal, targetUserId, deviceId, reason, correlationId } = params;
    const nowIso = new Date().toISOString();
    const existing = await this.repo.getDevice(
      actorPrincipal.agencyId,
      targetUserId,
      deviceId,
    );

    if (existing) {
      const revokedDevice: ResponderDevice = {
        ...existing,
        status: "revoked",
        revokedAt: nowIso,
        revokedBy: actorPrincipal.user.userId,
        lastSeenAt: nowIso,
        version: existing.version + 1,
      };
      await this.repo.putDevice(revokedDevice, {
        eventId: makeId("audit"),
        agencyId: actorPrincipal.agencyId,
        actorId: actorPrincipal.user.userId,
        actorRole: actorPrincipal.user.role,
        type: AUDIT_EVENT_TYPES.RESPONDER_DEVICE_REVOKED,
        resourceType: "agency",
        resourceId: deviceId,
        details: {
          targetUserId,
          deviceId,
          reason: reason ?? "DEVICE_REVOKED",
          correlationId,
        },
        createdAt: nowIso,
      });
    }

    const member = await this.repo.getMembership(actorPrincipal.agencyId, targetUserId);
    const nextEpoch = (member?.sessionEpoch ?? 1) + 1;
    if (member) {
      await this.repo.putMembership({
        ...member,
        sessionEpoch: nextEpoch,
        updatedAt: nowIso,
        updatedBy: actorPrincipal.user.userId,
        version: member.version + 1,
      });
    }
    invalidateResponderAuthzCache(actorPrincipal.agencyId, targetUserId);

    await this.broadcastToUsers(actorPrincipal.agencyId, [targetUserId], {
      type: "responder.session.revoked",
      data: {
        deviceId,
        userId: targetUserId,
        sessionEpoch: nextEpoch,
        reason: "DEVICE_REVOKED",
      },
    });

    return { revoked: true, sessionEpoch: nextEpoch };
  }

  /**
   * Dispatches lock-screen redacted push notifications AND WebSocket offers to all active
   * authorized devices of the target responder users, recording distinct `pushSubmittedAt`
   * and `providerAcceptedAt` timestamps without ever marking device receipt or human ACK.
   */
  async dispatchAssignmentOffer(params: {
    assignment: ResponderAssignment;
    recipientUserIds: readonly string[];
  }): Promise<{ submittedDevices: number; providerAcceptedDevices: number }> {
    const { assignment, recipientUserIds } = params;
    const uniqueUsers = [...new Set(recipientUserIds)];

    // 1. Real-time WebSocket push to connected responder/supervisor sessions.
    await this.broadcastToAgencyRolesAndUsers({
      agencyId: assignment.agencyId,
      targetUserIds: uniqueUsers,
      includeSupervisors: true,
      event: {
        type: "responder.assignment.offered",
        data: {
          assignmentId: assignment.assignmentId,
          incidentId: assignment.incidentId,
          unitId: assignment.unitId,
          priority: assignment.priority,
          incidentType: assignment.incidentType,
          authorityMode: assignment.authorityMode,
          offeredAt: assignment.offeredAt,
          version: assignment.version,
        },
      },
    });

    // 2. Native APNs / FCM push per registered active device (zero PII on lock screen).
    let submittedDevices = 0;
    let providerAcceptedDevices = 0;

    for (const userId of uniqueUsers) {
      let devices: ResponderDevice[] = [];
      try {
        devices = await this.repo.listUserDevices(assignment.agencyId, userId);
      } catch {
        devices = [];
      }
      for (const dev of devices) {
        if (dev.status !== "active") continue;
        const pushSubmittedAt = new Date().toISOString();
        submittedDevices += 1;
        const sendResult = await this.sendRedactedPushToDevice(dev, assignment);
        const attempt: AssignmentDeliveryAttempt = {
          agencyId: assignment.agencyId,
          assignmentId: assignment.assignmentId,
          incidentId: assignment.incidentId,
          deviceId: dev.deviceId,
          userId,
          attemptNo: 1,
          channel: dev.pushChannel ?? (dev.platform === "ios" ? "apns" : "fcm"),
          offeredAt: assignment.offeredAt,
          pushSubmittedAt,
          providerAcceptedAt: sendResult.accepted ? new Date().toISOString() : undefined,
          providerMessageId: sendResult.messageId,
          providerError: sendResult.error,
        };
        if (sendResult.accepted) providerAcceptedDevices += 1;
        try {
          await this.repo.putDeliveryAttempt(attempt);
        } catch {
          // Non-fatal to assignment offer response.
        }
      }
    }

    try {
      await this.audits.create({
        eventId: makeId("audit"),
        agencyId: assignment.agencyId,
        incidentId: assignment.incidentId,
        type: AUDIT_EVENT_TYPES.RESPONDER_NOTIFICATION_SUBMITTED,
        resourceType: "incident",
        resourceId: assignment.assignmentId,
        details: {
          assignmentId: assignment.assignmentId,
          unitId: assignment.unitId,
          submittedDevices,
          providerAcceptedDevices,
        },
        createdAt: new Date().toISOString(),
      });
    } catch {
      // Non-fatal.
    }

    return { submittedDevices, providerAcceptedDevices };
  }

  async recordReceipt(params: {
    principal: VerifiedResponderPrincipal;
    body: NotificationReceiptBody;
    correlationId?: string;
  }): Promise<{ recorded: true; serverReceivedAt: string }> {
    const { principal, body, correlationId } = params;
    const serverReceivedAt = new Date().toISOString();

    await this.repo.recordDeviceNotificationReceipt({
      agencyId: principal.agencyId,
      assignmentId: body.assignmentId,
      deviceId: body.deviceId,
      attemptNo: body.attemptNo,
      clientReceivedAt: body.clientReceivedAt,
      serverReceivedAt,
      channel: body.channel,
    });

    try {
      await this.audits.create({
        eventId: makeId("audit"),
        agencyId: principal.agencyId,
        actorId: principal.user.userId,
        actorRole: principal.user.role,
        type: AUDIT_EVENT_TYPES.RESPONDER_NOTIFICATION_RECEIPT,
        resourceType: "agency",
        resourceId: body.assignmentId,
        details: {
          assignmentId: body.assignmentId,
          deviceId: body.deviceId,
          attemptNo: body.attemptNo,
          channel: body.channel,
          clientReceivedAt: body.clientReceivedAt,
          serverReceivedAt,
          correlationId,
        },
        createdAt: serverReceivedAt,
      });
    } catch {
      // Non-fatal.
    }

    return { recorded: true, serverReceivedAt };
  }

  async broadcastToUsers(
    agencyId: string,
    targetUserIds: readonly string[],
    event: ResponderWebSocketEvent,
  ): Promise<void> {
    await this.broadcastToAgencyRolesAndUsers({
      agencyId,
      targetUserIds,
      includeSupervisors: false,
      event,
    });
  }

  async broadcastToAgencyRolesAndUsers(params: {
    agencyId: string;
    targetUserIds: readonly string[];
    includeSupervisors: boolean;
    event: ResponderWebSocketEvent;
  }): Promise<void> {
    if (!env.websocketConnectionsTable?.trim()) return;
    try {
      const rows = await this.wsConnections.listByAgencyId(params.agencyId);
      if (rows.length === 0) return;
      const userSet = new Set(params.targetUserIds);
      const recipients = rows.filter((row) => {
        if (row.agencyId !== params.agencyId) return false;
        if (userSet.has(row.userId)) return true;
        if (
          params.includeSupervisors &&
          (row.role === "supervisor" ||
            row.role === "dispatcher" ||
            row.role === "campus_supervisor" ||
            row.role === "venue_supervisor" ||
            row.role === "transit_supervisor")
        ) {
          return true;
        }
        return false;
      });
      if (recipients.length === 0) return;
      const { postToConnection } = await import("../../lib/websocket/send-message.js");
      await Promise.all(
        recipients.map(async (conn) => {
          try {
            await postToConnection({
              connectionId: conn.connectionId,
              message: params.event,
            });
          } catch {
            // Stale WS connections are cleaned up on disconnect/TTL.
          }
        }),
      );
    } catch {
      // WS push is best-effort alongside persistent state + fallback poll.
    }
  }

  private async ensurePlatformEndpoint(
    platform: "ios" | "android",
    pushToken: string,
  ): Promise<string | undefined> {
    if (env.pushMock) {
      return `arn:aws:sns:us-east-1:000000000000:endpoint/MOCK/${platform}/${hashToken(pushToken).slice(0, 16)}`;
    }
    const platformArn =
      platform === "ios" ? env.snsApnsPlatformAppArn : env.snsFcmPlatformAppArn;
    if (!platformArn) return undefined;

    try {
      const out = await sns.send(
        new CreatePlatformEndpointCommand({
          PlatformApplicationArn: platformArn,
          Token: pushToken,
        }),
      );
      return out.EndpointArn;
    } catch {
      return undefined;
    }
  }

  private async sendRedactedPushToDevice(
    device: ResponderDevice,
    assignment: ResponderAssignment,
  ): Promise<{ accepted: boolean; messageId?: string; error?: string }> {
    // Notification privacy rule: NEVER include address, caller name, phone, or narrative on lock screen.
    const alertTitle = "NexCort iQ Field";
    const alertBody = assignment.priority
      ? `Priority ${assignment.priority} assignment — open app to view details`
      : "New responder assignment — open app to view details";

    const dataEnvelope = {
      kind: "responder_assignment_offer",
      assignmentId: assignment.assignmentId,
      incidentId: assignment.incidentId,
      unitId: assignment.unitId,
      priority: assignment.priority ?? "moderate",
      attemptNo: 1,
      offeredAt: assignment.offeredAt,
    };

    if (env.pushMock || !device.snsEndpointArn) {
      return {
        accepted: Boolean(env.pushMock),
        messageId: env.pushMock ? makeId("mockpush") : undefined,
        error: env.pushMock ? undefined : "SNS_PLATFORM_ENDPOINT_UNCONFIGURED",
      };
    }

    try {
      const apnsPayload = JSON.stringify({
        aps: {
          alert: { title: alertTitle, body: alertBody },
          sound: "default",
          "content-available": 1,
          "interruption-level": "time-sensitive",
        },
        rc: dataEnvelope,
      });

      const fcmPayload = JSON.stringify({
        android: {
          priority: "high",
          notification: {
            title: alertTitle,
            body: alertBody,
            visibility: "PRIVATE",
          },
        },
        data: Object.fromEntries(
          Object.entries(dataEnvelope).map(([k, v]) => [k, String(v)]),
        ),
      });

      const res = await sns.send(
        new PublishCommand({
          TargetArn: device.snsEndpointArn,
          MessageStructure: "json",
          Message: JSON.stringify({
            default: alertBody,
            APNS: apnsPayload,
            APNS_SANDBOX: apnsPayload,
            GCM: fcmPayload,
          }),
        }),
      );
      return { accepted: true, messageId: res.MessageId };
    } catch (err) {
      return {
        accepted: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const responderPushDeliveryService = new ResponderPushDeliveryService();
