import SwiftUI

struct SupervisorRootView: View {
    @ObservedObject var auth = CognitoAuthManager.shared

    var body: some View {
        TabView {
            SupervisorOpsView()
                .tabItem { Label("Supervisor", systemImage: "person.2.badge.gearshape") }
            TranslateRootView()
                .tabItem { Label("Translator", systemImage: "globe") }
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gear") }
        }
        .tint(RCTheme.amber)
        .onAppear {
            Task { await auth.refreshIfNeeded() }
        }
    }
}

struct SupervisorOpsView: View {
    @ObservedObject var store = FieldBootstrapStore.shared

    @State private var summary: SupervisorSummaryResponseDTO?
    @State private var isLoading = false
    @State private var errorText: String?
    @State private var showingOfferSheet = false
    @State private var reassignTarget: ResponderAssignmentDTO?

    var body: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        metricsGrid

                        if let err = errorText {
                            Text(err)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundColor(RCTheme.danger)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(RCTheme.adaptiveSurface1)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }

                        if store.grantedPermissions.contains("responder.assignments.manage") {
                            Button {
                                showingOfferSheet = true
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: "plus.circle.fill")
                                    Text("Offer Unit Assignment")
                                        .font(.system(size: 16, weight: .bold))
                                }
                                .foregroundColor(.black)
                                .frame(maxWidth: .infinity)
                                .frame(minHeight: RCTheme.minResponderTouchHeight)
                                .background(RCTheme.amber)
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            }
                        }

                        sectionTitle("ACTIVE ASSIGNMENTS & CAD SYNC")
                        let activeList = summary?.activeAssignments ?? []
                        if activeList.isEmpty {
                            Text("No active responder assignments.")
                                .font(.system(size: 14))
                                .foregroundColor(RCTheme.adaptiveTextSecondary)
                                .padding(16)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(RCTheme.adaptiveSurface1)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        } else {
                            ForEach(activeList) { item in
                                supervisorAssignmentRow(item)
                            }
                        }

                        sectionTitle("UNIT ROSTER & AVAILABILITY")
                        let units = summary?.units ?? []
                        if units.isEmpty {
                            Text("No units registered on shift yet.")
                                .font(.system(size: 14))
                                .foregroundColor(RCTheme.adaptiveTextSecondary)
                                .padding(16)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(RCTheme.adaptiveSurface1)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        } else {
                            ForEach(units) { unit in
                                HStack {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(unit.callSign ?? unit.unitId)
                                            .font(.system(size: 16, weight: .bold))
                                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                                        if let reason = unit.reason, !reason.isEmpty {
                                            Text(reason)
                                                .font(.system(size: 12))
                                                .foregroundColor(RCTheme.adaptiveTextSecondary)
                                        }
                                    }
                                    Spacer()
                                    RCBadge(
                                        label: unit.availability.label,
                                        tone: unit.availability == .available ? .success : .warning,
                                        small: true
                                    )
                                }
                                .padding(14)
                                .background(RCTheme.adaptiveSurface1)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
                                )
                            }
                        }
                    }
                    .padding(16)
                }
                .refreshable {
                    await refreshSummary()
                }
            }
            .navigationTitle("Field Supervisor")
            .navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: $showingOfferSheet) {
                OfferAssignmentSheet {
                    await refreshSummary()
                }
            }
            .sheet(item: $reassignTarget) { target in
                ReassignUnitSheet(assignment: target) {
                    await refreshSummary()
                }
            }
            .task {
                await refreshSummary()
            }
        }
    }

    private func refreshSummary() async {
        isLoading = true
        defer { isLoading = false }
        do {
            summary = try await RCAPIClient.shared.fetchSupervisorSummary()
            errorText = nil
        } catch {
            errorText = error.localizedDescription
        }
    }

    private var metricsGrid: some View {
        let counts = summary?.counts
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
            metricTile(label: "Available Units", value: "\(counts?.availableUnits ?? 0)/\(counts?.totalUnits ?? 0)", tone: RCTheme.success)
            metricTile(label: "Active Calls", value: "\(counts?.activeAssignments ?? 0)", tone: RCTheme.amber)
            metricTile(label: "Unacked Offers", value: "\(counts?.offeredUnacknowledged ?? 0)", tone: (counts?.offeredUnacknowledged ?? 0) > 0 ? RCTheme.danger : RCTheme.adaptiveTextSecondary)
            metricTile(label: "CAD Reconcile", value: "\(counts?.pendingCadReconciliation ?? 0)", tone: (counts?.pendingCadReconciliation ?? 0) > 0 ? RCTheme.danger : RCTheme.adaptiveTextSecondary)
        }
    }

    private func metricTile(label: String, value: String, tone: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value)
                .font(.system(size: 22, weight: .heavy))
                .foregroundColor(tone)
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundColor(RCTheme.adaptiveTextSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private func supervisorAssignmentRow(_ item: ResponderAssignmentDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Unit \(item.callSign ?? item.unitId)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
                Spacer()
                RCBadge(
                    label: item.confirmedState.label,
                    tone: item.confirmedState == .offered ? .danger : .accent,
                    small: true
                )
            }
            Text("\(item.incidentTypeSummary ?? "Incident") • \(item.locationSummary ?? item.incidentId)")
                .font(.system(size: 13))
                .foregroundColor(RCTheme.adaptiveTextSecondary)

            if let syncLabel = item.cadSyncState.displayBadge {
                Text(syncLabel)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(item.cadSyncState.requiresAttention ? RCTheme.danger : RCTheme.amber)
            }

            if store.grantedPermissions.contains("responder.assignments.manage") {
                HStack {
                    Spacer()
                    Button {
                        reassignTarget = item
                    } label: {
                        Text("Reassign Unit")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundColor(RCTheme.amber)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(RCTheme.adaptiveSurface2)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
        }
        .padding(14)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(item.cadSyncState.requiresAttention ? RCTheme.danger : RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .heavy))
            .tracking(0.6)
            .foregroundColor(RCTheme.adaptiveTextSecondary)
    }
}

