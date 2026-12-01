import { del, get, post } from './client';

export type AslProductSurface = 'field' | 'campus' | 'venue' | 'transit' | 'hospital' | 'psap_cad' | 'ivorie';

export interface AslTranscriptSegment {
  segmentId: string;
  speakerRole: string;
  direction: string;
  sourceContent: string;
  translatedContent: string;
  aiGenerated: boolean;
  confidence?: number;
  providerId: string;
  timestamp: string;
}

export interface AslSessionDto {
  sessionId: string;
  agencyId: string;
  surface: string;
  state: string;
  providerState: string;
  interpreterState: string;
  emergencyClassification: 'emergency' | 'urgent' | 'non_emergency';
  interpreterManualHandoffUrl?: string;
  accessibilityAlternatives: string[];
  segments: AslTranscriptSegment[];
}

export interface AslProviderStatusResponse {
  policy: {
    aslEnabled: boolean;
    automatedEnabled: boolean;
    emergencyAutomatedEnabled: boolean;
    humanInterpretationEnabled: boolean;
  };
  providers: Array<{
    providerId: string;
    kind: string;
    available: boolean;
    mode?: string;
    message?: string;
  }>;
}

export async function getAslProvidersStatus(agencyId?: string): Promise<AslProviderStatusResponse> {
  const qs = agencyId ? `?agencyId=${encodeURIComponent(agencyId)}` : '';
  const res = await get<AslProviderStatusResponse>(`/api/asl/providers/status${qs}`);
  return res.data;
}

export async function createAslSession(body: {
  agencyId?: string;
  surface: AslProductSurface;
  emergencyClassification?: 'emergency' | 'urgent' | 'non_emergency';
  incidentId?: string;
  consentGranted?: boolean;
}): Promise<{ session: AslSessionDto }> {
  const res = await post<{ session: AslSessionDto }>('/api/asl/sessions', {
    agencyId: body.agencyId,
    surface: body.surface,
    emergencyClassification: body.emergencyClassification ?? 'emergency',
    incidentId: body.incidentId,
    consent: {
      granted: body.consentGranted !== false,
      subjectType: 'adult',
      consentMethod: 'mobile_field',
      disclosedAiGeneratedNotice: true,
      disclosedNoModelTraining: true,
    },
  });
  return res.data;
}

export async function generateAslAvatar(
  sessionId: string,
  text: string,
): Promise<{ session: AslSessionDto; segment: AslTranscriptSegment }> {
  const res = await post<{ session: AslSessionDto; segment: AslTranscriptSegment }>(
    `/api/asl/sessions/${encodeURIComponent(sessionId)}/generate`,
    { text, format: 'avatar_video', speakerRole: 'responder' },
  );
  return res.data;
}

export async function escalateAslSession(
  sessionId: string,
  reason: string,
): Promise<{ session: AslSessionDto }> {
  const res = await post<{ session: AslSessionDto }>(
    `/api/asl/sessions/${encodeURIComponent(sessionId)}/escalate`,
    { reason, urgency: 'emergency' },
  );
  return res.data;
}

export async function getAslTranscript(sessionId: string): Promise<{
  session: AslSessionDto;
  segments: AslTranscriptSegment[];
}> {
  const res = await get<{ session: AslSessionDto; segments: AslTranscriptSegment[] }>(
    `/api/asl/sessions/${encodeURIComponent(sessionId)}/transcript`,
  );
  return res.data;
}

export async function terminateAslSession(sessionId: string): Promise<void> {
  await del(`/api/asl/sessions/${encodeURIComponent(sessionId)}`);
}
