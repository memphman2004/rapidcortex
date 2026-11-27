import SwiftUI
import UIKit

@main
struct RapidCortexFieldApp: App {
    @UIApplicationDelegateAdaptor(RCAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    @StateObject private var auth = CognitoAuthManager.shared
    @StateObject private var api = RCAPIClient.shared
    @StateObject private var bootstrapStore = FieldBootstrapStore.shared
    @StateObject private var lockManager = BiometricLockManager.shared
    @AppStorage("rc_appearance_mode") private var appearanceRaw: String = RCAppearanceMode.dark.rawValue
    @State private var showSplash = !SplashGate.hasEnteredRecently()

    init() { configureGlobalAppearance() }

    private var preferredScheme: ColorScheme? {
        (RCAppearanceMode(rawValue: appearanceRaw) ?? .dark).preferredScheme
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                Group {
                    if auth.isAuthenticated {
                        routedView
                            .environmentObject(auth)
                            .environmentObject(api)
                    } else if showSplash {
                        EnterTheCortexView {
                            SplashGate.markEntered()
                            withAnimation(.easeInOut(duration: 0.35)) {
                                showSplash = false
                            }
                        }
                    } else {
                        VStack(spacing: 0) {
                            if let revoked = lockManager.revocationBannerMessage {
                                HStack(spacing: 8) {
                                    Image(systemName: "exclamationmark.shield.fill")
                                        .foregroundColor(RCTheme.danger)
                                    Text(revoked)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundColor(RCTheme.textPrimary)
                                    Spacer()
                                    Button("OK") {
                                        lockManager.dismissRevocationBanner()
                                    }
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundColor(RCTheme.amber)
                                }
                                .padding(12)
                                .background(RCTheme.surface2)
                            }
                            LoginView()
                                .environmentObject(auth)
                        }
                    }
                }

                if auth.isAuthenticated && lockManager.isLocked {
                    BiometricLockOverlayView()
                        .transition(.opacity)
                        .zIndex(50)
                }
            }
            .preferredColorScheme(preferredScheme)
            .tint(RCTheme.amber)
            .onChange(of: scenePhase) { newPhase in
                lockManager.handleScenePhaseChange(newPhase)
            }
        }
    }

    @ViewBuilder
    private var routedView: some View {
        if auth.claims == nil {
            ProgressView().tint(RCTheme.accentLight)
        } else if auth.claims?.isPlatformAdmin == true && platformSelectedVertical == nil {
            AgencySelectView()
        } else {
            FieldUnifiedShellView(platformSelectedVertical: platformSelectedVertical)
        }
    }

    /// Platform admins only: vertical of the agency they picked (never shown).
    private var platformSelectedVertical: String? {
        guard auth.claims?.isPlatformAdmin == true else { return nil }
        guard RCConfig.isTenantAgencyId(auth.selectedAgencyId) else { return nil }
        let vertical = auth.activeAgencyVertical.trimmingCharacters(in: .whitespacesAndNewlines)
        return vertical.isEmpty ? RCConfig.testAgencyVertical : vertical
    }

    private func configureGlobalAppearance() {
        let nav = UINavigationBarAppearance()
        nav.configureWithOpaqueBackground()
        nav.backgroundColor = UIColor(RCTheme.bg)
        nav.titleTextAttributes = [.foregroundColor: UIColor(RCTheme.textPrimary)]
        nav.largeTitleTextAttributes = [.foregroundColor: UIColor(RCTheme.textPrimary)]
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        UINavigationBar.appearance().compactAppearance = nav

        let tab = UITabBarAppearance()
        tab.configureWithOpaqueBackground()
        tab.backgroundColor = UIColor(red: 10 / 255, green: 15 / 255, blue: 30 / 255, alpha: 1)
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
        UITabBar.appearance().unselectedItemTintColor = UIColor(red: 148 / 255, green: 163 / 255, blue: 184 / 255, alpha: 1)
    }
}

/// Permission-driven 4-mode shell (`responder`, `supervisor`, `command`, `installer`).
/// Preserves existing QR/NFC, Command, Translate, and Business Card NFC workflows unchanged.
struct FieldUnifiedShellView: View {
    let platformSelectedVertical: String?
    @EnvironmentObject var auth: CognitoAuthManager
    @ObservedObject var bootstrapStore = FieldBootstrapStore.shared

    private var authorizedModes: [FieldOperationalMode] {
        bootstrapStore.resolvedAuthorizedModes(
            claims: auth.claims,
            selectedAgencyVertical: platformSelectedVertical
        )
    }

