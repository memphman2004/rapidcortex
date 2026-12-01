import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import Constants from 'expo-constants';
import { getFieldDeviceId } from '../field/outbox';
import { getFieldSessionEpoch } from '../field/field-session';
import { useAuthStore } from '../../stores/auth.store';

const DEFAULT_TIMEOUT_MS = 15_000;

const FIELD_REVOCATION_CODES = new Set(['SESSION_REVOKED', 'DEVICE_REVOKED', 'MEMBERSHIP_INACTIVE']);

function isFieldPath(path: string): boolean {
  return path.startsWith('/api/field/') || path === '/api/field';
}

/** RC Translate + language APIs live on AppSam2 / AppSamTranslateStack2 HttpApi. */
const STACK2_PATH_TESTS: RegExp[] = [
  /^\/api\/call-intelligence\//,
  /^\/api\/languages\//,
  /^\/api\/translate(\/|$)/,
  /^\/api\/asl(\/|$)/,
  /^\/api\/v1\/asl(\/|$)/,
  /^\/v1\/asl(\/|$)/,
];

function trimTrailingSlash(value: string): string {
  return value.replace(/\/$/, '');
}

function readExtraEnv(name: string): string {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;
  return extra[name]?.trim() ?? '';
}

function getApiBase(): string {
  return trimTrailingSlash(readExtraEnv('EXPO_PUBLIC_API_BASE'));
}

function getApiBase2(): string | undefined {
  const value = readExtraEnv('EXPO_PUBLIC_API_BASE_2');
  return value ? trimTrailingSlash(value) : undefined;
}

function normalizePath(path: string): string {
  if (path.startsWith('/')) return path;
  return `/${path}`;
}

/**
 * Routes mobile API calls to the correct NexCort iQ API Gateway base.
 * Stack 2 (comms / call-intelligence) when configured; otherwise primary base.
 */
export function resolveApiBase(path: string): string {
  const normalized = normalizePath(path);
  const primary = getApiBase();
  const secondary = getApiBase2();

  if (STACK2_PATH_TESTS.some((pattern) => pattern.test(normalized))) {
    return secondary ?? primary;
  }

  return primary;
}

const apiClient: AxiosInstance = axios.create({
  timeout: DEFAULT_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(async (config) => {
  const path = config.url ?? '/';
  config.baseURL = resolveApiBase(path);

  const { session, refreshSession } = useAuthStore.getState();
  if (session?.accessToken.isExpired()) {
    try {
      await refreshSession();
    } catch {
      // refreshSession handles sign-out on hard auth failure
    }
  }

  // API Lambdas verify Cognito *ID* tokens (custom:role / agencyId live there).
  const next = useAuthStore.getState().session;
  const token = next?.idToken?.trim() || next?.accessToken.jwtToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  // Field v2: server validates device + session epoch (revocation) on /api/field/*.
  if (isFieldPath(path)) {
    config.headers['X-RC-Device-Id'] = await getFieldDeviceId();
    const epoch = getFieldSessionEpoch();
    if (epoch !== null) config.headers['X-RC-Session-Epoch'] = String(epoch);
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    // Field v2: administrator revoked this session/device/membership → wipe + sign out.
    if (axios.isAxiosError(error) && error.response?.status === 403) {
      const data = error.response.data as
        | { errorCode?: unknown; code?: unknown; message?: unknown }
        | undefined;
      const code = String(data?.errorCode ?? data?.code ?? '');
      if (FIELD_REVOCATION_CODES.has(code) && useAuthStore.getState().session) {
        const reason =
          typeof data?.message === 'string' && data.message
            ? data.message
            : 'Your field session was revoked by an administrator.';
        await useAuthStore.getState().signOut();
        useAuthStore.setState({ error: reason });
      }
    }

    // Only clear session on authenticated API 401s — never for public/registry probes.
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const path = String(error.config?.url ?? '');
      const hadSession = Boolean(useAuthStore.getState().session?.accessToken.jwtToken);
      const isPublicProbe =
        path.includes('/api/languages') || path.includes('/api/call-intelligence');
      if (hadSession && !isPublicProbe) {
        await useAuthStore.getState().signOut();
      }
    }
    return Promise.reject(error);
  },
);

export { apiClient };

export async function get<T>(
  path: string,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return apiClient.get<T>(normalizePath(path), config);
}

export async function post<T>(
  path: string,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return apiClient.post<T>(normalizePath(path), body, config);
}

export async function patch<T>(
  path: string,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return apiClient.patch<T>(normalizePath(path), body, config);
}

export async function del<T>(
  path: string,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return apiClient.delete<T>(normalizePath(path), config);
}

export async function put<T>(
  path: string,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return apiClient.put<T>(normalizePath(path), body, config);
}