private struct OfferAssignmentSheet: View {
    let onComplete: () async -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var incidentId = ""
    @State private var unitId = ""
    @State private var note = ""
    @State private var errorMsg: String?
    @State private var isSubmitting = false

    var body: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 14) {
                    RCField(label: "Incident ID", placeholder: "inc-...", text: $incidentId)
                    RCField(label: "Unit ID", placeholder: "UNIT-12", text: $unitId)
                    RCField(label: "Dispatcher / Supervisor Note", placeholder: "Staging instructions…", text: $note)

                    if let err = errorMsg {
                        Text(err)
                            .font(.system(size: 13))
                            .foregroundColor(RCTheme.danger)
                    }

                    Button {
                        submit()
                    } label: {
                        Text("Send Assignment Offer")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.black)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: RCTheme.minResponderTouchHeight)
                            .background(RCTheme.amber)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                    .disabled(isSubmitting || incidentId.trimmingCharacters(in: .whitespaces).isEmpty || unitId.trimmingCharacters(in: .whitespaces).isEmpty)

                    Spacer()
                }
                .padding(18)
            }
            .navigationTitle("Offer Assignment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func submit() {
        isSubmitting = true
        Task {
            defer { isSubmitting = false }
            do {
                _ = try await RCAPIClient.shared.offerResponderAssignment(
                    actionId: UUID().uuidString.lowercased(),
                    incidentId: incidentId.trimmingCharacters(in: .whitespacesAndNewlines),
                    unitId: unitId.trimmingCharacters(in: .whitespacesAndNewlines),
                    callSign: nil,
                    assignedUserIds: [],
                    dispatcherNote: note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : note
                )
                await onComplete()
                dismiss()
            } catch {
                errorMsg = error.localizedDescription
            }
        }
    }
}

private struct ReassignUnitSheet: View {
    let assignment: ResponderAssignmentDTO
    let onComplete: () async -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var replacementUnitId = ""
    @State private var reason = ""
    @State private var errorMsg: String?
    @State private var isSubmitting = false

    var body: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 14) {
                    Text("Atomically closes Unit \(assignment.unitId) as REASSIGNED and dispatches the replacement unit.")
                        .font(.system(size: 13))
                        .foregroundColor(RCTheme.adaptiveTextSecondary)

                    RCField(label: "Replacement Unit ID", placeholder: "UNIT-14", text: $replacementUnitId)
                    RCField(label: "Reason", placeholder: "Closer unit available", text: $reason)

                    if let err = errorMsg {
                        Text(err)
                            .font(.system(size: 13))
                            .foregroundColor(RCTheme.danger)
                    }

                    Button {
                        submit()
                    } label: {
                        Text("Confirm Atomic Reassignment")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.black)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: RCTheme.minResponderTouchHeight)
                            .background(RCTheme.amber)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                    .disabled(isSubmitting || replacementUnitId.trimmingCharacters(in: .whitespaces).isEmpty || reason.trimmingCharacters(in: .whitespaces).isEmpty)

                    Spacer()
                }
                .padding(18)
            }
            .navigationTitle("Reassign Unit")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func submit() {
        isSubmitting = true
        Task {
            defer { isSubmitting = false }
            do {
                _ = try await RCAPIClient.shared.reassignResponderAssignment(
                    assignmentId: assignment.assignmentId,
                    actionId: UUID().uuidString.lowercased(),
                    expectedVersion: assignment.version,
                    replacementUnitId: replacementUnitId.trimmingCharacters(in: .whitespacesAndNewlines),
                    replacementCallSign: nil,
                    reason: reason.trimmingCharacters(in: .whitespacesAndNewlines)
                )
                await onComplete()
                dismiss()
            } catch {
                errorMsg = error.localizedDescription
            }
        }
    }
}
