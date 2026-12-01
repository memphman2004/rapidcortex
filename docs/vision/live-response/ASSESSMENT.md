# NexCort iQ — iQ Vision Live Response
## Comprehensive Repository Audit & Gap Analysis

**Document Type:** Read-Only Architectural Assessment & Gap Analysis  
**Audit Date:** November 30, 2026  
**Audited Workspaces:**
- Primary Core Platform Repo: `/Volumes/Mac Mini/Coding Projects/Rapid Cortex` (`nexcortiq`, branch `integration/vehicle-connect-tesla`, HEAD `74b2c1a3`, AWS Account `158961537080` `nexcortiq-prod`)
- Adjacent CAD/RMS Repo (Read-Only): `/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD` (`nexcortiq-cad`, AWS Account `621957412915` `nexcortiq-cad`)
- Vehicle Connect Worktree: `/Volumes/Mac Mini/Coding Projects/rapid-cortex-vc-phase1` (branch `integration/vehicle-connect-phase1-tesla`, HEAD `8d47d178`)

**Operational Tagline:** *See the scene before you arrive*  
**Corporate Tagline:** *Intelligence at the Speed of Response*  
**Hard Audit Constraints Verified:** Zero source/IaC edits, zero AWS deployments or live API calls, zero feature flag changes, zero OAuth/credential activations, zero stream/vehicle/notification operations.

---

## Status Taxonomy Reference

Every capability in this assessment uses **exactly one** of these labels:

| Label | Meaning |
|---|---|
| `IMPLEMENTED AND TESTED` | Code exists, tests exist, evidence of passing verification |
| `IMPLEMENTED BUT UNVERIFIED` | Code exists, no test coverage or test results confirming it works |
| `PARTIALLY IMPLEMENTED` | Code skeleton exists but incomplete; would not function in production as-is |
| `SIMULATED ONLY` | Functionality faked with mock data, hardcoded responses or stubs |
| `DESIGNED BUT NOT IMPLEMENTED` | ADRs, specs or design docs exist; no code |
| `EXTERNAL APPROVAL REQUIRED` | Technically possible but blocked on manufacturer, agency or legal authorization |
| `NOT IMPLEMENTED` | No code, no design, no infrastructure |
| `DEPRECATED` | Exists but should not be used; note why |
| `BLOCKED` | Implementation cannot proceed; identify the specific blocker |

*Note on Emergency-Use Authorization columns (Vehicle Connect):* Assessed independently using `Explicitly authorized` | `Restricted` | `Pending written approval` | `Unverified` | `Not applicable`.

---

## 1. Executive Summary

### 1.1 Monorepo & AWS Account Reality Check
Before evaluating capabilities, a critical structural correction must be recorded regarding the workspace layout and AWS account boundaries:

1. **Where the Video Code Lives:** The prompt's reference map pointed to `nexcortiq-cad/` (`services/api`, `services/ai/rekognition.ts`, `KVSWebRTCPlayer.tsx`, `setup-kvs-webrtc.sh`). In actual repository reality, **`NexCort iQ CAD` (`nexcortiq-cad`, AWS Account `621957412915`) contains zero KVS, WebRTC video, camera registry, or Vehicle Connect implementation.** Its `WebrtcGateway.ts` returns a Phase 3 audio stub, its `stack-api.yaml` defaults `CORE_EVENT_BUS_ENABLED` to `'false'`, its `cad-web` Field/MDT consoles contain **no video panels**, and `991260941851` appears only in an outdated inventory note (`Template.yaml` `AccountCheck` pins `621957412915`).
2. **Where iQ Vision & Live Media Live:** Nearly all live video, KVS WebRTC signaling/storage, DVR, PTZ, camera providers (Venue/Campus/Transit, Milestone, Nest, Wyze), Caller Live Video V2, Rapid Vision Scene Intelligence, Live Assist BWC scaffolding, Field Responder Ops, and Vehicle Connect Phase 0/1/Tesla code reside in **`Rapid Cortex` (`nexcortiq` Core Platform, AWS Account `158961537080`)**, deployed across SAM/CloudFormation nested stacks (`stack-app-sam-*.yaml`) with a Next.js App Router web app (`apps/web`), Swift iOS Field app (`apps/ios-mobile`), and Expo React Native Android Field app (`apps/android-mobile`).

### 1.2 Overall Readiness Verdict: **Dispatcher-Capable, Responder-Disconnected**
NexCort iQ already possesses substantial, well-engineered **video ingestion, KVS WebRTC playback, caller media capture, DVR/PTZ, and AI scene-intelligence building blocks** on the Core Platform (`158961537080`). However, **iQ Vision — Live Response** ("*See the scene before you arrive*") **cannot function end-to-end today** because of five foundational disconnects:

1. **Zero Responder Video Delivery (Critical P0 Gap):**
   - `LiveVideoService`, `VideoAssistService`, `MediaService`, `RapidVision`, and `VideoWallClient` are locked exclusively to dispatchers/supervisors or vertical console operators (`assertLiveVideoOperator` requires `workspace.live_video` + `canDispatch`).
   - `ResponderIncidentDashboard.tsx` (web), `ResponderIncidentDetailView.swift` (iOS), and `assignment/[id].tsx` (Android) support map/transcript/Pre-Arrival/messaging and an audio-only `"Listen In"` stub (`audio_authorized`), with **zero video player UI, zero responder viewer-token APIs, and zero video share/revoke controls**.
2. **Siloed Video Pipelines Without a Unified Distribution Plane:**
   - Five separate video subsystems operate independently: (a) Caller `LiveVideoService` (KVS WebRTC V2), (b) legacy P2P `VideoAssistService`, (c) `RapidVision` (`/api/vision/*` — currently hardcoded in `http.ts` to query only `visionStore` + `DemoVisionProvider`), (d) Vertical Cameras (`venue`/`campus`/`transit` + `VideoWallClient` DVR/PTZ + `Milestone`), and (e) Citizen/Agency `Nest` & `Wyze` (Ring suspended; Wyze off in `env-api-dev.sh`). `CallerVideoProvider.ts` exists in `ProviderRegistry.ts`, yet `handlers/rapid-vision/http.ts` never invokes it.
3. **Pure WebRTC P2P/Storage Without Resilient Broadcast/HLS Fallback or Scale Plane:**
   - `KVSWebRTCPlayer.tsx` and `VisionStreamPlayer.tsx` implement basic WebRTC viewer signaling with a flat 3-second reconnect loop, **no** `JoinStorageSessionAsViewer`, **no** LL-HLS/HLS live transport fallback, **no** adaptive bitrate (ABR), **no** last-verified-frame fallback, **no** Picture-in-Picture, and **no** AWS Elemental MediaLive/MediaPackage v2/IVS distribution layer for multi-unit or EOC fan-out.
4. **No CAD-Triggered Camera Discovery or Pre-Arrival Video Routing:**
   - `cadWebhookProcessService.ts` publishes `incident.created` EventBridge events consumed solely by Pre-Arrival iQ (`cad-session-open.ts`). No automatic proximity search of registered/agency cameras or participant matching executes upon CAD incident creation, and `NexCort iQ CAD` (`621957412915`) has `CORE_EVENT_BUS_ENABLED: 'false'`.
5. **Vehicle Connect, BWC, and Drones Are Early-Stage / Fail-Closed:**
   - **Vehicle Connect** has a comprehensive, safety-engineered Phase 0/1 + Tesla legal/security foundation (`resolveVehicleConnectGate`, 12-layer camera authz, GuardDuty scan validation, Object Lock retention purge), but all 22 flags are `false`, `stack-app-sam-vehicle-connect.yaml` is undeployed/staging-only, persistence ports are in-memory, and **zero OEMs** have live camera APIs or emergency authorization.
   - **Body Cameras (`live-assist`)** have KVS 2-way **audio** coaching endpoints and a `SyntheticBodyCameraProvider` demo, while `LiveCameraFeed.tsx` renders a static placeholder `<div>` and Axon/Getac/Motorola integrations are `PendingVendorAuthorizationProvider` stubs.
   - **Drones** have zero SDK, SRT, RTMPS, or cloud integrations (`"drone"` exists only as a type string).

### 1.3 Visual Target Alignment (Founder Mockups vs. Current Platform)
- **Target Architecture (Ingestion → NexCort iQ Vision Unified Distribution → Dispatcher Review & Authorization → Police/Fire/EMS En Route):** Ingestion skeletons exist for Smartphones (`LiveVideoService`), Fixed/Facility/City Cameras (`media-bridge`, `Milestone`, `video-gateway`), and Simulated BWC (`live-assist`), while Vehicle Cameras and Drones do not. The **Dispatcher Review & Authorization → En-Route Police/Fire/EMS distribution layer does not exist**.
- **Target Responder Incident Screen (`Incident #2026-08427 — Live Scene` + secondary `Traffic camera` / `Vehicle Connect` tiles + `Dispatcher Update` + `Authorized incident access only`):** The responder projection (`projection.ts`) and `ResponderIncidentDashboard` deliver status and CAD updates, but contain **no `Live Scene` panel, no multi-source tiles, no stream freshness badge, and no dispatcher-curated video stream distribution**.

---

## 2. Platform Readiness Score

| Area | Score | Readiness % | Primary Taxonomy Label | Rationale |
|---|---|---|---|---|
| **1. Caller Video** | 6.5 / 10 | 65% | `PARTIALLY IMPLEMENTED` | Strong KVS WebRTC + storage ingest + MP4 export (`LiveVideoService`) and legacy P2P (`VideoAssistService`) + unit tests; lacks responder distribution, flashlight/GPS on Live Video V2, and caller-to-Vision runtime wiring. |
| **2. Fixed Cameras** | 6.0 / 10 | 60% | `PARTIALLY IMPLEMENTED` | Vertical KVS WebRTC, VideoWall (`1x1`–`4x4`), DVR clips, ONVIF PTZ relay, RTSP `media-bridge`, Milestone bridge, and Nest OAuth/WebRTC exist; Ring is suspended, Wyze is off in prod env, and cameras are disconnected from responder dispatch. |
| **3. Vehicle Connect** | 2.0 / 10 | 20% | `DESIGNED BUT NOT IMPLEMENTED` / `EXTERNAL APPROVAL REQUIRED` | Exemplary Phase 0/1 governance, 12-layer authz, Tesla fail-closed executor, and GuardDuty/Object Lock domain logic with tests; zero deployed infra, zero Dynamo/S3 adapters, zero live OEM camera APIs, Tesla & all OEMs unapproved. |
| **4. Body Cameras** | 1.5 / 10 | 15% | `SIMULATED ONLY` / `EXTERNAL APPROVAL REQUIRED` | `live-assist` provides DB schema, 2-way KVS audio coaching APIs, and `SyntheticBodyCameraProvider`; `LiveCameraFeed.tsx` has no mounted video player and Axon/Getac/Motorola are vendor-blocked stubs. |
| **5. Drones** | 0.0 / 10 | 0% | `NOT IMPLEMENTED` | Only `"drone"` enum literal in `VisionCameraType`; zero SRT/RTMPS ingest, zero DJI/Skydio/BRINC/Autel SDKs or cloud connectors. |
| **6. Transport Stack** | 4.5 / 10 | 45% | `PARTIALLY IMPLEMENTED` | KVS WebRTC signaling + TURN/STUN + ON_DEMAND DVR HLS exist; zero LL-HLS live playback, zero WebRTC→HLS fallback chain, zero SRT/RTMPS, zero MediaLive/MediaPackage v2/IVS. |
| **7. Responder Delivery** | 1.5 / 10 | 15% | `PARTIALLY IMPLEMENTED` / `NOT IMPLEMENTED` | Strong 6-layer `ResponderAuthzService`, offline sync, push notifications, and Web/iOS/Android Field apps exist for CAD status/transcripts; **0% video capability** (only audio `"Listen In"` UI). |
| **8. Scene Intelligence** | 5.5 / 10 | 55% | `PARTIALLY IMPLEMENTED` | Rekognition `DetectLabels` + `DetectModerationLabels`, Haiku false-positive filter, Claude Sonnet streaming over WS, and human-in-the-loop `SceneIncident` gating exist; **no smoke/fire classifier rules**, hardcoded demo discovery in `http.ts`, and `VISION_TRANSCRIPT_MOCK` defaults `true` without ffmpeg layer. |
| **9. Evidence Management** | 5.5 / 10 | 55% | `PARTIALLY IMPLEMENTED` | `EvidenceBucket` (Governance Object Lock 1825d + DDB CoC + legal holds) exists in `stack-app-sam-features.yaml`; however Live Video / DVR / Caller Media write to `ASSETS_BUCKET` without Object Lock, SHA-256 hashing is unpopulated at upload, and GuardDuty scan exists only in undeployed VC stack. |
| **10. Security (Video)** | 4.5 / 10 | 45% | `PARTIALLY IMPLEMENTED` | Strong agency-scoping, STS per-channel KVS session policy, responder assignment authz (`ResponderAuthzService`), and Tesla fail-closed gates; **missing** responder assignment verification on Vision/LiveVideo tokens, active viewer tracking, and real-time responder stream revocation. |

**Composite Platform Readiness for iQ Vision — Live Response:** **~36.5%** *(strong ingestion & governance primitives; missing unified distribution, resilient transport fallback, and responder consumption).*

---

## 3. Existing Video Capability Inventory

### 3.1 `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx`, and KVS Scripts Assessment (Part II Step 2)

Inspected files:
- `apps/web/components/venue/KVSWebRTCPlayer.tsx`
- `apps/web/components/rapid-vision/VisionStreamPlayer.tsx`
- `apps/web/components/live-video/kvs-webrtc-clients.ts`
- `apps/web/components/video/VideoTileFullscreen.tsx` & `apps/web/components/video/PTZController.tsx`
- `apps/web/lib/video/hls-player.ts`
- `scripts/setup-kvs-webrtc.sh`, `scripts/check-kvs-webrtc.sh`, `scripts/verify-kvs-prod-ready.sh`, `scripts/aws-kvs-live-video-bootstrap.sh`
- `apps/api/src/lib/webrtcIceServers.ts`

#### Script & Signaling Channel Setup/Teardown Assessment
- **`scripts/setup-kvs-webrtc.sh`:** `IMPLEMENTED BUT UNVERIFIED` — Idempotent bash script supporting `create-signaling-channel` (`SINGLE_MASTER`, `MessageTtlSeconds=60`), `create-stream`, and `update-media-storage-configuration` (`ENABLED`/`DISABLED`) for named ops/staging channels. Not a teardown script; production per-session channels (`rc-live-*`) are created/deleted dynamically by `apps/api/src/services/kvsWebRtcService.ts` (`createKinesisSignalingChannel` / `deleteKinesisSignalingChannel`, which safely detaches storage before deletion).
- **`scripts/check-kvs-webrtc.sh`:** `IMPLEMENTED BUT UNVERIFIED` — Validates channel describe, `MASTER`/`VIEWER` WSS+HTTPS endpoints, media storage status, and stream retention > 0.
- **`scripts/verify-kvs-prod-ready.sh`:** `IMPLEMENTED BUT UNVERIFIED` — Comprehensive production audit script checking Account `158961537080`, Live Video/Vision Lambdas, env vars, `VISION_TRANSCRIPT_MOCK=false`, `FfmpegLayerArn`, `HttpApi5Url`/`HttpApi2Url`, CloudWatch alarms, and KVS fixtures (`rc-vision-demo-shared`, `rc-bootstrap-signaling`, `rc-bootstrap-storage`). Note: explicitly logs *"Remaining human smoke: VIDEO_GATEWAYS_E2E.md §3 (Live Video JoinStorageSession) and §6 (Vision LIVE tab)"*.
- **`KVS Multiviewer Configuration`:** `NOT IMPLEMENTED` — Zero AWS KVS WebRTC Multiviewer or multi-party SFU configuration exists. Multi-stream viewing on `VideoWallClient.tsx` opens N independent `RTCPeerConnection` + `SignalingClient` sessions in the browser.
- **`TURN/STUN Server Configuration`:** `IMPLEMENTED AND TESTED` (unit-level) / `IMPLEMENTED BUT UNVERIFIED` (live cellular NAT) — Dual architecture: (1) KVS WebRTC sessions (`kvsWebRtcService.ts`, `kvs-channel-service.ts`) call `GetIceServerConfigCommand` + `stun:stun.kinesisvideo.{region}.amazonaws.com:443`; (2) legacy P2P `VideoAssistService` + `LiveVideoService` fallback resolves `WEBRTC_TURN_SECRET_ARN` via `webrtcIceServers.ts` and fails closed on `prod`/`pilot`/`staging`/`dev` when unconfigured (`assertVideoAssistIceReady()`).

#### `KVSWebRTCPlayer.tsx` Detailed Capability Assessment

| Capability | Status | Notes (Verified from `KVSWebRTCPlayer.tsx` & siblings) |
|---|---|---|
| Signaling channel connection | `IMPLEMENTED BUT UNVERIFIED` | `KVSWebRTC.SignalingClient` (`SigV4RequestSigner`, `Role.VIEWER`) in `KVSWebRTCPlayer.tsx:117-149`. Uses clientId `venue-${kvsChannelName.slice(-12)}`. |
| ICE server configuration | `IMPLEMENTED BUT UNVERIFIED` | `new RTCPeerConnection({ iceServers: token.iceServers, iceTransportPolicy: "all" })` (`line 95`). Note: ignores `webrtcStorageEndpoint` if channel has cloud storage attached. |
| Viewer token fetch (API endpoint) | `IMPLEMENTED BUT UNVERIFIED` | Fetches `/api/${apiVertical}/${agencyId}/cameras/viewer-token?kvsChannelName=...` (`lines 69-76`). Hardcoded to `venue`/`campus`/`transit`; `VisionStreamPlayer.tsx` clones the file to call `/api/vision/sessions/{id}/viewer-token`. |
| Auto-reconnect on ICE failure | `IMPLEMENTED BUT UNVERIFIED` | Triggers on `iceConnectionState === "failed" \|\| "disconnected"` when `!endedRef.current` (`lines 106-114`). |
| Auto-reconnect on signaling close | `IMPLEMENTED BUT UNVERIFIED` | Triggers on `signalingClient.on("close")` when `!endedRef.current` (`lines 139-144`). |
| Reconnect timeout (3s noted in design) | `IMPLEMENTED BUT UNVERIFIED` | Hardcoded `setTimeout(() => void connectRef.current(), 3000)` (`lines 112, 142`). No exponential backoff, max retry cap, or circuit breaker. |
| Connection state machine (`idle→fetching→connecting→live→reconnecting→ended→error`) | `PARTIALLY IMPLEMENTED` | Type `ConnectionState` declares all 7 states (`line 24`), but `"ended"` is never passed to `setState()` (only `endedRef.current = true` on unmount) and `onStateChange` emits states without transition guards. |
| Video element `srcObject` binding | `IMPLEMENTED BUT UNVERIFIED` | `peer.ontrack` binds `event.streams[0]` to `videoRef.current.srcObject` (`lines 99-105`), `<video autoPlay playsInline muted>`. |
| Multi-stream support (multiple simultaneous players) | `PARTIALLY IMPLEMENTED` | `VideoWallClient` renders up to `4x4` `KVSWebRTCPlayer` instances (`concurrentStreamLimitForRole` caps 4–16), creating up to 16 parallel browser peer connections. Note: KVS `SINGLE_MASTER` channels limit concurrent viewers by master upstream bandwidth/CPU (not an SFU), and `clientId` derivation (`venue-${kvsChannelName.slice(-12)}`) causes **Signaling ClientId collision** if two tabs/users watch the same fixed camera! |
| LL-HLS fallback | `NOT IMPLEMENTED` | Zero LL-HLS client or fallback transition exists in `KVSWebRTCPlayer.tsx` or `VisionStreamPlayer.tsx`. |
| HLS fallback | `NOT IMPLEMENTED` | `apps/web/lib/video/hls-player.ts` exists only for recorded `VideoDVR` (`ON_DEMAND`, `lowLatencyMode: false`); not wired into `KVSWebRTCPlayer.tsx`. |
| Adaptive bitrate | `NOT IMPLEMENTED` | WebRTC uses browser `RTCPeerConnection` default REMB/TWCC only; no simulcast/SVC layer selection or HLS ABR switching. |
| Stream freshness indicator | `PARTIALLY IMPLEMENTED` | Displays only 4 coarse text strings (`"Live"`, `"Connecting…"`, `"Reconnecting…"`, error) (`lines 164-172`). Missing the 7-state freshness taxonomy (`LIVE / DELAYED LIVE / RECONNECTING / DEGRADED / LAST AVAILABLE FRAME / RECORDED / OFFLINE`). |
| Last-verified-frame display | `NOT IMPLEMENTED` | On disconnect/error, video freezes or blanks; no poster/canvas snapshot of last verified frame with timestamp. |
| PTZ control integration | `PARTIALLY IMPLEMENTED` | Not inside `KVSWebRTCPlayer.tsx` itself; sibling `PTZController` renders alongside `KVSWebRTCPlayer` inside `VideoTileFullscreen.tsx:74-78` when `tile.ptzCapable`. |
| PiP (Picture-in-Picture) | `NOT IMPLEMENTED` | Zero calls to `requestPictureInPicture()` anywhere in `apps/web/`. |

