import { createRequire } from 'module';
import { describe, it, expect, vi, afterEach } from 'vitest';

const require = createRequire(import.meta.url);

describe('electron/preload.js', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes electronAPI via contextBridge and delegates IPC calls cleanly', () => {
    const exposeInMainWorld = vi.fn();
    const send = vi.fn();
    const on = vi.fn();
    const removeAllListeners = vi.fn();

    const electronPath = require.resolve('electron');
    const Module = require('module');
    const origLoad = Module._load;

    Module._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        return {
          contextBridge: { exposeInMainWorld },
          ipcRenderer: { send, on, removeAllListeners },
        };
      }
      return origLoad.call(this, request, parent, isMain);
    };

    try {
      const preloadPath = require.resolve('../../electron/preload.js');
      delete require.cache[preloadPath];
      delete require.cache[electronPath];
      require(preloadPath);
    } finally {
      Module._load = origLoad;
    }

    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    const [apiName, apiObj] = exposeInMainWorld.mock.calls[0];
    expect(apiName).toBe('electronAPI');
    expect(apiObj.isElectron).toBe(true);

    apiObj.checkForUpdates();
    expect(send).toHaveBeenCalledWith('check-for-updates');

    apiObj.notifyDatabaseModeChanged('neon');
    expect(send).toHaveBeenCalledWith('database-mode-changed', 'neon');

    const cb = vi.fn();
    apiObj.onUpdateStatus(cb);
    expect(on).toHaveBeenCalledWith('update-status', expect.any(Function));
    const registeredListener = on.mock.calls[0][1];
    registeredListener({}, { status: 'update-available' });
    expect(cb).toHaveBeenCalledWith({ status: 'update-available' });

    apiObj.removeUpdateStatusListener();
    expect(removeAllListeners).toHaveBeenCalledWith('update-status');

    const remCb = vi.fn();
    apiObj.onAutoReminderResult(remCb);
    expect(on).toHaveBeenCalledWith('auto-reminder-result', expect.any(Function));
    const remListener = on.mock.calls[1][1];
    remListener({}, { sentCount: 30, creditsExhausted: true });
    expect(remCb).toHaveBeenCalledWith({ sentCount: 30, creditsExhausted: true });

    apiObj.removeAutoReminderResultListener();
    expect(removeAllListeners).toHaveBeenCalledWith('auto-reminder-result');
  });
});
