import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { EXPO_PUBLIC_API_BASE: 'https://api1.example', EXPO_PUBLIC_API_BASE_2: 'https://api2.example' } } },
}));
vi.mock('../field/outbox', () => ({ getFieldDeviceId: async () => 'dev-1' }));
vi.mock('../field/field-session', () => ({ getFieldSessionEpoch: () => 1 }));
vi.mock('../../stores/auth.store', () => ({ useAuthStore: { getState: () => ({ session: null }) } }));

import { resolveApiBase } from './client';

describe('Android mobile Stack 2 routing for ASL Gateway', () => {
  it('routes /api/asl and /v1/asl calls through Stack 2 API base when configured', () => {
    expect(resolveApiBase('/api/asl/sessions')).toBe('https://api2.example');
    expect(resolveApiBase('/api/v1/asl/sessions/123/escalate')).toBe('https://api2.example');
    expect(resolveApiBase('/v1/asl/providers/status')).toBe('https://api2.example');
    expect(resolveApiBase('/api/incidents')).toBe('https://api1.example');
  });
});
