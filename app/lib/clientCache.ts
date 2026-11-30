const CLIENT_CACHE_TTL_MS = 60_000;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

let settingsCache: CacheEntry<any> | null = null;
let settingsInFlight: Promise<any> | null = null;

let feePlansCache: CacheEntry<any[]> | null = null;
let feePlansInFlight: Promise<any[]> | null = null;

const settingsInvalidationListeners = new Set<() => void>();

export function subscribeSettingsCacheInvalidation(listener: () => void): () => void {
  settingsInvalidationListeners.add(listener);
  return () => {
    settingsInvalidationListeners.delete(listener);
  };
}

export async function fetchCachedSettings(token: string, forceRefresh = false): Promise<any | null> {
  if (!token) return null;
  const now = Date.now();
  if (!forceRefresh && settingsCache && now < settingsCache.expiresAt) {
    return settingsCache.data;
  }
  if (!forceRefresh && settingsInFlight) {
    return settingsInFlight;
  }

  settingsInFlight = fetch('/api/settings', {
    headers: { Authorization: `Bearer ${token}` },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      settingsCache = { data, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS };
      return data;
    })
    .finally(() => {
      settingsInFlight = null;
    });

  return settingsInFlight;
}

export function invalidateSettingsCache(): void {
  settingsCache = null;
  settingsInFlight = null;
  settingsInvalidationListeners.forEach((listener) => listener());
}

export async function fetchCachedFeePlans(token: string, forceRefresh = false): Promise<any[]> {
  if (!token) return [];
  const now = Date.now();
  if (!forceRefresh && feePlansCache && now < feePlansCache.expiresAt) {
    return feePlansCache.data;
  }
  if (!forceRefresh && feePlansInFlight) {
    return feePlansInFlight;
  }

  feePlansInFlight = fetch('/api/fee-plans', {
    headers: { Authorization: `Bearer ${token}` },
  })
    .then(async (res) => {
      if (!res.ok) return [];
      const data = await res.json();
      const plans = Array.isArray(data) ? data : data.plans || [];
      feePlansCache = { data: plans, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS };
      return plans;
    })
    .finally(() => {
      feePlansInFlight = null;
    });

  return feePlansInFlight;
}

export function invalidateFeePlansCache(): void {
  feePlansCache = null;
  feePlansInFlight = null;
}

export function clearAllClientCaches(): void {
  invalidateSettingsCache();
  invalidateFeePlansCache();
}
