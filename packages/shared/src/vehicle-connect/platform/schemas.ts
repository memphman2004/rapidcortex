/** Request schemas for Vehicle Connect platform routes. All are `.strict()`: unknown fields (e.g. a client-supplied agencyId) are rejected. */
import { z } from "zod";
import { VC_CONSENT_PURPOSES } from "./consent.js";
import { vcUploadDeclarationSchema, VC_MAX_FILES_PER_REQUEST } from "./media.js";

const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);

/** Agency: find simulated vehicles near an incident. agencyId comes from the verified session only. */
export const vcSimulatedMatchRequestSchema = z
  .object({
    incidentId: z.string().trim().min(1).max(128),
    incidentLat: lat,
    incidentLon: lon,
    radiusMeters: z.number().int().min(50).max(5000).default(500),
  })
  .strict();
export type VcSimulatedMatchRequest = z.infer<typeof vcSimulatedMatchRequestSchema>;

/** Agency: create simulated assistance requests for previously matched candidates. */
export const vcSimulatedAssistanceRequestSchema = z
  .object({
    incidentId: z.string().trim().min(1).max(128),
    incidentLat: lat,
    incidentLon: lon,
    radiusMeters: z.number().int().min(50).max(5000).default(500),
    maxRecipients: z.number().int().min(1).max(25).default(5),
  })
  .strict();
export type VcSimulatedAssistanceRequest = z.infer<typeof vcSimulatedAssistanceRequestSchema>;

/** Participant: record a consent decision. participantId comes from the verified participant token only. */
export const vcConsentUpdateSchema = z
  .object({
    purpose: z.enum(VC_CONSENT_PURPOSES),
    granted: z.boolean(),
    textVersion: z.string().trim().min(1).max(64),
  })
  .strict();
export type VcConsentUpdate = z.infer<typeof vcConsentUpdateSchema>;

/** Participant: declare files before upload. Metadata only; no bytes are involved. */
export const vcMediaDeclarationRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(128),
    files: z.array(vcUploadDeclarationSchema).min(1).max(VC_MAX_FILES_PER_REQUEST),
  })
  .strict();
export type VcMediaDeclarationRequest = z.infer<typeof vcMediaDeclarationRequestSchema>;