---

### 3.2 Full Video Capability Matrix (Part II Step 4)

#### KVS / WebRTC
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Amazon Kinesis Video Streams ingestion | `IMPLEMENTED BUT UNVERIFIED` | `apps/api/src/services/kvsStorageService.ts`, `apps/media-bridge/bridge-agent.sh`, `apps/web/components/live-video/kvs-webrtc-clients.ts` | `createStorageStreamForSession`, `enableStorageForChannel`, `kvssink`, `JoinStorageSession` | Code complete for Caller Live Video V2 (`rc-lvsv-*`), DVR (`rc-vrec-*`), and RTSP GStreamer bridge; `E2E` doc confirms browser `JoinStorageSession` smoke test still pending. |
| KVS WebRTC signaling channels | `IMPLEMENTED AND TESTED` | `apps/api/src/services/kvsWebRtcService.ts`, `apps/api/src/shared/kvs-channel-service.ts` | `createKinesisSignalingChannel`, `ensureRegistryChannel`, `issueViewerToken` | Tested via Vitest (`liveVideoService.test.ts`); live AWS provisioning conditioned on `EnableLiveVideoResources`. |
| WebRTC producer implementation | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/live-video/live-video-caller-client.tsx`, `kvs-webrtc-clients.ts`, `video-assist-caller-client.tsx`, `apps/media-bridge/bridge-agent.sh` | `startKvsMaster`, `VideoAssistCallerClient.start`, GStreamer `kvssink` | Browser callers act as KVS `MASTER` (or `JoinStorageSession`); RTSP cameras push via `media-bridge`. |
| WebRTC viewer/consumer implementation | `IMPLEMENTED BUT UNVERIFIED` | `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx`, `live-video-panel.tsx`, `video-assist-panel.tsx`, `NestWebRTCPlayer.tsx`, `WyzeWebRTCPlayer.tsx` | `KVSWebRTCPlayer`, `VisionStreamPlayer`, `startKvsViewer` | Dispatcher/vertical viewers only. **No responder viewer consumer exists.** |
| WebRTC Multiviewer | `NOT IMPLEMENTED` | — | — | No KVS WebRTC Multiviewer or SFU; browser opens independent P2P connections per stream. |
| STUN configuration | `IMPLEMENTED AND TESTED` | `apps/api/src/lib/webrtcIceServers.ts`, `kvsWebRtcService.ts`, `kvs-channel-service.ts` | `resolveWebRtcIceServers`, `getEndpointsAndIce` | Uses `stun:stun.kinesisvideo.{region}.amazonaws.com:443` for KVS and Google STUN fallback for P2P. |
| TURN configuration | `IMPLEMENTED AND TESTED` | `apps/api/src/lib/webrtcIceServers.ts`, `infra/nested/stack-app-sam-3.yaml`, `stack-app-sam-5.yaml` | `resolveWebRtcIceServers`, `assertVideoAssistIceReady`, `WebrtcTurnSecretArn` | KVS TURN via `GetIceServerConfig`; legacy P2P TURN via Secrets Manager `WebrtcTurnSecretArn` (fail-closed in prod/staging). |
| Viewer token API endpoint | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-vision/vision-viewer-token.ts`, `apps/api/src/handlers/vertical/`, `apps/api/src/handlers/media/getLiveSession.ts` | `vision-viewer-token.handler`, `LiveVideoService.getLiveSession` | Exists for Vision (`canViewVision`), Vertical cameras, and Dispatch Live Video (`assertLiveVideoOperator`); **missing for Field Responders** and `live-assist` BWC (`LiveCameraFeed.tsx:104` notes Phase 1 endpoint unbuilt). |
| Session authentication | `IMPLEMENTED AND TESTED` | `apps/api/src/lib/auth.ts`, `apps/api/src/services/liveVideoService.ts`, `vision-viewer-token.ts`, `kvsWebRtcService.ts` | `getUserContext`, `sessionPolicyForChannel`, `STS AssumeRole` | Agency Cognito JWT + scoped STS session policy per channel ARN (`AssumeRoleCommand`). |
| Automatic reconnection | `PARTIALLY IMPLEMENTED` | `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx` | `oniceconnectionstatechange`, `signalingClient.on("close")` | Fixed 3s timer on fixed/Vision players; **missing** in `kvs-webrtc-clients.ts` (`LiveVideoPanel`) and `VideoAssist` panels; no backoff or max retries. |
| Stream health monitoring | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-cortex-video/`, `apps/web/components/video/CameraStatusBadge.tsx`, `live-assist/` | `LiveVideoService` heartbeats, `CameraStatusBadge`, `measuredVideoDelayMs` | Live Video uses 2s/10s heartbeat timestamps; fixed cameras track coarse online/offline; no real-time WebRTC `getStats()` packet-loss/RTT/jitter telemetry pipeline. |
| Simultaneous viewer support | `PARTIALLY IMPLEMENTED` | `apps/web/components/video/VideoWallClient.tsx`, `packages/shared/src/video/types.ts` | `concurrentStreamLimitForRole` | VideoWall allows 4–16 simultaneous tiles, **but** KVS `SINGLE_MASTER` channels do not scale to 10–50+ viewers safely (master phone uploads N peer streams) and `KVSWebRTCPlayer` has fixed `clientId` collision across multiple viewers on the same fixed camera. |

#### Playback and Distribution
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Adaptive bitrate switching | `NOT IMPLEMENTED` | — | — | No ABR transcoder/packager (MediaLive/MediaPackage/IVS absent); `hls-player.ts` only used for recorded DVR. |
| LL-HLS output | `NOT IMPLEMENTED` | `apps/web/lib/video/hls-player.ts` | `attachHlsPlayback` | Explicitly sets `lowLatencyMode: false` (`line 13`). No LL-HLS origin exists. |
| HLS fallback | `NOT IMPLEMENTED` | `apps/api/src/services/kvsStorageService.ts`, `apps/web/components/dispatch/live-video-panel.tsx` | `getHlsPlaybackUrl` | `LIVE_REPLAY` HLS exists **only post-session** (after hang-up in `playbackQuery`), never as an automated live WebRTC fallback. |
| Transport fallback chain (WebRTC → LL-HLS → HLS → last frame) | `NOT IMPLEMENTED` | — | — | Players attempt WebRTC only and freeze/error if P2P/TURN fails. |
| Video wall component | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/video/VideoWallClient.tsx`, `VideoWallGrid.tsx`, `VideoTile.tsx` | `VideoWallClient`, `VideoWallGrid` | Supports `1x1`, `2x2`, `3x3`, `4x4`, `custom`, drag-and-drop/slot assignment for SOC operators (`venue`/`campus`/`transit`). |
| Multi-stream viewer | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/video/VideoWallGrid.tsx`, `NestCameraPanel.tsx` | `VideoWallGrid`, `NestCameraPanel` (up to 4) | SOC wall & Nest panel support multiple concurrent WebRTC views; Responder console supports zero. |
| Picture-in-picture | `NOT IMPLEMENTED` | — | — | No `requestPictureInPicture` or floating mini-player in Web, iOS, or Android. |
| Full-screen playback | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/video/VideoTileFullscreen.tsx` | `VideoTileFullscreen` | Modal overlay with `LIVE` / `PLAYBACK` (DVR) tabs and optional `PTZController` sidebar. |
| Camera angle selection | `PARTIALLY IMPLEMENTED` | `apps/web/components/video-assist/video-assist-caller-client.tsx` | `switchCamera` | Video Assist caller can toggle front/rear camera (`replaceTrack`). Live Video V2 caller lacks toggle. Multi-angle vehicle/camera switching is `NOT IMPLEMENTED`. |
| Stream freshness indicator (7-state) | `NOT IMPLEMENTED` | `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx`, `LiveCameraFeed.tsx` | `StreamStatusBadge` | `LiveCameraFeed.tsx` has 6 BWC labels (`active`, `requesting`, `degraded`, `interrupted`, `not_started`, `ended`); standard 7-state freshness (`LIVE`, `DELAYED LIVE`, `RECONNECTING`, `DEGRADED`, `LAST AVAILABLE FRAME`, `RECORDED`, `OFFLINE`) is not implemented anywhere. |

#### Camera Registry
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Camera registry schema (database tables) | `PARTIALLY IMPLEMENTED` | `infra/nested/stack-data-layer.yaml`, `stack-app-sam-6.yaml`, `stack-app-sam-3.yaml`, `packages/shared/src/rapid-vision/types.ts` | `VisionCamerasTable`, `VenueCamerasTable`, `VideoCameras` | Fragmented across at least 3 DynamoDB registries (Rapid Vision cameras, Vertical Venue/Campus/Transit/Milestone cameras, and Nest/Wyze citizen consent tables). No unified cross-source registry. |
| Camera registration API | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-vision/scene-events.ts`, `apps/api/src/handlers/vertical/`, `apps/api/src/handlers/cameras-providers-handler.ts` | `handleSceneIntelRoutes`, `MilestoneConnectPanel` | Exists per-silo (Vision scene config, Vertical admin, Milestone sync, Nest/Wyze OAuth). |
| Geographic camera indexing | `PARTIALLY IMPLEMENTED` | `apps/api/src/rapid-vision/store.ts`, `apps/api/src/integrations/cameras/nest-camera-service.ts`, `wyze-camera-service.ts` | `listCamerasForAgency`, `listCitizenNestNearIncident` | Evaluates Haversine (`calculateDistanceMeters`) in-memory after listing all agency/citizen cameras — **no DynamoDB Geohash/H3 or PostGIS spatial index**. |
| Camera proximity search | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-vision/http.ts`, `nest-camera-service.ts`, `wyze-camera-service.ts` | `POST /api/incidents/{id}/vision/cameras/search`, `available-cameras` | Searches `visionStore` (currently only demo/scene-intel cameras) OR Nest/Wyze separately; does NOT return Venue/Campus/Transit/Milestone fixed cameras or active Caller Video sessions in one query. |
| Camera field-of-view metadata | `PARTIALLY IMPLEMENTED` | `packages/shared/src/rapid-vision/types.ts` (`coverageAreaM`), `Nest`/`Venue` schemas | `coverageAreaM` | Stores circular radius `coverageAreaM` only; **no azimuth/bearing, FOV cone angle, elevation, or interior/exterior occlusion metadata**. |
| Camera availability status | `PARTIALLY IMPLEMENTED` | `packages/shared/src/rapid-vision/types.ts`, `NestCameraPanel.tsx` | `connectionStatus` (`online`/`offline`) | Static/cached flag updated by manual refresh or Milestone sync; no live RTSP/KVS stream heartbeat probe. |
| Camera health monitoring | `PARTIALLY IMPLEMENTED` | `apps/api/src/rapid-vision/providers/CallerVideoProvider.ts`, `apps/api/src/integrations/milestone/milestone-service.ts` | `getHealth`, `MilestoneStatus` | Exists for Milestone bridge ping and stubbed `getHealth`; **no background KVS/camera stream health monitor**. |
| Camera ownership records | `PARTIALLY IMPLEMENTED` | `VisionCamera.ownerId`, `NestCameraPanel`, `VenueCamera` | `agencyId`, `ownerId`, `consentPolicy` | Tracks `agencyId` + citizen `ownerId` per vertical; lacks unified owner/jurisdiction/MOA entitlement model across municipal, transit, campus, and private partners. |
| Incident-linked camera discovery | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-vision/http.ts:173-227` | `POST /api/incidents/{id}/vision/cameras/search` | **Manual dispatcher click only.** On-demand search runs against `VisionCamerasTable` (seeding `demo-*` if empty); **not** triggered by CAD incident creation and misses non-Vision registries. |

#### Recording and Evidence
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Incident-scoped recording authorization | `PARTIALLY IMPLEMENTED` | `apps/api/src/services/liveVideoService.ts`, `apps/api/src/handlers/rapid-cortex-video/dvr.ts` | `requestLiveVideo` (`storageMode: "kvs-ingestion"`), `PUT /recording` | Controlled by dispatcher/operator; Vehicle Connect `CameraAuthorizationInput` enforces 12-layer check in shared lib only (`STAGE=staging`, flags off). |
| S3 evidence storage | `PARTIALLY IMPLEMENTED` | `infra/nested/stack-app-sam-features.yaml`, `apps/api/src/feature-suite/command-call-enhancement.ts`, `kvsStorageService.ts`, `videoDvrService.ts` | `EvidenceBucket` (`rapid-cortex-evidence-*`), `ASSETS_BUCKET` | **Split pipeline:** `createEvidenceRecord` uses `EvidenceBucket` (Object Lock Governance 1825d), whereas `LiveVideoService`, `VideoDVR`, and `MediaService` write raw bytes into shared `ASSETS_BUCKET` (`SSE: AES256`, no Object Lock). Note: `MediaService` links `s3Bucket: ASSETS_BUCKET` into `EvidenceRecord` metadata, leaving actual bytes outside `EvidenceBucket`. |
| Object versioning | `PARTIALLY IMPLEMENTED` | `infra/nested/stack-app-sam-features.yaml`, `stack-app-sam-vehicle-connect.yaml` | `EvidenceBucket.VersioningConfiguration` | Enabled on `EvidenceBucket` and undeployed VC buckets; **not enabled/verified on `ASSETS_BUCKET` live video/clip exports**. |
| Object Lock | `PARTIALLY IMPLEMENTED` | `infra/nested/stack-app-sam-features.yaml:485`, `stack-app-sam-vehicle-connect.yaml:325` | `EvidenceBucket` (`GOVERNANCE`, `Days: 1825`) | Enabled on `EvidenceBucket` (and `CloudTrailLogsBucket` `COMPLIANCE`); **absent** from `ASSETS_BUCKET` and `VisionArtifactsBucket`; VC `EnableEvidenceObjectLockGovernance` defaults `"false"`. |
| Legal holds | `PARTIALLY IMPLEMENTED` | `apps/api/src/feature-suite/command-call-enhancement.ts:766-827`, `apps/api/src/vehicle-connect/platform/retention/purgeService.ts` | `placeEvidenceHold` | `placeEvidenceHold` sets DynamoDB `status: "under_hold"` and `purgeAt: "9999-12-31T23:59:59Z"`, **but does NOT call S3 `PutObjectLegalHoldCommand`**! VC `purgeService.ts` verifies S3 legal hold via ports (in-memory only). |
| Chain of custody records | `PARTIALLY IMPLEMENTED` | `apps/api/src/feature-suite/command-call-enhancement.ts` | `EvidenceRecord.chain` (`ChainOfCustodyEntry[]`) | Logged in DynamoDB on `create`, `hold_placed`, `downloaded` for `EvidenceTable`; **missing** for `LiveVideoService` MP4 exports (`kvsStorageService`) and `VideoDVR` clips unless manually promoted. |
| Evidence integrity hashing | `PARTIALLY IMPLEMENTED` | `command-call-enhancement.ts:664`, `vehicle-connect/platform/media/postScanValidator.ts` | `sha256Hash` | `createEvidenceRecord` defaults `sha256Hash` to `""` when caller media uploads occur (`integrations.ts:150`). `postScanValidator.ts` computes streaming SHA-256 during VC ingest validation (not wired to S3). `NexCort iQ CAD` `rms.ts` hashes client input only and stubs S3 (`S3_UPLOAD_NOT_SIGNED`). |
| Authoritative timestamps | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts`, `command-call-enhancement.ts`, `kvsStorageService.ts` | `nowIso()`, `SERVER_TIMESTAMP` | Lambda `nowIso()` and KVS `SERVER_TIMESTAMP` used; no RFC 3161 trusted timestamping authority or signed provenance manifest. |
| Malware scanning for uploads | `DESIGNED BUT NOT IMPLEMENTED` / `PARTIALLY IMPLEMENTED` | `infra/nested/stack-app-sam-vehicle-connect.yaml:369-415`, `apps/api/src/vehicle-connect/platform/media/postScanValidator.ts` | `IngestMalwareProtectionPlan` (GuardDuty S3), `postScanValidator` | **Zero malware scanning** on existing `MediaService` (`ASSETS_BUCKET`) or `EvidenceBucket` uploads. GuardDuty S3 Malware Protection exists **only** in the undeployed `stack-app-sam-vehicle-connect.yaml` (`Rule State: DISABLED`). |
| Evidence access auditing | `IMPLEMENTED AND TESTED` | `AuditRepository`, `command-call-enhancement.ts`, `liveVideoService.ts`, `dvr.ts` | `EVIDENCE_ACCESSED`, `LIVE_VIDEO_PLAYBACK_ACCESSED`, `VIDEO_CLIP_DOWNLOADED` | Writes structured `AuditRepository` events on access/export/download. |
| Configurable retention | `PARTIALLY IMPLEMENTED` | `apps/api/src/lib/retentionPolicy.ts`, `command-call-enhancement.ts`, `dvr.ts`, `purgeService.ts` | `buildRetentionFields`, `purgeAt`, `retentionDays` | Per-agency `retentionPolicy` applied to `IncidentMediaRecord` and `EvidenceRecord` (`retentionDays`); KVS DVR stream retention configurable (hours); `purgeService.ts` has unit tests with in-memory ports only. |
| Retention purge service | `PARTIALLY IMPLEMENTED` | `apps/api/src/vehicle-connect/platform/retention/purgeService.ts`, `stack-app-sam-vehicle-connect.yaml:847` | `RetentionPurgeFunction`, `runRetentionPurge` | VC purge service has dry-run & Object Lock/legal-hold checks tested in Vitest (`purgeService.test.ts`), **but `ScheduleV2` is `DISABLED`**, stack is undeployed, and core `EvidenceTable` relies on DynamoDB metadata without an active S3 version purge worker. |

