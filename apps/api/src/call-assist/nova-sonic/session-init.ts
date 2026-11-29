/**
 * Connect contact-flow hook for NexCort Connect voice-engine selection.
 * Nova 2 Sonic is used when the agency flag is on.
 * Otherwise the call stays on Lex, which still opens with the NexCort Connect greeting.
 * Fallback to Lex is always returned.
 */
import { decideCallAssistVoiceEngine, type VoiceEngineDecision } from "rapid-cortex-shared";

export type NovaSonicSessionInitEvent = {
  Details?: {
    Parameters?: { AgencyId?: string };
    ContactId?: string;
    ContactData?: { ContactId?: string };
  };
};

export function novaSonicSessionInitDecision(
  event: NovaSonicSessionInitEvent,
  agency?: {
    novaSonicEnabled?: boolean | null;
    systemPromptAppend?: string | null;
    novaSonicVoiceId?: string | null;
    agencyDisplayName?: string | null;
    agencyName?: string | null;
    callAssistGreeting?: { assistantName?: string | null } | null;
  } | null,
): VoiceEngineDecision {
  const agencyId = event.Details?.Parameters?.AgencyId;
  const sessionId = event.Details?.ContactData?.ContactId ?? event.Details?.ContactId;
  return decideCallAssistVoiceEngine({
    agencyId,
    sessionId,
    novaSonicEnabled: agency?.novaSonicEnabled === true,
    agencyPrompt: agency?.systemPromptAppend,
    agencyVoiceName: agency?.agencyDisplayName?.trim() || agency?.agencyName?.trim() || "",
    assistantName: agency?.callAssistGreeting?.assistantName,
    voiceId: agency?.novaSonicVoiceId,
  });
}
