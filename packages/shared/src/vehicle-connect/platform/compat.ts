/**
 * @deprecated TEMPORARY compatibility aliases for the legacy `VcX` naming used by
 * `feature/vehicle-connect-phase1`. The canonical public naming convention is `VehicleConnectX`.
 *
 * Every alias below is a structural identity (same declaration, renamed), so aliasing is safe.
 * Migration: consumers still importing `VcX` must switch to `VehicleConnectX`; once none remain this
 * file is deleted. Do not add aliases for new types.
 */
import {
  type VehicleConnectAgencyAuditProjection,
  type VehicleConnectPlatformAuditEvent,
  type VehicleConnectPlatformAuditEventType,
  vehicleConnectPlatformAuditEventSchema,
} from "./audit.js";
import {
  type VehicleConnectConsentPurpose,
  type VehicleConnectConsentRecord,
  type VehicleConnectConsentStatus,
  vehicleConnectConsentRecordSchema,
} from "./consent.js";
import {
  type VehicleConnectAgencyEntitlement,
  type VehicleConnectEntitlementDecision,
  type VehicleConnectEntitlementNeed,
  vehicleConnectAgencyEntitlementSchema,
} from "./entitlements.js";
import {
  type VehicleConnectEnvironmentCheckInput,
  type VehicleConnectEnvironmentCheckResult,
  type VehicleConnectStage,
  type VehicleConnectStageClassification,
} from "./environment.js";
import {
  type VehicleConnectFeature,
  type VehicleConnectFlagName,
  type VehicleConnectFlags,
  type VehicleConnectGateContext,
  type VehicleConnectGateDecision,
  type VehicleConnectGateDeniedBy,
} from "./flags.js";
import {
  type VehicleConnectMediaInspectionReport,
  type VehicleConnectMediaState,
  type VehicleConnectObjectVersionRef,
  type VehicleConnectRejectionCode,
  type VehicleConnectScanOutcome,
  type VehicleConnectScanRecord,
  type VehicleConnectUploadDeclaration,
  type VehicleConnectValidationDecision,
  type VehicleConnectVersionApproval,
  vehicleConnectObjectVersionRefSchema,
  vehicleConnectUploadDeclarationSchema,
} from "./media.js";
import {
  type VehicleConnectConsentLookup,
  type VehicleConnectInboundKeyword,
  type VehicleConnectNotificationChannel,
  type VehicleConnectNotificationPurpose,
  type VehicleConnectOptOutStatus,
  type VehicleConnectPhoneVerification,
  type VehicleConnectSendDecision,
  type VehicleConnectSendEligibilityInput,
  type VehicleConnectSenderConfig,
  type VehicleConnectSenderResolution,
} from "./notifications.js";
import {
  type VehicleConnectCapability,
  type VehicleConnectCapabilityRegistry,
  type VehicleConnectCapabilityState,
  type VehicleConnectManufacturer,
  type VehicleConnectManufacturerApprovalRecord,
  vehicleConnectCapabilitySchema,
  vehicleConnectManufacturerApprovalRecordSchema,
  vehicleConnectManufacturerSchema,
} from "./registry.js";
import {
  type VehicleConnectAgencyEvidenceRetentionPolicy,
  type VehicleConnectPurgeDecision,
  type VehicleConnectPurgeSkipReason,
  type VehicleConnectRetentionCandidate,
  type VehicleConnectRetentionCategory,
  type VehicleConnectRetentionConfig,
  vehicleConnectAgencyEvidenceRetentionPolicySchema,
  vehicleConnectRetentionCandidateSchema,
} from "./retention.js";
import {
  type VehicleConnectConsentUpdate,
  type VehicleConnectMediaDeclarationRequest,
  type VehicleConnectSimulatedAssistanceRequest,
  type VehicleConnectSimulatedMatchRequest,
  vehicleConnectConsentUpdateSchema,
  vehicleConnectMediaDeclarationRequestSchema,
  vehicleConnectSimulatedAssistanceRequestSchema,
  vehicleConnectSimulatedMatchRequestSchema,
} from "./schemas.js";
import {
  type VehicleConnectMatchCandidate,
  type VehicleConnectMatchRequest,
  type VehicleConnectSimulatedVehicle,
} from "./simulation.js";