#### Authorization and Consent
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Stream authorization per responder assignment | `NOT IMPLEMENTED` | — | — | `ResponderAuthzService` (`apps/api/src/field/responder/authz.ts`) validates responder assignments for CAD incidents/transcripts/messages, **but zero video endpoints use it**, and `canRequestVisionAccess` / `canViewVision` (`packages/shared/src/rapid-vision/authz.ts`) **do NOT include `field_responder`** or check unit assignment. |
| Consent verification before access | `IMPLEMENTED AND TESTED` | `liveVideoService.ts:455`, `videoAssistService.ts:102`, `rapid-vision/consent.ts`, `nest-camera-service.ts`, `teslaOperationExecutor.ts` | `assertConsented`, `callerConsented`, `consent.ts` | Enforced server-side before signaling/activation for Caller Live Video, Video Assist, Vision `ask_every_time`, Nest citizen, and VC Tesla executor. |
| Consent revocation | `PARTIALLY IMPLEMENTED` | `apps/api/src/handlers/rapid-vision/http.ts:420-450`, `liveVideoService.ts:508`, `notifier.ts:159` | `POST /sessions/{id}/revoke`, `markEnded`, `STOP` keyword | Revokes DB session state; **however**, already-issued KVS STS viewer tokens remain valid up to 60 min (`DurationSeconds: 3600` in `kvsWebRtcService.ts:204`) and active WebRTC peer connections are NOT forcibly disconnected via signaling channel delete/WebSocket kill on Vision revoke! |
| Session expiration | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts`, `videoAssistService.ts`, `ai-writer.ts`, `transcript-worker/lambda_function.py` | `assertSessionOpen`, `assertLive`, `markSessionExpired` | Checked on API calls/polls and 60s worker poll; active WebRTC viewer connections do not auto-terminate mid-stream at exact `expiresAt` unless signaling channel is deleted (`LiveVideoService`). |
| Responder assignment verification | `NOT IMPLEMENTED` | `apps/api/src/field/responder/authz.ts` (CAD only); `vision-viewer-token.ts` (missing) | `assertCanAccessIncident` | Implemented for CAD/transcripts/messages and UI-only `"Listen In"` check (`ResponderIncidentDashboard.tsx:78`); **absent** from all video token issuers (`vision-viewer-token`, `LiveVideoService`, `kvs-channel-service`). |
| Agency jurisdiction enforcement | `IMPLEMENTED AND TESTED` | `packages/security/`, `TenantAccessGuard`, `vision-viewer-token.ts`, `liveVideoService.ts` | `TenantAccessGuard.assertIncidentAccess`, `user.agencyId` | Enforced across every API handler; `rcsuperadmin` exemption controlled centrally. |
| Secure token distribution (no reusable bearer tokens in URLs) | `PARTIALLY IMPLEMENTED` | `apps/api/src/field/responder/pushDeliveryService.ts`, `liveVideoService.ts`, `videoAssistService.ts` | `pushDeliveryService` (safe); `callerUrl` (URL token for callers) | **Responders:** Push payload omits PII/tokens (`NOT IMPLEMENTED` for video). **Callers:** 1-time opaque random tokens are placed in SMS URLs (`/media/live/{token}`, `/video-assist/{token}`) and SHA-256 hashed in DDB; `/media/live/{token}` can be re-joined until `expiresAt` or `ended` (`VIDEO_ASSIST` can be re-opened until consent/end). |
| Audit logging for stream access | `IMPLEMENTED AND TESTED` | `AuditRepository`, `liveVideoService.ts`, `videoAssistService.ts`, `dvr.ts`, `rapid-vision/http.ts` | `LIVE_VIDEO_DISPATCHER_JOINED`, `VISION_SESSION_STARTED`, etc. | Note gap: `vision-viewer-token.ts` issues STS WebRTC tokens **without** writing an `AuditRepository` event per viewer token issuance! |

#### Notifications and Distribution
| Capability | Status | File(s) | Function / Component | Notes |
|---|---|---|---|---|
| Mobile push notification to responder when feed is available | `NOT IMPLEMENTED` | `apps/api/src/field/responder/pushDeliveryService.ts` | `pushDeliveryService` | Push infrastructure (APNs/FCM via SNS + `ResponderOpsTable` device tokens) exists **only** for assignment offers/updates/session revocation (`responder.assignment.offered`, etc.); zero video availability triggers. |
| WebSocket incident update with stream token | `NOT IMPLEMENTED` | `apps/api/src/handlers/responderAudioAuthorizeHttp.ts`, `lib/websocket/` | `audio_authorized` (audio only) | WS emits `audio_authorized` (with raw `streamArn` for audio) and `rapid-vision.transcript.segment` / `observation.*`; zero video stream availability or responder viewer token WS events. |
| Dispatcher-initiated stream sharing | `NOT IMPLEMENTED` | `apps/web/components/dispatch/live-video-panel.tsx`, `RapidVisionPanel.tsx` | — | Only `add-to-incident` for text `VisionObservation` exists (`rapid-vision/http.ts:525`); zero UI/API for dispatcher to share live video feeds with assigned responders. |
| Responder stream access revocation | `NOT IMPLEMENTED` | — | — | No `incidentId + responderId + sessionId` video grant table, revocation API, or WebSocket disconnect enforcement. |
| Dispatcher monitoring of active viewers | `NOT IMPLEMENTED` | — | — | No viewer heartbeats, viewer presence table, or `"Active Viewers"` UI panel for responders/partners watching a feed. |

---

### 3.3 Caller Smartphone Video Assessment (Part III Step 5)

**Architectural Note:** Caller video and media uploads live in **three separate services** in `apps/api/src/services/` (`liveVideoService.ts`, `videoAssistService.ts`, `mediaService.ts`) plus `apps/api/src/pre-arrival/preArrivalService.ts` — **not** at `services/messaging/pre-arrival-sms.ts` or `services/ai/rekognition.ts`.

| Capability | Status | File(s) | Notes |
|---|---|---|---|
| Dispatcher-initiated video request flow | `IMPLEMENTED AND TESTED` | `apps/api/src/services/liveVideoService.ts`, `apps/web/components/dispatch/live-video-panel.tsx`, `videoAssistService.ts` | Both `LiveVideoService` (KVS V2) and `VideoAssistService` (legacy P2P) support `POST /api/incidents/{id}/live-video/request` and `/video-assist/sessions`. |
| Secure SMS link generation (Pre-Arrival iQ hook) | `PARTIALLY IMPLEMENTED` | `apps/api/src/services/liveVideoService.ts:183`, `videoAssistService.ts:135`, `apps/api/src/pre-arrival/preArrivalService.ts` | `LiveVideoService`, `VideoAssistService`, and `MediaService` each generate their own SMS link independently (`/media/live/{token}`, `/video-assist/{token}`, `/media/upload/{token}`). **`PreArrivalService` (`/pa/{token}`) does NOT generate live-video WebRTC links** — its SMS only opens `/pa/{token}` (guidance, location share, and optional recorded photo/video S3 upload via `PreArrivalCallerChannel`). |
| Browser-based WebRTC camera access (no app required) | `IMPLEMENTED BUT UNVERIFIED` | `live-video-caller-client.tsx`, `video-assist-caller-client.tsx` | Both use browser `navigator.mediaDevices.getUserMedia(...)` on public pages `/media/live/[token]` and `/video-assist/[token]`. |
| Front/rear camera selection | `PARTIALLY IMPLEMENTED` | `live-video-caller-client.tsx:125`, `video-assist-caller-client.tsx:236` | Both default to `{ facingMode: "environment" }`. |
| Camera switching | `PARTIALLY IMPLEMENTED` | `video-assist-caller-client.tsx:277-302` (Yes); `live-video-caller-client.tsx` (No) | `VideoAssistCallerClient` implements `switchCamera()` via `RTCRtpSender.replaceTrack()`. **`LiveVideoCallerClient` (KVS V2) does NOT have camera switching.** |
| Flashlight control | `NOT IMPLEMENTED` | — | Zero `applyConstraints({ advanced: [{ torch: true }] })` or torch UI in either caller client. |
| Location sharing | `PARTIALLY IMPLEMENTED` | `apps/web/components/pre-arrival/pre-arrival-caller-channel.tsx` | Supported in **Pre-Arrival iQ** (`/pa/{token}`), **not** inside `LiveVideoCallerClient` or `VideoAssistCallerClient`. |
| Recorded video upload | `IMPLEMENTED BUT UNVERIFIED` | `apps/api/src/services/mediaService.ts`, `apps/api/src/handlers/media/publicIncidentMediaHttp.ts`, `PreArrivalService` | Public `/media/upload/[token]` and `/pa/[token]` issue presigned S3 PUT URLs (`ASSETS_BUCKET`) for `video/*`, `image/*`, `audio/*`, `application/pdf`. |
| Photo upload | `PARTIALLY IMPLEMENTED` | `mediaService.ts` (Yes); `video-assist-caller-client.tsx:304` (Broken/Local) | `MediaService` uploads photos to S3; `VideoAssistCallerClient`'s `"Take a photo instead"` button **downloads the photo to the caller's phone** (`a.download`) instead of uploading to dispatch! |
| Audio permission handling | `PARTIALLY IMPLEMENTED` | `video-assist-caller-client.tsx:381` (Granular); `live-video-caller-client.tsx:126` (Mandatory) | `VideoAssist` separates `consentAudio` and verifies SDP `m=audio` server-side (`sdpOffersAudio`). **`LiveVideoCallerClient` hardcodes `audio: true`** without separate mic opt-out. |
| Stream termination | `IMPLEMENTED AND TESTED` | `liveVideoService.ts`, `videoAssistService.ts` | Caller (`End Session`), Dispatcher (`End session`), and server TTL expiration terminate signaling channels and mark session `ended`. |
| Simultaneous dispatcher + responder viewing | `NOT IMPLEMENTED` | `liveVideoService.ts:65-73` | `assertLiveVideoOperator` rejects non-dispatch roles; `LiveVideoService` creates only 1 `kinesisViewerClientId` per session; `VideoAssist` is 1:1 P2P. |
| Live stream transfer to assigned responders | `NOT IMPLEMENTED` | `docs/product-architecture/LIVE_VIDEO_V2.md` | Explicitly listed under *"Future extensions"* in `LIVE_VIDEO_V2.md` ("Responder fan-out / multi-party rooms"). |
| Automatic incident association | `IMPLEMENTED AND TESTED` | `liveVideoService.ts`, `mediaService.ts` | Sessions/uploads are anchored to `incidentId` at request time. |
| CAD incident linkage | `PARTIALLY IMPLEMENTED` | `apps/api/src/pre-arrival/cad-session-open.ts` | CAD `incident.created` auto-opens Pre-Arrival iQ sessions (which allow recorded media upload), **but does not auto-open or link live video**. |

**Check on `rekognition.ts` / Caller Video AI Wiring:**
- `apps/api/src/rapid-vision/scene-intel/detect-labels.ts` (actual Rekognition file; `services/ai/rekognition.ts` does not exist) receives frames **only** from `sampler.ts` (`visionStore.listCamerasForAgency` fixed/demo cameras). `ai-writer.ts` queries `visionStore.listActiveAiSessions()`.
- Although `apps/api/src/rapid-vision/providers/CallerVideoProvider.ts` was built to wrap `LiveVideoRepository` (`rc-live-*` / `rc-lvsv-*`) as a `VisionProvider`, **`handlers/rapid-vision/http.ts` never calls `getVisionProvider("caller_video")`** (`ProviderRegistry.ts`), and `VisionHttpFunction` never creates `VisionSession` rows from `LiveVideoSession`s! Consequently, **neither Rekognition Scene Intel nor Claude AI Writer analyzes caller video streams today** (`PARTIALLY IMPLEMENTED`).

---

## 4. AWS Media Infrastructure Inventory (Part II Step 3)

**Account Audit Note:** All deployed templates in `Rapid Cortex` target AWS Account **`158961537080`** (`nexcortiq-prod`, `us-east-1`, stack `rapid-cortex-dev`). `NexCort iQ CAD` templates target AWS Account **`621957412915`** (`nexcortiq-cad`, `us-east-1`). No media templates exist for `991260941851`.

| AWS Service | CloudFormation Resource | Status | Stack File | Notes |
|---|---|---|---|---|
| **Amazon Kinesis Video Streams (Data Streams)** | Dynamic API-created (`rc-lvsv-*`, `rc-vrec-*`); `stack-app-sam-5.yaml` & `stack-app-sam-6.yaml` IAM permissions + `rc-bootstrap-storage` fixture | `IMPLEMENTED BUT UNVERIFIED` | `infra/nested/stack-app-sam-5.yaml`, `stack-app-sam-6.yaml`, `stack-app-sam-3.yaml`, `stack-app-sam-call-assist.yaml` | `EnableLiveVideoResources` defaults `"false"` in `infra/template.yaml:389` (verified `"true"` in live `rapid-cortex-dev` per `scripts/verify-kvs-prod-ready.sh`). `stack-app-sam-6.yaml` has read/HLS IAM on `VisionKvsRead`; `stack-app-sam-call-assist.yaml` reads Nova Sonic KVS audio streams. |
| **KVS WebRTC Signaling Channels** | Dynamic API-created (`rc-live-*`, `rc-vision-demo-*`, `la-coaching-*`); IAM Roles: `KvsWebRtcBrowserTokenRole`, `VisionKvsBrowserTokenRole`, `TransitKvsBrowserTokenRole`, `CoachingKvsBrowserTokenRole` | `IMPLEMENTED BUT UNVERIFIED` | `infra/nested/stack-app-sam-5.yaml`, `stack-app-sam-6.yaml`, `stack-app-sam-transit.yaml`, `stack-app-sam-live-assist.yaml` | `VisionKvsBrowserTokenRole` grants **`ConnectAsViewer` only** (cannot call `JoinStorageSessionAsViewer`). `KvsWebRtcBrowserTokenRole` grants full master/viewer/storage actions (conditioned by `EnableLiveVideoResources`). |
| **KVS WebRTC Multiviewer** | None | `NOT IMPLEMENTED` | — | Zero CFN/SAM resources or SDK configuration. |
| **Amazon IVS Real-Time Streaming** | None | `NOT IMPLEMENTED` | — | Zero references in `infra/`, `apps/api/`, or `apps/web/`. |
| **Amazon IVS Low-Latency Streaming** | None | `NOT IMPLEMENTED` | — | Zero references anywhere in repo. |
| **AWS Elemental MediaLive** | None | `NOT IMPLEMENTED` | — | Zero references anywhere in repo. |
| **AWS Elemental MediaConnect** | None | `NOT IMPLEMENTED` | — | Zero references anywhere in repo. |
| **AWS Elemental MediaPackage v2** | None | `NOT IMPLEMENTED` | — | Zero references anywhere in repo. |
| **Amazon CloudFront (video CDN)** | None (`web-ssr`, `web-hosting`, `api-edge` only) | `NOT IMPLEMENTED` | `infra/web-ssr-infra-template.yaml`, `api-edge-cloudfront.yaml` | Existing CloudFront distributions serve SSR/static/API edge only; zero HLS/LL-HLS/VOD video CDN distributions or signed URL/cookie key groups. |
| **S3 (evidence/recording storage)** | `EvidenceBucket` (deployed stack-features); `AssetsBucket` (stack-data-layer); `VisionArtifactsBucket` (`stack-app-sam-6.yaml`); VC `IngestBucket`/`QuarantineBucket`/`EvidenceBucket`/`DerivedBucket` (undeployed); CAD `EvidenceBucket` (`621957412915`, stub) | `PARTIALLY IMPLEMENTED` | `infra/nested/stack-app-sam-features.yaml`, `stack-data-layer.yaml`, `stack-app-sam-6.yaml`, `stack-app-sam-vehicle-connect.yaml` | `EvidenceBucket` (`stack-app-sam-features.yaml`) has Versioning + Governance Object Lock (1825d). `AssetsBucket` (live video exports, DVR clips, caller uploads) lacks Object Lock. `VisionArtifactsBucket` stores JPEG frames (1d unverified / 90d verified). `stack-app-sam-vehicle-connect.yaml` is NOT in `infra/template.yaml` and NOT deployed. |
| **TURN relay (MediaConnect or third-party)** | `WebrtcTurnSecretArn` parameter + Secrets Manager read IAM + KVS managed TURN (`GetIceServerConfig`) | `IMPLEMENTED BUT UNVERIFIED` | `infra/template.yaml:390`, `stack-app-sam-3.yaml`, `stack-app-sam-5.yaml` | KVS TURN is AWS-managed per session; legacy `VideoAssist` relies on third-party TURN credentials stored in `WebrtcTurnSecretArn`. No MediaConnect TURN relay. |

---

## 5. Repository File Index (Part I Step 1)

### 5.1 Rapid Cortex Core Platform (`/Volumes/Mac Mini/Coding Projects/Rapid Cortex`)

**Web Video Players, Dispatch, Wall & Responder UI (`apps/web/`):**
- `apps/web/components/venue/KVSWebRTCPlayer.tsx`
- `apps/web/components/rapid-vision/VisionStreamPlayer.tsx`, `RapidVisionPanel.tsx`, `VisionCameraList.tsx`, `LiveStreamWithTranscript.tsx`, `VisionTranscriptPanel.tsx`, `SceneIntelAlerts.tsx`, `SceneIntelFeed.tsx`, `SceneIntelIncidentView.tsx`, `SceneIntelStats.tsx`
- `apps/web/components/video/VideoWallClient.tsx`, `VideoWallGrid.tsx`, `VideoTile.tsx`, `VideoTileFullscreen.tsx`, `VideoDVR.tsx`, `PTZController.tsx`, `CameraStatusBadge.tsx`
- `apps/web/lib/video/hls-player.ts`
- `apps/web/components/live-video/kvs-webrtc-clients.ts`, `live-video-caller-client.tsx`
- `apps/web/components/dispatch/live-video-panel.tsx`, `incident-media-panel.tsx`, `incident-media-upload-client.tsx`
- `apps/web/components/video-assist/video-assist-caller-client.tsx`, `apps/web/components/dispatch/video-assist-panel.tsx`
- `apps/web/components/pre-arrival/pre-arrival-caller-client.tsx`, `pre-arrival-caller-channel.tsx`
- `apps/web/components/cameras/NestCameraPanel.tsx`, `NestWebRTCPlayer.tsx`, `WyzeCameraPanel.tsx`, `WyzeWebRTCPlayer.tsx`, `MilestoneConnectPanel.tsx`
- `apps/web/components/live-assist/LiveAssistCommandCenter.tsx`, `LiveCameraFeed.tsx`, `OfficerRoster.tsx`, `OfficerAssistPanel.tsx`, `IncidentIntelPanel.tsx`, `LiveAssistAdmin.tsx`
- `apps/web/components/responder/responder-incident-dashboard.tsx`
- `apps/web/hooks/useContentProtection.ts`
- `apps/web/lib/runtime-flags.ts`, `apps/web/app/manifest.ts`, `apps/web/public/manifest.json`, `apps/web/public/manifest.webmanifest`

**Mobile Field Apps (`apps/ios-mobile/`, `apps/android-mobile/`):**
- `apps/ios-mobile/NexCortIQField/.../ResponderIncidentDetailView.swift` *(CAD/incident/Pre-Arrival/transcript/messages; zero video)*
- `apps/android-mobile/app/assignment/[id].tsx` *(CAD/incident/Pre-Arrival/transcript/messages; zero video)*

**On-Premises Bridges (`apps/media-bridge/`, `apps/milestone-bridge/`, `apps/video-gateway/`):**
- `apps/media-bridge/bridge-agent.sh`, `apps/media-bridge/Dockerfile`
- `apps/milestone-bridge/Program.cs`
- `apps/video-gateway/ptz-relay-server.ts`, `onvif-ptz-client.ts`, `gateway-auth.ts`

**Backend API Services & Handlers (`apps/api/src/`):**
- **Live Video V2:** `services/liveVideoService.ts`, `services/kvsWebRtcService.ts`, `services/kvsStorageService.ts`, `repositories/liveVideoRepository.ts`, `handlers/media/{liveVideoIncidentHttp,liveVideoPublicHttp,requestLiveVideo,getLiveSession,joinIncidentLiveVideo,joinLiveSession,liveHeartbeat,endLiveSession,getRecordedPlayback,liveVideoErrors}.ts`, `lib/webrtcIceServers.ts`
- **Video Assist & Caller Media:** `services/videoAssistService.ts`, `services/mediaService.ts`, `handlers/media/{publicIncidentMediaHttp,getUploadUrl,confirmUpload}.ts`, `pre-arrival/{preArrivalService,cad-session-open}.ts`
- **Rapid Vision & Scene Intel:** `handlers/rapid-vision/{http,consent,vision-viewer-token,transcript-session,scene-events}.ts`, `rapid-vision/{ai-writer,claude-vision,kvs-frame,kvs-media-ref,store}.ts`, `rapid-vision/providers/{CameraProvider,CallerVideoProvider,DemoVisionProvider,ProviderRegistry}.ts`, `rapid-vision/scene-intel/{sampler,detect-labels,classify-worker,describe-worker,scene-claude-roles,scene-incident,scene-incident-routes,pattern-weekly}.ts`, `rapid-vision/transcript-worker/{lambda_function.py,requirements.txt,Makefile}`
- **DVR / PTZ / Vertical Cameras:** `handlers/rapid-cortex-video/{http,dvr,ptz,camera-lookup}.ts`, `services/{videoDvrService,videoGatewayRelay,videoPtzRateLimit}.ts`, `shared/kvs-channel-service.ts`, `integrations/milestone/{milestone-service,milestone-bridge-client}.ts`, `handlers/{cameras-providers-handler,cameras-providers-wyze}.ts`, `integrations/cameras/{nest-camera-service,wyze-camera-service}.ts`
- **Live Assist (BWC):** `live-assist/{http,service,store}.ts`, `live-assist/providers/BodyCameraProviderRegistry.ts`
- **Field Responder & Evidence:** `handlers/field/responderRouter.ts`, `handlers/responderAudioAuthorizeHttp.ts`, `field/responder/{authz,assignmentService,projection,pushDeliveryService,unitAvailabilityService,incidentDirectory}.ts`, `feature-suite/{command-call-enhancement,integrations,tables,http-dispatch}.ts`, `services/cadWebhookProcessService.ts`
- **Vehicle Connect (`apps/api/src/vehicle-connect/`):** `index.ts`, `handlers/vehicleConnectTeslaHttp.ts`, `crypto/{tokenEnvelope,ecKeyPair}.ts`, `tesla/{teslaOperationExecutor,teslaOAuthService,teslaPartnerService,teslaManufacturerAdapter,teslaRateLimiter,teslaStores,teslaSecrets}.ts`, `platform/{ports,entrypoints/index,audit/platformAuditWriter,approvals/manufacturerApprovalService,approvals/flagChangeAudit,handlers/agencyHttp,handlers/participantHttp,handlers/participantAuth,handlers/http,manufacturers/adapter,manufacturers/mockTeslaAdapter,media/postScanValidator,notifications/notifier,retention/purgeService,testing/inMemory}.ts`

**Shared Packages (`packages/shared/src/`):**
- `packages/shared/src/rapid-vision/{types,authz,scene-intel,scene-training}.ts`
- `packages/shared/src/video/types.ts`, `packages/shared/src/live-video/`, `packages/shared/src/live-assist/`, `packages/shared/src/field/`
- `packages/shared/src/vehicle-connect/` *(flags, kill switches, Tesla allowlist, 12-layer camera authz, capability registry, platform schemas, simulation geo-matching)*
- `packages/shared/src/config/` *(feature flags & runtime defaults)*

**Infrastructure & Scripts (`infra/`, `scripts/`, `docs/`):**
- `infra/template.yaml`, `infra/nested/{stack-data-layer,stack-app-sam,stack-app-sam-2,stack-app-sam-3,stack-app-sam-5,stack-app-sam-6,stack-app-sam-features,stack-app-sam-live-assist,stack-app-sam-call-assist,stack-app-sam-transit,stack-app-sam-vehicle-connect}.yaml`, `infra/vehicle-connect-domain.yaml`
- `scripts/{setup-kvs-webrtc.sh,check-kvs-webrtc.sh,verify-kvs-prod-ready.sh,aws-kvs-live-video-bootstrap.sh}`
- `docs/product-architecture/{LIVE_VIDEO_KVS,LIVE_VIDEO_V2}.md`, `docs/operations-runbooks/VIDEO_GATEWAYS_E2E.md`
- `docs/vehicle-connect/{PHASE-0-ARCHITECTURE,FEATURE-FLAGS,MANUFACTURER-APPROVALS,SECURITY-CONTROLS,TESLA-FLEET-API-REGISTRATION,DOMAIN-STATUS,DOMAIN-BOOTSTRAP}.md`, `docs/vehicle-connect/adr/ADR-VC-001`..`008`

### 5.2 Adjacent Repos Checked
- **`/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD` (READ ONLY):** `infrastructure/stacks/{template,stack-isl,stack-api,stack-appsync,stack-data-layer}.yaml`, `apps/voice-engine/src/media/WebrtcGateway.ts`, `packages/@nexcortiq/cad-server/src/{router,rms,effects}.ts`, `apps/cad-web/src/components/{field-console,mobile-console,dispatch-console}.tsx`, `infrastructure/step-functions/evidence-transfer.asl.json` *(Zero live video capability)*.
- **`/Volumes/Mac Mini/Coding Projects/rapid-cortex-vc-phase1` (Worktree):** Adds `docs/vehicle-connect/INTEGRATION-RECONCILIATION.md`, `PHASE-0-ARCHITECTURE.md` v3, `TeslaContractAdapter.ts`, `platform/compat.ts`, `apps/web/app/.well-known/appspecific/com.tesla.3p.public-key.pem/route.ts` *(staged reconciliation of VC Phase 1 + Tesla)*.

---

## 6. Vehicle Connect Acquisition Matrix (Part IV Step 8 & Step 9)

### 6.1 Complete 9-Method Acquisition Matrix (Step 8)

| Acquisition Method | Provider | Live Video Type | Recorded Video | Vehicle GPS | Requires Hardware | Requires Native App | Requires Manufacturer API | Public API Available | Emergency Use Auth | NexCort Current Status | Required Development | Blockers |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **A. Direct OEM Live Camera APIs** | Tesla | Not available *(target: Native live camera stream)* | `Not implemented` | Pending OEM approval | No | No | Yes | Partial (Fleet API; **no public live camera streaming API**) | Pending written approval | `EXTERNAL APPROVAL REQUIRED` / `BLOCKED` | OAuth secrets activation, partner key hosting, telemetry/location wiring (live camera impossible until OEM exposes API) | Tesla dev apps unsuccessful; zero active OAuth creds; `live_camera_access` endpoint is `null`; all Tesla flags pinned `false` |
| **A. Direct OEM Live Camera APIs** | Rivian, Lucid, GM/OnStar, Ford, BMW, MB, Toyota, Lexus, Hyundai, Kia, Polestar, VW, Chevy, GMC, Cadillac, Buick | Not available | `Not implemented` | `Not implemented` | No | No | Yes | Varies (mostly OEM partner only; no open live camera stream) | Unverified / Pending written approval | `NOT IMPLEMENTED` | Full OEM adapter, OAuth, capability registry, legal addenda | Zero adapters or OEM agreements; most consumer OEMs restrict camera feeds to native owner apps |
| **B. Connected Consumer Dashcams** | BlackVue / FLEETA, Nexar, Nextbase, Garmin, Thinkware | Not available *(target: Live telematics stream / cloud relay)* | `Not implemented` | `Not implemented` | Existing dashcam only (no NexCort hardware) | No (Cloud API) | Yes (Dashcam cloud API) | Partner / Commercial API | Unverified | `NOT IMPLEMENTED` | Dashcam provider adapters implementing `ManufacturerAdapter` / `CameraProvider`, cloud RTSP/HLS bridge, temporary consent session tokens | Vendor partner agreements, API credentials, zero code |
| **C. Multi-OEM Video Telematics** | **flespi**, **Lytx Surfsight** (priority); Streamax, Howen, Jimi IoT, Queclink, Meitrack, Stonkam, MettaX, LocoNav | Not available *(target: Live telematics stream via RTSP/HLS/WebRTC)* | `Not implemented` | `Not implemented` | Existing telematics device | No | Yes (Platform API) | Yes (flespi / Surfsight publish developer APIs) | Unverified | `NOT IMPLEMENTED` | Shared telematics adapter (`flespi` channel/stream proxy or `Surfsight` WebRTC/HLS), multi-channel camera selector, SRT/RTSP-to-KVS bridge | Commercial API licensing, downstream emergency redistribution clearance, per-fleet owner consent |
| **D. Commercial & Municipal Fleet** | Samsara, Motive, Lytx, Geotab, Axon Fleet, Motorola Fleet, Municipal/Transit/School/Airport | Not available *(target: Live telematics stream)* | `Not implemented` | `Not implemented` | Existing fleet camera | No | Yes | Partner / Enterprise API | Unverified / Restricted | `NOT IMPLEMENTED` | Fleet-level org enrollment, fleet admin authorization RBAC, exterior-only channel enforcement, incident-bound webhook/stream pull | Vendor API partnerships, municipal/union driver privacy policies, exterior-only enforcement per camera channel |
| **E. Owner Screen Broadcast** | Tesla app, Rivian app, Lucid app, GM/OnStar app, dashcam apps | Owner-initiated screen broadcast *(not implemented)* | No | Self-reported phone only | No | **Yes** (`ReplayKit` iOS / `MediaProjection` Android) or Mobile Browser `getDisplayMedia` (severely restricted on iOS/Android web) | No | N/A | Not applicable *(ToS risk)* | `NOT IMPLEMENTED` / `BLOCKED` | Native iOS `RPBroadcastSampleHandler` / Android `MediaProjection` service + WebRTC ingest + UI privacy shroud + explicit source labeling | **DRM (`FLAG_SECURE` / FairPlay) may black out OEM video**; iOS Safari lacks `getDisplayMedia`; PII/notification exposure; battery/thermal drain; OEM ToS restrictions |
| **F. Owner Smartphone Live Video** | Browser WebRTC (`LiveVideoService` / `VideoAssistService` reuse) | Smartphone live stream | Optional (KVS storage → S3 MP4) | Self-reported phone (via Pre-Arrival) | No | No | No | Yes (WebRTC browser) | Not applicable *(caller/owner opt-in)* | `PARTIALLY IMPLEMENTED` | Wire `LiveVideoService` SMS invite to VC participant request flow; label UI strictly `"Smartphone Live Video (Owner)"`; add responder distribution | No VC participant link trigger; `LiveVideoService` blocks responders; lacks camera switch/GPS |
| **G. Owner Recorded Footage Upload** | Tesla Dashcam/Sentry, Rivian Gear Guard, Lucid, Dashcams, Manual Mobile/Desktop | Not available *(Recently recorded clips)* | `PARTIALLY IMPLEMENTED` (`MediaService` generic; VC pipeline in-memory only) | Optional EXIF/metadata | No | No | No | Yes (S3 multipart) | Not applicable *(owner upload)* | `PARTIALLY IMPLEMENTED` / `SIMULATED ONLY` | Deploy `stack-app-sam-vehicle-connect.yaml` to staging; wire Dynamo/S3/GuardDuty/ffprobe container for `postScanValidator.ts`; build VC portal upload UI | VC media ingestion & GuardDuty scan not wired to AWS; `MediaService` lacks GuardDuty/audio-strip checks |
| **H. USB & Wireless Vehicle Media Devices** | TesCam Studio, TesCam Hub, owner dashcam Wi-Fi storage | Not available *(Recorded segments only)* | `Not implemented` | `Not implemented` | Owner optional device (no NexCort hardware) | Optional vendor app | No (or local export) | No | Not applicable | `NOT IMPLEMENTED` | Treat identically to Method G manual recorded upload; classify strictly as recorded segments | Must never bypass encrypted USB storage; zero code in repo |
| **I. Automotive Emergency Partners** | **GM/OnStar, Toyota Connected, Intrado, RapidSOS, HAAS Alert, AWS Auto, High Mobility, Smartcar, Rivian/VW** | Not available *(Telemetry / ACN / Location only)* | `Not implemented` | RapidSOS (`call-assist` non-emergency only) | No | No | Yes | Varies (`Smartcar`, `High Mobility` commercial) | Restricted / Unverified (`RapidSOS` Call Assist only) | `PARTIALLY IMPLEMENTED` (Call Assist RapidSOS mock) / `NOT IMPLEMENTED` (all others) | Separate PSAP RapidSOS/AVP/telematics adapters; strictly segregate location/crash telemetry from camera classification | Smartcar & High Mobility prohibit unapproved emergency use; Smartcar has **no camera API**; developer accounts != emergency auth |

### 6.2 Step 9 — Vehicle Owner Notification & Geographic Matching Assessment
Inspected `apps/api/src/vehicle-connect/platform/notifications/notifier.ts`, `packages/shared/src/vehicle-connect/platform/` (via `agencyHttp.ts`, `participantHttp.ts`), and `stack-app-sam-vehicle-connect.yaml`:

- **Geospatial matching service:** `PARTIALLY IMPLEMENTED` (`SIMULATED ONLY`) — `matchSimulatedVehicles` exists in `rapid-cortex-shared/vehicle-connect/platform` and is invoked by `agencyHttp.ts` (`POST /api/vision/vehicle-connect/simulation/matches`) with pseudonymous `toAgencyCandidateView` masking (`candidateRef`). Runs only against **in-memory simulated fixtures** (`VEHICLE_CONNECT_SIMULATION_ENABLED=false` by default). No production DynamoDB Geohash/Aurora spatial query exists.
- **Stored location provenance (OEM-authorized vs. self-reported):** `DESIGNED BUT NOT IMPLEMENTED` — Architecture (`PHASE-0-ARCHITECTURE.md`) and `VehicleCapabilityRegistry` distinguish OEM GPS (`pending_manufacturer_approval`) vs self-reported/phone location; concrete DynamoDB persistence in `VehiclesTable` is not yet wired.
- **Notification channels (PWA push / email / SMS):** `PARTIALLY IMPLEMENTED` — `notifier.ts` implements channel-agnostic `NotificationProvider` (`sms`, `email`, `push` types), atomic `claimDedupe`, rate-limiting, `STOP`/`HELP`/`START` handling, and fail-closed opt-out/consent/phone verification checks. **Only `MockNotificationProvider` exists**; real AWS End User Messaging / 10DLC SMS (`VcSmsEnabled`) is locked `false` (`ADR-VC-006`, `ADR-VC-008`), email/PWA push providers are unimplemented, and `NotificationProcessingRole` has explicit `Deny` on `sms-voice:*`, `mobiletargeting:*`, `sns:Publish`, `ses:Send*`.
- **Native vehicle touchscreen notifications:** `NOT IMPLEMENTED` — Blocked on OEM API partnerships (`VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED=false`).
- **Phone location vs. verified vehicle location distinction:** `DESIGNED BUT NOT IMPLEMENTED` — Enforced in shared capability definitions; not yet rendered in live dispatch/responder UI.
- **Driving distraction safety:** `DESIGNED BUT NOT IMPLEMENTED` — Documented as a policy requirement (`SECURITY-CONTROLS.md`) and enforced via CAD Web `"Driving interaction is not a supported mode"` banner in `nexcortiq-cad`; no vehicle motion/CarPlay/Android Auto lock exists in participant web flow.
- **Agency location isolation (no unrestricted agency access):** `IMPLEMENTED AND TESTED` — `agencyHttp.ts:129` returns pseudonymous `candidateRef` only (`toAgencyCandidateView`), `AgencyApiRole` IAM explicitly denies `ParticipantsTable`/`VehiclesTable`/`ConsentsTable`, and participant JWTs are rejected on agency routes.
- **Sensitive incident exclusion:** `PARTIALLY IMPLEMENTED` — `PreArrivalService` implements `classifyPreArrivalSessionMode` (`RESTRICTED`), **but `agencyHttp.ts` simulation match endpoint lacks incident nature/priority sensitivity filtering** before issuing assistance requests.

---

## 7. Body-Worn Cameras & Drones (Part V Steps 10–11)

### 7.1 Step 10 — Body-Worn Camera (BWC) Assessment
Inspected `apps/api/src/live-assist/{service,http,store}.ts`, `apps/api/src/live-assist/providers/BodyCameraProviderRegistry.ts`, `apps/web/components/live-assist/{LiveAssistCommandCenter,LiveCameraFeed}.tsx`, and `infra/nested/stack-app-sam-live-assist.yaml`.

| Manufacturer | Integration Code | Live Video Protocol | Vendor SDK | Evidence Recording | Status | Notes |
|---|---|---|---|---|---|---|
| **Synthetic (Demo)** | `SyntheticBodyCameraProvider` (`BodyCameraProviderRegistry.ts`) | Simulated only (`la-synthetic-*`) | N/A | Metadata logs only | `SIMULATED ONLY` | Displays prominent `⚠ SYNTHETIC DEMO` banner in `LiveCameraFeed.tsx:83`. |
| **Getac BC-04** | `PendingVendorAuthorizationProvider("getac")` stub | None (`501/unsupported`) | None | None | `EXTERNAL APPROVAL REQUIRED` | Explicit vendor-blocked stub in `BodyCameraProviderRegistry.ts`. |
| **Axon Respond** | `PendingVendorAuthorizationProvider("axon")` stub | None | None | None | `EXTERNAL APPROVAL REQUIRED` | No Axon Respond API key, streaming endpoint, or SDK. |
| **Axon Body** | `PendingVendorAuthorizationProvider("axon")` stub | None | None | None | `EXTERNAL APPROVAL REQUIRED` | Same stub; cannot pull live video without Axon partner SDK/API. |
| **Axon Fleet** | None (covered only by generic `"axon"` stub) | None | None | None | `NOT IMPLEMENTED` | Not differentiated from Axon BWC. |
| **Motorola Solutions** | `PendingVendorAuthorizationProvider("motorola")` stub | None | None | None | `EXTERNAL APPROVAL REQUIRED` | Vendor API/SDK not licensed or integrated. |
| **Utility Associates** | None | None | None | None | `NOT IMPLEMENTED` | Zero references in codebase. |
| **Axis / Zepcam / Generic RTSP/WebRTC** | `PendingVendorAuthorizationProvider` stubs (`axis`, `zepcam`, `rtsp`, `webrtc`) | Declared in enum only | None | None | `NOT IMPLEMENTED` | Registered as placeholders in `BodyCameraProviderRegistry.ts`. |

**Critical Flag Check (Open Streaming Assumptions & UI Wiring):**
1. The repo **does not** falsely assume Axon/Getac/Motorola expose open unauthenticated RTSP — `BodyCameraProviderRegistry.ts` correctly fails closed via `PendingVendorAuthorizationProvider`.
2. However, **`LiveCameraFeed.tsx:95-108` is a static placeholder `<div>`** (`"(Phase 1: viewer token endpoint at /api/live-assist/sessions/{id}/viewer-token)"`) — no KVS WebRTC video player is actually mounted in Live Assist UI! Meanwhile, `stack-app-sam-live-assist.yaml` + `live-assist/http.ts` DO implement backend **2-way KVS WebRTC audio coaching** (`la-coaching-*`) routes.
3. Also note: Live Assist is strictly dispatcher/supervisor-to-officer coaching; it is **not** wired to distribute BWC video to peer en-route responders (`Field`).

### 7.2 Step 11 — Drone Video Assessment
Searched across all TypeScript/Python/YAML files in `Rapid Cortex` and `NexCort iQ CAD`.

| Platform | Integration Code | SRT | RTMPS | RTSP | WebRTC | Official SDK | Cloud API | Incident Association | Status |
|---|---|---|---|---|---|---|---|---|---|
| **DJI** (FlightHub 2 / Mobile SDK) | None | No | No | No | No | No | No | Only `"drone"` string in `VisionCameraType` | `NOT IMPLEMENTED` |
| **Skydio** (Skydio Cloud / Dock) | None | No | No | No | No | No | No | None | `NOT IMPLEMENTED` |
| **BRINC** (LiveOps) | None | No | No | No | No | No | No | None | `NOT IMPLEMENTED` |
| **Autel Robotics** | None | No | No | No | No | No | No | None | `NOT IMPLEMENTED` |
| **Drone VMS Platforms** (DroneSense, Cape, etc.) | None | No | No | No | No | No | No | None | `NOT IMPLEMENTED` |

- **DJI SRT Assumption Check:** No code assumes DJI Mobile SDK exposes a universal native SRT output.
- **Scope Guardrail Confirmed:** Zero autonomous flight control, aircraft telemetry command, or mission planning exists (out of scope).

---

## 8. Transport Protocol Matrix (Part VI Step 12)

| Protocol | Implementation Status | File(s) | Auth Method | Encryption | Source Types | Delivery Surfaces | Tests | Measured Latency | Known Limitations | Required Additions |
|---|---|---|---|---|---|---|---|---|---|---|
| **WebRTC (KVS)** | `IMPLEMENTED AND TESTED` (API) / `IMPLEMENTED BUT UNVERIFIED` (E2E) | `kvsWebRtcService.ts`, `kvs-channel-service.ts`, `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx`, `kvs-webrtc-clients.ts`, `NestWebRTCPlayer.tsx`, `WyzeWebRTCPlayer.tsx` | Cognito JWT → STS scoped temporary AWS creds (`SigV4` WSS) | DTLS-SRTP + TLS (`wss://`) | Caller smartphone, Agency fixed KVS, RTSP via `media-bridge`, Nest, Wyze, Demo | Dispatcher console, SOC VideoWall (Venue/Campus/Transit) | `liveVideoService.test.ts`, `liveVideo.route-contract.test.ts` | Unmeasured in prod (design target: <1s) | No responder viewer; `SINGLE_MASTER` fan-out bottleneck; fixed `clientId` collision in `KVSWebRTCPlayer`; no ABR; no LL-HLS fallback; `VisionKvsBrowserTokenRole` lacks `JoinStorageSessionAsViewer` | Unified responder viewer token + fan-out architecture (MediaLive/IVS or SFU), per-viewer unique `clientId`, WebRTC→LL-HLS fallback |
| **SRT (ingest)** | `NOT IMPLEMENTED` | — | N/A | N/A | Intended: Drones, mobile encoders, remote cams | None | None | N/A | Absent from gateway, ECS, MediaConnect, Lambda; correctly classified as ingest-only | AWS Elemental MediaConnect SRT caller/listener → MediaLive/KVS ingest ECS container |
| **LL-HLS** | `NOT IMPLEMENTED` | `apps/web/lib/video/hls-player.ts` (`lowLatencyMode: false`) | N/A | N/A | None | None | None | N/A | No MediaPackage v2 / MediaLive LL-HLS origin; KVS `GetHLSStreamingSessionURL` is classic HLS only (~6–15s) | MediaLive + MediaPackage v2 LL-HLS pipeline + CloudFront signed URLs + `hls.js` `lowLatencyMode: true` |
| **HLS** | `PARTIALLY IMPLEMENTED` (DVR / AI extract only) | `kvsStorageService.ts`, `videoDvrService.ts`, `kvs-frame.ts`, `lambda_function.py`, `VideoDVR.tsx`, `hls-player.ts` | Short-lived KVS pre-signed HTTPS URL (`4–15m`) | HTTPS (TLS) | KVS streams (`rc-lvsv-*`, `rc-vrec-*`) | Dispatcher DVR (`ON_DEMAND`), Post-session playback (`LIVE_REPLAY`), Transcript/AI extract | Indirect unit tests | 6–15s+ (standard KVS HLS) | **Not used for live fallback** in `KVSWebRTCPlayer`; `attachHlsPlayback` forces `lowLatencyMode: false`; no CloudFront CDN caching for multi-viewer scale | Live HLS fallback in unified player + CDN distribution for large EOC/multi-agency viewing |
| **RTSP** | `PARTIALLY IMPLEMENTED` (On-prem GStreamer bridge only) | `apps/media-bridge/bridge-agent.sh`, `apps/media-bridge/Dockerfile`, `apps/api/src/integrations/milestone/` | On-prem local network credentials / Milestone HMAC | Local LAN / TLS to KVS (`kvssink`) | Fixed IP cameras, VMS (Milestone), NVR | Pushed to KVS stream (`kvssink`) → KVS WebRTC/HLS | None (`IMPLEMENTED BUT UNVERIFIED`) | Unmeasured | `bridge-agent.sh` hardcodes `--stream-name "${KVS_CHANNEL_NAME}"` (requires matching KVS stream); Milestone bridge has mock HLS fallback (`Program.cs`) and zero live E2E test | Standardize `media-bridge` container provisioning, RTSP health heartbeat, and automatic KVS WebRTC bridge |
| **RTMPS** | `NOT IMPLEMENTED` | — | N/A | N/A | Intended: DJI/drone RTMP encoders, third-party encoders | None | None | N/A | Zero RTMPS ingest endpoints | MediaLive RTMP/RTMPS push input or IVS RTMPS ingest |
| **WebSocket** | `IMPLEMENTED AND TESTED` | `apps/api/src/lib/websocket/send-message.ts`, `responderAudioAuthorizeHttp.ts`, `ai-writer.ts`, `lambda_function.py`, `ResponderIncidentDashboard.tsx` | Cognito JWT / WS token (`/api/call-control/ws-token`) | WSS (TLS) | Control-plane events (`rapid-vision.*`, `audio_authorized`, `incident_update`) | Dispatcher console, Responder web dashboard | `scene-claude-roles.test.ts` | <500ms control events | Used for metadata/captions/LLM tokens; **does NOT emit responder video share/revoke events**; `ByAgencyIncident` GSI missing in some envs (uses `GSI2` fallback) | Add `live-response.stream.shared` / `revoked` WS event types + `ByAgencyIncident` GSI |

**Architectural Constraint Checks (Step 12):**
- **MediaPackage v2:** Not assumed to ingest arbitrary KVS streams directly (not referenced in repo). Future design must route via MediaLive / ECS transcoder / MediaConnect rather than assuming direct KVS→MediaPackage v2 packaging.
- **SRT:** Not mistakenly wired into browser players; understood strictly as field/drone/encoder **ingest** into AWS.

---

## 9. Camera Source Matrix & Manufacturer Integration Assessment (Part IV Step 7)

### 9.1 Camera Source Matrix (Section 8)
| Camera Source Type | Integration Status | Auth / Consent Model | Live Video | Recorded Media | Location Provenance | Notes |
|---|---|---|---|---|---|---|
| **911 Caller Smartphone (Live V2)** | `PARTIALLY IMPLEMENTED` | 1-time SMS token (`/media/live/{token}`) + explicit UI consent gate | WebRTC (KVS or P2P) | KVS → S3 MP4 (`ASSETS_BUCKET`) | None in Live V2 (Pre-Arrival separate) | Dispatcher-only; no responder sharing |
| **911 Caller Smartphone (Video Assist P2P)** | `IMPLEMENTED AND TESTED` (API) | 1-time SMS token (`/video-assist/{token}`) + explicit video/mic consent | P2P WebRTC (`WebrtcTurnSecretArn`) | Local PNG snapshot only | None | Dispatcher-only; has camera switch |
| **911 Caller Photo / Video Upload** | `IMPLEMENTED BUT UNVERIFIED` | SMS token (`/media/upload/{token}` or `/pa/{token}`) | N/A | S3 MP4/JPEG (`ASSETS_BUCKET`) | Pre-Arrival GPS only | No GuardDuty malware scan |
| **Agency / City Fixed Cameras (KVS/RTSP)** | `PARTIALLY IMPLEMENTED` | Agency Cognito JWT + `media-bridge` / `video-gateway` HMAC | KVS WebRTC + VideoWall | KVS DVR (`rc-vrec-*`) → S3 clip (`ASSETS_BUCKET`) | Static config on camera doc | Isolated to `venue`/`campus`/`transit` consoles; missing from PSAP responder flow |
| **Campus VMS (Milestone XProtect)** | `PARTIALLY IMPLEMENTED` | Agency JWT + on-prem `MilestoneBridge` HMAC | HLS/KVS via bridge (`mockCameras` in `Program.cs`) | Bridge sync only | Static sync metadata | Tested only against mock bridge |
| **Google Nest (Agency & Citizen)** | `PARTIALLY IMPLEMENTED` | Google SDM OAuth (agency) + citizen SMS HMAC consent (`NestCameraPanel`) | Nest SDM WebRTC (`offer` SDP exchange) | None | Citizen-registered lat/lng + radius query | Not wired into `VisionHttpFunction` or responder view |
| **Wyze (Agency & Citizen)** | `BLOCKED` / `PARTIALLY IMPLEMENTED` | Wyze OAuth + HMAC consent (`WyzeCameraPanel`) | KVS signaling via Wyze | None | Citizen-registered lat/lng | **Fail-closed `false` in `env-api-dev.sh` pending secret rotation** (`nexcortiq-project-boundary.mdc`) |
| **Ring Cameras** | `DEPRECATED` / `BLOCKED` | `ENABLE_RAPID_VISION_RING="false"` | Suspended | None | None | **Suspended — must not enable** (`nexcortiq-project-boundary.mdc`) |
| **Vehicle Connect (A–I)** | `DESIGNED BUT NOT IMPLEMENTED` / `EXTERNAL APPROVAL REQUIRED` | Isolated Participant Cognito Pool + 12-layer authz + flags OFF | None (`Not available`) | VC `MediaTable` skeleton only | Simulated fixture only | Zero deployed infra, zero active OEM APIs |
| **Body-Worn Cameras (Live Assist)** | `SIMULATED ONLY` / `EXTERNAL APPROVAL REQUIRED` | Officer + dispatcher `canCoachLiveAssist` | Placeholder UI only (KVS audio coaching works) | None | Officer roster metadata | `SyntheticBodyCameraProvider` only; Axon/Getac/Motorola blocked |
| **Drones (UAS)** | `NOT IMPLEMENTED` | None | None | None | None | Enum literal `"drone"` only |
| **Rapid Vision Demo Cameras** | `SIMULATED ONLY` | `demo-device-001..003` + `DemoVisionProvider` | Shared demo KVS channel (`rc-vision-demo-shared`) | None | Offset around incident lat/lng | Only source returned by `POST /api/incidents/{id}/vision/cameras/search` today |

---

### 9.2 Method A — Direct Manufacturer Live Camera APIs (17 OEMs)

| Manufacturer | Adapter Exists | Live Camera API | OAuth Code | Emergency Auth | Current Status | Blockers |
|---|---|---|---|---|---|---|
| **Tesla** | Yes (`TeslaVehicleAdapter`, `TeslaContractAdapter` in worktree, `MockTeslaAdapter`) | **No** (`endpoint: null`, `liveExteriorVideo: "unsupported"`) | Yes (`TeslaOAuthService`, `vehicleConnectTeslaHttp.ts`, `UNINITIALIZED_*` secrets) | `Pending written approval` (`TESLA_EMERGENCY_USE_APPROVED="false"`) | `EXTERNAL APPROVAL REQUIRED` / `BLOCKED` | Tesla dev apps unsuccessful; zero active OAuth creds; no OEM live camera streaming API; all flags pinned `"false"` in IaC |
| **Rivian** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No OEM partnership, no public live camera API |
| **Lucid Motors** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No OEM partnership, no public live camera API |
| **GM / OnStar** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No OnStar partner integration or camera API |
| **Chevrolet** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | GM subsidiary; same blockers as GM/OnStar |
| **GMC** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | GM subsidiary; same blockers as GM/OnStar |
| **Cadillac** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | GM subsidiary; same blockers as GM/OnStar |
| **Buick** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | GM subsidiary; same blockers as GM/OnStar |
| **BMW** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No BMW CarData/ConnectedDrive integration or camera stream API |
| **Mercedes-Benz** | No *(only venue demo name in seed data)* | No | No | `Unverified` | `NOT IMPLEMENTED` | No Mercedes-Benz vehicle API integration |
| **Ford** | No *(911 transcript text only)* | No | No | `Unverified` | `NOT IMPLEMENTED` | No Ford Pro/Pass integration or live camera API |
| **Toyota** | No *(911 transcript text only)* | No | No | `Unverified` | `NOT IMPLEMENTED` | No Toyota Connected integration or live camera API |
| **Lexus** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | Toyota subsidiary; same blockers as Toyota |
| **Hyundai** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No Bluelink API or camera interface |
| **Kia** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No Kia Connect API or camera interface |
| **Polestar** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No Polestar partner API or camera interface |
| **Volkswagen** | No | No | No | `Unverified` | `NOT IMPLEMENTED` | No VW Group API or camera interface |

**Tesla-Specific Constraint Verification (Passed ✅):**
- Confirmed `TESLA_CLIENT_SECRET_ARN` / secrets use `UNINITIALIZED_*` placeholder validation (`teslaSecrets.ts`) — zero active OAuth credentials.
- Confirmed `TESLA_EMERGENCY_USE_APPROVED` is strictly `"false"` in `flags.ts` and pinned `AllowedValues: ["false"]` in `stack-app-sam-vehicle-connect.yaml:64`.
- Confirmed `VEHICLE_CONNECT_TESLA_ENABLED`, `TESLA_LIVE_VIDEO_ENABLED`, `TESLA_TELEMETRY_ENABLED`, `TESLA_RECORDED_VIDEO_API_ENABLED`, and `TESLA_LIVE_HTTP_ENABLED` default `false` and `live_camera_access` + `configure_fleet_telemetry` have `endpoint: null` (`INTERFACE_NOT_VERIFIED`).
- Confirmed zero undocumented or reverse-engineered Tesla owner endpoints (`tesla-operation-policy.ts` pins official Fleet API domain and blocks 10 prohibited command categories).

### 9.3 Method B — Connected Consumer Dashcams
| Dashcam Provider | Integration Code | Live Video | Recorded Video | GPS | Sharing Session | Requires New Hardware | Status |
|---|---|---|---|---|---|---|---|
| **BlackVue / FLEETA** | None | No | No | No | No | No (owner dashcam) | `NOT IMPLEMENTED` |
| **Nexar** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Nextbase** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Garmin** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Thinkware** | None | No | No | No | No | No | `NOT IMPLEMENTED` |

- **Adapter Extensibility Assessment:** `apps/api/src/vehicle-connect/platform/manufacturers/adapter.ts` (`ManufacturerAdapter`) and `apps/api/src/rapid-vision/providers/CameraProvider.ts` can accommodate cloud-connected dashcams cleanly without structural changes, provided `ManufacturerId` / `VisionProvider` enums are extended and incident-scoped consent tokens handle non-OEM devices. No code requires participants to buy new NexCort hardware.

### 9.4 Method C — Multi-Manufacturer Video Telematics Platforms (Priority: flespi & Lytx Surfsight)
| Provider | Integration Code | Live Video Protocol | Recorded Video | GPS | Multi-Camera | Emergency Use | Status |
|---|---|---|---|---|---|---|---|
| **flespi** | None | None in repo *(external API supports HLS/WebRTC/RTSP)* | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Lytx Surfsight** | None | None in repo *(external API supports live stream/events)* | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Streamax** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Howen** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Jimi IoT / Concox** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Queclink** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Meitrack** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **Stonkam** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **MettaX** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |
| **LocoNav** | None | None | None | None | None | `Unverified` | `NOT IMPLEMENTED` |

- **Gap Findings:** Zero references to `flespi`, `surfsight`, `streamax`, `howen`, `jimi`, `queclink`, `meitrack`, `stonkam`, `mettax`, or `loconav` exist anywhere in code, infra, or ADRs. Neither shared telematics adapters, SRT/RTSP/RTMPS telematics ingest, multi-camera channel selectors, API licensing, nor downstream emergency redistribution clearance are implemented or documented.

### 9.5 Method D — Commercial & Municipal Fleet Cameras
| Platform | Integration Code | Live Video | Recorded Video | GPS | Fleet Enrollment | External API Confirmed | Status |
|---|---|---|---|---|---|---|---|
| **Samsara** | None | No | No | No | No | No (internal fleet portal != public emergency stream API) | `NOT IMPLEMENTED` |
| **Motive** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Lytx** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Geotab** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Axon Fleet** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Motorola Solutions Fleet** | None | No | No | No | No | No | `NOT IMPLEMENTED` |
| **Municipal / Transit / School Bus / Airport / Logistics** | Transit KVS/camera console exists for **agency-owned** transit cameras (`stack-app-sam-transit.yaml`); zero third-party fleet APIs | Transit agency cameras only | Transit DVR/clips only | No fleet GPS feed | No fleet-org onboarding | Agency KVS only | `PARTIALLY IMPLEMENTED` (agency transit) / `NOT IMPLEMENTED` (external fleets) |

- **Conflation Check:** Verified zero conflation in code between internal fleet viewer apps and third-party streaming APIs. Exterior-only channel selection, fleet administrator authorization, and incident-specific (non-continuous) fleet access are all missing (`NOT IMPLEMENTED`).

### 9.6 Method G — Owner-Initiated Recorded Footage Sharing
| Source Type | Upload Support | Multiple Angles | Malware Scan | Chain of Custody | Source Label | Status |
|---|---|---|---|---|---|---|
| **Tesla Dashcam / Sentry Mode exports** | VC declaration schema only (`participantHttp.ts`) — presigned S3 upload returns `"not_enabled"` | No multi-angle grouping | Designed (`GuardDuty` + `postScanValidator.ts` w/ audio rejection) — **unwired/undeployed** | VC `MediaTable` / `RetentionLedger` in-memory only | Explicitly distinguished in VC (`recorded_upload`) | `PARTIALLY IMPLEMENTED` |
| **Rivian Gear Guard / Lucid Drive Recorder** | Same VC declaration schema only (`video/mp4`, `video/quicktime`) | No | Unwired | In-memory only | Same | `PARTIALLY IMPLEMENTED` |
| **Connected Dashcams / Commercial Fleet Clips** | Same VC declaration schema OR generic `MediaService` (`/media/upload/{token}`) | No | None in `MediaService`; unwired in VC | `EvidenceTable` metadata in `MediaService` (no GuardDuty, no hash) | `caller_upload` in `EvidenceTable` | `PARTIALLY IMPLEMENTED` |
| **Manual Mobile / Desktop Uploads** | `incident-media-upload-client.tsx` (Caller SMS) & `incident-media-panel.tsx` (Dispatcher) work on `ASSETS_BUCKET` | Sequential single-file uploads | **None** in `MediaService` | `EvidenceTable` DDB record | `caller_upload` (not shown as live) | `IMPLEMENTED BUT UNVERIFIED` |

- **UI Source Classification Check (Passed ✅):** Verified no UI surface presents recorded footage or DVR clips as live video (`VideoTileFullscreen` separates `LIVE` vs `PLAYBACK`; `LiveVideoPanel` labels `Stored recording` post-session; `LiveCameraFeed` renders synthetic warnings).

### 9.7 Method H — USB & Wireless Vehicle Media Devices
- **TesCam Studio / TesCam Hub / Dashcam Storage:** **Zero** references in repo (`NOT IMPLEMENTED`). Zero code attempts to bypass encrypted vehicle USB storage, and zero proprietary vehicle hardware development exists (`ADR-VC` explicitly prohibits requiring proprietary hardware).

### 9.8 Method I — Automotive Emergency Data & Integration Partners
| Provider | Integration Code | Vehicle Location | Live Camera | Recorded Media | Emergency Auth | Status | Notes |
|---|---|---|---|---|---|---|---|
| **GM / OnStar** | None | No | No | No | `Unverified` | `NOT IMPLEMENTED` | — |
| **Toyota Connected** | None | No | No | No | `Unverified` | `NOT IMPLEMENTED` | — |
| **Intrado** | None *(only PSAP legacy metadata strings)* | No | No | No | `Not applicable` | `NOT IMPLEMENTED` | — |
| **RapidSOS** | Yes (`apps/api/src/call-assist/rapidsos/adapter.ts`) | Caller location only (Call Assist non-emergency; `CALL_ASSIST_RAPIDSOS_MOCK` defaults on) | No | No | `Restricted` (Call Assist mock/sandbox only; not PSAP Vehicle Connect) | `PARTIALLY IMPLEMENTED` / `SIMULATED ONLY` | **Not integrated into 911 PSAP Dispatch, Rapid Vision, or Vehicle Connect** |
| **HAAS Alert** | None | No | No | No | `Unverified` | `NOT IMPLEMENTED` | — |
| **AWS Automotive** | None | No | No | No | `Not applicable` | `NOT IMPLEMENTED` | — |
| **High Mobility** | None | No | No | No | `Restricted` (downstream restrictions apply) | `NOT IMPLEMENTED` | No code, no conflation |
| **Smartcar** | None | No | **No** (Must NEVER be classified as camera provider) | No | `Restricted` (emergency-use restrictions) | `NOT IMPLEMENTED` | Verified zero camera assumption in codebase |
| **Rivian / VW Group Tech** | None | No | No | No | `Unverified` | `NOT IMPLEMENTED` | — |

---

## 10. Screen Broadcasting Feasibility Assessment (Method E)

**Repository & Native App Findings:**
- NexCort iQ **does** have native mobile apps: `apps/ios-mobile` (Swift / Xcode) and `apps/android-mobile` (Expo / React Native).
- **Zero Screen Capture Code Exists:**
  - `apps/ios-mobile`: Zero references to `ReplayKit`, `RPScreenRecorder`, `RPBroadcastActivityViewController`, or Broadcast Upload Extensions (`NOT IMPLEMENTED`).
  - `apps/android-mobile`: Zero references to `MediaProjection`, `MediaProjectionManager`, or `createScreenCaptureIntent` (`NOT IMPLEMENTED`).
  - `apps/web`: `apps/web/hooks/useContentProtection.ts` references `getDisplayMedia` **only as an anti-leak override blocking screen capture on dispatch consoles** (`NOT IMPLEMENTED` for capture/ingest).
- **WebRTC Screen Share Ingest:** Zero WebRTC signaling/ingest pipeline exists for screen-broadcast streams (`NOT IMPLEMENTED`).

**Feasibility & Risk Assessment:**
1. **Native App Requirement:** The existing **web-first Vehicle Connect participant strategy CANNOT support mobile screen broadcasting.** iOS Safari does not support `getDisplayMedia()`, and Android mobile browsers severely restrict background screen capture across app switching. **A dedicated native companion app (or embedding ReplayKit Broadcast Upload Extension + Android `MediaProjection` foreground service into a public participant mobile app) would be mandatory.**
2. **DRM / Content Protection Blocker:** OEM mobile apps (Tesla, Rivian, GM/OnStar, Dashcam apps) frequently render live camera feeds using hardware-protected surfaces (`FLAG_SECURE` on Android / protected AVPlayer/Metal layers on iOS), which **black out** frames captured via OS screen recording (`BLOCKED` per-app until tested empirically).
3. **Privacy, Security & PII Leak Risks:** OS screen capture records incoming SMS/call banners, passwords, banking notifications, and vehicle interior/owner account identifiers unless OS-level app-only capture or strict framing is guaranteed (not possible when switching into a third-party OEM app).
4. **OS Background & Thermal/Battery Limits:** iOS ReplayKit Extensions have a tight 50 MB RAM limit (high crash risk with WebRTC stacks) and terminate on lock screen or memory pressure; Android 14+ requires explicit per-session user consent dialogs (`MediaProjection`) and foreground service media-projection types.
5. **OEM Terms of Service & Representation Rule:** Re-broadcasting an OEM app screen likely violates consumer app ToS and **must never be labeled or represented as native OEM camera integration**.
6. **Conclusion:** Method E has **high engineering cost, severe OS/DRM fragility, and high privacy risk**, making **Method F (Browser Smartphone Live Video)** and **Method G (Validated Recorded Upload)** dramatically superior near-term pathways.

---

## 11. Responder Delivery Surface Audit (Part VII Step 13)

Inspected `apps/web/components/responder/responder-incident-dashboard.tsx`, `apps/ios-mobile/.../ResponderIncidentDetailView.swift`, `apps/android-mobile/app/assignment/[id].tsx`, `apps/web/public/manifest.json` / `apps/web/app/manifest.ts`, `apps/web/components/video/VideoWallClient.tsx`, and `apps/api/src/field/responder/projection.ts`.

### Surface 1: Mobile Field Application (iOS / Android / PWA)
| Capability | Status | File | Notes |
|---|---|---|---|
| iOS native app exists | `IMPLEMENTED BUT UNVERIFIED` | `apps/ios-mobile/.../ResponderIncidentDetailView.swift` | Full native Field app (auth, assignments, map, transcript, Pre-Arrival view, offline queue); **0% video**. |
| Android native app exists | `IMPLEMENTED BUT UNVERIFIED` | `apps/android-mobile/app/assignment/[id].tsx` | Full Expo/RN Field app; **0% video**. |
| Web-based responder interface | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/responder/responder-incident-dashboard.tsx` | Read-only map, transcript, unit list, and **audio-only `"Listen In"`** (`HTMLAudioElement`). |
| PWA manifest | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/app/manifest.ts`, `apps/web/public/manifest.json` | Web manifest exists (`start_url: "/"` and venue `/app/venue`); no video/push service worker for Field responders. |
| WebRTC playback in browser | `PARTIALLY IMPLEMENTED` (Dispatcher/SOC only) | `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx`, `kvs-webrtc-clients.ts` | Exists on dispatcher/SOC consoles; **absent** on responder interface. |
| LL-HLS playback | `NOT IMPLEMENTED` | — | Absent across Web, iOS, and Android. |
| HLS playback | `NOT IMPLEMENTED` (on Responder surfaces) | `apps/web/lib/video/hls-player.ts` (Dispatcher DVR only) | Absent on responder Web/iOS/Android. |
| Native push notifications | `PARTIALLY IMPLEMENTED` (CAD assignment offers only) | `apps/api/src/field/responder/pushDeliveryService.ts` | APNs/FCM via SNS works for incident assignment offers; **no push triggers for live video streams**. |
| Auto-reconnect | `PARTIALLY IMPLEMENTED` (Dispatcher/SOC only) | `KVSWebRTCPlayer.tsx`, `VisionStreamPlayer.tsx` | Absent on responder surfaces. |
| Picture-in-picture | `NOT IMPLEMENTED` | — | Absent on Web, iOS, and Android. |
| Cellular network change handling | `NOT IMPLEMENTED` (video) | `apps/ios-mobile`, `apps/android-mobile` (offline CAD queue only) | Offline queue exists for status updates; **no WebRTC ICE restart (`iceRestart: true`) or HLS fallback on LTE↔5G↔Wi-Fi handoff**. |
| Adaptive bitrate | `NOT IMPLEMENTED` | — | Absent across all surfaces. |
| Session expiration handling | `PARTIALLY IMPLEMENTED` | `responder-incident-dashboard.tsx:72`, `authz.ts` | Session epoch revocation exists for Field auth; no live responder video session expiry handler. |
| Driving safety / distraction prevention | `PARTIALLY IMPLEMENTED` | `nexcortiq-cad` (`field-console.tsx`: banner), `apps/web/components/responder/` (none) | Present as static warning in CAD web; **missing** speed/motion interlock or voice-only/audio-first driving guard on NexCort Field Web/iOS/Android video. |

### Surface 2: MDT / In-Vehicle Browser
| Capability | Status | File | Notes |
|---|---|---|---|
| Responder incident dashboard | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/responder/responder-incident-dashboard.tsx` | Renders incident summary, map, transcript, units, audio `"Listen In"`. |
| Live Scene tab or panel | `NOT IMPLEMENTED` | — | **Zero `Live Scene` panel or video element on responder dashboard.** |
| Multi-feed simultaneous display | `NOT IMPLEMENTED` (Responder) | `VideoWallGrid.tsx` (SOC/Venue only) | Absent on responder/MDT dashboard. |
| Full-screen playback | `NOT IMPLEMENTED` (Responder) | `VideoTileFullscreen.tsx` (SOC/Venue only) | Absent on responder/MDT dashboard. |
| PTZ controls (authorized) | `NOT IMPLEMENTED` (Responder) | `PTZController.tsx` (SOC/Venue only) | Guarded by `video.ptz.control` (dispatch/SOC admin, not field responders). |
| Dispatcher annotations visible | `PARTIALLY IMPLEMENTED` | `projection.ts`, `responder-incident-dashboard.tsx` | Transcript & CAD notes show; **no `"Dispatcher Update"` pinned scene annotation + verified AI observation banner linked to Live Scene**. |
| Network degradation handling | `NOT IMPLEMENTED` | — | No ABR, LL-HLS fallback, or frame freeze-recovery UI on MDT. |

### Surface 3: Dispatcher Console
| Capability | Status | File | Notes |
|---|---|---|---|
| Incident-linked video panel | `IMPLEMENTED AND TESTED` (API) | `live-video-panel.tsx`, `RapidVisionPanel.tsx`, `video-assist-panel.tsx`, `NestCameraPanel.tsx` | 4 separate panels in dispatcher console! Not unified into one source selector. |
| Multi-stream viewer | `PARTIALLY IMPLEMENTED` | `VideoWallGrid.tsx`, `NestCameraPanel.tsx` (up to 4) | Exists for SOC VideoWall & Nest; `LiveVideoPanel` and `RapidVisionPanel` render 1 active stream at a time (`VisionStreamPlayer` renders per active session). |
| Video wall | `IMPLEMENTED BUT UNVERIFIED` | `apps/web/components/video/VideoWallClient.tsx` | Supports `1x1`–`4x4` grids for Venue/Campus/Transit consoles (not unified PSAP incident dispatch). |
| Stream selection controls | `PARTIALLY IMPLEMENTED` | `RapidVisionPanel.tsx`, `VisionCameraList.tsx`, `VideoWallClient.tsx` | Can select cameras within silo; cannot mix Caller Video + Fixed Camera + Nest + BWC in one unified selector. |
| Stream health display | `PARTIALLY IMPLEMENTED` | `KVSWebRTCPlayer.tsx`, `CameraStatusBadge.tsx`, `LiveCameraFeed.tsx` | Coarse labels only; no jitter/RTT/packet-loss/delay indicator on dispatch video. |
| Responder sharing controls | `NOT IMPLEMENTED` | — | Dispatcher can authorize responder *audio* (`responderAudioAuthorizeHttp.ts`), **not video**. |
| Active viewer monitoring | `NOT IMPLEMENTED` | — | Zero viewer presence tracking or active-viewer list. |
| Session termination | `IMPLEMENTED AND TESTED` | `liveVideoService.ts`, `videoAssistService.ts`, `rapid-vision/http.ts` | Dispatcher can end Caller Live Video, cancel Video Assist, or revoke Vision sessions. |
| Evidence capture | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts` (KVS→MP4 export), `dvr.ts` (clip export), `video-assist-panel.tsx` (local PNG snapshot) | Live Video V2 exports MP4 to `ASSETS_BUCKET`; Video Assist snapshot downloads locally to dispatcher PC instead of saving to `EvidenceBucket`! |

### Surface 4: Command Post / EOC
| Capability | Status | File | Notes |
|---|---|---|---|
| Large-format multi-feed display | `PARTIALLY IMPLEMENTED` | `VideoWallClient.tsx` (`4x4`) | Works up to 16 KVS WebRTC tiles per browser, **not** engineered for multi-agency EOC broadcast scale. |
| Authorized partner-agency access | `NOT IMPLEMENTED` | `TenantAccessGuard` | Strict single-`agencyId` isolation (`rcsuperadmin` exempt); **no time-boxed cross-agency incident video sharing token/grant**. |
| LL-HLS distribution for scale | `NOT IMPLEMENTED` | — | No MediaPackage v2 / CloudFront LL-HLS fan-out. |
| Multi-agency session management | `NOT IMPLEMENTED` | — | No mutual-aid / EOC shared video room ACL. |
| Viewer count scaling | `NOT IMPLEMENTED` | — | Pure KVS `SINGLE_MASTER` P2P does not scale to 25–1,000 concurrent EOC/responder viewers per camera. |
| Session revocation | `PARTIALLY IMPLEMENTED` | `rapid-vision/http.ts:420` | Single-agency Vision session revoke only; no cross-agency or token-level WS kill. |

---

## 12. CAD Integration Gap Analysis & End-to-End Workflow (Part X Steps 17–18)

### 12.1 Step 17 — CAD-Triggered Camera Discovery
Inspected `apps/api/src/services/cadWebhookProcessService.ts`, `apps/api/src/pre-arrival/cad-session-open.ts`, `apps/api/src/handlers/rapid-vision/http.ts`, and `NexCort iQ CAD` `stack-api.yaml` / `effects.ts`.

| Capability | Status | File | Notes |
|---|---|---|---|
| Incident priority eligibility check | `PARTIALLY IMPLEMENTED` | `pre-arrival/cad-session-open.ts` (`decideCadAutoOpen`) | Exists for Pre-Arrival iQ nature codes; absent for camera discovery. |
| Incident geolocation available on creation | `IMPLEMENTED AND TESTED` | `cadWebhookProcessService.ts`, `require-active-incident.ts` (`incidentCoordinates`) | `callerLocationLat`/`Lng` & `cadCoordinates` present when CAD sends lat/lng (note: fallback geocoding for address-only CAD payloads should be verified). |
| Camera proximity geofence query | `PARTIALLY IMPLEMENTED` | `rapid-vision/http.ts:199-212`, `nest-camera-service.ts` | Manual API call `POST /api/incidents/{id}/vision/cameras/search` computes Haversine in-memory; **zero automatic EventBridge trigger on `incident.created`**. |
| Camera field of view matching | `NOT IMPLEMENTED` | — | Circular `coverageAreaM` exists on `VisionCamera`; no directional FOV cone or line-of-sight matching. |
| Camera availability check | `PARTIALLY IMPLEMENTED` | `rapid-vision/http.ts:87` | Checks static `camera.connectionStatus === "offline"`; does not probe live KVS/RTSP health. |
| Participant consent check | `IMPLEMENTED AND TESTED` | `rapid-vision/http.ts:273`, `nest-camera-service.ts`, `teslaOperationExecutor.ts` | Evaluates `consentPolicy` (`ask_every_time` vs `preauthorized_emergency`) and owner approval state. |
| Manufacturer authorization check | `PARTIALLY IMPLEMENTED` | `teslaOperationExecutor.ts`, `BodyCameraProviderRegistry.ts` | Enforced in Vehicle Connect / Live Assist; not present on `VisionHttpFunction`. |
| Agency jurisdiction check | `IMPLEMENTED AND TESTED` | `requireActiveIncident`, `TenantAccessGuard` | Strict single-agency match (`agencyId`). |
| Dispatcher notification of available cameras | `NOT IMPLEMENTED` | — | No automated WebSocket/badge push to dispatcher when incident opens near cameras (`discoveredCameras: []` hardcoded in `http.ts:396`). |
| Automatic private camera activation *(Must NOT exist)* | `IMPLEMENTED AND TESTED` (Negative guardrail verified ✅) | `rapid-vision/http.ts:273-348`, `nest-camera-service.ts` | **Confirmed:** Private (`ask_every_time` / citizen / Vehicle Connect) cameras NEVER auto-activate; explicit owner consent token approval (`202 CONSENT_REQUIRED`) is mandatory. |
| Sensitive incident exclusion | `PARTIALLY IMPLEMENTED` | `pre-arrival/preArrivalService.ts` | Implemented for Pre-Arrival (`RESTRICTED` natures such as domestic/sexual assault/suicide excluded); **absent** from Vision camera search and Vehicle Connect simulation match! |
| Agency-preauthorized camera auto-activation | `PARTIALLY IMPLEMENTED` | `rapid-vision/http.ts:288-295` | `consentPolicy: "preauthorized_emergency"` opens active session on **manual** dispatcher `request-access` click; **does not auto-stage on CAD `incident.created`**. |

**Cross-Account CAD Boundary Gap:** In `NexCort iQ CAD` (`621957412915`), `infrastructure/stacks/stack-api.yaml:56` sets `CORE_EVENT_BUS_ENABLED: 'false'`, meaning live `incident.created` and `dispatch.unit_assigned` events from the standalone CAD/RMS repo are currently disabled until cross-account EventBridge activation Step 4 (`nexcortiq-project-boundary.mdc`) is authorized.

### 12.2 Step 18 — Dispatcher-to-Responder Distribution Workflow

| Step | Status | Implementation | Notes |
|---|---|---|---|
| 1. Dispatcher opens active incident | `IMPLEMENTED AND TESTED` | `apps/web` dispatch workspace | Working core capability. |
| 2. Available camera sources displayed | `PARTIALLY IMPLEMENTED` | `RapidVisionPanel.tsx` (`VisionCameraList`), `NestCameraPanel.tsx`, `LiveVideoPanel` | Split across 3 separate panels; `VisionCameraList` shows only `demo-device-*` / `VisionCamerasTable` and ignores Caller Video, Venue/Campus/Transit, Milestone, and Nest/Wyze. |
| 3. Dispatcher requests caller or participant video | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts`, `videoAssistService.ts`, `rapid-vision/http.ts`, `agencyHttp.ts` (sim) | Works for caller smartphone SMS and Vision demo/Nest citizen consent; VC participant request is simulation-only (`SIMULATED ONLY`). |
| 4. Dispatcher reviews the feed | `IMPLEMENTED BUT UNVERIFIED` | `live-video-panel.tsx`, `VisionStreamPlayer.tsx`, `NestWebRTCPlayer.tsx` | Dispatcher sees WebRTC stream (browser E2E smoke test still pending for KVS storage mode). |
| 5. Dispatcher selects feeds to share | `NOT IMPLEMENTED` | — | Zero feed-selection or responder-sharing UI/API. |
| 6. Feeds shared to assigned responders | `NOT IMPLEMENTED` | — | Zero responder video grant, push, WS event, or player. |
| 7. Dispatcher monitors active viewers | `NOT IMPLEMENTED` | — | Zero active-viewer presence or roster. |
| 8. Dispatcher revokes responder access | `NOT IMPLEMENTED` | — | Zero per-responder revocation or forced WS/channel disconnect. |
| 9. Dispatcher terminates source session | `IMPLEMENTED AND TESTED` | `liveVideoService.ts`, `videoAssistService.ts`, `rapid-vision/http.ts` | Terminates KVS signaling channel (`LiveVideoService`) or marks Vision/Assist session revoked/ended. |
| 10. Evidence preserved after approval | `PARTIALLY IMPLEMENTED` | `kvsStorageService.ts`, `videoDvrService.ts`, `command-call-enhancement.ts` | KVS MP4/DVR clips export to non-Object-Locked `ASSETS_BUCKET` without automatic promotion into `EvidenceBucket` or SHA-256 verification. |

### 12.3 Target 15-Step End-to-End Workflow Evaluation

Evaluating the target workflow (`1 → 15`) against today's repository:
- **Steps 1, 5, 7, 13 (manual review), 14 (partial):** **Work in isolated silos** (Dispatch receives CAD incident, caller consents via SMS, dispatcher views feed, dispatcher verifies/dismisses Vision AI observation, dispatcher/TTL terminates source).
- **Steps 2 & 3 (Unified discovery):** **`PARTIALLY IMPLEMENTED`** — Siloed by panel; `VisionHttpFunction` ignores `CallerVideoProvider`, `Milestone`, `Venue/Campus/Transit`, and `Nest`.
- **Steps 4, 6, 8, 9, 10, 11, 12:** **`NOT IMPLEMENTED` / `PARTIALLY IMPLEMENTED`** — There is no Unified Live Media Service bridging ingestion to fan-out, **no dispatcher-to-responder authorization/sharing (`Step 8`)**, **no responder notifications or Field/MDT video UI (`Steps 9–10`)**, **no ABR/LL-HLS adaptation (`Step 11`)**, and **no 7-state freshness telemetry (`Step 12`)**.
- **Step 15 (Policy-compliant evidence):** **`PARTIALLY IMPLEMENTED`** — Split between `EvidenceBucket` (Governance Object Lock) and `ASSETS_BUCKET` (no Lock, no GuardDuty scan, no ingest SHA-256).

---

## 13. Security & Authorization Gaps (Part IX Step 16)

### 13.1 Video Pipeline Security Control Matrix

| Control | Status | File | Notes & Gaps |
|---|---|---|---|
| Viewer token scoped to incident + responder assignment | `PARTIALLY IMPLEMENTED` | `vision-viewer-token.ts` (incident/agency only); `kvsWebRtcService.ts` (STS channel policy) | **CRITICAL GAP:** `vision-viewer-token.ts` checks `canViewVision` (agency role) + `incidentId`, **NOT responder unit assignment**. `LiveVideoService` blocks responders outright. |
| No reusable bearer tokens in notification URLs | `IMPLEMENTED AND TESTED` (Responder) / `PARTIALLY IMPLEMENTED` (Caller) | `pushDeliveryService.ts` (Responder); `liveVideoService.ts`, `videoAssistService.ts` (Caller SMS) | Responder push omits PII/URLs/tokens. Caller SMS URLs carry one-time opaque tokens (hashed in DDB); note `LiveVideoService` tokens remain reusable across `join` calls until TTL/end. |
| Responder assignment verified before token issuance | `NOT IMPLEMENTED` | `apps/api/src/field/responder/authz.ts` (CAD only) | `assertCanAccessIncident` exists in `field/responder/authz.ts` **but is not wired to any video token endpoint**. |
| Consent checked before camera activation | `IMPLEMENTED AND TESTED` | `liveVideoService.ts:455`, `videoAssistService.ts:102`, `rapid-vision/consent.ts` | Server refuses SDP/ICE/STS issuance unless explicit caller/owner consent is recorded. |
| Session expiration enforced server-side | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts`, `videoAssistService.ts`, `ai-writer.ts` | Enforced on API requests/polls; active STS KVS credentials expire at 60m max (`DurationSeconds: 3600`) regardless of shorter session TTL (e.g. 15m) unless channel is deleted! |
| Access revocation terminates stream immediately | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts:558`, `rapid-vision/http.ts:436` | `LiveVideoService` deletes the KVS signaling channel immediately; **Vision `revokeSession` only updates DynamoDB** — active WebRTC viewers stay connected until STS expiry or browser refresh! |
| Manufacturer capability restrictions enforced | `IMPLEMENTED AND TESTED` | `packages/shared/src/vehicle-connect/`, `teslaOperationExecutor.ts` | Enforced in Vehicle Connect (`tesla-operation-policy.ts`, `DEFAULT_CAPABILITY_REGISTRY`); absent for non-VC cameras. |
| Integration kill switches for each manufacturer | `IMPLEMENTED AND TESTED` (VC) / `PARTIALLY IMPLEMENTED` (Cameras) | `teslaOperationExecutor.ts:297`, `env-api-dev.sh` | VC has global + per-OEM kill switches; Vision has `ENABLE_RAPID_VISION_RING="false"` and Wyze flag; Nest lacks per-integration emergency kill switch param in CFN. |
| Exterior-only restriction on vehicle media enforced | `IMPLEMENTED AND TESTED` (VC design) | `postScanValidator.ts` (`AUDIO_TRACK_PRESENT` reject), `tesla-operation-policy.ts` | VC participant upload policy explicitly enforces `"video_only"` (`audioPolicy: "video_only"`, rejects audio streams in `postScanValidator`). No cabin-camera classifier exists. |
| No cabin audio or interior video collected | `PARTIALLY IMPLEMENTED` | `postScanValidator.ts` (blocks VC audio tracks); `live-video-caller-client.tsx` (mandatory mic) | Enforced in VC (`postScanValidator` strips/rejects audio); **`LiveVideoCallerClient` forces `audio: true`** without separate mic opt-out (unlike `VideoAssist`). |
| Sensitive incident types excluded from public assistance | `PARTIALLY IMPLEMENTED` | `pre-arrival/preArrivalService.ts` (`RESTRICTED`) | Enforced in Pre-Arrival iQ (`cad-session-open.ts`); **missing** in `rapid-vision/http.ts` and `agencyHttp.ts` simulation match! |
| Audit log for all stream access | `PARTIALLY IMPLEMENTED` | `AuditRepository`, `liveVideoService.ts`, `vision-viewer-token.ts` | Logged for LiveVideo, VideoAssist, DVR, Vision Consent/Start/Revoke; **missing** in `vision-viewer-token.ts` (`GET /viewer-token` emits zero audit events) and vertical `/cameras/viewer-token`. |

### 13.2 Additional Security Findings
- **Hardcoded `demoProvider` in `rapid-vision/http.ts:310`:** If a non-demo camera with `consentPolicy: "ask_every_time"` exists in `VisionCamerasTable`, `POST /cameras/{id}/request-access` currently invokes `demoProvider.requestConsent(...)` instead of dispatching via `ProviderRegistry` / real owner consent notification!
- **Raw `streamArn` over WebSocket in `responderAudioAuthorizeHttp.ts:71`:** Passes `env.incidentAudioStreamArn` over WebSocket rather than issuing a scoped per-responder viewer token. This anti-pattern must **not** be repeated for responder video distribution.
- **Vision Viewer STS Role Policy:** `VisionKvsBrowserTokenRole` in `stack-app-sam-6.yaml` grants `ConnectAsViewer` across `arn:aws:kinesisvideo:*:*:channel/*/*` without channel-tag or session-policy restriction in `kvs-channel-service.ts` (verify `kvs-channel-service.ts` applies inline session policy like `kvsWebRtcService.ts`).

---

## 14. Evidence & Chain-of-Custody Gaps (Part VIII Step 15)

| Capability | Status | File | Notes |
|---|---|---|---|
| Incident-scoped recording authorization | `PARTIALLY IMPLEMENTED` | `liveVideoService.ts`, `dvr.ts` | Supported for Live Video (`kvs-ingestion`) and DVR cameras; not unified with responder-shared streams. |
| Source-specific consent check before recording | `IMPLEMENTED AND TESTED` (Caller/VC) | `liveVideoService.ts:455`, `participantHttp.ts` | Caller consent required before KVS `JoinStorageSession`; agency cameras follow `retentionPolicy`. |
| Recording indicator visible to participants | `PARTIALLY IMPLEMENTED` | `live-video-panel.tsx:266`, `video-assist-caller-client.tsx:35` | Dispatcher sees `"Cloud ingest on"`, and Video Assist text notes dispatch may save stills; **`LiveVideoCallerClient` does NOT display a live `"RECORDING IN PROGRESS"` badge when `storageMode === "kvs-ingestion"`**. |
| SHA-256 or equivalent integrity hash | `PARTIALLY IMPLEMENTED` | `postScanValidator.ts` (VC in-memory), `command-call-enhancement.ts` (`""` on media upload) | `LiveVideoService`, `VideoDVR`, and `MediaService` do **not** compute/persist SHA-256 hashes at S3 ingest/export. |
| Authoritative timestamp (not client-generated) | `IMPLEMENTED BUT UNVERIFIED` | `liveVideoService.ts`, `kvsStorageService.ts`, `command-call-enhancement.ts` | Server `nowIso()` and KVS `SERVER_TIMESTAMP` used; no cryptographic timestamp authority. |
| Original media preserved separately from previews | `PARTIALLY IMPLEMENTED` | `stack-app-sam-vehicle-connect.yaml` (`IngestBucket`/`EvidenceBucket`/`DerivedBucket`); `VisionArtifactsBucket` | Designed cleanly in undeployed VC stack; Live Video / DVR / Caller Media share `ASSETS_BUCKET` without separate derived preview isolation. |
| Secure S3 bucket with encryption | `IMPLEMENTED AND TESTED` | `stack-app-sam-features.yaml`, `stack-app-sam-6.yaml`, `stack-app-sam-vehicle-connect.yaml` | `EvidenceBucket` supports SSE-KMS (`AgencyKMSKeyArn`) or `AES256`; `ASSETS_BUCKET` uses `AES256`. |
| S3 Object Versioning | `PARTIALLY IMPLEMENTED` | `stack-app-sam-features.yaml:484`, `stack-app-sam-vehicle-connect.yaml:328` | Enabled on `EvidenceBucket`; missing on Live Video/DVR `ASSETS_BUCKET` verification. |
| S3 Object Lock | `PARTIALLY IMPLEMENTED` | `stack-app-sam-features.yaml:485`, `stack-app-sam-vehicle-connect.yaml:325` | `GOVERNANCE` (1825d) on `EvidenceBucket`; **absent** on `ASSETS_BUCKET` where Live Video MP4, DVR clips, and Caller uploads land! |
| Legal hold flag | `PARTIALLY IMPLEMENTED` | `command-call-enhancement.ts:766` | DynamoDB `status: "under_hold"` exists; **never invokes S3 `PutObjectLegalHoldCommand`** on `EvidenceBucket`! |
| Chain of custody log | `PARTIALLY IMPLEMENTED` | `command-call-enhancement.ts:666` | Logged in `EvidenceTable` for `MediaService` links and manual HTTP creates; **bypassed** by `kvsStorageService` Live Video exports and `videoDvrService` clips. |
| Malware scanning on upload | `DESIGNED BUT NOT IMPLEMENTED` | `stack-app-sam-vehicle-connect.yaml:404` (`IngestMalwareProtectionPlan`) | Zero GuardDuty or ClamAV malware scanning on active `MediaService` (`ASSETS_BUCKET`) or `EvidenceBucket` uploads. |
| Evidence access audit log | `IMPLEMENTED AND TESTED` | `command-call-enhancement.ts:873`, `liveVideoService.ts:654`, `dvr.ts:366` | Logs `EVIDENCE_ACCESSED`, `LIVE_VIDEO_PLAYBACK_ACCESSED`, `VIDEO_CLIP_DOWNLOADED`. |
| Configurable retention period | `PARTIALLY IMPLEMENTED` | `retentionPolicy.ts`, `command-call-enhancement.ts`, `dvr.ts` | Agency retention policy applied to DDB metadata; S3 `EvidenceBucket` enforces static 1825d default lock rather than per-object agency policy (`stack-app-sam-vehicle-connect.yaml` fixes this design per-object). |
| Retention purge job | `PARTIALLY IMPLEMENTED` | `vehicle-connect/platform/retention/purgeService.ts` | Tested in Vitest (`purgeService.test.ts`), **but `ScheduleV2` is `DISABLED`**, VC stack is undeployed, and core `EvidenceBucket` lacks automated purge worker. |

---

## 15. AI / Scene Intelligence Assessment (Part VIII Step 14)

Inspected `apps/api/src/rapid-vision/{ai-writer,claude-vision,kvs-frame}.ts`, `apps/api/src/rapid-vision/scene-intel/{sampler,detect-labels,classify-worker,describe-worker,scene-claude-roles,scene-incident}.ts`, and `packages/shared/src/rapid-vision/scene-intel.ts`.

| Capability | Status | File | Notes |
|---|---|---|---|
| Human-reviewed weapon alert | `IMPLEMENTED AND TESTED` | `packages/shared/src/rapid-vision/scene-intel.ts:129`, `scene-incident.ts:9` | Maps Rekognition `Weapon`/`Handgun`/`Knife`/`Firearm`/`Blade` (≥50% conf) → `VISIBLE_WEAPON` (`severity: high`) + `dispatcherCue` warning (`"an officer's firearm is not a crime"`). |
| Fight detection | `IMPLEMENTED AND TESTED` | `scene-intel.ts:140`, `detect-labels.ts` | Maps `DetectLabels` + `DetectModerationLabels` (`Fight`/`Violence`/`Assault` ≥70% or `Person>=2 + Crowd + Fist`) → `FIGHT_OR_ALTERCATION` (`critical`). |
| Person-down detection | `IMPLEMENTED AND TESTED` | `scene-intel.ts:156`, `scene-incident.ts:12` | Maps `Person Down`/`Lying`/`Collapsed`/`Unconscious`/`Falling` → `PERSON_DOWN` (`critical`). |
| Forced-entry detection | `IMPLEMENTED AND TESTED` | `scene-intel.ts:177`, `scene-incident.ts:13` | Maps `Forced Entry`/`Break In`/`Tampering`/`Burglary` or `Door + Person + Handle` → `FORCED_ENTRY` (`high`). |
| Vehicle collision detection | `IMPLEMENTED AND TESTED` | `scene-intel.ts:187`, `scene-incident.ts:15` | Maps `Accident`/`Collision`/`Crash` + vehicle label → `VEHICLE_COLLISION` (`high`). |
| Smoke and fire detection | `PARTIALLY IMPLEMENTED` | `claude-vision.ts:55`, `packages/shared/src/rapid-vision/types.ts:87-88` | `VISIBLE_SMOKE` & `VISIBLE_FIRE` exist in Claude `ai-writer` categories; **MISSING from Rekognition `classifyRekognitionLabels` (`scene-intel.ts`) and `SCENE_DETECTION_CATEGORIES` (`scene-incident.ts`)!** Proactive scene sampler will ignore `Fire`/`Smoke`/`Flame` Rekognition labels. |
| Confidence scoring | `IMPLEMENTED AND TESTED` | `scene-intel.ts:97`, `claude-vision.ts` | Bands `HIGH` (≥85), `MEDIUM` (≥60), `LOW` (<60); cooldown & `sceneIntelMinSeverity` filtering. |
| Dispatcher review before action | `IMPLEMENTED AND TESTED` | `rapid-vision/http.ts:503-565`, `scene-incident.ts`, `SceneIntelAlerts.tsx` | Mandatory human `verify`/`reject`/`dismiss`/`authorize_dispatch` actions; `modelApproved: false`, `cadCreatedBySystem: false`. |
| False-positive handling | `IMPLEMENTED AND TESTED` | `describe-worker.ts:29-49`, `scene-claude-roles.ts`, `scene-incident.ts:121` | Claude Haiku secondary frame check dismisses false positives (`status: "dismissed"`, `dismissReason: "false_positive"`); `qualifyDetection` requires `frameCount >= 2` and rejects `negativeExample`. |
| AI on caller video | `PARTIALLY IMPLEMENTED` | `CallerVideoProvider.ts` (unwired), `ai-writer.ts` | `ai-writer.ts` *can* analyze any `VisionSession` with `kvsStreamArn`/`kvsChannelName` via `extractLatestFrame`, **but `http.ts` never creates `VisionSession`s for `CallerVideoProvider`**, and `LiveVideoService` sessions are not indexed in `VisionSessionsTable`. |
| AI on fixed cameras | `IMPLEMENTED BUT UNVERIFIED` | `sampler.ts`, `ai-writer.ts`, `kvs-frame.ts` | `sampler.ts` iterates `visionStore.listCamerasForAgency` (excluding non-Vision registries unless registered in `VisionCamerasTable`). Demo cameras force mock labels (`sampler.ts:43`). Live frame extraction depends on `/opt/bin/ffmpeg` layer. |
| AI on vehicle cameras | `NOT IMPLEMENTED` | — | No vehicle camera streams exist. |
| AI on body cameras | `NOT IMPLEMENTED` | — | `live-assist` does not feed `VisionSessionsTable` or `sampler.ts`. |
| AI on drone video | `NOT IMPLEMENTED` | — | No drone video streams exist. |

### 15.1 Critical AI Guardrail Verification (All 4 Constraints Passed ✅)
- **Facial Recognition Check:** **CLEAN (`NOT IMPLEMENTED`).** Zero `CompareFaces`, `SearchFacesByImage`, or `IndexFaces` calls anywhere in the repo. The sole `detect_faces` reference (`vision/training-pipeline/face_blurrer.py`) runs offline to **blur faces for PII redaction** before training export.
- **Automated License Plate Recognition (ALPR) Check:** **CLEAN (`NOT IMPLEMENTED`).** Zero ALPR code (`"alpr"` appears only as an inbound external security webhook enum string, not implemented in Vision AI).
- **Decision-Support Classification Check:** **ENFORCED (`IMPLEMENTED AND TESTED`).** `SceneIncident` pins `label: "AUTOMATED DETECTION — UNVERIFIED"`, `modelApproved: false`, `cadCreatedBySystem: false`, and every `dispatcherCue()` explicitly instructs dispatcher confirmation before action.
- **Automated Dispatch Prohibition Check:** **ENFORCED (`IMPLEMENTED AND TESTED`).** `scene-incident.ts:281-299` strictly requires human `cadConfirmed === true && linkedCadIncidentId` and refuses system CAD creation.

---

## 16. Performance Benchmarking Plan

Before enabling iQ Vision Live Response for field responders, benchmark every transport path under realistic emergency cellular and dispatch-center load:

| Test Suite | Transport Mode | Target Environment | Key Metrics & Pass Thresholds | Load & Impairment Scenarios |
|---|---|---|---|---|
| **B1. KVS WebRTC P2P (`Storage Off`)** | Caller Smartphone (4G/5G) → KVS WebRTC → Dispatcher + 2 Responders | Real iOS Safari + Android Chrome on LTE/5G via cellular NAT (carrier CGNAT) | Join-to-first-frame `< 2.5s` (p95 `< 4.5s`); Glass-to-glass latency `< 800ms`; ICE connection success `≥ 98%` | TURN relay forced (`iceTransportPolicy: "relay"`); 50% uplink packet drop bursts; 2 Mbps → 400 kbps throttle |
| **B2. KVS Storage Ingest + Playback** | Caller (`JoinStorageSession`) → KVS Stream → Dispatcher + Responders + S3 Export | Account `158961537080` staging with `FfmpegLayerArn` + `LIVE_VIDEO_KVS_STORAGE_ATTACH_TO_CHANNEL=true` | `JoinStorageSession` first-frame `< 3.5s`; S3 `GetClip` MP4 export completion `< 20s` post-hangup; zero dropped segments | 5-min & 15-min continuous streams; sudden caller backgrounding/kill; mid-call Wi-Fi → LTE switch |
| **B3. Multi-Viewer Fan-Out & LL-HLS Fallback** | Single Producer (KVS/MediaLive) → MediaPackage v2 / CloudFront LL-HLS → 10 / 50 / 250 Responders + EOC | Staging MediaLive/MediaPackage v2 + `hls.js` (`lowLatencyMode: true`) | LL-HLS glass-to-glass `< 3.5s` (p95 `< 5s`); WebRTC→LL-HLS auto-failover `< 4s`; zero origin 5xx at 250 concurrent viewers | Simulated WebRTC UDP block (corporate firewall); rapid bitrate ramp 1080p → 360p; 500 kbps LTE degradation |
| **B4. RTSP / ON-PREM Bridge & PTZ** | IP Camera (1080p H.264) → `media-bridge` GStreamer `kvssink` → KVS → VideoWall + PTZ Relay | Staging VPC + local ONVIF camera simulator | RTSP→KVS glass-to-glass `< 1.5s`; PTZ command round-trip `< 400ms` (p95 `< 750ms`); 16-tile `4x4` wall CPU `< 65%` | 24-hour soak test for `kvssink` memory leaks & automatic RTSP reconnect after camera reboot |
| **B5. Live Transcribe & AI Scene Intel** | KVS HLS → `VisionTranscriptWorker` (`ffmpeg` + Transcribe) & `sampler` (`Rekognition` + Claude) | Account `158961537080` staging (`VISION_TRANSCRIPT_MOCK=false`) | Caption end-to-end lag `< 3.5s`; AI frame cycle `< 6s` (Rekognition + Haiku/Sonnet); 13-min continuation zero gap | 30-min incident stress test; noisy siren/wind background audio; simultaneous 10 active AI sessions |
| **B6. Mobile Handset Resource & Safety** | Web/iOS/Android Responder App watching 1x Live Scene + Map + Transcript | Low/mid-tier Android + iPhone 13/15 on LTE | Battery drain `< 12% / 30 min`; thermal throttling = none; audio-only fallback triggers automatically when moving/locked | Screen lock/unlock cycle, incoming voice call interruption, Bluetooth headset routing (`setSinkId`) |

---

## 17. AWS Cost Projections

### 17.1 Baseline Unit Economics (`us-east-1` On-Demand Public Rates — Estimates Only)
- **KVS WebRTC Signaling + TURN:** ~$0.03 / 1M signaling messages (~$0.0005/min) + **$0.12 / GB TURN media relay** (critical driver when carrier CGNAT forces TURN for 2+ viewers).
- **KVS Video Streams (Ingestion + Storage + Archived HLS):** ~$0.0085/GB ingested + ~$0.023/GB-month stored + ~$0.0119/GB HLS/GetClip egress.
- **MediaLive + MediaPackage v2 LL-HLS Fan-Out (P1 addition for ≥10 viewers/stream or EOC):**
  - *Important cost trap:* Always-on MediaLive HD channels cost ~$1.40–$2.50/hr (~$1,000+/mo each if left idle). **Must spin up per-active-incident on demand** (~$0.035/min single-pipeline HD pass-through/ABR), plus MediaPackage v2 ingest/packaging (~$0.05/GB) + CloudFront egress ($0.085/GB first 10 TB).
- **S3 Evidence + GuardDuty S3 Malware Scan:** S3 Standard ~$0.023/GB-mo + GuardDuty S3 scan ~$0.60/GB scanned.
- **Scene Intelligence + Captions:** Transcribe Streaming ~$0.024/min; Rekognition `DetectLabels` + `DetectModerationLabels` ~$0.002/frame ($0.001 × 2 APIs); Claude Sonnet/Haiku ~3–5k input + 300 output tokens ≈ $0.015/frame cycle.

### 17.2 Scenario Modeling (Monthly Estimates — `us-east-1`)

**Assumptions:** Avg emergency video stream = 1.5 Mbps (~0.675 GB/hr/stream); avg incident live video session = 12 min (0.135 GB ingested/session); 60% of WebRTC sessions use TURN; AI scene analysis samples 1 frame / 15s during active streams (48 frames/session) + Transcribe runs on 50% of active streams.

#### Dimension A — By Agency Scale (Typical PSAP/Vertical Deployment)
| Tier | Agencies | Avg Active Incidents / Mo | Avg Live Video Sessions / Mo (20% of incidents) | Viewers / Session | KVS WebRTC + Storage + S3/GD | Transcribe + AI Scene Intel | MediaLive/Pkg LL-HLS (On-Demand P1) | Est. Monthly AWS Total |
|---|---|---|---|---|---|---|---|---|
| **1 Agency** | 1 | 3,000 | 600 (120 hrs) | 1 disp + 2 resp (WebRTC) | ~$115 | ~$590 *(if AI on all 600)* / ~$120 *(20% AI)* | ~$95 *(if LL-HLS used)* | **$235 – $800 / mo** |
| **10 Agencies** | 10 | 30,000 | 6,000 (1,200 hrs) | 1 disp + 3 resp | ~$1,450 | ~$1,200 – $5,900 | ~$850 | **$3,500 – $8,200 / mo** |
| **100 Agencies** | 100 | 300,000 | 60,000 (12,000 hrs) | 1 disp + 4 resp + EOC | ~$17,200 | ~$12,000 – $59,000 | ~$8,200 | **$37,400 – $84,400 / mo** |

#### Dimension B — By Vehicle Connect / Community Participant Pool
*(Assumes enrolled participants receive push/SMS only when an eligible incident occurs within 500m and upload or stream in ~0.5% of incident-matches per month; DynamoDB PITR + GuardDuty + S3 retention included.)*
| Participants | Baseline DDB + Cognito + Storage/Mo | Match Requests & Notifications/Mo (SMS @ $0.0079 + SNS Push) | Accepted Video Uploads / Streams (50 MB avg) | GuardDuty Scan + Evidence S3 Retention (5 yr growth) | Est. Monthly AWS Total |
|---|---|---|---|---|---|
| **1,000 Participants** | ~$35 | ~$15 (mostly push / low SMS) | ~25 uploads / mo (1.25 GB) | ~$2 | **~$52 / mo** |
| **10,000 Participants** | ~$110 | ~$140 | ~250 uploads / mo (12.5 GB) | ~$12 | **~$262 / mo** |
| **100,000 Participants** | ~$680 | ~$1,350 | ~2,500 uploads / mo (125 GB) | ~$105 | **~$2,135 / mo** |

#### Dimension C — By Sustained Concurrent Streams (Peak / Major Event / EOC)
*(Assumes sustained concurrency 24×7 equivalent or peak load calculation expressed as monthly run-rate at 3 viewers/stream via WebRTC vs 20 viewers/stream via LL-HLS.)*
| Concurrent Streams | Monthly Stream Hours | WebRTC TURN + Signaling (3 viewers/stream) | LL-HLS On-Demand Pipeline (MediaLive + MediaPkg v2 + CloudFront @ 20 viewers/stream) | Optional AI + Transcribe on All Streams | Est. Monthly Run-Rate (Video Delivery Only) |
|---|---|---|---|---|---|
| **10 Concurrent** | 7,300 hrs | ~$1,850 | ~$3,200 | ~$22,000 | **$1,850 – $3,200 / mo** |
| **100 Concurrent** | 73,000 hrs | ~$18,500 | ~$29,500 | ~$220,000 | **$18,500 – $29,500 / mo** |
| **1,000 Concurrent** | 730,000 hrs | ~$185,000 | ~$275,000 *(CloudFront volume discounts apply)* | ~$2.2M *(throttle/gate AI strictly to active high-priority scenes)* | **$185,000 – $275,000 / mo** |

> **Cost Optimization Critical Finding:** Running Bedrock Claude Sonnet + Transcribe continuously across 100% of streams dominates AWS spend (~85% of bill at high concurrency). **Enforce strict `assertAIGateFeature` throttling, 15–30s frame intervals, motion/Rekognition gating (`sampler.ts`), and dispatcher opt-in AI toggles** before scaling concurrent streams.

---

## 18. External Approval Dependencies

| Integration / Dependency | Approving Authority | Blocking Items | Required Action Before Enabling |
|---|---|---|---|
| **Tesla Fleet API & Emergency Use** | Tesla Partner / Legal Team | `TESLA_EMERGENCY_USE_APPROVED="false"`, zero active OAuth app, `live_camera_access` endpoint `null` | Execute Tesla developer/partner agreement, written emergency-use approval, upload real secrets, dual-control `manufacturerApprovalService` record |
| **Other OEMs (Rivian, GM/OnStar, Ford, BMW, MB, Toyota, etc.)** | Respective Vehicle OEMs | Zero API contracts, consumer-app camera restrictions | Commercial/public-safety partner MOUs + written emergency-use authorization |
| **Vehicle Connect Dedicated 10DLC / Toll-Free SMS** | The Campaign Registry (TCR) & Carriers | `VEHICLE_CONNECT_SMS_ENABLED` pinned `false` (`ADR-VC-006`, `ADR-VC-008`) | Register dedicated Vehicle Connect campaign (`connect.nexcortiq.us`) isolated from Pre-Arrival iQ (`+13198358230`) |
| **Body-Worn Cameras (Axon, Getac, Motorola)** | Axon / Getac / Motorola Partner Programs | `PendingVendorAuthorizationProvider` stubs | Execute vendor API/SDK licensing & PSAP mutual data agreements |
| **Video Telematics & Fleet (flespi, Surfsight, Samsara, Motive, Geotab)** | Telematics Vendors + Fleet Owners | Zero vendor API agreements or emergency redistribution terms | Commercial API agreements + fleet admin emergency sharing addendum |
| **Wyze Integration** | Internal Security / Wyze Secret Owner | `ENABLE_WYZE_CAMERAS=false` in `env-api-dev.sh` | Rotate compromised/pending Wyze secrets in Secrets Manager (`nexcortiq-project-boundary.mdc`) |
| **Ring Integration** | Suspended Policy | `ENABLE_RAPID_VISION_RING="false"` | **Remains suspended — do not enable** |
| **Smartcar / High Mobility / RapidSOS (PSAP)** | Smartcar / High Mobility / RapidSOS | Commercial non-emergency vs emergency-use restrictions | Obtain written emergency-dispatch authorization; never use developer keys in prod |
| **Cross-Account CAD EventBridge & AI Bus** | Founder / AWS Account Admin (`158961537080` & `621957412915`) | `CORE_EVENT_BUS_ENABLED: 'false'` in CAD `stack-api.yaml` | Complete Activation Steps 1–4 in `nexcortiq-project-boundary.mdc` + sign agency CJIS Information Security Addendum |
| **Staging Deployment of `stack-app-sam-vehicle-connect.yaml`** | Founder / AWS Release Approval | Template excluded from `infra/template.yaml`; GuardDuty & retention rules `DISABLED` | Approve staging changeset, verify throwaway Object Lock bucket (`EnableEvidenceObjectLockGovernance`), validate `check-iam-novalue-resources.py` |
| **iOS / Android App Store Live Video & Push Entitlements** | Apple App Review / Google Play | Video & background audio/push justification for Field responders | Update App Store / Play Store privacy disclosures & APNs/FCM payload policies |
| **Agency Legal / CJIS / Recording Consent Policies** | Pilot PSAP Legal & State Wiretap Compliance | State two-party consent laws (audio vs video-only), agency retention policies | Per-agency `allowMicrophone` defaults, updated caller consent banner disclosing recording + responder sharing |

---

## 19. Recommended Implementation Phases (P0–P4)

- **Phase 0 (P0) — Existing Platform Completion & Responder Video MVP:**
  - Verify `LiveVideoService` KVS `JoinStorageSession` + `VisionStreamPlayer` browser E2E (`VIDEO_GATEWAYS_E2E.md §3 & §6`).
  - Build **Dispatcher-to-Responder Video Distribution Plane**: grant/revoke table (`IncidentVideoGrants`), `ResponderAuthzService` enforcement inside viewer-token issuance, dispatcher `"Share to Assigned Responders"` & `"Revoke"` UI + `"Active Viewers"` counter, and WS push (`live-response.stream.shared` / `revoked`).
  - Mount **`Live Scene` Video Panel** in `ResponderIncidentDashboard` (Web), `ResponderIncidentDetailView.swift` (iOS), and `assignment/[id].tsx` (Android) with `"Authorized incident access only"` and driving-safety interlock (audio-first/locked-screen safety).
  - Unify `VisionHttpFunction` via `ProviderRegistry` so **Caller Live Video V2** (`CallerVideoProvider`), **Agency Fixed/Vertical Cameras**, **Milestone**, and **Nest** appear in one incident camera list; replace hardcoded `demoProvider` call on non-demo cameras.
  - Remediate critical security/evidence gaps: write audit events in `vision-viewer-token.ts`, add S3 `PutObjectLegalHoldCommand` + SHA-256 checksum on `LiveVideo`/`MediaService` uploads, and add `VISIBLE_SMOKE`/`VISIBLE_FIRE` rules to `classifyRekognitionLabels`.

- **Phase 1 (P1) — Resilient Delivery, Scale & Stream Freshness:**
  - Deploy **MediaLive + MediaPackage v2 LL-HLS on-demand fan-out** (triggered only when ≥2–3 viewers or responders attach, or on WebRTC ICE failure) + CloudFront signed URLs.
  - Upgrade `KVSWebRTCPlayer` / `VisionStreamPlayer` into a unified **`ResilientLivePlayer`** supporting: (a) **WebRTC → LL-HLS → HLS → Last Verified Frame** transport fallback chain, (b) unique per-viewer `clientId` (fixing tab/viewer collision), (c) exponential backoff + ICE restart on cellular handoff, (d) full **7-state Stream Freshness badge** (`LIVE`, `DELAYED LIVE`, `RECONNECTING`, `DEGRADED`, `LAST AVAILABLE FRAME`, `RECORDED`, `OFFLINE`), and (e) **Picture-in-Picture**.
  - Move all caller/DVR/live-video evidence exports from `ASSETS_BUCKET` into `EvidenceBucket` (Governance Object Lock + GuardDuty S3 Malware Protection).
  - Activate cross-account EventBridge (`CORE_EVENT_BUS_ENABLED` with human signoff) and add **CAD-triggered pre-authorized camera discovery** (with sensitive-incident exclusion) on `incident.created`.

- **Phase 2 (P2) — Expanded Camera Sources (Fixed, Community, Dashcams, Telematics):**
  - Add DynamoDB Geohash/H3 + directional FOV cone (`azimuth`, `fovDegrees`) camera registry indexing across municipal/traffic/campus/transit/milestone cameras.
  - Enable `stack-app-sam-vehicle-connect.yaml` in **staging** with DynamoDB/S3/GuardDuty/ffprobe container wiring for **Method F (Smartphone Live Video via VC)** and **Method G (Validated Recorded Upload)**.
  - Build **Method B (BlackVue/Nextbase/Nexar)** and **Method C (`flespi` / `Lytx Surfsight`)** adapters behind `CameraProvider` + per-vendor kill switches and explicit owner/fleet consent.

- **Phase 3 (P3) — Advanced Sources (SRT Ingest, Drones, Body Cameras, EOC):**
  - Stand up **AWS Elemental MediaConnect SRT listener / RTMPS ingest** → KVS / MediaLive for drones (`Skydio`, `BRINC`, `DJI FlightHub 2` cloud relay) and mobile encoders.
  - Complete **Body-Worn Camera** vendor integrations (`Axon Respond`, `Getac`, `Motorola`) upon signed vendor SDK agreements and mount real player inside `LiveCameraFeed.tsx`.
  - Build **Command Post / EOC Multi-Agency Video Room** (time-boxed cross-agency grants, 100+ viewer LL-HLS CloudFront scaling, dispatcher annotations).

- **Phase 4 (P4) — Direct Vehicle Manufacturer Partnerships:**
  - Subject to signed OEM emergency-use addenda and verified OEM streaming APIs: activate **Tesla** OAuth/location/telemetry + fleet partnerships (**GM/OnStar**, **Rivian**, **Toyota**, **Samsara/Motive** fleet portals), strictly upholding exterior-only enforcement, 12-layer authorization, and privacy fences.

---

## 20. Prioritized Engineering Backlog

| ID | Phase | Work Item | Repo / Stack Target | Dependencies | Est. Effort |
|---|---|---|---|---|---|
| **LV-01** | **P0** | Verify `JoinStorageSession` & `VisionStreamPlayer` E2E in staging/prod (`VIDEO_GATEWAYS_E2E.md §3 & §6`) + fix `clientId` collision in `KVSWebRTCPlayer` | `apps/web`, `158961537080` | Staging/prod test session | 2–3 days |
| **LV-02** | **P0** | Build `IncidentVideoGrant` store + Dispatcher `Share` / `Revoke` / `Active Viewers` APIs + `ResponderAuthzService` check on viewer-token issuance + `auditRepo` on `vision-viewer-token.ts` | `apps/api` (`stack-app-sam-5`, `stack-app-sam-6`) | `ResponderAuthzService` | 5 days |
| **LV-03** | **P0** | Add `Live Scene` video panel + `Dispatcher Update` banner + `live-response.stream.shared/revoked` WS listener to Web `ResponderIncidentDashboard` | `apps/web` | LV-02 | 4 days |
| **LV-04** | **P0** | Add Native KVS WebRTC / HLS `Live Scene` view + driving-safety interlock to iOS (`ResponderIncidentDetailView.swift`) and Android (`assignment/[id].tsx`) | `apps/ios-mobile`, `apps/android-mobile` | LV-02 | 6–8 days |
| **LV-05** | **P0** | Wire `ProviderRegistry` (`CallerVideoProvider`, `Nest`, `Vertical/Milestone`) into `rapid-vision/http.ts`; remove hardcoded `demoProvider` consent call; add `VISIBLE_SMOKE`/`VISIBLE_FIRE` to `scene-intel.ts` | `apps/api`, `packages/shared` | None | 4 days |
| **LV-06** | **P0** | Add caller `LiveVideoCallerClient` camera-switch + recording badge; fix `VideoAssistCallerClient` photo fallback to upload via `MediaService`; wire `PutObjectLegalHoldCommand` + SHA-256 on `EvidenceBucket` | `apps/web`, `apps/api` | None | 4 days |
| **LV-07** | **P1** | Build `ResilientLivePlayer` (WebRTC → LL-HLS → HLS → Last Frame, 7-state freshness indicator, cellular ICE restart, exponential backoff, PiP) | `apps/web` | LV-08 | 5 days |
| **LV-08** | **P1** | Provision on-demand MediaLive + MediaPackage v2 LL-HLS + CloudFront signed URLs for multi-responder & EOC scale | `infra/` (`stack-app-sam-5`/new media stack) | Infra review (`check-iam-novalue`, `<200KB`) | 8–10 days |
| **LV-09** | **P1** | Enable GuardDuty S3 Malware Protection on `EvidenceBucket` & migrate Live Video / DVR / Caller Media exports off `ASSETS_BUCKET` | `infra/nested/stack-app-sam-features.yaml`, `apps/api` | SecOps review | 4 days |
| **LV-10** | **P1** | Implement CAD `incident.created` automatic camera proximity & pre-authorized source discovery + sensitive-incident exclusion + cross-account EventBridge activation | `apps/api`, `nexcortiq-cad` (human step) | Boundary Activation Step 4 | 5 days |
| **LV-11** | **P2** | Spatial Geohash/H3 + FOV cone (`azimuth`, `fovDegrees`) camera registry indexing + unified agency camera health probe | `apps/api`, `infra/nested/stack-data-layer.yaml` | Shard headroom check | 6 days |
| **LV-12** | **P2** | Deploy `stack-app-sam-vehicle-connect.yaml` to staging; implement Dynamo/S3/ffprobe adapters for Methods F & G | `apps/api/src/vehicle-connect/`, `infra/` | Founder staging approval | 8–10 days |
| **LV-13** | **P2** | Integrate `flespi` & `Lytx Surfsight` video telematics + BlackVue/Nextbase dashcam adapters | `apps/api`, `packages/shared` | Vendor API agreements | 10–15 days |
| **LV-14** | **P3** | Provision AWS Elemental MediaConnect SRT + RTMPS ingest + drone adapters (`Skydio`/`BRINC`/`DJI FlightHub 2`) | `infra/`, `apps/api` | Vendor cloud APIs | 10–12 days |
| **LV-15** | **P3** | Implement Axon/Getac/Motorola BWC providers + mount real WebRTC player in `LiveCameraFeed.tsx` + EOC multi-agency room | `apps/api`, `apps/web` | Vendor SDK agreements | 12–18 days |
| **LV-16** | **P4** | Activate Tesla & OEM partnerships (GM/OnStar, Rivian, Samsara/Motive) | `apps/api/src/vehicle-connect/` | Written OEM emergency-use approval | 15+ days/OEM |

---

## 21. Recommended First Implementation Milestone

**Milestone P0.1 — Authorized Caller-to-Dispatcher-to-Responder Live Scene MVP (`LV-01` + `LV-02` + `LV-03`)**

**Why This First:**
1. **Delivers the exact core mission ("See the scene before you arrive") with zero external approvals** — smartphone caller live video (`LiveVideoService`), KVS signaling/storage, and responder incident/assignment authorization (`ResponderAuthzService`) **already exist** in Account `158961537080`.
2. **Closes the single biggest product gap:** Today, a caller streams live video to a dispatcher, and an en-route responder sees a map and transcript on `ResponderIncidentDashboard`, yet **the dispatcher cannot share that live stream to the assigned responder**.
3. **Concrete Scope (2-week sprint):**
   - Enforce `ResponderAuthzService.assertCanAccessIncident` + explicit `IncidentVideoGrant` check on a new responder viewer-token endpoint (`GET /api/field/responder/incidents/{incidentId}/video/{sessionId}/viewer-token`) with audit logging.
   - Add dispatcher **"Share with Assigned Units" / "Revoke Access" / "Active Viewers"** controls in `LiveVideoPanel` / `RapidVisionPanel` emitting WebSocket `live-response.stream.shared` / `revoked`.
   - Mount a **read-only `Live Scene` player card** inside `ResponderIncidentDashboard.tsx` (fixing `clientId` uniqueness and capturing basic stream connection state) matching the founder's `Incident #2026-08427` target UI.

