/**
 * Tiny dependency-free holder so the axios interceptor can attach
 * `X-RC-Session-Epoch` without importing the bootstrap store (avoids a cycle).
 */
let sessionEpoch: number | null = null;

export function setFieldSessionEpoch(epoch: number | null): void {
  sessionEpoch = epoch;
}

export function getFieldSessionEpoch(): number | null {
  return sessionEpoch;
}
