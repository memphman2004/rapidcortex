import SwiftUI

/// One-handed bottom status dock with >=56pt gloved touch targets and explicit, honest
/// CAD authority & offline queue state indicators.
struct ResponderStatusDock: View {
    let assignment: ResponderAssignmentDTO
    @ObservedObject var store = FieldBootstrapStore.shared
    @ObservedObject var outbox = EncryptedOutboxStore.shared

    @State private var showingDeclineSheet = false
    @State private var declineReason = ""
    @State private var isSubmitting = false

    private var queuedEntry: LocalOutboxEntry? {
        outbox.pendingEntry(forAssignmentId: assignment.assignmentId)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            statusBanners

            if !assignment.confirmedState.isTerminal {
                primaryActionButtons
            }
        }
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .overlay(
            Rectangle()
                .frame(height: 1)
                .foregroundColor(RCTheme.adaptiveBorder),
            alignment: .top
        )
        .sheet(isPresented: $showingDeclineSheet) {
            declineSheetContent
        }
    }

    @ViewBuilder
    private var statusBanners: some View {
        HStack(spacing: 8) {
            RCBadge(
                label: assignment.confirmedState.label,
                tone: toneForAssignmentState(assignment.confirmedState),
                small: true
            )

            RCBadge(
                label: assignment.authorityMode.badgeLabel,
                tone: .neutral,
                small: true
            )

            Spacer()
        }

        if let queued = queuedEntry {
            HStack(spacing: 8) {
                Image(systemName: queued.syncStatus == .conflictOrFailed ? "exclamationmark.triangle.fill" : "icloud.and.arrow.up")
                    .foregroundColor(queued.syncStatus == .conflictOrFailed ? RCTheme.danger : RCTheme.amber)
                Text(
                    queued.syncStatus == .conflictOrFailed
                        ? (queued.lastErrorMessage ?? "Sync conflict — refresh assignment")
                        : "QUEUED OFFLINE — NOT YET CONFIRMED BY SERVER"
                )
                .font(.system(size: 12, weight: .bold))
                .foregroundColor(queued.syncStatus == .conflictOrFailed ? RCTheme.danger : RCTheme.amber)
                Spacer()
                if queued.syncStatus == .conflictOrFailed {
                    Button("Dismiss") {
                        outbox.dismissEntry(actionId: queued.payload.actionId)
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
            }
            .padding(10)
            .background(RCTheme.adaptiveSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 10))
        } else if let syncBadge = assignment.cadSyncState.displayBadge {
            HStack(spacing: 8) {
                if assignment.cadSyncState.isPendingExternalConfirmation {
                    ProgressView()
                        .scaleEffect(0.85)
                        .tint(RCTheme.amber)
                } else if assignment.cadSyncState.requiresAttention {
                    Image(systemName: "exclamationmark.octagon.fill")
                        .foregroundColor(RCTheme.danger)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(syncBadge)
                        .font(.system(size: 12, weight: .bold))
                        .foregroundColor(assignment.cadSyncState.requiresAttention ? RCTheme.danger : RCTheme.amber)
                    if let req = assignment.requestedState {
                        Text("Requested: \(req.label) • Confirmed: \(assignment.confirmedState.label)")
                            .font(.system(size: 11))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)
                    }
                }
                Spacer()
            }
            .padding(10)
            .background(RCTheme.adaptiveSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
    }

    @ViewBuilder
    private var primaryActionButtons: some View {
        switch assignment.confirmedState {
        case .offered:
            HStack(spacing: 10) {
                Button {
                    isSubmitting = true
                    Task {
                        await store.acknowledge(assignment: assignment)
                        isSubmitting = false
                    }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "checkmark.shield.fill")
                        Text("ACKNOWLEDGE")
                            .font(.system(size: 16, weight: .heavy))
                    }
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RCTheme.minResponderTouchHeight)
                    .background(RCTheme.brandBlue)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .disabled(isSubmitting)

                Button {
                    showingDeclineSheet = true
                } label: {
                    Text("DECLINE")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(RCTheme.danger)
                        .padding(.horizontal, 16)
                        .frame(minHeight: RCTheme.minResponderTouchHeight)
                        .background(RCTheme.danger.opacity(0.14))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .overlay(
                            RoundedRectangle(cornerRadius: 14)
                                .stroke(RCTheme.danger, lineWidth: 1)
                        )
                }
                .disabled(isSubmitting)
            }

        case .acknowledged:
            dockPrimaryButton(
                title: "GO EN ROUTE",
                icon: "location.north.line.fill",
                color: RCTheme.amber,
                foreground: .black,
                targetState: .enRoute
            )

        case .enRoute:
            dockPrimaryButton(
                title: "ARRIVE ON SCENE",
                icon: "mappin.and.ellipse",
                color: Color(hex: "#F97316"),
                foreground: .white,
                targetState: .onScene
            )

        case .onScene:
            dockPrimaryButton(
                title: "CLEAR ASSIGNMENT",
                icon: "checkmark.circle.fill",
                color: RCTheme.success,
                foreground: .black,
                targetState: .cleared
            )

        default:
            EmptyView()
        }
    }

    private func dockPrimaryButton(
        title: String,
        icon: String,
        color: Color,
        foreground: Color,
        targetState: ResponderAssignmentState
    ) -> some View {
        Button {
            isSubmitting = true
            Task {
                await store.transition(assignment: assignment, to: targetState)
                isSubmitting = false
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 18, weight: .bold))
                Text(title)
                    .font(.system(size: 17, weight: .heavy))
            }
            .foregroundColor(foreground)
            .frame(maxWidth: .infinity)
            .frame(minHeight: RCTheme.minResponderTouchHeight)
            .background(color)
            .clipShape(RoundedRectangle(cornerRadius: 14))
        }
        .disabled(isSubmitting)
    }

    private var declineSheetContent: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 16) {
                    Text("Provide an operational reason so Dispatch / Supervisor can immediately reassign.")
                        .font(.system(size: 14))
                        .foregroundColor(RCTheme.adaptiveTextSecondary)

                    TextField("Reason (e.g., unit mechanical issue, committed on prior call)", text: $declineReason, axis: .vertical)
                        .lineLimit(3...5)
                        .padding(12)
                        .background(RCTheme.adaptiveSurface1)
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
                        )

                    Button {
                        let trimmed = declineReason.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !trimmed.isEmpty else { return }
                        showingDeclineSheet = false
                        Task {
                            await store.transition(
                                assignment: assignment,
                                to: .declined,
                                declineReason: trimmed
                            )
                            declineReason = ""
                        }
                    } label: {
                        Text("Confirm Decline")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.white)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: RCTheme.minResponderTouchHeight)
                            .background(
                                declineReason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                    ? RCTheme.textMuted
                                    : RCTheme.danger
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                    .disabled(declineReason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                    Spacer()
                }
                .padding(20)
            }
            .navigationTitle("Decline Assignment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { showingDeclineSheet = false }
                }
            }
        }
    }

    private func toneForAssignmentState(_ state: ResponderAssignmentState) -> RCBadgeTone {
        switch state {
        case .offered: return .danger
        case .acknowledged, .enRoute: return .warning
        case .onScene: return .accent
        case .cleared: return .success
        case .declined, .cancelled, .reassigned: return .neutral
        }
    }
}

