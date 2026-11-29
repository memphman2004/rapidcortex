import MapKit
import SwiftUI

struct ResponderIncidentDetailView: View {
    let assignment: ResponderAssignmentDTO
    @ObservedObject var store = FieldBootstrapStore.shared
    @ObservedObject var outbox = EncryptedOutboxStore.shared

    @State private var projection: ResponderIncidentProjectionDTO?
    @State private var messages: [ResponderMessageDTO] = []
    @State private var transcript: [ResponderTranscriptTurnDTO] = []
    @State private var draftMessage = ""
    @State private var isLoading = true
    @State private var isSendingMessage = false

    private var liveAssignment: ResponderAssignmentDTO {
        store.assignments.first(where: { $0.assignmentId == assignment.assignmentId }) ?? assignment
    }

    private var canViewTranscript: Bool {
        store.grantedPermissions.contains("responder.transcripts.view")
    }

    private var canSendMessages: Bool {
        store.grantedPermissions.contains("responder.messages.send")
    }

    var body: some View {
        ZStack {
            RCTheme.adaptiveBg.ignoresSafeArea()

            VStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        incidentHeaderCard
                        if let alerts = projection?.safetyAlerts, !alerts.isEmpty {
                            safetyAlertsCard(alerts)
                        }
                        if let preArrival = projection?.preArrival, preArrival.active {
                            preArrivalCard(preArrival)
                        }
                        dispatcherNotesCard
                        assignedUnitsCard
                        if let proj = projection {
                            explicitSensitiveCardsIfPermitted(proj)
                        }
                        if canViewTranscript && !transcript.isEmpty {
                            transcriptCard
                        }
                        incidentMessagesCard
                    }
                    .padding(16)
                }
                .refreshable {
                    await loadAll()
                }

