'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Database, HardDrive, Cloud, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { NeonConnectionInput } from './ui/NeonConnectionInput';
import { ThemeToggle } from './ui/ThemeToggle';

interface DatabaseSetupProps {
  runtime: 'electron' | 'web';
  configError?: string | null;
  isConfigured?: boolean;
  isLockedByEnv?: boolean;
  onComplete: () => void | Promise<void>;
  onRetry: () => void | Promise<void>;
}

export function DatabaseSetup({
  runtime,
  configError,
  isConfigured = false,
  isLockedByEnv = false,
  onComplete,
  onRetry,
}: DatabaseSetupProps) {
  const isElectron = runtime === 'electron';
  const [provider, setProvider] = useState<'sqlite' | 'neon'>(isElectron ? 'sqlite' : 'neon');
  const [connectionString, setConnectionString] = useState('');
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);

  // FR-13: In hosted/web deployments, never expose an unauthenticated config overwrite form if DB is already configured
  const isHostedRecoveryOnly = runtime === 'web' && isConfigured && !!configError;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();

    if (provider === 'neon' && !connectionString.trim()) {
      toast.error('Please enter your Neon PostgreSQL connection string.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/database/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          connectionString: provider === 'neon' ? connectionString : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.title || 'Database Setup Failed', {
          description: data.error || 'Could not configure the selected database.',
          duration: 8000,
        });
        return;
      }

      if (typeof window !== 'undefined' && window.electronAPI?.notifyDatabaseModeChanged) {
        window.electronAPI.notifyDatabaseModeChanged(provider);
      }

      toast.success(
        provider === 'sqlite'
          ? 'Local SQLite database initialized!'
          : 'Connected to Neon PostgreSQL!'
      );
      await onComplete();
    } catch {
      toast.error('Network error while saving database configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleRetryClick = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="min-h-screen min-h-[100dvh] flex items-center justify-center bg-obsidian-900 p-4 font-sans">
      <div className="max-w-2xl w-full bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-2xl p-6 sm:p-8 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-electric-500 to-electric-600" />

        <div className="absolute top-5 right-5 z-20">
          <ThemeToggle />
        </div>

        <div className="text-center mb-8 pt-2">
          <div className="w-12 h-12 rounded-lg bg-electric-500/15 border border-electric-500/30 text-electric-500 flex items-center justify-center mx-auto mb-4">
            <Database className="w-6 h-6" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-industrial-50 mb-2 uppercase tracking-wide">
            {isHostedRecoveryOnly ? 'Database Unreachable' : 'Database Setup'}
          </h1>
          <p className="text-industrial-400 text-xs font-mono uppercase tracking-widest">
            {isElectron ? '[ DESKTOP STORAGE SELECTION ]' : '[ CLOUD DATABASE CONNECTION ]'}
          </p>
        </div>

        {configError && (
          <div
            role="alert"
            className="mb-6 p-4 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-3"
          >
            <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-bold text-red-500 uppercase tracking-wider">
                Connection Problem Detected
              </p>
              <p className="text-xs sm:text-sm text-industrial-200 leading-relaxed">{configError}</p>
            </div>
          </div>
        )}

        {isHostedRecoveryOnly ? (
          <div className="space-y-6">
            <div className="p-4 sm:p-5 bg-obsidian-900/60 border border-obsidian-700 rounded-lg space-y-2 text-xs sm:text-sm text-industrial-300 leading-relaxed">
              <p>
                This hosted GymEase instance is already configured to use Neon PostgreSQL, but the database could not be reached right now.
              </p>
              <p className="text-industrial-400">
                {isLockedByEnv
                  ? 'Check your Neon project status or update the DATABASE_URL secret in your Cloudflare Worker dashboard.'
                  : 'Check your Neon project status or update the stored connection configuration via your administrator settings / Cloudflare KV.'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleRetryClick}
              disabled={retrying}
              className="w-full px-6 py-3.5 bg-electric-500 text-white rounded text-sm font-bold uppercase tracking-widest hover:bg-electric-600 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(0,102,255,0.3)]"
            >
              {retrying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Checking Connection...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Retry Connection
                </>
              )}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            {isElectron ? (
              <div className="space-y-3">
                <label className="block text-[10px] font-bold text-industrial-400 uppercase tracking-widest">
                  Select Database Engine
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setProvider('sqlite')}
                    className={`p-4 rounded-lg border text-left transition-all ${
                      provider === 'sqlite'
                        ? 'bg-electric-500/10 border-electric-500 shadow-[0_0_15px_rgba(0,102,255,0.15)]'
                        : 'bg-obsidian-900/60 border-obsidian-700 hover:border-obsidian-500'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 mb-2">
                      <HardDrive
                        className={`w-5 h-5 ${provider === 'sqlite' ? 'text-electric-500' : 'text-industrial-400'}`}
                      />
                      <span className="text-sm font-bold text-industrial-50 uppercase tracking-wide">
                        Local SQLite
                      </span>
                    </div>
                    <p className="text-xs text-industrial-400 leading-relaxed">
                      Stores data offline on this PC with automatic 30-minute local backups.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setProvider('neon')}
                    className={`p-4 rounded-lg border text-left transition-all ${
                      provider === 'neon'
                        ? 'bg-electric-500/10 border-electric-500 shadow-[0_0_15px_rgba(0,102,255,0.15)]'
                        : 'bg-obsidian-900/60 border-obsidian-700 hover:border-obsidian-500'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 mb-2">
                      <Cloud
                        className={`w-5 h-5 ${provider === 'neon' ? 'text-electric-500' : 'text-industrial-400'}`}
                      />
                      <span className="text-sm font-bold text-industrial-50 uppercase tracking-wide">
                        Neon PostgreSQL
                      </span>
                    </div>
                    <p className="text-xs text-industrial-400 leading-relaxed">
                      Connect to serverless cloud Postgres to share data across desktop & web.
                    </p>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-lg border border-electric-500/40 bg-electric-500/10 flex items-start gap-3">
                <Cloud className="w-5 h-5 text-electric-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-industrial-50 uppercase tracking-wider">
                    Cloud Database: Neon PostgreSQL (Default)
                  </p>
                  <p className="text-xs text-industrial-300 mt-1 leading-relaxed">
                    Hosted browser deployments use Neon PostgreSQL. Enter your Neon connection string once — it will be encrypted and shared securely across all browsers and staff devices for this gym.
                  </p>
                </div>
              </div>
            )}

            {provider === 'neon' && (
              <div className="border border-obsidian-700/60 rounded-lg p-4 sm:p-5 bg-obsidian-900/50 space-y-3">
                <NeonConnectionInput
                  value={connectionString}
                  onChange={setConnectionString}
                  disabled={saving}
                  autoFocus={!isElectron}
                />
                <p className="text-[11px] text-industrial-400 leading-relaxed">
                  Your connection string is encrypted (AES-256-GCM) before saving. If your Neon database already has an owner account, you will go straight to Sign In.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={saving || (provider === 'neon' && !connectionString.trim())}
              className="w-full px-6 py-3.5 bg-electric-500 text-white rounded text-sm font-bold uppercase tracking-widest hover:bg-electric-600 focus:ring-2 focus:ring-electric-500 focus:ring-offset-2 focus:ring-offset-obsidian-900 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(0,102,255,0.35)]"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {provider === 'neon'
                    ? 'Connecting & Initializing Neon Schema...'
                    : 'Initializing Local SQLite...'}
                </>
              ) : (
                'Save & Continue'
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
