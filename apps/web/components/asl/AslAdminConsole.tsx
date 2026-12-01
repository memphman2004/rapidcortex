"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Hand,
  KeyRound,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type {
  AslProviderHealthStatus,
  AslSession,
  AslTenantPolicy,
  AslTenantProviderConfig,
  AslUsagePeriodSummary,
} from "rapid-cortex-shared";
import { aslClientApi } from "./AslClientApi";

export function AslAdminConsole({ defaultAgencyId }: { defaultAgencyId?: string }) {
  const [agencyId, setAgencyId] = useState(defaultAgencyId ?? "");
  const [policy, setPolicy] = useState<AslTenantPolicy | null>(null);
  const [config, setConfig] = useState<AslTenantProviderConfig | null>(null);
  const [providers, setProviders] = useState<AslProviderHealthStatus[]>([]);
  const [usage, setUsage] = useState<AslUsagePeriodSummary | null>(null);
  const [sessions, setSessions] = useState<AslSession[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    const id = agencyId.trim() || undefined;
    try {
      const [pRes, cRes, stRes, uRes, sRes] = await Promise.all([
        aslClientApi.getPolicy(id),
        aslClientApi.getProviderConfig(id),
        aslClientApi.getProvidersStatus(id),
        aslClientApi.getUsage(id),
        aslClientApi.listSessions(),
      ]);
      setPolicy(pRes.policy);
      setConfig(cRes.config);
      setProviders(stRes.providers);
      setUsage(uRes.usage);
      setSessions(sRes.sessions);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [agencyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function savePolicy() {
    if (!policy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await aslClientApi.updatePolicy({
        agencyId: policy.agencyId,
        aslEnabled: policy.aslEnabled,
        automatedAslEnabled: policy.automatedAslEnabled,
        automatedEmergencyAslEnabled: policy.automatedEmergencyAslEnabled,
        emergencyAvatarEnabled: policy.emergencyAvatarEnabled,
        humanVriEnabled: policy.humanVriEnabled,
        modelTrainingDataSharingEnabled: policy.modelTrainingDataSharingEnabled,
        allowSpeechPlaybackInjectionIntoCallAudio: policy.allowSpeechPlaybackInjectionIntoCallAudio,
        requireMinorConsent: policy.requireMinorConsent,
        mediaRetentionHours: policy.mediaRetentionHours,
        monthlyTranslationMinutesLimit: policy.monthlyTranslationMinutesLimit,
        monthlyInterpreterMinutesLimit: policy.monthlyInterpreterMinutesLimit,
        monthlyCostAlertThresholdUsd: policy.monthlyCostAlertThresholdUsd,
        automatedApprovalStatus: policy.automatedApprovalStatus,
        nonEmergencyApprovalRef: policy.nonEmergencyApprovalRef,
        sorensonContractId: policy.sorensonContractId,
      });
      setPolicy(res.policy);
      setMessage("ASL governance policy saved (fail-closed controls updated).");
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveProviderConfig() {
    if (!config) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await aslClientApi.updateProviderConfig({
        agencyId: config.agencyId,
        signSpeakEnabled: config.signSpeakEnabled,
        signSpeakApiGeneration: config.signSpeakApiGeneration,
        signSpeakV1SecretArn: config.signSpeakV1SecretArn,
        signSpeakLegacySecretArn: config.signSpeakLegacySecretArn,
        signSpeakEntitlementVerified: config.signSpeakEntitlementVerified,
        signSpeakDataRetentionMode: config.signSpeakDataRetentionMode,
        sorensonEnabled: config.sorensonEnabled,
        sorensonMode: config.sorensonMode,
        sorensonSecretArn: config.sorensonSecretArn,
        sorensonApprovedHandoffUrl: config.sorensonApprovedHandoffUrl,
        sorensonWebhookSecretArn: config.sorensonWebhookSecretArn,
        sorensonDocsApproved: config.sorensonDocsApproved,
        sorensonContractTestsPassed: config.sorensonContractTestsPassed,
      });
      setConfig(res.config);
      setMessage("ASL provider references updated (Secrets Manager ARNs only — never plaintext keys).");
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0f1117] p-4">
        <div>
          <div className="flex items-center gap-2">
            <Hand className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h1 className="text-lg font-semibold text-white">
              NexCort iQ Translate — ASL Administration & Governance
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Multi-tenant entitlements, Secrets Manager references, fail-closed legal policy, usage & audit overview
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Target Agency ID override"
            value={agencyId}
            onChange={(e) => setAgencyId(e.target.value)}
            placeholder="Agency ID (optional for superadmin)"
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={loadAll}
            className="rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-slate-700"
          >
            Refresh
          </button>
        </div>
      </div>

      {message && (
        <div role="status" className="rounded-lg border border-emerald-700/70 bg-emerald-950/40 p-3 text-xs text-emerald-100">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-rose-700/70 bg-rose-950/40 p-3 text-xs text-rose-100">
          {error}
        </div>
      )}

      {/* Provider Health & Circuit Status */}
      <div className="grid gap-3 md:grid-cols-3">
        {providers.map((p) => (
          <div key={p.providerId} className="rounded-xl border border-slate-800 bg-[#0f1117] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">{p.providerId}</span>
              <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200">
                {p.configured ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <AlertTriangle className="h-3 w-3 text-amber-400" />}
                <span>Circuit: {p.circuitState}</span>
              </span>
            </div>
            <p className="mt-1 text-slate-400">
              Source: {p.credentialsSource} · Failure rate: {((p.failureRate ?? 0) * 100).toFixed(1)}% · Avg latency: {p.avgLatencyMs ?? 0}ms
            </p>
            {p.blocker && <p className="mt-1.5 text-amber-300">{p.blocker}</p>}
          </div>
        ))}
      </div>

      {/* Usage & Billing Reconciliation */}
      {usage && (
        <div className="rounded-xl border border-slate-800 bg-[#0f1117] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <span>Usage & Vendor Charge Reconciliation ({usage.period})</span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded border border-slate-800 bg-slate-950 p-3">
              <p className="text-slate-400">Automated Translation</p>
              <p className="mt-1 text-base font-semibold text-white">{usage.translationMinutes} min</p>
              <p className="text-slate-500">{usage.recognitionRequests} SLR · {usage.avatarGenerationRequests} Avatar</p>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950 p-3">
              <p className="text-slate-400">Human Interpreter (VRI)</p>
              <p className="mt-1 text-base font-semibold text-white">{usage.interpreterMinutes} min</p>
              <p className="text-slate-500">{usage.interpreterRequests} requests · {usage.escalationsCount} escalations</p>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950 p-3">
              <p className="text-slate-400">Estimated Vendor Charge</p>
              <p className="mt-1 text-base font-semibold text-slate-200">
                {usage.estimatedVendorChargeUsd !== null ? `$${usage.estimatedVendorChargeUsd.toFixed(2)}` : "Unpriced (Rate table pending)"}
              </p>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950 p-3">
              <p className="text-slate-400">Reconciled Vendor Charge</p>
              <p className="mt-1 text-base font-semibold text-slate-200">
                {usage.reconciledVendorChargeUsd !== null ? `$${usage.reconciledVendorChargeUsd.toFixed(2)}` : "Pending vendor invoice"}
              </p>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">{usage.pricingNote}</p>
        </div>
      )}

      {/* Fail-Closed Policy Editor */}
      {policy && (
        <div className="rounded-xl border border-slate-800 bg-[#0f1117] p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>Tenant Safety & Legal Governance Policy</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2 text-xs">
            {(
              [
                ["aslEnabled", "Master ASL Capability Enabled (Tenant Onboarding Complete)"],
                ["humanVriEnabled", "Human VRI Enabled (Contracted Tenant Only)"],
                ["automatedAslEnabled", "Automated ASL Enabled (Non-Emergency Only)"],
                ["automatedEmergencyAslEnabled", "Automated Emergency ASL (Default: DISABLED)"],
                ["emergencyAvatarEnabled", "AI Avatar on Emergency Contacts (Default: DISABLED)"],
                ["modelTrainingDataSharingEnabled", "Vendor Model-Training Data Sharing (Default: DISABLED)"],
                ["allowSpeechPlaybackInjectionIntoCallAudio", "Inject Synthesized Speech Into Call Audio (Default: DISABLED)"],
                ["requireMinorConsent", "Enforce Minor Guardian/Proxy Consent"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 rounded border border-slate-800 bg-slate-950 px-3 py-2">
                <input
                  type="checkbox"
                  checked={Boolean(policy[key])}
                  onChange={(e) => setPolicy({ ...policy, [key]: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Legal Approval Status</span>
              <select
                value={policy.automatedApprovalStatus}
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    automatedApprovalStatus: e.target.value as AslTenantPolicy["automatedApprovalStatus"],
                  })
                }
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                <option value="NOT_APPROVED">NOT_APPROVED</option>
                <option value="PENDING_LEGAL_REVIEW">PENDING_LEGAL_REVIEW</option>
                <option value="APPROVED">APPROVED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Translation Min Limit</span>
              <input
                type="number"
                value={policy.monthlyTranslationMinutesLimit}
                onChange={(e) => setPolicy({ ...policy, monthlyTranslationMinutesLimit: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Interpreter Min Limit</span>
              <input
                type="number"
                value={policy.monthlyInterpreterMinutesLimit}
                onChange={(e) => setPolicy({ ...policy, monthlyInterpreterMinutesLimit: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Media Retention (Hours)</span>
              <input
                type="number"
                value={policy.mediaRetentionHours}
                onChange={(e) => setPolicy({ ...policy, mediaRetentionHours: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={savePolicy}
            className="inline-flex items-center gap-1.5 rounded bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Save Governance Policy</span>
          </button>
        </div>
      )}

      {/* Vendor Credential References (Secrets Manager ARNs ONLY) */}
      {config && (
        <div className="rounded-xl border border-slate-800 bg-[#0f1117] p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <KeyRound className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>Vendor Configuration & Secrets Manager References (Plaintext Keys Prohibited)</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Sign-Speak API Generation</span>
              <select
                value={config.signSpeakApiGeneration}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    signSpeakApiGeneration: e.target.value as AslTenantProviderConfig["signSpeakApiGeneration"],
                  })
                }
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                <option value="v1_bearer">v1_bearer (POST /v1/sign/translations)</option>
                <option value="legacy_x_api_key">legacy_x_api_key (POST /recognize-sign & /produce-sign)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Sorenson Integration Mode</span>
              <select
                value={config.sorensonMode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    sorensonMode: e.target.value as AslTenantProviderConfig["sorensonMode"],
                  })
                }
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                <option value="NOT_CONFIGURED">NOT_CONFIGURED</option>
                <option value="APPROVED_MANUAL_HANDOFF">APPROVED_MANUAL_HANDOFF</option>
                <option value="EMBEDDED_API">EMBEDDED_API (Gated by docs + contract tests)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Sign-Speak v1 Bearer Secret ARN</span>
              <input
                type="text"
                value={config.signSpeakV1SecretArn ?? ""}
                onChange={(e) => setConfig({ ...config, signSpeakV1SecretArn: e.target.value })}
                placeholder="arn:aws:secretsmanager:us-east-1:158961537080:secret:..."
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Sign-Speak Legacy X-api-key Secret ARN</span>
              <input
                type="text"
                value={config.signSpeakLegacySecretArn ?? ""}
                onChange={(e) => setConfig({ ...config, signSpeakLegacySecretArn: e.target.value })}
                placeholder="arn:aws:secretsmanager:us-east-1:158961537080:secret:..."
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Sorenson Approved Manual Handoff URL (https://*.sorenson.com)</span>
              <input
                type="url"
                value={config.sorensonApprovedHandoffUrl ?? ""}
                onChange={(e) => setConfig({ ...config, sorensonApprovedHandoffUrl: e.target.value })}
                placeholder="https://sorenson.com/enterprise/sorenson-express/"
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Sorenson VRI Secret ARN (for future EMBEDDED_API)</span>
              <input
                type="text"
                value={config.sorensonSecretArn ?? ""}
                onChange={(e) => setConfig({ ...config, sorensonSecretArn: e.target.value })}
                placeholder="arn:aws:secretsmanager:us-east-1:158961537080:secret:..."
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={saveProviderConfig}
            className="rounded bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
          >
            Save Provider References
          </button>
        </div>
      )}

      {/* Recent Session Audit History */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1117] p-4">
        <h2 className="text-sm font-semibold text-white">Recent ASL Session Audit History</h2>
        {sessions.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">No ASL sessions recorded yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Session ID</th>
                  <th className="py-2 pr-3">Surface</th>
                  <th className="py-2 pr-3">Classification</th>
                  <th className="py-2 pr-3">State</th>
                  <th className="py-2 pr-3">Interpreter</th>
                  <th className="py-2">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {sessions.map((s) => (
                  <tr key={s.sessionId}>
                    <td className="py-2 pr-3 font-mono text-slate-200">{s.sessionId}</td>
                    <td className="py-2 pr-3">{s.surface}</td>
                    <td className="py-2 pr-3">{s.emergencyClassification}</td>
                    <td className="py-2 pr-3">{s.state}</td>
                    <td className="py-2 pr-3">{s.interpreter?.connectionState ?? "NONE"}</td>
                    <td className="py-2 text-slate-400">{s.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
