import Foundation

/// Post-login destination & fallback operational modes before `GET /api/field/bootstrap` resolves.
enum RCDestination {
    case qrNFC
    case dispatch
    case responder
    case agencySelect
    case noAccess
}

enum RCRouter {
    static func destination(
        for claims: RCUserClaims?,
        selectedAgencyVertical: String? = nil
    ) -> RCDestination {
        guard let claims else { return .noAccess }

        // Use product-agnostic family (`campus_admin_highered` → `campus_admin`).
        switch claims.routingRole {
        case "field_responder":
            return .responder

        case "campus_admin",
             "campus_supervisor",
             "campus_security",
             "campus_dispatch",
             "venue_admin",
             "venue_supervisor",
             "venue_operator",
             "venue_security",
             "venue_guest_services",
             "venue_guest",
             "transit_admin",
             "transit_supervisor",
             "transit_security",
             "transit_operator":
            return .qrNFC

        case "supervisor", "dispatcher", "analyst", "auditor", "agencyit":
            return .dispatch

        case "agencyadmin":
            return destinationForAgencyVertical(claims.agencyVertical)

        case "rcsuperadmin", "rcadmin", "rcitadmin":
            if let selected = selectedAgencyVertical {
                return destinationForAgencyVertical(selected)
            }
            return .agencySelect

        case "salescontractor":
            // Sales uses Settings → Business Card NFC (and Translator); no agency ops console.
            return .noAccess

        default:
            return .noAccess
        }
    }

    /// Agency operational profile from Cognito — never displayed.
    static func destinationForAgencyVertical(_ vertical: String?) -> RCDestination {
        switch vertical?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "911", "psap", "city", "county", "municipality", "regional_center", "pilot", "state_agency":
            return .dispatch
        case "campus", "venue", "transit":
            return .qrNFC
        default:
            return .qrNFC
        }
    }

    /// Offline / pre-bootstrap fallback matching `resolveFieldOperationalModes` in `packages/shared`.
    static func fallbackAuthorizedModes(
        for claims: RCUserClaims?,
        selectedAgencyVertical: String? = nil
    ) -> [FieldOperationalMode] {
        guard let claims else { return [] }
        let role = claims.routingRole
        let subtype = (claims.responderSubtype ?? "").lowercased()
        let vertical = selectedAgencyVertical ?? claims.agencyVertical
        var modes: [FieldOperationalMode] = []

        if ["field_responder", "campus_security", "venue_security", "transit_security"].contains(role) {
            modes.append(.responder)
        }
        if ["supervisor", "campus_supervisor", "venue_supervisor", "transit_supervisor", "rcsuperadmin", "rcadmin"].contains(role)
            || subtype == "field_supervisor" {
            modes.append(.supervisor)
        }
        if ["dispatcher", "supervisor", "campus_dispatch", "rcsuperadmin", "rcadmin"].contains(role)
            || (role == "agencyadmin" && destinationForAgencyVertical(vertical) == .dispatch) {
            if role != "field_responder" {
                modes.append(.command)
            }
        }
        if ["campus_admin", "campus_supervisor", "venue_admin", "venue_supervisor", "venue_operator", "transit_admin", "transit_supervisor", "rcsuperadmin", "rcadmin"].contains(role)
            || (role == "agencyadmin" && destinationForAgencyVertical(vertical) == .qrNFC) {
            modes.append(.installer)
        }

        return modes
    }
}
