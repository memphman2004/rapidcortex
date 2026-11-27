import Foundation
import UIKit
import UserNotifications

/// Handles native APNs registration, redacted lock-screen presentation, and per-device
/// notification delivery receipts (`deviceReceivedAt` — distinct from human `acknowledgedAt`).
@MainActor
final class PushManager: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = PushManager()

    @Published private(set) var apnsHexToken: String?
    @Published private(set) var authorizationGranted: Bool = false
    @Published var deepLinkedAssignmentId: String?

    private override init() {
        super.init()
        UNUserNotificationCenter.current().delegate = self
    }

    func requestAuthorizationAndRegister() async {
        let center = UNUserNotificationCenter.current()
        do {
            let granted = try await center.requestAuthorization(options: [.alert, .sound, .badge])
            authorizationGranted = granted
            if granted {
                UIApplication.shared.registerForRemoteNotifications()
            }
        } catch {
            authorizationGranted = false
        }
    }

    func didRegisterForRemoteNotifications(deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        apnsHexToken = hex
        Task { await syncDeviceRegistrationWithBackend() }
    }

    func syncDeviceRegistrationWithBackend() async {
        guard CognitoAuthManager.shared.isAuthenticated,
              let token = apnsHexToken,
              !token.isEmpty else {
            return
        }
        let appVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        let osVersion = UIDevice.current.systemVersion
        let deviceName = UIDevice.current.model

        try? await RCAPIClient.shared.registerResponderDevice(
            deviceId: EncryptedOutboxStore.shared.deviceId,
            platform: "ios",
            pushToken: token,
            appVersion: appVersion,
            osVersion: osVersion,
            deviceName: deviceName
        )
    }

    func handleIncomingPushPayload(_ userInfo: [AnyHashable: Any], openedByUser: Bool) {
        guard let rc = userInfo["rc"] as? [String: Any] else { return }
        let kind = rc["kind"] as? String ?? ""
        guard kind == "responder_assignment_offer",
              let assignmentId = rc["assignmentId"] as? String else {
            return
        }
        let attemptNo = (rc["attemptNo"] as? Int) ?? 1

        if openedByUser {
            deepLinkedAssignmentId = assignmentId
        }

        // Report device-level delivery receipt (`deviceReceivedAt`) — NEVER human ACK!
        Task {
            try? await RCAPIClient.shared.sendNotificationDeliveryReceipt(
                assignmentId: assignmentId,
                deviceId: EncryptedOutboxStore.shared.deviceId,
                attemptNo: attemptNo
            )
            await FieldBootstrapStore.shared.refreshBootstrap()
        }
    }

    // MARK: - UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let info = notification.request.content.userInfo
        Task { @MainActor in
            self.handleIncomingPushPayload(info, openedByUser: false)
        }
        completionHandler([.banner, .sound, .list])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        Task { @MainActor in
            self.handleIncomingPushPayload(info, openedByUser: true)
        }
        completionHandler()
    }
}

final class RCAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        _ = PushManager.shared
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { @MainActor in
            PushManager.shared.didRegisterForRemoteNotifications(deviceToken: deviceToken)
        }
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        Task { @MainActor in
            PushManager.shared.handleIncomingPushPayload(userInfo, openedByUser: false)
            completionHandler(.newData)
        }
    }
}