---

## 22. Components Safe to Reuse Without Modification

These components are well-architected, agency-scoped, tested, and ready for direct reuse by iQ Vision — Live Response:

1. **`apps/api/src/field/responder/authz.ts` (`ResponderAuthzService`):** 6-layer responder authorization + `assertCanAccessIncident` + session epoch invalidation.
2. **`apps/api/src/field/responder/pushDeliveryService.ts`:** Redacted APNs/FCM lock-screen push pipeline (reuse transport for sanitized *"Live Scene shared for Incident #..."* alert without embedding URLs/tokens).
3. **`apps/api/src/services/kvsWebRtcService.ts` & `kvsStorageService.ts`:** STS scoped-policy KVS WebRTC token minting, channel cleanup, `JoinStorageSession` stream attachment, and S3 clip export mechanics.
4. **`apps/api/src/lib/webrtcIceServers.ts`:** Fail-closed TURN Secrets Manager resolution for non-KVS P2P sessions.
5. **`apps/api/src/rapid-vision/scene-intel/{detect-labels,classify-worker,describe-worker,scene-claude-roles,scene-incident}.ts`:** Human-in-the-loop Rekognition + Haiku filter + Sonnet narrative pipeline (`cadCreatedBySystem: false`, `modelApproved: false`).
6. **`apps/api/src/vehicle-connect/tesla/teslaOperationExecutor.ts` & `packages/shared/src/vehicle-connect/`:** 12-layer camera authorization model, fail-closed gate evaluator, and prohibition allowlist patterns.
7. **`apps/api/src/vehicle-connect/platform/media/postScanValidator.ts` & `retention/purgeService.ts`:** Domain logic for GuardDuty post-scan verification, audio-track rejection, SHA-256 verification, and Governance Object Lock / legal-hold purge protection.
8. **`apps/api/src/repositories/auditRepository.ts` & `TenantAccessGuard` (`packages/security`):** Agency-scoped tenant boundaries and CJIS audit trail.