/** @deprecated use VehicleConnectAgencyAuditProjection */
export type VcAgencyAuditProjection = VehicleConnectAgencyAuditProjection;
/** @deprecated use VehicleConnectPlatformAuditEvent */
export type VcPlatformAuditEvent = VehicleConnectPlatformAuditEvent;
/** @deprecated use VehicleConnectPlatformAuditEventType */
export type VcPlatformAuditEventType = VehicleConnectPlatformAuditEventType;
/** @deprecated use vehicleConnectPlatformAuditEventSchema */
export const vcPlatformAuditEventSchema = vehicleConnectPlatformAuditEventSchema;
/** @deprecated use VehicleConnectConsentPurpose */
export type VcConsentPurpose = VehicleConnectConsentPurpose;
/** @deprecated use VehicleConnectConsentRecord */
export type VcConsentRecord = VehicleConnectConsentRecord;
/** @deprecated use VehicleConnectConsentStatus */
export type VcConsentStatus = VehicleConnectConsentStatus;
/** @deprecated use vehicleConnectConsentRecordSchema */
export const vcConsentRecordSchema = vehicleConnectConsentRecordSchema;
/** @deprecated use VehicleConnectAgencyEntitlement */
export type VcAgencyEntitlement = VehicleConnectAgencyEntitlement;
/** @deprecated use VehicleConnectEntitlementDecision */
export type VcEntitlementDecision = VehicleConnectEntitlementDecision;
/** @deprecated use VehicleConnectEntitlementNeed */
export type VcEntitlementNeed = VehicleConnectEntitlementNeed;
/** @deprecated use vehicleConnectAgencyEntitlementSchema */
export const vcAgencyEntitlementSchema = vehicleConnectAgencyEntitlementSchema;
/** @deprecated use VehicleConnectEnvironmentCheckInput */
export type VcEnvironmentCheckInput = VehicleConnectEnvironmentCheckInput;
/** @deprecated use VehicleConnectEnvironmentCheckResult */
export type VcEnvironmentCheckResult = VehicleConnectEnvironmentCheckResult;
/** @deprecated use VehicleConnectStage */
export type VcStage = VehicleConnectStage;
/** @deprecated use VehicleConnectStageClassification */
export type VcStageClassification = VehicleConnectStageClassification;
/** @deprecated use VehicleConnectFeature */
export type VcFeature = VehicleConnectFeature;
/** @deprecated use VehicleConnectFlagName */
export type VcFlagName = VehicleConnectFlagName;
/** @deprecated use VehicleConnectFlags */
export type VcFlags = VehicleConnectFlags;
/** @deprecated use VehicleConnectGateContext */
export type VcGateContext = VehicleConnectGateContext;
/** @deprecated use VehicleConnectGateDecision */
export type VcGateDecision = VehicleConnectGateDecision;
/** @deprecated use VehicleConnectGateDeniedBy */
export type VcGateDeniedBy = VehicleConnectGateDeniedBy;
/** @deprecated use VehicleConnectMediaInspectionReport */
export type VcMediaInspectionReport = VehicleConnectMediaInspectionReport;
/** @deprecated use VehicleConnectMediaState */
export type VcMediaState = VehicleConnectMediaState;
/** @deprecated use VehicleConnectObjectVersionRef */
export type VcObjectVersionRef = VehicleConnectObjectVersionRef;
/** @deprecated use VehicleConnectRejectionCode */
export type VcRejectionCode = VehicleConnectRejectionCode;
/** @deprecated use VehicleConnectScanOutcome */
export type VcScanOutcome = VehicleConnectScanOutcome;
/** @deprecated use VehicleConnectScanRecord */
export type VcScanRecord = VehicleConnectScanRecord;
/** @deprecated use VehicleConnectUploadDeclaration */
export type VcUploadDeclaration = VehicleConnectUploadDeclaration;
/** @deprecated use VehicleConnectValidationDecision */
export type VcValidationDecision = VehicleConnectValidationDecision;
/** @deprecated use VehicleConnectVersionApproval */
export type VcVersionApproval = VehicleConnectVersionApproval;
/** @deprecated use vehicleConnectObjectVersionRefSchema */
export const vcObjectVersionRefSchema = vehicleConnectObjectVersionRefSchema;
/** @deprecated use vehicleConnectUploadDeclarationSchema */
export const vcUploadDeclarationSchema = vehicleConnectUploadDeclarationSchema;
/** @deprecated use VehicleConnectConsentLookup */
export type VcConsentLookup = VehicleConnectConsentLookup;
/** @deprecated use VehicleConnectInboundKeyword */
export type VcInboundKeyword = VehicleConnectInboundKeyword;
/** @deprecated use VehicleConnectNotificationChannel */
export type VcNotificationChannel = VehicleConnectNotificationChannel;
/** @deprecated use VehicleConnectNotificationPurpose */
export type VcNotificationPurpose = VehicleConnectNotificationPurpose;
/** @deprecated use VehicleConnectOptOutStatus */
export type VcOptOutStatus = VehicleConnectOptOutStatus;
/** @deprecated use VehicleConnectPhoneVerification */
export type VcPhoneVerification = VehicleConnectPhoneVerification;
/** @deprecated use VehicleConnectSendDecision */
export type VcSendDecision = VehicleConnectSendDecision;
/** @deprecated use VehicleConnectSendEligibilityInput */
export type VcSendEligibilityInput = VehicleConnectSendEligibilityInput;
/** @deprecated use VehicleConnectSenderConfig */
export type VcSenderConfig = VehicleConnectSenderConfig;
/** @deprecated use VehicleConnectSenderResolution */
export type VcSenderResolution = VehicleConnectSenderResolution;
/** @deprecated use VehicleConnectCapability */
export type VcCapability = VehicleConnectCapability;
/** @deprecated use VehicleConnectCapabilityRegistry */
export type VcCapabilityRegistry = VehicleConnectCapabilityRegistry;
/** @deprecated use VehicleConnectCapabilityState */
export type VcCapabilityState = VehicleConnectCapabilityState;
/** @deprecated use VehicleConnectManufacturer */
export type VcManufacturer = VehicleConnectManufacturer;
/** @deprecated use VehicleConnectManufacturerApprovalRecord */
export type VcManufacturerApprovalRecord = VehicleConnectManufacturerApprovalRecord;
/** @deprecated use vehicleConnectCapabilitySchema */
export const vcCapabilitySchema = vehicleConnectCapabilitySchema;
/** @deprecated use vehicleConnectManufacturerApprovalRecordSchema */
export const vcManufacturerApprovalRecordSchema = vehicleConnectManufacturerApprovalRecordSchema;
/** @deprecated use vehicleConnectManufacturerSchema */
export const vcManufacturerSchema = vehicleConnectManufacturerSchema;
/** @deprecated use VehicleConnectAgencyEvidenceRetentionPolicy */
export type VcAgencyEvidenceRetentionPolicy = VehicleConnectAgencyEvidenceRetentionPolicy;
/** @deprecated use VehicleConnectPurgeDecision */
export type VcPurgeDecision = VehicleConnectPurgeDecision;
/** @deprecated use VehicleConnectPurgeSkipReason */
export type VcPurgeSkipReason = VehicleConnectPurgeSkipReason;
/** @deprecated use VehicleConnectRetentionCandidate */
export type VcRetentionCandidate = VehicleConnectRetentionCandidate;
/** @deprecated use VehicleConnectRetentionCategory */
export type VcRetentionCategory = VehicleConnectRetentionCategory;
/** @deprecated use VehicleConnectRetentionConfig */
export type VcRetentionConfig = VehicleConnectRetentionConfig;
/** @deprecated use vehicleConnectAgencyEvidenceRetentionPolicySchema */
export const vcAgencyEvidenceRetentionPolicySchema = vehicleConnectAgencyEvidenceRetentionPolicySchema;
/** @deprecated use vehicleConnectRetentionCandidateSchema */
export const vcRetentionCandidateSchema = vehicleConnectRetentionCandidateSchema;
/** @deprecated use VehicleConnectConsentUpdate */
export type VcConsentUpdate = VehicleConnectConsentUpdate;
/** @deprecated use VehicleConnectMediaDeclarationRequest */
export type VcMediaDeclarationRequest = VehicleConnectMediaDeclarationRequest;
/** @deprecated use VehicleConnectSimulatedAssistanceRequest */
export type VcSimulatedAssistanceRequest = VehicleConnectSimulatedAssistanceRequest;
/** @deprecated use VehicleConnectSimulatedMatchRequest */
export type VcSimulatedMatchRequest = VehicleConnectSimulatedMatchRequest;
/** @deprecated use vehicleConnectConsentUpdateSchema */
export const vcConsentUpdateSchema = vehicleConnectConsentUpdateSchema;
/** @deprecated use vehicleConnectMediaDeclarationRequestSchema */
export const vcMediaDeclarationRequestSchema = vehicleConnectMediaDeclarationRequestSchema;
/** @deprecated use vehicleConnectSimulatedAssistanceRequestSchema */
export const vcSimulatedAssistanceRequestSchema = vehicleConnectSimulatedAssistanceRequestSchema;
/** @deprecated use vehicleConnectSimulatedMatchRequestSchema */
export const vcSimulatedMatchRequestSchema = vehicleConnectSimulatedMatchRequestSchema;
/** @deprecated use VehicleConnectMatchCandidate */
export type VcMatchCandidate = VehicleConnectMatchCandidate;
/** @deprecated use VehicleConnectMatchRequest */
export type VcMatchRequest = VehicleConnectMatchRequest;
/** @deprecated use VehicleConnectSimulatedVehicle */
export type VcSimulatedVehicle = VehicleConnectSimulatedVehicle;

import { readVehicleConnectFlags, resolveVehicleConnectGate } from "./flags.js";
/** @deprecated use readVehicleConnectFlags */
export const readVcFlags = readVehicleConnectFlags;
/** @deprecated use resolveVehicleConnectGate */
export const resolveVcGate = resolveVehicleConnectGate;
