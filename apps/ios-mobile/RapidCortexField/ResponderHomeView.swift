import SwiftUI

struct ResponderRootView: View {
    @ObservedObject var auth = CognitoAuthManager.shared

    var body: some View {
        TabView {
            ResponderHomeView()
                .tabItem { Label("Assignments", systemImage: "shield.checkered") }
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

struct ResponderHomeView: View {
    @ObservedObject var store = FieldBootstrapStore.shared
    @ObservedObject var outbox = EncryptedOutboxStore.shared
    @ObservedObject var push = PushManager.shared

    @State private var showingUnitSheet = false
    @State private var selectedAssignment: ResponderAssignmentDTO?
    private let pollTimer = Timer.publish(every: 12, on: .main, in: .common).autoconnect()

    private var offeredAssignments: [ResponderAssignmentDTO] {
        store.assignments.filter { $0.confirmedState == .offered }
    }

    private var workingAssignments: [ResponderAssignmentDTO] {
        store.assignments.filter { $0.confirmedState != .offered && !$0.confirmedState.isTerminal }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                RCTheme.adaptiveBg.ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        connectivityAndOutboxBanner
                        unitStatusHeaderCard

                        if let err = store.errorBanner {
                            HStack(spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundColor(RCTheme.danger)
                                Text(err)
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundColor(RCTheme.danger)
                                Spacer()
                                Button("Dismiss") { store.errorBanner = nil }
                                    .font(.system(size: 12, weight: .bold))
                            }
                            .padding(12)
                            .background(RCTheme.adaptiveSurface1)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }

                        if !offeredAssignments.isEmpty {
                            sectionTitle("NEEDS IMMEDIATE ACKNOWLEDGMENT")
                            ForEach(offeredAssignments) { assignment in
                                NavigationLink {
                                    ResponderIncidentDetailView(assignment: assignment)
                                } label: {
                                    assignmentCard(assignment, highlightUrgent: true)
                                }
                                .buttonStyle(.plain)
                            }
                        }

                        sectionTitle("ACTIVE ASSIGNMENTS")
                        if workingAssignments.isEmpty && offeredAssignments.isEmpty {
                            emptyAssignmentsCard
                        } else {
                            ForEach(workingAssignments) { assignment in
                                NavigationLink {
                                    ResponderIncidentDetailView(assignment: assignment)
                                } label: {
                                    assignmentCard(assignment, highlightUrgent: false)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(16)
                }
                .refreshable {
                    await outbox.flushIfPossible()
                    await store.refreshBootstrap()
                }
            }
            .navigationTitle("Field Responder")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(item: $selectedAssignment) { assignment in
                ResponderIncidentDetailView(assignment: assignment)
            }
            .sheet(isPresented: $showingUnitSheet) {
                if let unitId = store.assignedUnitId {
                    UnitAvailabilitySheet(unitId: unitId)
                }
            }
            .onReceive(pollTimer) { _ in
                Task {
                    await outbox.flushIfPossible()
                    await store.refreshAssignments()
                }
            }
            .onChange(of: push.deepLinkedAssignmentId) { newId in
                guard let newId,
                      let match = store.assignments.first(where: { $0.assignmentId == newId }) else {
                    return
                }
                selectedAssignment = match
                push.deepLinkedAssignmentId = nil
            }
        }
    }

    @ViewBuilder
    private var connectivityAndOutboxBanner: some View {
        if !outbox.isOnline || outbox.pendingCount > 0 || outbox.conflictCount > 0 {
            HStack(spacing: 10) {
                Image(systemName: outbox.isOnline ? "arrow.triangle.2.circlepath.icloud" : "wifi.slash")
                    .foregroundColor(outbox.conflictCount > 0 ? RCTheme.danger : RCTheme.amber)
                VStack(alignment: .leading, spacing: 2) {
                    Text(
                        !outbox.isOnline
                            ? "OFFLINE — Encrypted Outbox Active"
                            : (outbox.conflictCount > 0 ? "Sync Conflict Requires Review" : "Syncing Queued Field Actions…")
                    )
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)

                    Text("\(outbox.pendingCount) queued • \(outbox.conflictCount) conflicts — unconfirmed actions are never marked delivered")
                        .font(.system(size: 11))
                        .foregroundColor(RCTheme.adaptiveTextSecondary)
                }
                Spacer()
                if outbox.isOnline && outbox.pendingCount > 0 {
                    Button("Sync") {
                        Task { await outbox.flushIfPossible() }
                    }
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(RCTheme.amber)
                }
            }
            .padding(12)
            .background(RCTheme.adaptiveSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(outbox.conflictCount > 0 ? RCTheme.danger : RCTheme.amber, lineWidth: 1)
            )
        }
    }

    private var unitStatusHeaderCard: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(store.assignedUnitId ?? "UNASSIGNED UNIT")
                    .font(.system(size: 18, weight: .heavy))
                    .foregroundColor(RCTheme.adaptiveTextPrimary)
                Text(store.authorityMode.badgeLabel)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(RCTheme.adaptiveTextSecondary)
            }

            Spacer()

            if store.assignedUnitId != nil && store.grantedPermissions.contains("responder.unit.availability.update") {
                Button {
                    showingUnitSheet = true
                } label: {
                    let avail = store.unitAvailability?.availability ?? .available
                    HStack(spacing: 8) {
                        Circle()
                            .fill(avail == .available ? RCTheme.success : RCTheme.amber)
                            .frame(width: 10, height: 10)
                        Text(avail.label)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundColor(RCTheme.adaptiveTextPrimary)
                        Image(systemName: "chevron.down")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundColor(RCTheme.adaptiveTextSecondary)
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: RCTheme.minResponderTouchHeight)
                    .background(RCTheme.adaptiveSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
                    )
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

    private func assignmentCard(_ assignment: ResponderAssignmentDTO, highlightUrgent: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                RCBadge(
                    label: (assignment.priority ?? "PRIORITY").uppercased(),
                    tone: highlightUrgent ? .danger : .warning,
                    small: true
                )
                RCBadge(
                    label: assignment.confirmedState.label,
                    tone: highlightUrgent ? .danger : .accent,
                    small: true
                )
                Spacer()
                Text("Unit \(assignment.callSign ?? assignment.unitId)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundColor(RCTheme.adaptiveTextSecondary)
            }

            Text(assignment.incidentTypeSummary ?? "Field Incident")
                .font(.system(size: 18, weight: .bold))
                .foregroundColor(RCTheme.adaptiveTextPrimary)

            if let loc = assignment.locationSummary, !loc.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "mappin.circle.fill")
                        .foregroundColor(RCTheme.amber)
                    Text(loc)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundColor(RCTheme.adaptiveTextPrimary)
                }
            }

            if let syncLabel = assignment.cadSyncState.displayBadge {
                Text(syncLabel)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(assignment.cadSyncState.requiresAttention ? RCTheme.danger : RCTheme.amber)
            }

            if highlightUrgent {
                HStack {
                    Text("Tap to open & acknowledge")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundColor(RCTheme.amber)
                    Spacer()
                    Image(systemName: "arrow.right.circle.fill")
                        .foregroundColor(RCTheme.amber)
                }
                .padding(.top, 2)
            }
        }
        .padding(16)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(highlightUrgent ? RCTheme.danger : RCTheme.adaptiveBorder, lineWidth: highlightUrgent ? 2 : 1)
        )
    }

    private var emptyAssignmentsCard: some View {
        VStack(spacing: 10) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 32))
                .foregroundColor(RCTheme.success)
            Text("No Active Assignments")
                .font(.system(size: 16, weight: .bold))
                .foregroundColor(RCTheme.adaptiveTextPrimary)
            Text("Standing by for dispatch or supervisor unit assignments.")
                .font(.system(size: 13))
                .foregroundColor(RCTheme.adaptiveTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(28)
        .background(RCTheme.adaptiveSurface1)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(RCTheme.adaptiveBorder, lineWidth: 1)
        )
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .heavy))
            .tracking(0.6)
            .foregroundColor(RCTheme.adaptiveTextSecondary)
    }
}
