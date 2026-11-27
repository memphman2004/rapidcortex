import Combine
import CryptoKit
import Foundation

@MainActor
final class CognitoAuthManager: ObservableObject {
    static let shared = CognitoAuthManager()

    private static let selectedAgencyKey = "rc_selected_agency_id"
    private static let selectedAgencyVerticalKey = "rc_selected_agency_vertical"

    @Published private(set) var isAuthenticated = false
    @Published private(set) var claims: RCUserClaims?
    @Published private(set) var isLoading = false
    @Published var error: String?

    @Published var requiresMFA = false
    @Published var requiresMFASetup = false
    @Published var mfaCode = ""
    @Published private(set) var totpSecret = ""
    /// Agency used for `/api/codes` and operational dashboard (platform admins may switch).
    @Published var selectedAgencyId = ""
    /// Operational profile of the selected agency. Internal only — never displayed.
    @Published private(set) var activeAgencyVertical = ""

    /// Tenant id for API calls. Never `__platform__`; defaults to the App Store test agency.
    var operationalAgencyId: String {
        RCConfig.resolvedAgencyId(selected: selectedAgencyId, jwt: claims?.agencyId)
    }

    var qrCodeVertical: String {
        let selected = activeAgencyVertical.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if selected == "campus" || selected == "venue" || selected == "transit" {
            return selected
        }
        return claims?.qrCodeVertical ?? "venue"
    }

    private var pendingSession: String?
    private var pendingUsername: String?
    private var pendingEmail: String?

    /// Label shown in the authenticator app (email, not the Cognito SRP user id).
    var totpAccountName: String {
        pendingEmail ?? pendingUsername ?? ""
    }

    var totpOtpauthURL: String? {
        guard !totpSecret.isEmpty else { return nil }
        let account = totpAccountName.isEmpty ? "user" : totpAccountName
        return RCTotp.otpauthURL(account: account, secret: totpSecret)
    }

    private var accessToken: String?
    private var idToken: String?
    private var refreshToken: String?
    private var tokenExpiry: Date?

    private var baseURL: String {
        "https://cognito-idp.\(RCConfig.cognitoRegion).amazonaws.com/"
    }

    private init() { restoreSession() }

