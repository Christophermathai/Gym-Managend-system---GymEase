import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  fetchCachedSettings,
  invalidateSettingsCache,
  subscribeSettingsCacheInvalidation,
  fetchCachedFeePlans,
  invalidateFeePlansCache,
  clearAllClientCaches,
} from '@/app/lib/clientCache';

describe('app/lib/clientCache', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    clearAllClientCaches();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    clearAllClientCaches();
    vi.unstubAllGlobals();
  });

  it('caches settings, deduplicates concurrent fetches, and invalidates properly', async () => {
    expect(await fetchCachedSettings('')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    let resolveFirst!: (val: Response) => void;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => { resolveFirst = resolve; })
    );

    const p1 = fetchCachedSettings('tok1');
    const p2 = fetchCachedSettings('tok1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFirst(new Response(JSON.stringify({ gym_name: 'Iron Gym' }), { status: 200 }));
    expect(await p1).toEqual({ gym_name: 'Iron Gym' });
    expect(await p2).toEqual({ gym_name: 'Iron Gym' });

    // Cached hit
    expect(await fetchCachedSettings('tok1')).toEqual({ gym_name: 'Iron Gym' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Force refresh & invalidation
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ gym_name: 'Iron Gym v2' }), { status: 200 }));
    expect(await fetchCachedSettings('tok1', true)).toEqual({ gym_name: 'Iron Gym v2' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const listener = vi.fn();
    const unsubscribe = subscribeSettingsCacheInvalidation(listener);
    invalidateSettingsCache();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    invalidateSettingsCache();
    expect(listener).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response('fail', { status: 500 }));
    expect(await fetchCachedSettings('tok1')).toBeNull();
  });

  it('caches fee plans across array and object responses and clears all caches', async () => {
    expect(await fetchCachedFeePlans('')).toEqual([]);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'p1', name: 'Monthly' }]), { status: 200 }));
    const plans1 = await fetchCachedFeePlans('tok1');
    const plans2 = await fetchCachedFeePlans('tok1');
    expect(plans1).toEqual([{ id: 'p1', name: 'Monthly' }]);
    expect(plans2).toEqual(plans1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    invalidateFeePlansCache();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ plans: [{ id: 'p2' }] }), { status: 200 }));
    expect(await fetchCachedFeePlans('tok1')).toEqual([{ id: 'p2' }]);

    clearAllClientCaches();
    fetchMock.mockResolvedValueOnce(new Response('err', { status: 500 }));
    expect(await fetchCachedFeePlans('tok1')).toEqual([]);
  });
});