                ResponderStatusDock(assignment: liveAssignment)
            }
        }
        .navigationTitle(projection?.incidentNumber ?? projection?.displayMobileCode ?? assignment.mobileIncidentCode)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadAll()
        }
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }

        async let projTask = try? RCAPIClient.shared.fetchResponderIncident(incidentId: assignment.incidentId)
        async let msgTask = try? RCAPIClient.shared.listResponderIncidentMessages(incidentId: assignment.incidentId)

        if let p = await projTask {
            projection = p
        }
        if let m = await msgTask {
            messages = m
        }
        if canViewTranscript {
            if let segs = try? await RCAPIClient.shared.fetchResponderIncidentTranscript(incidentId: assignment.incidentId) {
                transcript = segs
            }
        }
    }

    private var incidentHeaderCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                RCBadge(
                    label: (projection?.priority ?? liveAssignment.priority ?? "MODERATE").uppercased(),
                    tone: .danger,
                    small: true
                )
                Text(projection?.incidentType ?? liveAssignment.incidentTypeSummary ?? "Incident")
                    .font(.system(size: 19, weight: .heavy))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
                Spacer()
            }

            let address = projection?.location.addressLine ?? liveAssignment.locationSummary ?? "Address pending from dispatch"
            Text(address)
                .font(.system(size: 16, weight: .semibold))
                .foregroundColor(RCTheme.adaptiveTextPrimary)

            if let bldg = projection?.location.building, !bldg.isEmpty {
                Text("Building: \(bldg)\(projection?.location.floor.map { " • Floor \($0)" } ?? "")")
                    .font(.system(size: 14))
                    .foregroundColor(RCTheme.adaptiveTextSecondary)
            }

            if let lat = projection?.location.latitude, let lng = projection?.location.longitude {
                Button {
                    openInAppleMaps(lat: lat, lng: lng, label: address)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.triangle.turn.up.right.diamond.fill")
                        Text("Navigate in Maps")
                            .font(.system(size: 15, weight: .bold))
                    }
                    .foregroundColor(.black)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RCTheme.minResponderTouchHeight)
                    .background(RCTheme.amber)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding(16)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private func safetyAlertsCard(_ alerts: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.shield.fill")
                    .foregroundColor(RCTheme.danger)
                Text("SCENE SAFETY ALERTS")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundColor(RCTheme.danger)
            }
            ForEach(alerts, id: \.self) { alert in
                Text("• \(alert)")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RCTheme.danger.opacity(0.12))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.danger, lineWidth: 1)
        )
    }

    private func preArrivalCard(_ pa: ResponderPreArrivalStatusDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "antenna.radiowaves.left.and.right")
                    .foregroundColor(RCTheme.success)
                Text("PRE-ARRIVAL iQ ACTIVE")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundColor(RCTheme.success)
                Spacer()
                if let eta = pa.etaMinutes {
                    Text("ETA \(eta) min")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
            }
            Text("SMS Delivered: \(pa.smsDelivered ? "Yes" : "Pending") • Instructions Sent: \(pa.instructionsSentCount) • Caller Replies: \(pa.callerReplyCount)")
                .font(.system(size: 13))
                .foregroundColor(RCTheme.adaptiveTextSecondary)
        }
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.success.opacity(0.6), lineWidth: 1)
        )
    }

    private var dispatcherNotesCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("DISPATCHER NOTES")
                .font(.system(size: 12, weight: .heavy))
                .foregroundColor(RCTheme.adaptiveTextSecondary)

            let notes = projection?.dispatcherNotes ?? []
            if notes.isEmpty, let single = liveAssignment.dispatcherNote, !single.isEmpty {
                Text(single)
                    .font(.system(size: 14))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
            } else if notes.isEmpty {
                Text("No dispatcher notes posted yet.")
                    .font(.system(size: 13))
                    .foregroundColor(RCTheme.adaptiveTextSecondary)
            } else {
                ForEach(notes) { note in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(note.text)
                            .font(.system(size: 14))
                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                        Text("\(note.authorLabel ?? "Dispatch") • \(note.createdAt)")
                            .font(.system(size: 11))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)
                    }
                    .padding(.vertical, 4)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private var assignedUnitsCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("ASSIGNED UNITS")
                .font(.system(size: 12, weight: .heavy))
                .foregroundColor(RCTheme.adaptiveTextSecondary)

            let units = projection?.assignedUnits ?? []
            if units.isEmpty {
                Text("Unit \(liveAssignment.callSign ?? liveAssignment.unitId) — \(liveAssignment.confirmedState.label)")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
            } else {
                ForEach(units) { u in
                    HStack {
                        Text(u.callSign ?? u.unitId)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                        if u.isCurrentUserUnit {
                            Text("(YOU)")
                                .font(.system(size: 11, weight: .heavy))
                                .foregroundColor(RCTheme.amber)
                        }
                        Spacer()
                        Text(u.confirmedState.label)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)
                    }
                    .padding(.vertical, 3)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    @ViewBuilder
    private func explicitSensitiveCardsIfPermitted(_ proj: ResponderIncidentProjectionDTO) -> some View {
        if proj.callerIdentity != nil || proj.callerContact != nil {
            VStack(alignment: .leading, spacing: 6) {
                Text("AUTHORIZED CALLER DETAILS")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundColor(RCTheme.amber)
                if let name = proj.callerIdentity?.name {
                    Text("Caller: \(name)")
                        .font(.system(size: 14))
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
                if let phone = proj.callerContact?.callbackPhone {
                    Text("Callback: \(phone)")
                        .font(.system(size: 14))
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(RCTheme.adaptiveSurface1)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
            )
        }
    }

    private var transcriptCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("AUTHORIZED CALL TRANSCRIPT")
                .font(.system(size: 12, weight: .heavy))
                .foregroundColor(RCTheme.adaptiveTextSecondary)
            ForEach(transcript.suffix(12)) { seg in
                VStack(alignment: .leading, spacing: 2) {
                    Text(seg.speaker.uppercased())
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(RCTheme.amber)
                    Text(seg.translatedText ?? seg.text)
                        .font(.system(size: 13))
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
                .padding(.vertical, 2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private var incidentMessagesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("DISPATCH / FIELD MESSAGES")
                .font(.system(size: 12, weight: .heavy))
                .foregroundColor(RCTheme.adaptiveTextSecondary)

            if messages.isEmpty {
                Text("No incident messages yet.")
                    .font(.system(size: 13))
                    .foregroundColor(RCTheme.adaptiveTextSecondary)
            } else {
                ForEach(messages.suffix(15)) { msg in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(msg.senderRole ?? "dispatch") • \(msg.createdAt)")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)
                        Text(msg.text)
                            .font(.system(size: 14))
                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RCTheme.adaptiveSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
            }

            if canSendMessages {
                HStack(spacing: 8) {
                    TextField("Message dispatch…", text: $draftMessage)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 48)
                        .background(RCTheme.adaptiveSurface2)
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))

                    Button {
                        sendMessage()
                    } label: {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.black)
                            .frame(width: RCTheme.minResponderTouchHeight, height: RCTheme.minResponderTouchHeight)
                            .background(RCTheme.amber)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .disabled(isSendingMessage || draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private func sendMessage() {
        let trimmed = draftMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let actionId = UUID().uuidString.lowercased()
        let nowIso = ISO8601DateFormatter().string(from: Date())
        draftMessage = ""
        isSendingMessage = true

        Task {
            defer { isSendingMessage = false }
            if !outbox.isOnline {
                outbox.enqueue(
                    OutboxActionPayloadDTO(
                        actionId: actionId,
                        kind: "incident_message",
                        clientTimestamp: nowIso,
                        assignmentId: liveAssignment.assignmentId,
                        incidentId: liveAssignment.incidentId,
                        text: trimmed
                    )
                )
                return
            }
            do {
                _ = try await RCAPIClient.shared.sendResponderIncidentMessage(
                    incidentId: liveAssignment.incidentId,
                    actionId: actionId,
                    text: trimmed,
                    deviceId: EncryptedOutboxStore.shared.deviceId
                )
                if let refreshed = try? await RCAPIClient.shared.listResponderIncidentMessages(
                    incidentId: liveAssignment.incidentId
                ) {
                    messages = refreshed
                }
            } catch {
                outbox.enqueue(
                    OutboxActionPayloadDTO(
                        actionId: actionId,
                        kind: "incident_message",
                        clientTimestamp: nowIso,
                        assignmentId: liveAssignment.assignmentId,
                        incidentId: liveAssignment.incidentId,
                        text: trimmed
                    )
                )
            }
        }
    }

    private func openInAppleMaps(lat: Double, lng: Double, label: String) {
        let coord = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        let placemark = MKPlacemark(coordinate: coord)
        let item = MKMapItem(placemark: placemark)
        item.name = label
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving])
    }
}
