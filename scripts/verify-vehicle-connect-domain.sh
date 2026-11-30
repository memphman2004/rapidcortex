#!/usr/bin/env bash
# Read-only verification of the Vehicle Connect bootstrap host (DNS, HTTPS, certificate, routes).
# Usage: scripts/verify-vehicle-connect-domain.sh [host]
set -uo pipefail
set +u  # empty arrays under bash 3.2
HOST="${1:-connect.nexcortiq.us}"
PASS=0; FAIL=0
ok()   { echo "PASS  $*"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $*"; FAIL=$((FAIL+1)); }
info() { echo "INFO  $*"; }

echo "== DNS ($HOST)"
RES=""   # optional public-resolver fallback when the local resolver still holds a negative (NXDOMAIN) cache entry
if [[ -z "$(dig +short A "$HOST")" ]]; then
  info "local resolver has no answer (likely negative cache); falling back to 1.1.1.1 for HTTPS tests"
  RES="@1.1.1.1"
fi
A="$(dig +short $RES A "$HOST" | tr '\n' ' ')";    [[ -n "$A" ]]    && ok "A: $A"       || bad "no A record"
AAAA="$(dig +short $RES AAAA "$HOST" | tr '\n' ' ')"; [[ -n "$AAAA" ]] && ok "AAAA: $AAAA" || bad "no AAAA record"
IP4="$(dig +short $RES A "$HOST" | head -1)"
CURL_RESOLVE=(); OSSL_HOST="$HOST"
if [[ -n "$RES" && -n "$IP4" ]]; then CURL_RESOLVE=(--resolve "$HOST:443:$IP4" --resolve "$HOST:80:$IP4"); OSSL_HOST="$IP4"; fi
for R in 1.1.1.1 8.8.8.8 9.9.9.9; do
  v="$(dig +short @"$R" A "$HOST" | head -1)"; [[ -n "$v" ]] && ok "resolves via $R ($v)" || bad "does not resolve via $R"
done
[[ "$HOST" != *[Tt][Ee][Ss][Ll][Aa]* ]] && ok "hostname does not contain the manufacturer name" || bad "hostname contains manufacturer name"

echo "== Certificate"
CERT_OUT="$(echo | openssl s_client -connect "$OSSL_HOST:443" -servername "$HOST" -showcerts 2>/dev/null)"
echo "$CERT_OUT" | grep -q "Verify return code: 0 (ok)" && ok "chain verifies against system trust store" || bad "chain verification failed: $(echo "$CERT_OUT" | grep 'Verify return code')"
LEAF="$(echo "$CERT_OUT" | openssl x509 2>/dev/null)"
if [[ -n "$LEAF" ]]; then
  info "subject:  $(echo "$LEAF" | openssl x509 -noout -subject | sed 's/subject=//')"
  info "issuer:   $(echo "$LEAF" | openssl x509 -noout -issuer | sed 's/issuer=//')"
  info "validity: $(echo "$LEAF" | openssl x509 -noout -dates | tr '\n' ' ')"
  info "SAN:      $(echo "$LEAF" | openssl x509 -noout -ext subjectAltName 2>/dev/null | tail -1 | xargs)"
  echo "$LEAF" | openssl x509 -noout -checkend $((30*86400)) >/dev/null && ok "valid for at least 30 more days" || bad "expires within 30 days"
  echo "$LEAF" | openssl x509 -noout -checkhost "$HOST" 2>/dev/null | grep -q "does match" && ok "certificate matches hostname" || bad "certificate does not match hostname"
  CHAINLEN="$(echo "$CERT_OUT" | grep -c 'BEGIN CERTIFICATE')"; info "certificates presented in chain: $CHAINLEN"
fi
for V in tls1_2 tls1_3; do
  echo | openssl s_client -connect "$OSSL_HOST:443" -servername "$HOST" -"$V" >/dev/null 2>&1 && ok "$V accepted" || info "$V not accepted"
done
for V in tls1 tls1_1; do
  echo | openssl s_client -connect "$OSSL_HOST:443" -servername "$HOST" -"$V" >/dev/null 2>&1 && bad "legacy $V accepted" || ok "legacy $V rejected"
done

echo "== HTTP behavior"
code() { curl "${CURL_RESOLVE[@]}" -s -o /dev/null -w '%{http_code}' --max-time 15 "$@"; }
[[ "$(code -I "http://$HOST/")" =~ ^30[1278]$ ]] && ok "http:// redirects to https" || bad "http:// does not redirect"
[[ "$(code "https://$HOST/")" == "200" ]] && ok "GET / = 200" || bad "GET / != 200"
BODY="$(curl "${CURL_RESOLVE[@]}" -s --max-time 15 "https://$HOST/")"
for s in "NexCort Vehicle Connect" "Connected Vehicles. Safer Communities." "Intelligence at the Speed of Response."; do
  echo "$BODY" | grep -q "$s" && ok "landing contains: $s" || bad "landing missing: $s"
done
# Status line: accept the original or the approved replacement text (re-upload of the latter is pending approval).
if echo "$BODY" | grep -q "currently in development"; then ok "landing status text: 'currently in development' (approved text)"
elif echo "$BODY" | grep -q "Coming Soon."; then ok "landing status text: 'Coming Soon.' (original; approved text not yet uploaded)"
else bad "landing missing status text"; fi
echo "$BODY" | grep -qi "tesla" && bad "landing page contains the manufacturer name" || ok "landing page free of manufacturer name"
HDRS="$(curl "${CURL_RESOLVE[@]}" -sI --max-time 15 "https://$HOST/")"
for h in strict-transport-security content-security-policy x-content-type-options x-frame-options referrer-policy permissions-policy; do
  echo "$HDRS" | grep -qi "^$h:" && ok "header $h present" || bad "header $h missing"
done
info "proxy/CDN-revealing headers: $(echo "$HDRS" | grep -iE '^(via|x-cache|x-amz-cf-id|x-amz-cf-pop|server|age):' | tr '\r\n' '; ')"

echo "== Reserved routes"
CB="/api/auth/tesla/callback"
[[ "$(code "https://$HOST$CB")" == "200" ]] && ok "callback route reserved (200)" || bad "callback route status unexpected"
CBH="$(curl "${CURL_RESOLVE[@]}" -sI --max-time 15 "https://$HOST$CB?code=SHOULD_NOT_BE_PROCESSED&state=x")"
curl "${CURL_RESOLVE[@]}" -s --max-time 15 "https://$HOST$CB?code=SHOULD_NOT_BE_PROCESSED&state=x" | grep -q "Authorization is not enabled" && ok "callback is a static 'not enabled' page (query ignored)" || bad "callback body unexpected"
echo "$CBH" | grep -qi "^cache-control: no-store" && ok "callback is no-store" || bad "callback cacheable"
[[ "$(code -X POST "https://$HOST$CB")" =~ ^(403|404|405)$ ]] && ok "POST to callback rejected (not processed)" || bad "POST to callback not rejected"
[[ "$(code "https://$HOST/api/")" == "404" ]] && ok "other /api paths 404" || bad "other /api paths not 404"

echo "== Public key endpoint"
PK="/.well-known/appspecific/com.tesla.3p.public-key.pem"
PKS="$(code "https://$HOST$PK")"
if [[ "$PKS" == "200" ]]; then
  KEYBODY="$(curl "${CURL_RESOLVE[@]}" -s --max-time 15 "https://$HOST$PK")"
  echo "$KEYBODY" | grep -q "BEGIN PUBLIC KEY" && ok "public key served ($PKS)" || bad "200 but not a PEM public key"
  echo "$KEYBODY" | grep -q "PRIVATE" && bad "PRIVATE KEY MATERIAL EXPOSED" || ok "no private key material served"
else
  info "public key not yet published (status $PKS) — expected until the founder publishes it"
fi

echo; echo "RESULT: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
