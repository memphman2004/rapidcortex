import Foundation

let dec = JSONDecoder()
func check(_ name: String, _ ok: () throws -> Bool) {
    do { print((try ok()) ? "PASS \(name)" : "FAIL \(name)") } catch { print("FAIL \(name): \(error)") }
}
let asg = """
{"agencyId":"a1","assignmentId":"asg1","incidentId":"inc1","unitId":"u1","callSign":"U1","confirmedState":"offered","requestedState":"en_route","authorityMode":"CAD_AUTHORITATIVE","authorityScope":"CAD","cadSyncState":"PENDING_CAD_CONFIRMATION","incidentType":"Fire","offeredAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","version":3,"history":[{"x":1}]}
"""
let unit = """
{"agencyId":"a1","unitId":"u1","callSign":"U1","availability":"available","authorityScope":"RC_LOCAL","cadSyncState":"NOT_APPLICABLE","updatedAt":"t","updatedBy":"x","version":2}
"""
let boot = """
{"authorizedModes":["responder","supervisor"],"defaultMode":"responder","agencyId":"a1","agencyAuthorityMode":"CAD_AUTHORITATIVE","inactivityLockSec":900,"sessionEpoch":4,"permissionsGranted":["responder.assignments.view"],"memberProfile":{"agencyId":"a1","userId":"u","baseRole":"field_responder","responderSubtype":"fire","assignedUnitId":"u1","status":"active","sessionEpoch":4,"version":1,"explicitGrants":[]},"unitAvailability":\(unit),"activeAssignments":[\(asg)],"serverTime":"t"}
"""
check("bootstrap") { let b = try dec.decode(FieldBootstrapDTO.self, from: Data(boot.utf8)); return b.activeAssignments.first?.incidentTypeSummary == "Fire" && b.unitAvailability?.personnelUserIds == [] && b.sessionEpoch == 4 }
check("bootstrap null unit/profile") {
    let j = boot.replacingOccurrences(of: "\"unitAvailability\":\(unit)", with: "\"unitAvailability\":null").replacingOccurrences(of: #""memberProfile":{"agencyId":"a1","userId":"u","baseRole":"field_responder","responderSubtype":"fire","assignedUnitId":"u1","status":"active","sessionEpoch":4,"version":1,"explicitGrants":[]}"#, with: #""memberProfile":null"#)
    return try dec.decode(FieldBootstrapDTO.self, from: Data(j.utf8)).memberProfile == nil }
check("ack mutation") { try dec.decode(AssignmentMutationResponseDTO.self, from: Data(#"{"assignment":\#(asg),"confirmedState":"offered","cadSyncState":"PENDING_CAD_CONFIRMATION","idempotentReplay":false,"serverTimestamp":"t"}"#.utf8)).assignment.version == 3 }
check("reassign mutation") { let r = try dec.decode(AssignmentMutationResponseDTO.self, from: Data(#"{"originalAssignment":\#(asg),"replacementAssignment":\#(asg),"idempotentReplay":false,"serverTimestamp":"t"}"#.utf8)); return r.replacementAssignment != nil }
check("list") { try dec.decode(AssignmentsListResponseDTO.self, from: Data(#"{"items":[\#(asg)],"unitAvailability":null,"authorityMode":"CAD_AUTHORITATIVE","serverTime":"t"}"#.utf8)).items.count == 1 }
check("units") { try dec.decode(UnitsListResponseDTO.self, from: Data(#"{"items":[\#(unit)],"serverTime":"t"}"#.utf8)).items.count == 1 }
check("unit put") { try dec.decode(UnitAvailabilityMutationResponseDTO.self, from: Data(#"{"unitAvailability":\#(unit),"cadSyncState":"NOT_APPLICABLE","idempotentReplay":false,"serverTimestamp":"t"}"#.utf8)).unitAvailability.version == 2 }
let proj = #"{"incidentId":"i","incidentType":"Fire","priority":"high","status":"open","location":{"addressLine":null},"dispatcherNotes":[],"safetyAlerts":[],"assignedUnits":[],"preArrival":{"active":false,"smsDelivered":false,"callerTrackingResponder":false,"instructionsSentCount":0,"callerReplyCount":0},"authorityMode":"CAD_READ_ONLY","updatedAt":"t","callerLiveLocation":{"latitude":1,"longitude":2}}"#
check("incident detail") { try dec.decode(ResponderIncidentDetailResponseDTO.self, from: Data(#"{"incident":\#(proj),"assignments":[\#(asg)],"permissionsGranted":["x"]}"#.utf8)).incident.location.addressLine == nil }
check("messages") { try dec.decode(ResponderMessagesResponseDTO.self, from: Data(#"{"items":[{"messageId":"m","incidentId":"i","actorId":"a","text":"hi","createdAt":"t"}]}"#.utf8)).items.first?.senderRole == nil }
check("send message") { try dec.decode(ResponderSendMessageResponseDTO.self, from: Data(#"{"idempotentReplay":false,"messageId":"m","serverTimestamp":"t","deliveryState":"SERVER_CONFIRMED"}"#.utf8)).messageId == "m" }
check("transcript") { try dec.decode(ResponderTranscriptResponseDTO.self, from: Data(#"{"items":[{"sequence":0,"speaker":"caller","text":"x","timestamp":"t"}]}"#.utf8)).items.count == 1 }
check("batch response") { try dec.decode(BatchSyncResponseDTO.self, from: Data(#"{"deviceId":"d","results":[{"seq":0,"actionId":"a","outcome":"PENDING_CAD","statusCode":202,"serverTimestamp":"t"}],"serverTime":"t"}"#.utf8)).results.first?.outcome == "PENDING_CAD" }
check("batch request encodes server shape") {
    let req = BatchSyncRequestDTO(deviceId: "d1", actions: [
        OutboxActionPayloadDTO(actionId: "a1", kind: "unit_availability", clientTimestamp: "t", unitId: "u1", expectedVersion: 2, availability: .available),
        OutboxActionPayloadDTO(actionId: "a2", kind: "incident_message", clientTimestamp: "t", incidentId: "i1", text: "hi"),
        OutboxActionPayloadDTO(actionId: "a3", kind: "transition_assignment", clientTimestamp: "t", assignmentId: "s1", expectedVersion: 1, targetState: .enRoute),
    ])
    let obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(req)) as! [String: Any]
    let ops = obj["operations"] as! [[String: Any]]
    let kinds = ops.map { $0["kind"] as! String }
    let body0 = ops[0]["body"] as! [String: Any]
    let body2 = ops[2]["body"] as! [String: Any]
    print(String(data: try JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), encoding: .utf8)!)
    return kinds == ["update_unit_availability","send_incident_message","transition_assignment"] && body0["availability"] as? String == "available" && body2["targetState"] as? String == "en_route" && ops[1]["incidentId"] as? String == "i1" && obj["deviceId"] as? String == "d1"
}

// Mobile incident codes — same vectors as packages/shared/src/responder/mobile-incident-code.test.ts.
check("mobile code vectors") {
    MobileIncidentCode.derive(from: "inc_test-1") == "MI-93F-23J"
        && MobileIncidentCode.derive(from: "inc_test-2") == "MI-XB0-324"
        && MobileIncidentCode.derive(from: "inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11") == "MI-WSQ-73B"
        && MobileIncidentCode.derive(from: "inc_00000000-0000-4000-8000-000000000001") == "MI-EWA-KK5"
        && MobileIncidentCode.derive(from: "inc_ffffffff-ffff-4fff-bfff-ffffffffffff") == "MI-MCM-8J8"
}
check("mobile code parse") {
    MobileIncidentCode.parse("  mi 7k3 q9x ") == "MI-7K3-Q9X"
        && MobileIncidentCode.parse("MI-OO1-1L0") == "MI-001-110"
        && MobileIncidentCode.parse("inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11") == nil
        && MobileIncidentCode.parse("MI-7K3") == nil
        && MobileIncidentCode.parse("MI-7K3-Q9U") == nil
        && MobileIncidentCode.parse("2026-001234") == nil
}
check("incident list + projection mobileCode") {
    let row = #"{"incidentId":"inc_1","mobileCode":"MI-93F-23J","incidentType":"Fire","priority":"P1","status":"active","addressLine":null,"assignedUnitCount":0,"createdAt":"t","updatedAt":"t"}"#
    let list = try dec.decode(ResponderIncidentListResponseDTO.self, from: Data(#"{"items":[\#(row)],"serverTime":"t"}"#.utf8))
    let withCode = try dec.decode(ResponderIncidentProjectionDTO.self, from: Data(proj.replacingOccurrences(of: #""incidentId":"i","#, with: #""incidentId":"i","mobileCode":"MI-AAA-BBB","#).utf8))
    let oldServer = try dec.decode(ResponderIncidentProjectionDTO.self, from: Data(proj.utf8))
    return list.items.first?.assignedUnitCount == 0 && withCode.displayMobileCode == "MI-AAA-BBB"
        && oldServer.displayMobileCode == MobileIncidentCode.derive(from: "i")
}