---

## 23. Components That Must Not Be Modified

In accordance with `.cursor/rules/nexcortiq-project-boundary.mdc`, `.cursor/rules/`, and production safety boundaries:

1. **All files in `/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD` (AWS Account `621957412915`):** Strictly **READ ONLY**; Core Platform (`158961537080`) must never push outbound EventBridge events back to `621957412915` or share `rc-places-dev`, `rc-tracker-dev`, or `rc-geofences-dev`.
2. **Core 911 Call Transfer (`TRANSFER_911`):** Immutable across Nexiq / Pre-Arrival / Live Video; cannot be suppressed by any video/config flag.
3. **Pinpoint Origination `+13198358230` & 10DLC Campaign Registration:** Owned exclusively by Pre-Arrival iQ (`158961537080`). Vehicle Connect and new responder SMS paths must never send on or alter `+13198358230`.
4. **Cognito User Pool `us-east-1_0z6tA6WBs` MFA / Password Policies & Isolation:** Never merge Vehicle Connect public participants (`ParticipantUserPool`) into the agency pool.
5. **Ring & Wyze Suspensions:** Do not enable `ENABLE_RAPID_VISION_RING` (suspended) or `ENABLE_WYZE_CAMERAS` in `env-api-dev.sh` (pending secret rotation).
6. **Tesla & Vehicle Connect Fail-Closed Parameters:** Keep all 22 flags `false` and `AllowedValues: ["false"]` on Tesla flags in `stack-app-sam-vehicle-connect.yaml` until written OEM authorization and human approval.
7. **`VISION_TRANSCRIPT_MOCK=true` in non-prod until E2E browser smoke passes** (and do not touch production `rapid-cortex-dev` Lambda env vars for Nexiq, Rapid Vision, or RC Translate without explicit human authorization).
8. **`AI Services Private API Gateway` resource policy & `/nexcortiq/prod/` SSM paths:** Do not broaden `/ai/*` scopes or mutate production SSM hierarchies.

