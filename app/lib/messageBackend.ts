const DEFAULT_MESSAGE_BACKEND_URL = 'https://gymease-backend.vercel.app';

export function normalizeMessageBackendUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_MESSAGE_BACKEND_URL;
}

export const MESSAGE_BACKEND_URL = normalizeMessageBackendUrl(
  process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL
);

export type BackendErrorKind =
  | 'INVALID_API_KEY'
  | 'INSUFFICIENT_CREDITS'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN';

export interface ParsedBackendError {
  kind: BackendErrorKind;
  status?: number;
  title: string;
  message: string;
  detail?: string;
}

export interface ParsedBackendResult<T = Record<string, unknown>> {
  ok: boolean;
  data: T | null;
  error?: ParsedBackendError;
}

interface RawBackendPayload {
  success?: boolean;
  error?: unknown;
  code?: unknown;
  message?: unknown;
  detail?: unknown;
}

const INVALID_KEY_PATTERN =
  /invalid.*(api[\s_-]?key|key|token)|api[\s_-]?key.*(invalid|missing|required|expired|revoked|not found)|unauthorized|forbidden|authentication failed|revoked|suspended/i;

const INSUFFICIENT_CREDITS_PATTERN = /insufficient[_\s-]?credits|no[_\s-]?credits|out of credits|low balance/i;

function extractString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

export async function parseBackendResponse<T = Record<string, unknown>>(
  res: Response,
  options?: { inSettings?: boolean }
): Promise<ParsedBackendResult<T>> {
  let rawText = '';
  let payload: RawBackendPayload | null = null;

  try {
    rawText = await res.text();
    if (rawText) {
      payload = JSON.parse(rawText) as RawBackendPayload;
    }
  } catch {
    payload = null;
  }

  const serverMessage =
    extractString(payload?.message) ||
    extractString(payload?.detail) ||
    extractString(payload?.error);
  const serverCode = extractString(payload?.code) || extractString(payload?.error);
  const combinedHint = [serverCode, serverMessage, !payload ? rawText.slice(0, 200) : '']
    .filter(Boolean)
    .join(' ');

  if (res.ok && payload && payload.success !== false) {
    return { ok: true, data: payload as T };
  }

  const settingsHint = options?.inSettings
    ? 'Please double-check the GymEase API key entered below or contact your GymEase administrator for a valid key.'
    : 'Please open Settings → WhatsApp Automation to verify or update your GymEase API key.';

  if (
    res.status === 401 ||
    res.status === 403 ||
    INVALID_KEY_PATTERN.test(combinedHint)
  ) {
    return {
      ok: false,
      data: payload as T | null,
      error: {
        kind: 'INVALID_API_KEY',
        status: res.status,
        title: 'Invalid API Key',
        message: `Your GymEase API key was rejected by the messaging server. ${settingsHint}`,
        detail: serverMessage,
      },
    };
  }

  if (
    res.status === 402 ||
    serverCode === 'INSUFFICIENT_CREDITS' ||
    INSUFFICIENT_CREDITS_PATTERN.test(combinedHint)
  ) {
    return {
      ok: false,
      data: payload as T | null,
      error: {
        kind: 'INSUFFICIENT_CREDITS',
        status: res.status,
        title: 'Insufficient WhatsApp Credits',
        message: 'Your automated WhatsApp credits are exhausted. Please top up credits to continue sending messages.',
        detail: serverMessage,
      },
    };
  }

  if (res.status === 429) {
    return {
      ok: false,
      data: payload as T | null,
      error: {
        kind: 'RATE_LIMITED',
        status: res.status,
        title: 'Too Many Requests',
        message: 'The messaging server is temporarily rate-limiting requests. Please wait a moment and try again.',
        detail: serverMessage,
      },
    };
  }

  if (res.status >= 500) {
    return {
      ok: false,
      data: payload as T | null,
      error: {
        kind: 'SERVER_ERROR',
        status: res.status,
        title: 'Messaging Server Unavailable',
        message: 'The GymEase messaging backend returned a server error. Please try again in a few moments.',
        detail: serverMessage,
      },
    };
  }

  return {
    ok: false,
    data: payload as T | null,
    error: {
      kind: 'UNKNOWN',
      status: res.status,
      title: 'Messaging Request Failed',
      message: serverMessage || `Messaging backend returned an unexpected error (HTTP ${res.status}).`,
      detail: serverMessage,
    },
  };
}

export function parseBackendNetworkError(err: unknown): ParsedBackendError {
  const detail = err instanceof Error ? err.message : undefined;
  return {
    kind: 'NETWORK_ERROR',
    title: 'Cannot Reach Messaging Server',
    message: 'Could not connect to the GymEase messaging backend. Check your internet connection or try again later.',
    detail,
  };
}