    private var currentMode: FieldOperationalMode? {
        if let active = bootstrapStore.activeMode, authorizedModes.contains(active) {
            return active
        }
        return authorizedModes.first
    }

    var body: some View {
        VStack(spacing: 0) {
            if authorizedModes.count > 1 {
                modeSwitcherBar
            }

            Group {
                switch currentMode {
                case .responder:
                    ResponderRootView()
                case .supervisor:
                    SupervisorRootView()
                case .command:
                    Dispatch911RootView()
                case .installer:
                    QRNFCRootView()
                case .none:
                    fallbackLegacyDestination
                }
            }
        }
        .task(id: auth.operationalAgencyId) {
            bootstrapStore.ensureDefaultActiveMode(
                claims: auth.claims,
                selectedAgencyVertical: platformSelectedVertical
            )
            await bootstrapStore.refreshBootstrap()
        }
    }

    private var modeSwitcherBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(authorizedModes) { mode in
                    let isSelected = currentMode == mode
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            bootstrapStore.activeMode = mode
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: mode.iconName)
                                .font(.system(size: 13, weight: .bold))
                            Text(mode.label)
                                .font(.system(size: 13, weight: .bold))
                        }
                        .foregroundColor(isSelected ? .black : RCTheme.adaptiveTextPrimary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(isSelected ? RCTheme.amber : RCTheme.adaptiveSurface2)
                        .clipShape(Capsule())
                        .overlay(
                            Capsule()
                                .stroke(isSelected ? RCTheme.amber : RCTheme.adaptiveBorder, lineWidth: 1)
                        )
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
        }
        .background(RCTheme.adaptiveSurface1)
        .overlay(
            Rectangle()
                .frame(height: 1)
                .foregroundColor(RCTheme.adaptiveBorder),
            alignment: .bottom
        )
    }

    @ViewBuilder
    private var fallbackLegacyDestination: some View {
        switch RCRouter.destination(
            for: auth.claims,
            selectedAgencyVertical: platformSelectedVertical
        ) {
        case .qrNFC:
            QRNFCRootView()
        case .dispatch:
            Dispatch911RootView()
        case .responder:
            ResponderRootView()
        case .agencySelect:
            AgencySelectView()
        case .noAccess:
            NoAccessView()
        }
    }
}

private enum QRNFCTab: Hashable {
    case codes
    case create
    case agencies
    case translate
    case settings
}

struct QRNFCRootView: View {
    @EnvironmentObject var auth: CognitoAuthManager
    @State private var selectedTab: QRNFCTab = .codes

    private var defaultVertical: String {
        auth.qrCodeVertical
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            CodesListView()
                .tabItem { Label("Reporting Points", systemImage: "qrcode") }
                .tag(QRNFCTab.codes)
            if auth.claims?.canManageCodes == true {
                NewCodeView(
                    agencyId: auth.operationalAgencyId,
                    defaultVertical: defaultVertical,
                    onBack: { selectedTab = .codes }
                )
                .tabItem { Label("Add", systemImage: "plus") }
                .tag(QRNFCTab.create)
            }
            if auth.claims?.isPlatformAdmin == true {
                AgenciesView()
                    .tabItem { Label("Agencies", systemImage: "building.2") }
                    .tag(QRNFCTab.agencies)
            }
            TranslateRootView()
                .tabItem { Label("Translator", systemImage: "globe") }
                .tag(QRNFCTab.translate)
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gear") }
                .tag(QRNFCTab.settings)
        }
        .tint(RCTheme.amber)
        .onAppear {
            Task { await auth.refreshIfNeeded() }
        }
    }
}

struct Dispatch911RootView: View {
    @EnvironmentObject var auth: CognitoAuthManager

    var body: some View {
        TabView {
            CommandHomeView()
                .tabItem { Label("Home", systemImage: "house") }
            DispatcherStatusView()
                .tabItem { Label("Staff", systemImage: "person.2") }
            TranslateRootView()
                .tabItem { Label("Translator", systemImage: "globe") }
            ContinuityLogView()
                .tabItem { Label("Log", systemImage: "note.text") }
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gear") }
        }
        .tint(RCTheme.danger)
        .onAppear {
            Task { await auth.refreshIfNeeded() }
        }
    }
}

struct NoAccessView: View {
    var body: some View {
        TabView {
            TranslateRootView()
                .tabItem { Label("Translator", systemImage: "globe") }
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gear") }
        }
        .tint(RCTheme.amber)
    }
}