struct UnitAvailabilitySheet: View {
    let unitId: String
    @ObservedObject var store = FieldBootstrapStore.shared
    @Environment(\.dismiss) private var dismiss
    @State private var reasonText: String = ""

    var body: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Unit \(unitId) Shift & Duty Availability")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(RCTheme.adaptiveTextPrimary)

                        Text("Unit availability is independent of incident assignments. Clearing an incident will never overwrite meal break or out-of-service states.")
                            .font(.system(size: 13))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)

                        if !store.assignments.isEmpty {
                            HStack(spacing: 8) {
                                Image(systemName: "info.circle.fill")
                                    .foregroundColor(RCTheme.amber)
                                Text("\(store.assignments.count) active assignment(s). Clear or request reassignment before going Off Duty or Out of Service.")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundColor(RCTheme.amber)
                            }
                            .padding(12)
                            .background(RCTheme.adaptiveSurface2)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }

                        TextField("Optional status note (e.g., Station 4 refuel)", text: $reasonText)
                            .padding(12)
                            .frame(minHeight: 48)
                            .background(RCTheme.adaptiveSurface1)
                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
                            )

                        ForEach(UnitAvailabilityState.allCases) { state in
                            let isCurrent = store.unitAvailability?.availability == state
                            Button {
                                Task {
                                    let trimmed = reasonText.trimmingCharacters(in: .whitespacesAndNewlines)
                                    await store.updateUnitAvailability(
                                        unitId: unitId,
                                        to: state,
                                        reason: trimmed.isEmpty ? nil : trimmed
                                    )
                                    dismiss()
                                }
                            } label: {
                                HStack {
                                    Circle()
                                        .fill(colorForUnitState(state))
                                        .frame(width: 12, height: 12)
                                    Text(state.label)
                                        .font(.system(size: 16, weight: .bold))
                                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                                    Spacer()
                                    if isCurrent {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundColor(RCTheme.success)
                                    }
                                }
                                .padding(.horizontal, 16)
                                .frame(minHeight: RCTheme.minResponderTouchHeight)
                                .background(isCurrent ? RCTheme.adaptiveSurface2 : RCTheme.adaptiveSurface1)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(isCurrent ? RCTheme.amber : RCTheme.adaptiveBorder, lineWidth: 1)
                                )
                            }
                        }
                    }
                    .padding(18)
                }
            }
            .navigationTitle("Unit Availability")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }

    private func colorForUnitState(_ state: UnitAvailabilityState) -> Color {
        switch state {
        case .available: return RCTheme.success
        case .unavailable, .mealBreak, .training: return RCTheme.amber
        case .outOfService, .offDuty: return RCTheme.danger
        }
    }
}