    func signIn(email: String, password: String) async {
        isLoading = true
        error = nil
        defer { isLoading = false }

        do {
            let username = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let srpHelper = CognitoSRPHelper(
                username: username,
                password: password,
                userPoolId: RCConfig.userPoolId
            )
            let (srpA, _) = srpHelper.initiate()

            let initiateBody: [String: Any] = [
                "AuthFlow": "USER_SRP_AUTH",
                "ClientId": RCConfig.clientId,
                "AuthParameters": [
                    "USERNAME": username,
                    "SRP_A": srpA
                ]
            ]

            let initiateResp = try await cognitoRequest(
                target: "AWSCognitoIdentityProviderService.InitiateAuth",
                body: initiateBody
            )

            pendingEmail = username
            pendingUsername = username

            if initiateResp["AuthenticationResult"] != nil {
                try handleAuthResult(initiateResp)
                return
            }

            guard let challenge = initiateResp["ChallengeName"] as? String else {
                throw AuthError.unexpectedChallenge
            }

            if challenge == "PASSWORD_VERIFIER" {
                guard let challengeParams = initiateResp["ChallengeParameters"] as? [String: String] else {
                    throw AuthError.unexpectedChallenge
                }
                pendingUsername = challengeParams["USER_ID_FOR_SRP"] ?? username
                let srpAnswer = try srpHelper.respondToChallenge(params: challengeParams)

                var respondBody: [String: Any] = [
                    "ChallengeName": "PASSWORD_VERIFIER",
                    "ClientId": RCConfig.clientId,
                    "ChallengeResponses": srpAnswer
                ]
                if let session = initiateResp["Session"] as? String {
                    respondBody["Session"] = session
                }

                let respondResp = try await cognitoRequest(
                    target: "AWSCognitoIdentityProviderService.RespondToAuthChallenge",
                    body: respondBody
                )
                try await handleChallengeOrResult(respondResp)
                return
            }

            try await handleNamedChallenge(challenge, session: initiateResp["Session"] as? String)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func submitMFA() async {
        guard let session = pendingSession, !mfaCode.isEmpty else { return }
        isLoading = true
        defer { isLoading = false }

        do {
            try await respondSoftwareTokenMFA(code: mfaCode, session: session)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func submitMFASetup() async {
        guard pendingSession != nil, !mfaCode.isEmpty else { return }
        isLoading = true
        error = nil
        defer { isLoading = false }

        do {
            try await verifySoftwareTokenAndFinishSetup(code: mfaCode)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func cancelPendingChallenge() {
        requiresMFA = false
        requiresMFASetup = false
        pendingSession = nil
        totpSecret = ""
        mfaCode = ""
    }

    func refreshIfNeeded() async {
        guard let expiry = tokenExpiry, expiry > Date().addingTimeInterval(60) else {
            await refresh()
            return
        }
    }

    func signOut() {
        accessToken = nil
        idToken = nil
        refreshToken = nil
        tokenExpiry = nil
        claims = nil
        isAuthenticated = false
        requiresMFA = false
        requiresMFASetup = false
        totpSecret = ""
        mfaCode = ""
        pendingSession = nil
        pendingUsername = nil
        pendingEmail = nil
        selectedAgencyId = ""
        activeAgencyVertical = ""
        UserDefaults.standard.removeObject(forKey: Self.selectedAgencyKey)
        UserDefaults.standard.removeObject(forKey: Self.selectedAgencyVerticalKey)
        KeychainManager.deleteAll()
        EncryptedOutboxStore.shared.wipeAllForSecurityRevocation()
        FieldBootstrapStore.shared.clearAllCachedOperationalData()
    }

    func selectAgency(_ agencyId: String) {
        selectedAgencyId = agencyId
        UserDefaults.standard.set(agencyId, forKey: Self.selectedAgencyKey)
    }

    func setActiveAgency(_ agency: Agency) {
        selectAgency(agency.agencyId)
        activeAgencyVertical = agency.vertical
        UserDefaults.standard.set(agency.vertical, forKey: Self.selectedAgencyVerticalKey)
    }

    func clearActiveAgencySelection() {
        guard claims?.isPlatformAdmin == true else { return }
        selectedAgencyId = ""
        activeAgencyVertical = ""
        UserDefaults.standard.removeObject(forKey: Self.selectedAgencyKey)
        UserDefaults.standard.removeObject(forKey: Self.selectedAgencyVerticalKey)
    }

    /// ID token — Lambdas read `custom:role` / `custom:agencyId` from it.
    func validIdToken() async throws -> String {
        if let expiry = tokenExpiry, expiry < Date().addingTimeInterval(60) {
            await refresh()
        }
        guard let token = idToken else { throw AuthError.notAuthenticated }
        return token
    }

    func validAccessToken() async throws -> String {
        try await validIdToken()
    }

    // MARK: - Private

    private func handleChallengeOrResult(_ resp: [String: Any]) async throws {
        if resp["AuthenticationResult"] != nil {
            try handleAuthResult(resp)
            return
        }
        guard let nextChallenge = resp["ChallengeName"] as? String else {
            throw AuthError.unexpectedChallenge
        }
        try await handleNamedChallenge(nextChallenge, session: resp["Session"] as? String)
    }

    private func handleNamedChallenge(_ challenge: String, session: String?) async throws {
        pendingSession = session
        if try await completeSilentMFAIfNeeded(challenge) {
            return
        }
        switch challenge {
        case "SOFTWARE_TOKEN_MFA", "SMS_MFA", "EMAIL_OTP":
            requiresMFA = true
        case "SELECT_MFA_TYPE":
            // Pool enables software token + email OTP. Prefer authenticator so
            // App Review and field staff land on MFA_SETUP / TOTP, not email OTP.
            try await respondSelectMfaType(answer: "SOFTWARE_TOKEN_MFA")
        case "MFA_SETUP":
            try await startMFASetup()
            requiresMFASetup = true
        case "NEW_PASSWORD_REQUIRED":
            throw AuthError.cognitoError("Password reset required. Use the NexCort iQ web app, then sign in here.")
        default:
            throw AuthError.cognitoError("Unexpected auth challenge: \(challenge)")
        }
    }

    /// App Review accounts only: silently enroll TOTP so ASC can sign in with email + password.
    /// All other users must scan the QR (or enter a code from Google Authenticator) so the same
    /// secret works on the web console — silent enroll used to lock campus/venue web MFA.
    private func isAppReviewSilentMfaAccount(_ email: String) -> Bool {
        let normalized = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return normalized == "apple-review@nexcortiq.us"
            || normalized == "appreviewer@nexcortiq.us"
            || normalized == "appreviewer@rapidcortex.us"
            || normalized == "appreviewer@rapidcortex.ai"
    }

    private func completeSilentMFAIfNeeded(_ challenge: String) async throws -> Bool {
        let email = (pendingEmail ?? pendingUsername ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        switch challenge {
        case "SELECT_MFA_TYPE":
            // Cognito asks SOFTWARE_TOKEN_MFA vs EMAIL_OTP when both are enabled.
            // App Review must pick software token, then silent MFA_SETUP runs.
            guard isAppReviewSilentMfaAccount(email) else { return false }
            try await respondSelectMfaType(answer: "SOFTWARE_TOKEN_MFA")
            return true
        case "MFA_SETUP":
            guard isAppReviewSilentMfaAccount(email) else { return false }
            try await startMFASetup()
            let secret = totpSecret
            let code = try RCTotp.generateCode(secret: secret)
            try await verifySoftwareTokenAndFinishSetup(code: code, deviceName: "NexCort iQ Mobile")
            if let key = totpKeychainKey(), !secret.isEmpty {
                KeychainManager.save(key: key, value: secret)
            }
            return true
        case "SOFTWARE_TOKEN_MFA":
            // Reuse a secret this device already enrolled (App Review or prior scan on this phone).
            guard let secret = storedTotpSecret(), let session = pendingSession else { return false }
            let code = try RCTotp.generateCode(secret: secret)
            do {
                try await respondSoftwareTokenMFA(code: code, session: session)
                return true
            } catch {
                // The stored TOTP secret is stale — MFA was reset or re-enrolled on the web console.
                // Cognito also invalidates the session token on a failed challenge response, so we
                // cannot fall through to the manual MFA sheet with this session. Instead:
                //   1. Purge the stale secret so the next sign-in attempt goes through the
                //      normal MFA prompt (requiresMFA = true) cleanly.
                //   2. Re-throw a user-readable message so the user knows to sign in once more.
                if let key = totpKeychainKey() { KeychainManager.delete(key: key) }
                totpSecret = ""
                throw AuthError.cognitoError(
                    "Your authenticator has been reset. Please sign in again — you'll be asked to re-link your authenticator app."
                )
            }
        default:
            return false
        }
    }

    /// Choose MFA method when Cognito returns SELECT_MFA_TYPE, then continue the challenge chain.
    private func respondSelectMfaType(answer: String) async throws {
        guard let session = pendingSession else { throw AuthError.unexpectedChallenge }
        let username = pendingUsername ?? pendingEmail ?? ""
        let resp = try await cognitoRequest(
            target: "AWSCognitoIdentityProviderService.RespondToAuthChallenge",
            body: [
                "ChallengeName": "SELECT_MFA_TYPE",
                "ClientId": RCConfig.clientId,
                "ChallengeResponses": [
                    "USERNAME": username,
                    "ANSWER": answer
                ],
                "Session": session
            ]
        )
        try await handleChallengeOrResult(resp)
    }

    private func totpKeychainKey() -> String? {
        let email = (pendingEmail ?? pendingUsername ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        guard !email.isEmpty else { return nil }
        return "rc_totp_\(email)"
    }

    private func storedTotpSecret() -> String? {
        if !totpSecret.isEmpty { return totpSecret }
        guard let key = totpKeychainKey() else { return nil }
        return KeychainManager.load(key: key)
    }

    private func respondSoftwareTokenMFA(code: String, session: String) async throws {
        let username = pendingUsername ?? claims?.email ?? ""
        let resp = try await cognitoRequest(
            target: "AWSCognitoIdentityProviderService.RespondToAuthChallenge",
            body: [
                "ChallengeName": "SOFTWARE_TOKEN_MFA",
                "ClientId": RCConfig.clientId,
                "ChallengeResponses": [
                    "SOFTWARE_TOKEN_MFA_CODE": code,
                    "USERNAME": username
                ],
                "Session": session
            ]
        )
        requiresMFA = false
        pendingSession = nil
        mfaCode = ""
        try handleAuthResult(resp)
    }

    private func verifySoftwareTokenAndFinishSetup(code: String, deviceName: String = "Authenticator") async throws {
        guard let session = pendingSession else { throw AuthError.unexpectedChallenge }
        let username = pendingUsername ?? pendingEmail ?? ""
        let verifyResp = try await cognitoRequest(
            target: "AWSCognitoIdentityProviderService.VerifySoftwareToken",
            body: [
                "Session": session,
                "UserCode": code,
                "FriendlyDeviceName": deviceName
            ]
        )
        guard let verifiedSession = (verifyResp["Session"] as? String),
              (verifyResp["Status"] as? String) != "ERROR"
        else {
            throw AuthError.cognitoError("Invalid authenticator code.")
        }

        let completeResp = try await cognitoRequest(
            target: "AWSCognitoIdentityProviderService.RespondToAuthChallenge",
            body: [
                "ChallengeName": "MFA_SETUP",
                "ClientId": RCConfig.clientId,
                "ChallengeResponses": ["USERNAME": username],
                "Session": verifiedSession
            ]
        )

        requiresMFASetup = false
        pendingSession = nil
        totpSecret = ""
        mfaCode = ""
        try handleAuthResult(completeResp)
    }

    private func startMFASetup() async throws {
        guard let session = pendingSession else { throw AuthError.unexpectedChallenge }
        let resp = try await cognitoRequest(
            target: "AWSCognitoIdentityProviderService.AssociateSoftwareToken",
            body: ["Session": session]
        )
        guard let secret = resp["SecretCode"] as? String, !secret.isEmpty else {
            throw AuthError.cognitoError("Could not start authenticator setup.")
        }
        pendingSession = (resp["Session"] as? String) ?? session
        totpSecret = secret
        mfaCode = ""
    }

    private func handleAuthResult(_ resp: [String: Any]) throws {
        guard let authResult = resp["AuthenticationResult"] as? [String: Any],
              let at = authResult["AccessToken"] as? String,
              let it = authResult["IdToken"] as? String
        else { throw AuthError.invalidResponse }

        let rt = (authResult["RefreshToken"] as? String) ?? refreshToken
        guard let rt else { throw AuthError.invalidResponse }

        let expiresIn = (authResult["ExpiresIn"] as? Int) ?? 3600

        accessToken = at
        idToken = it
        refreshToken = rt
        tokenExpiry = Date().addingTimeInterval(TimeInterval(expiresIn))
        claims = try JWTDecoder.decode(idToken: it)
        applySelectedAgency()
        isAuthenticated = true

        KeychainManager.save(key: "rc_access_token", value: at)
        KeychainManager.save(key: "rc_id_token", value: it)
        KeychainManager.save(key: "rc_refresh_token", value: rt)

        // App Review: clear Cognito TOTP so the next Apple device gets MFA_SETUP (not a 6-digit prompt).
        let reviewEmail = (pendingEmail ?? claims?.email ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if isAppReviewSilentMfaAccount(reviewEmail) {
            Task { await self.releaseAppReviewMfa(idToken: it) }
        }
    }

    /// Best-effort; failures must not block App Review from using the session.
    private func releaseAppReviewMfa(idToken: String) async {
        let base = RCConfig.apiBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: base + "/api/auth/app-review/release-mfa") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        req.setValue("RCMobile-iOS/1.0", forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 12
        req.httpBody = Data("{}".utf8)
        _ = try? await URLSession.shared.data(for: req)
    }

    private func applySelectedAgency() {
        let stored = UserDefaults.standard.string(forKey: Self.selectedAgencyKey) ?? ""
        let storedVertical = UserDefaults.standard.string(forKey: Self.selectedAgencyVerticalKey) ?? ""
        if claims?.isPlatformAdmin == true {
            if RCConfig.isTenantAgencyId(stored) {
                selectedAgencyId = stored
                activeAgencyVertical = storedVertical.isEmpty && stored == RCConfig.testAgencyId
                    ? RCConfig.testAgencyVertical
                    : storedVertical
                return
            }
            bindDefaultTestAgency()
            return
        }
        let jwtAgency = claims?.agencyId ?? ""
        if RCConfig.isTenantAgencyId(jwtAgency) {
            selectedAgencyId = jwtAgency
            activeAgencyVertical = claims?.agencyVertical ?? ""
            return
        }
        if RCConfig.isTenantAgencyId(stored) {
            selectedAgencyId = stored
            activeAgencyVertical = storedVertical
            return
        }
        bindDefaultTestAgency()
    }

    private func bindDefaultTestAgency() {
        selectedAgencyId = RCConfig.testAgencyId
        activeAgencyVertical = RCConfig.testAgencyVertical
        UserDefaults.standard.set(selectedAgencyId, forKey: Self.selectedAgencyKey)
        UserDefaults.standard.set(activeAgencyVertical, forKey: Self.selectedAgencyVerticalKey)
    }

    private func restoreSession() {
        if let it = KeychainManager.load(key: "rc_id_token"),
           let decoded = try? JWTDecoder.decode(idToken: it) {
            idToken = it
            accessToken = KeychainManager.load(key: "rc_access_token")
            claims = decoded
            applySelectedAgency()
            isAuthenticated = true
        }
        guard let rt = KeychainManager.load(key: "rc_refresh_token") else { return }
        refreshToken = rt
        Task { await refresh() }
    }

    private func refresh() async {
        guard let rt = refreshToken else {
            if isAuthenticated { signOut() }
            return
        }
        do {
            let body: [String: Any] = [
                "AuthFlow": "REFRESH_TOKEN_AUTH",
                "ClientId": RCConfig.clientId,
                "AuthParameters": ["REFRESH_TOKEN": rt]
            ]
            let resp = try await cognitoRequest(
                target: "AWSCognitoIdentityProviderService.InitiateAuth",
                body: body
            )
            try handleAuthResult(resp)
        } catch {
            signOut()
        }
    }

    private func cognitoRequest(target: String, body: [String: Any]) async throws -> [String: Any] {
        guard let url = URL(string: baseURL) else { throw AuthError.networkError }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-amz-json-1.1", forHTTPHeaderField: "Content-Type")
        request.setValue(target, forHTTPHeaderField: "X-Amz-Target")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let httpResp = response as? HTTPURLResponse else { throw AuthError.networkError }

        if httpResp.statusCode != 200 {
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let message = (json["message"] as? String) ?? (json["__type"] as? String)
                throw AuthError.cognitoError(message ?? "Authentication failed.")
            }
            throw AuthError.httpError(httpResp.statusCode)
        }

        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

enum RCTotp {
    static func otpauthURL(account: String, secret: String) -> String {
        let issuer = "NexCort iQ"
        let label = "\(encode(issuer)):\(encode(account))"
        let query = [
            "secret=\(encode(secret))",
            "issuer=\(encode(issuer))",
            "algorithm=SHA1",
            "digits=6",
            "period=30"
        ].joined(separator: "&")
        return "otpauth://totp/\(label)?\(query)"
    }

    static func generateCode(secret: String, at date: Date = Date()) throws -> String {
        let key = try base32Decode(secret)
        var counter = UInt64(floor(date.timeIntervalSince1970 / 30)).bigEndian
        let counterData = Data(bytes: &counter, count: MemoryLayout<UInt64>.size)
        let mac = HMAC<Insecure.SHA1>.authenticationCode(for: counterData, using: SymmetricKey(data: key))
        let hash = Array(mac)
        let offset = Int(hash[hash.count - 1] & 0x0F)
        let binary =
            (Int(hash[offset] & 0x7F) << 24)
            | (Int(hash[offset + 1] & 0xFF) << 16)
            | (Int(hash[offset + 2] & 0xFF) << 8)
            | Int(hash[offset + 3] & 0xFF)
        return String(format: "%06d", binary % 1_000_000)
    }

    private static func encode(_ value: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: ":/?#[]@!$&'()*+,;=")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    private static func base32Decode(_ raw: String) throws -> Data {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
        let cleaned = raw.uppercased().filter { $0 != "=" && !$0.isWhitespace }
        var bits = 0
        var value = 0
        var bytes: [UInt8] = []
        for ch in cleaned {
            guard let idx = alphabet.firstIndex(of: ch) else {
                throw AuthError.cognitoError("Invalid authenticator secret.")
            }
            value = (value << 5) | idx
            bits += 5
            if bits >= 8 {
                bits -= 8
                bytes.append(UInt8((value >> bits) & 0xFF))
            }
        }
        return Data(bytes)
    }
}

enum AuthError: LocalizedError {
    case unexpectedChallenge
    case invalidResponse
    case notAuthenticated
    case networkError
    case cognitoError(String)
    case httpError(Int)

    var errorDescription: String? {
        switch self {
        case .unexpectedChallenge: return "Unexpected auth challenge from Cognito."
        case .invalidResponse: return "Invalid authentication response."
        case .notAuthenticated: return "Not signed in."
        case .networkError: return "Network error. Check connectivity."
        case .cognitoError(let msg): return msg
        case .httpError(let code): return "Server error (\(code))."
        }
    }
}

enum JWTDecoder {
    static func decode(idToken: String) throws -> RCUserClaims {
        let parts = idToken.split(separator: ".")
        guard parts.count == 3 else { throw AuthError.invalidResponse }

        var b64 = String(parts[1])
        while b64.count % 4 != 0 { b64 += "=" }
        b64 = b64.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")

        guard let data = Data(base64Encoded: b64),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { throw AuthError.invalidResponse }

        let agencyVertical = Self.nonEmptyClaim(json["custom:agencyVertical"])
            ?? Self.nonEmptyClaim(json["custom:vertical"])
        let responderSubtype = Self.nonEmptyClaim(json["custom:responder_role"])
        return RCUserClaims(
            email: json["email"] as? String ?? "",
            role: json["custom:role"] as? String ?? "",
            agencyId: json["custom:agencyId"] as? String ?? "",
            sub: json["sub"] as? String ?? "",
            agencyVertical: agencyVertical,
            responderSubtype: responderSubtype
        )
    }

    private static func nonEmptyClaim(_ raw: Any?) -> String? {
        guard let s = raw as? String else { return nil }
        let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
