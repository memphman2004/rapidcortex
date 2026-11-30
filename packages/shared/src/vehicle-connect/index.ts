/**
 * Vehicle Connect shared domain — canonical entry point (`rapid-cortex-shared/vehicle-connect`).
 *
 * Public type naming convention: `VehicleConnectX`. Each security control has exactly one
 * authoritative implementation:
 *   flags / gate / capability registry / approval records / consent / audit  -> ./platform
 *   Tesla scope policy, operation allowlist, network pinning, camera layers  -> ./tesla
 *
 * Intentionally NOT re-exported from the package root index (keeps the root export surface unchanged).
 * Legacy `VcX` names are available from `./platform/compat` (deprecated).
 */
export * from "./platform/index.js";
export * from "./tesla/index.js";