---

## 24. Outstanding Architecture Decisions

Founder / Architecture Board sign-off is required on these 7 decisions before P0/P1 implementation begins:

| # | Architecture Decision | Options | Recommendation & Tradeoffs |
|---|---|---|---|
| **AD-1** | **Responder Fan-Out Architecture (1–5 viewers vs. ≥10 viewers / EOC)** | **(A)** KVS WebRTC direct `SINGLE_MASTER` only vs. **(B)** Hybrid: KVS WebRTC for `≤3` viewers (dispatcher + 1–2 units) + **on-demand MediaLive/MediaPackage v2 LL-HLS** when viewer count `≥4` or WebRTC ICE fails | **Recommend (B) Hybrid.** KVS `SINGLE_MASTER` saturates a caller's smartphone LTE uplink beyond 3–4 concurrent peers; MediaLive/LL-HLS scales safely to 50–1,000 EOC/mutual-aid viewers at ~2–3s latency while keeping `<1s` WebRTC for initial units. |
| **AD-2** | **Caller Video Consolidation (`LiveVideoService` vs. `VideoAssistService` vs. `RapidVision`)** | **(A)** Maintain 3 independent caller video pipelines vs. **(B)** Make `LiveVideoService` (KVS V2) the single caller live-video backend (porting `VideoAssist`'s camera-switch & optional-mic UX), invoke it via `CallerVideoProvider` inside Unified Vision, and deprecate `VideoAssist` P2P | **Recommend (B) Unify onto `LiveVideoService` + `CallerVideoProvider`.** Eliminates duplicate TURN infrastructure, enables server-side recording & AI captions on caller video, and retains existing `VideoAssist` code untouched until migration completes. |
| **AD-3** | **Media Evidence Bucket Consolidation** | **(A)** Keep Live Video MP4 / DVR / Caller Uploads in `ASSETS_BUCKET` vs. **(B)** Write/promote all incident video evidence into **`EvidenceBucket`** (`stack-app-sam-features.yaml`) with GuardDuty malware scan + `PutObjectLegalHoldCommand` + SHA-256 | **Recommend (B).** `ASSETS_BUCKET` lacks Object Lock and malware protection; CJIS chain-of-custody requires immutable versioning, GuardDuty scanning, and S3 Object Legal Hold parity across all incident media. |
| **AD-4** | **Cross-Account CAD Camera Trigger Flow (`621957412915` → `158961537080`)** | **(A)** Require CAD operator manual search in Core UI vs. **(B)** Execute Boundary Step 4 (`CORE_EVENT_BUS_ENABLED=true` on `nexcortiq.cad` EventBridge) so CAD `incident.created` triggers automatic camera proximity matching in Core Account | **Recommend (B) after Boundary Steps 1–4 signoff.** Required for *"See the scene before you arrive"* when CAD is running in `621957412915`, with strict sensitive-incident exclusion and no outbound events back to `621957412915`. |
| **AD-5** | **Driving Safety Enforcement Policy on MDT / Mobile Field** | **(A)** Static text banner only (`nexcortiq-cad` style) vs. **(B)** Velocity/GPS motion interlock (auto-collapse video to audio-only + dispatcher summary above 10 mph, overrideable only by passenger/MDT unit attestation) | **Recommend (B).** Critical liability and responder safety requirement before shipping live video to patrol cars / mobile phones. |
| **AD-6** | **Screen Broadcasting (Method E) Strategic Go/No-Go** | **(A)** Invest in native `ReplayKit`/`MediaProjection` companion app for OEM screen broadcast vs. **(B)** Deprioritize Method E permanently in favor of **Method F (Browser Smartphone Live Video)** + **Method G (Recorded Upload)** + **Method C (`flespi`/`Surfsight`)** | **Recommend (B).** Native DRM blackouts, OS background limits, PII leaks, and OEM ToS risks make Method E brittle compared to browser WebRTC and recorded dashcam uploads. |
| **AD-7** | **Immediate-Stop Token Revocation Enforcement** | **(A)** Rely on DB status check + 60m STS expiration vs. **(B)** Issue short 15-min STS tokens + force signaling channel closure / WebSocket control kill (`session.revoked`) + LL-HLS signed-URL short TTL (`≤60s`) | **Recommend (B).** Essential so revoking a responder or an owner withdrawing consent cuts live media delivery within seconds, not up to 1 hour later. |

---

*End of Read-Only Assessment Report — Saved to `docs/vision/live-response/ASSESSMENT.md`*
