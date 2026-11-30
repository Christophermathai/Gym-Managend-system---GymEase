'use client';

import { useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { useTheme } from './ThemeContext';
import { Sun, Moon, AlertTriangle, CheckCircle2, ShieldAlert, Database, HardDrive, Cloud, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import LottieLoader from './LottieLoader';
import { LowBalanceModal } from './LowBalanceModal';
import { NeonConnectionInput } from './ui/NeonConnectionInput';
import { ConfirmDialog } from './ConfirmDialog';
import {
  parseBackendResponse,
  parseBackendNetworkError,
} from '@/app/lib/messageBackend';
import { invalidateSettingsCache } from '@/app/lib/clientCache';

declare global {
  interface Window {
    electronAPI?: {
      isElectron?: boolean;
      checkForUpdates: () => void;
      onUpdateStatus: (callback: (data: any) => void) => void;
      removeUpdateStatusListener: () => void;
      notifyDatabaseModeChanged?: (provider: 'sqlite' | 'neon') => void;
    };
  }
}

interface DatabaseConfigInfo {
  runtime: 'electron' | 'web';
  isConfigured: boolean;
  provider: 'sqlite' | 'neon' | null;
  source: 'env' | 'cloudflare-kv' | 'local-file' | 'electron-file' | 'none';
  isLockedByEnv: boolean;
  maskedConnectionString: string | null;
}

const DEFAULT_WHATSAPP_TEMPLATE = `Hello {member_name},

This is a friendly reminder from *{gym_name}* regarding your membership fees.

*Payment Details:*
- Last Payment: {last_payment_date}
- Membership Expires: {subscription_end_date}
- Status: Payment Pending

Your payment is currently overdue. Please make the payment at your earliest convenience to continue enjoying our services without interruption.

Please visit the gym or contact us to complete your payment.

Thank you for your cooperation!

Best regards,
{gym_name} Team`;

interface GymSettingsData {
  gym_name: string;
  gym_email: string;
  gym_phone: string;
  gym_address: string;
  whatsapp_message_template: string;
  whatsapp_mode: 'manual' | 'automated';
  api_key: string;
  available_credits: number;
  show_transaction_id?: number;
}

export function GymSettings() {
  const { token, signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [refreshingBalance, setRefreshingBalance] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showRechargeModal, setShowRechargeModal] = useState(false);
  const [dbConfig, setDbConfig] = useState<DatabaseConfigInfo | null>(null);
  const [targetProvider, setTargetProvider] = useState<'sqlite' | 'neon'>('neon');
  const [newNeonUri, setNewNeonUri] = useState('');
  const [showDbConfirm, setShowDbConfirm] = useState(false);
  const [switchingDb, setSwitchingDb] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState<{
    state: 'idle' | 'checking' | 'valid' | 'invalid' | 'error';
    title?: string;
    message?: string;
    detail?: string;
  }>({ state: 'idle' });
  const [settings, setSettings] = useState<GymSettingsData>({
    gym_name: '',
    gym_email: '',
    gym_phone: '',
    gym_address: '',
    whatsapp_message_template: DEFAULT_WHATSAPP_TEMPLATE,
    whatsapp_mode: 'manual',
    api_key: '',
    available_credits: 0,
    show_transaction_id: 1,
  });
  const [fontSize, setFontSize] = useState<number>(14);

  useEffect(() => {
    const saved = localStorage.getItem('gym_ease_font_size');
    if (saved) {
      setFontSize(parseInt(saved));
    }
  }, []);

  const handleFontSizeChange = (size: number) => {
    setFontSize(size);
    localStorage.setItem('gym_ease_font_size', String(size));
    document.documentElement.style.setProperty('--base-font-size', `${size}px`);
  };

  useEffect(() => {
    if (token) {
      fetchSettings();
      fetchDbConfig();
    }
    if (window.electronAPI?.onUpdateStatus) {
      window.electronAPI.onUpdateStatus((data: any) => {
        setIsCheckingUpdate(false);
        if (data.status === 'no-update') toast.success('You are on the latest version!');
        else if (data.status === 'error') toast.error('Failed to check for updates: ' + data.message);
      });
    }
    return () => { window.electronAPI?.removeUpdateStatusListener?.(); };
  }, [token]);

  const fetchDbConfig = async () => {
    try {
      const res = await fetch('/api/database/config');
      if (res.ok) {
        const data: DatabaseConfigInfo = await res.json();
        setDbConfig(data);
        if (data.provider) {
          setTargetProvider(data.provider);
        } else {
          setTargetProvider(data.runtime === 'electron' ? 'sqlite' : 'neon');
        }
      }
    } catch {
      // ignore non-critical load error
    }
  };

  const handleApplyDatabaseChange = async () => {
    if (!dbConfig) return;
    if (targetProvider === 'neon' && !newNeonUri.trim()) {
      toast.error('Please enter a Neon PostgreSQL connection string first.');
      return;
    }

    setSwitchingDb(true);
    try {
      const res = await fetch('/api/database/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: targetProvider,
          connectionString: targetProvider === 'neon' ? newNeonUri : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.title || 'Database Switch Failed', {
          description: data.error || 'Could not apply database change.',
          duration: 8000,
        });
        return;
      }

      if (window.electronAPI?.notifyDatabaseModeChanged) {
        window.electronAPI.notifyDatabaseModeChanged(targetProvider);
      }

      toast.success('Database updated! Reloading session...');
      await signOut();
      window.location.reload();
    } catch {
      toast.error('Failed to update database configuration.');
    } finally {
      setSwitchingDb(false);
      setShowDbConfirm(false);
    }
  };

  const fetchSettings = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/settings', {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        setSettings(prev => ({
          ...prev,
          ...data,
          whatsapp_message_template: data.whatsapp_message_template || DEFAULT_WHATSAPP_TEMPLATE,
          whatsapp_mode: data.whatsapp_mode || 'manual',
          api_key: data.api_key || '',
          available_credits: data.available_credits ?? 0,
        }));
      }
    } catch {
      toast.error('Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  const verifyAndSyncApiKey = async (
    rawKey: string,
    settingsSnapshot: GymSettingsData,
    options?: { fromSave?: boolean }
  ) => {
    const trimmedKey = rawKey.trim();
    if (!trimmedKey) {
      toast.error('Please enter an API key first.');
      return;
    }

    setRefreshingBalance(true);
    setApiKeyStatus({ state: 'checking' });

    try {
      const res = await fetch('/api/messages/balance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ apiKey: trimmedKey }),
      });
      const result = await parseBackendResponse<{ success?: boolean; availableCredits?: number }>(res, {
        inSettings: true,
      });

      if (result.ok && result.data && typeof result.data.availableCredits === 'number') {
        const newCredits = result.data.availableCredits;
        setSettings(prev => ({ ...prev, api_key: trimmedKey, available_credits: newCredits }));
        await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ ...settingsSnapshot, api_key: trimmedKey, available_credits: newCredits }),
        });
        invalidateSettingsCache();
        setApiKeyStatus({
          state: 'valid',
          title: 'API Key Verified',
          message: `Connected to the messaging backend (${newCredits.toLocaleString()} credits available).`,
        });
        toast.success(
          options?.fromSave
            ? `Settings saved & API key verified (${newCredits.toLocaleString()} credits)`
            : `API key verified — balance synced: ${newCredits.toLocaleString()} credits`
        );
      } else {
        const err = result.error || {
          kind: 'UNKNOWN' as const,
          title: 'Balance Sync Failed',
          message: 'Could not verify your API key with the messaging backend.',
        };
        const isInvalid = err.kind === 'INVALID_API_KEY';
        setApiKeyStatus({
          state: isInvalid ? 'invalid' : 'error',
          title: err.title,
          message: err.message,
          detail: err.detail,
        });
        toast.error(
          options?.fromSave
            ? isInvalid
              ? 'Settings saved, but your API key is invalid'
              : 'Settings saved, but API key verification failed'
            : err.title,
          {
            description: err.message,
            duration: 8000,
          }
        );
      }
    } catch (error) {
      const netErr = parseBackendNetworkError(error);
      setApiKeyStatus({
        state: 'error',
        title: netErr.title,
        message: netErr.message,
        detail: netErr.detail,
      });
      toast.error(
        options?.fromSave ? 'Settings saved locally, but could not verify API key' : netErr.title,
        {
          description: netErr.message,
          duration: 7000,
        }
      );
    } finally {
      setRefreshingBalance(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedSettings: GymSettingsData = {
      ...settings,
      api_key: (settings.api_key || '').trim(),
    };
    setSettings(normalizedSettings);

    try {
      setSaving(true);
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(normalizedSettings),
      });
      if (response.ok) {
        invalidateSettingsCache();
        if (normalizedSettings.api_key) {
          await verifyAndSyncApiKey(normalizedSettings.api_key, normalizedSettings, { fromSave: true });
        } else if (normalizedSettings.whatsapp_mode === 'automated') {
          setApiKeyStatus({
            state: 'invalid',
            title: 'API Key Required',
            message: 'Automated WhatsApp mode requires a valid GymEase API key before reminders can be sent automatically.',
          });
          toast.warning('Settings saved — API key missing', {
            description: 'Enter a valid GymEase API key to use Automated WhatsApp mode.',
            duration: 7000,
          });
        } else {
          setApiKeyStatus({ state: 'idle' });
          toast.success('Settings updated successfully');
        }
      } else {
        toast.error('Failed to update settings');
      }
    } catch {
      toast.error('Error updating settings');
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    if (name === 'api_key') {
      setApiKeyStatus({ state: 'idle' });
    }
    setSettings({ ...settings, [name]: value });
  };

  const handleCheckUpdate = () => {
    if (window.electronAPI) {
      setIsCheckingUpdate(true);
      window.electronAPI.checkForUpdates();
      toast.info('Checking for updates...');
    } else {
      toast.error('Updates can only be checked in the desktop app.');
    }
  };

  const handleRefreshBalance = async () => {
    await verifyAndSyncApiKey(settings.api_key, settings);
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[260px] sm:min-h-[340px]">
        <AnimatePresence>
          <LottieLoader size={96} key="settings-loader" />
        </AnimatePresence>
      </div>
    );
  }

  const creditColor = settings.available_credits > 100
    ? 'text-green-400'
    : settings.available_credits > 0
    ? 'text-yellow-400'
    : 'text-red-400';

  const isElectronApp =
    dbConfig?.runtime === 'electron' ||
    (typeof window !== 'undefined' && Boolean(window.electronAPI?.checkForUpdates));

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="bg-obsidian-800 border border-obsidian-600 rounded shadow-lg p-4 sm:p-6 lg:p-8"
    >
      <div className="mb-6 sm:mb-8 border-b border-obsidian-700 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-industrial-50 uppercase tracking-wide flex items-center gap-2.5 sm:gap-3">
            <svg className="w-5 h-5 sm:w-6 sm:h-6 text-electric-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"></path>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
            </svg>
            <span className="truncate">Gym Configuration</span>
          </h2>
          <p className="text-industrial-400 mt-1.5 sm:mt-2 text-xs sm:text-sm">Manage global settings for your fitness facility.</p>
        </div>
        <button
          type="submit"
          form="gym-settings-form"
          disabled={saving}
          className="w-full sm:w-auto justify-center shrink-0 px-6 sm:px-8 py-2.5 sm:py-3 bg-electric-500 text-white rounded font-medium disabled:opacity-50 flex items-center gap-2 hover:bg-electric-600 transition-colors uppercase tracking-widest text-xs sm:text-sm shadow-[0_0_15px_rgba(0,102,255,0.2)]"
        >
          {saving ? (
            <>
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
              </svg>
              Saving...
            </>
          ) : (
            <>
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
              Save Settings
            </>
          )}
        </button>
      </div>

      <form id="gym-settings-form" onSubmit={handleSave} className="space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 items-start">

          {/* Left Column — General Settings */}
          <div className="flex flex-col gap-6 lg:gap-8 h-full min-w-0">
            <div className="space-y-5 sm:space-y-6 bg-obsidian-900 p-4 sm:p-6 border border-obsidian-700/50 rounded-lg h-full">
              <h3 className="text-[10px] font-bold text-electric-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                <span className="w-1 h-3 bg-electric-500 rounded-sm inline-block"></span>
                General System Settings
              </h3>
              <div className="space-y-2">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Gym Name</label>
                <input type="text" name="gym_name" value={settings.gym_name} onChange={handleChange} required
                  className="w-full bg-obsidian-800 border text-industrial-50 border-obsidian-600 rounded p-3 text-sm focus:outline-none focus:border-electric-500 transition-colors"
                  placeholder="Enter Gym Name" />
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Gym Email</label>
                  <input type="email" name="gym_email" value={settings.gym_email || ''} onChange={handleChange}
                    className="w-full bg-obsidian-800 border text-industrial-50 border-obsidian-600 rounded p-3 text-sm focus:outline-none focus:border-electric-500 transition-colors"
                    placeholder="contact@gym.com" />
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Gym Phone</label>
                  <input type="text" name="gym_phone" value={settings.gym_phone || ''} onChange={handleChange}
                    className="w-full bg-obsidian-800 border text-industrial-50 border-obsidian-600 rounded p-3 text-sm focus:outline-none focus:border-electric-500 transition-colors"
                    placeholder="+91 98765 43210" />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Gym Address</label>
                <textarea name="gym_address" value={settings.gym_address || ''} onChange={handleChange} rows={3}
                  className="w-full bg-obsidian-800 border text-industrial-50 border-obsidian-600 rounded p-3 text-sm focus:outline-none focus:border-electric-500 transition-colors"
                  placeholder="123 Fitness Street..." />
              </div>

              <div className="pt-4 border-t border-obsidian-700/50 mt-4 space-y-3">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Payment Modal Preferences</label>
                <label className="flex items-start gap-3 cursor-pointer p-3 bg-obsidian-800 border border-obsidian-600 rounded-lg hover:border-obsidian-500 transition-all">
                  <input
                    type="checkbox"
                    name="show_transaction_id"
                    checked={settings.show_transaction_id !== 0}
                    onChange={(e) => setSettings(prev => ({ ...prev, show_transaction_id: e.target.checked ? 1 : 0 }))}
                    className="h-4 w-4 mt-0.5 text-electric-500 rounded border-obsidian-600 bg-obsidian-900 focus:ring-electric-500"
                  />
                  <div>
                    <span className="text-xs font-bold text-industrial-50 block uppercase tracking-wider">Show Transaction ID field in Record Payment modal</span>
                    <span className="text-[10px] text-industrial-400 block font-mono mt-0.5">When enabled, staff can enter a Transaction ID during fee payment. Disable to simplify the modal.</span>
                  </div>
                </label>
              </div>

              {isElectronApp && (
                <div className="pt-4 border-t border-obsidian-700/50 mt-6">
                  <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest mb-2">Application Updates</label>
                  <button type="button" onClick={handleCheckUpdate} disabled={isCheckingUpdate}
                    className="w-full px-4 py-3 bg-obsidian-800 border border-obsidian-600 text-electric-400 rounded text-xs font-bold uppercase tracking-widest hover:border-electric-500 hover:text-electric-300 transition-colors flex items-center justify-center gap-2 disabled:opacity-50">
                    {isCheckingUpdate ? (
                      <>
                        <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" /></svg>
                        Checking...
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                        Check for Updates
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Display & Accessibility */}
              <div className="pt-4 border-t border-obsidian-700/50 mt-6 space-y-4">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Display & Accessibility</label>
                <div className="p-4 bg-obsidian-800 border border-obsidian-600 rounded-lg space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-industrial-50 block uppercase tracking-wider">Appearance Theme</span>
                    <span className="text-xs font-mono font-bold text-electric-400 bg-electric-500/10 px-2 py-0.5 rounded border border-electric-500/20 uppercase">
                      {theme}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setTheme('dark')}
                      className={`py-2.5 px-3 rounded text-xs font-bold uppercase tracking-widest transition-all border flex items-center justify-center gap-2 ${
                        theme === 'dark'
                          ? 'bg-electric-500/15 border-electric-500 text-electric-500'
                          : 'bg-obsidian-900 border-obsidian-600 text-industrial-400 hover:border-obsidian-500 hover:text-industrial-50'
                      }`}
                    >
                      <Moon className="w-4 h-4" />
                      Dark
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('light')}
                      className={`py-2.5 px-3 rounded text-xs font-bold uppercase tracking-widest transition-all border flex items-center justify-center gap-2 ${
                        theme === 'light'
                          ? 'bg-electric-500/15 border-electric-500 text-electric-500'
                          : 'bg-obsidian-900 border-obsidian-600 text-industrial-400 hover:border-obsidian-500 hover:text-industrial-50'
                      }`}
                    >
                      <Sun className="w-4 h-4" />
                      Light
                    </button>
                  </div>
                  <p className="text-[10px] text-industrial-500 leading-normal uppercase">
                    Switch between Dark and Light interface modes. Saved automatically on this device.
                  </p>
                </div>

                <div className="p-4 bg-obsidian-800 border border-obsidian-600 rounded-lg space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-industrial-50 block uppercase tracking-wider">Base Font Size</span>
                    <span className="text-xs font-mono font-bold text-electric-400 bg-electric-500/10 px-2 py-0.5 rounded border border-electric-500/20">{fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min="12"
                    max="16"
                    step="1"
                    value={fontSize}
                    onChange={(e) => handleFontSizeChange(parseInt(e.target.value))}
                    className="w-full h-1.5 bg-obsidian-900 rounded-lg appearance-none cursor-pointer accent-electric-500"
                  />
                  <p className="text-[10px] text-industrial-500 leading-normal uppercase">
                    Adjust text size to improve readability on smaller viewports. (Standard is 14px, adjustable between 12px and 16px).
                  </p>
                </div>
              </div>

              {/* Database Configuration */}
              {dbConfig && (
                <div className="pt-4 border-t border-obsidian-700/50 mt-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-industrial-400 uppercase tracking-widest flex items-center gap-2">
                      <Database className="w-3.5 h-3.5 text-electric-500" />
                      Database Configuration
                    </label>
                    <span className="px-2 py-0.5 rounded bg-electric-500/10 border border-electric-500/30 text-electric-500 text-[10px] font-bold uppercase tracking-wider font-mono">
                      {dbConfig.provider === 'sqlite' ? 'Local SQLite' : 'Neon PostgreSQL'}
                    </span>
                  </div>

                  <div className="p-4 bg-obsidian-800 border border-obsidian-600 rounded-lg space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-industrial-400 uppercase tracking-wider font-bold text-[10px]">
                        Storage Source
                      </span>
                      <span className="font-mono text-industrial-200">
                        {dbConfig.source === 'env'
                          ? 'Environment Secret (DATABASE_URL)'
                          : dbConfig.source === 'cloudflare-kv'
                          ? 'Cloudflare KV (Encrypted)'
                          : dbConfig.source === 'electron-file'
                          ? 'Desktop AppData Config'
                          : 'Local Encrypted Config'}
                      </span>
                    </div>

                    {dbConfig.provider === 'neon' && dbConfig.maskedConnectionString && (
                      <div className="p-2.5 bg-obsidian-900 border border-obsidian-700 rounded text-[11px] font-mono text-industrial-300 break-all">
                        {dbConfig.maskedConnectionString}
                      </div>
                    )}

                    {dbConfig.isLockedByEnv ? (
                      <div className="p-3 bg-electric-500/10 border border-electric-500/30 rounded-lg flex items-start gap-2.5">
                        <Lock className="w-4 h-4 text-electric-500 shrink-0 mt-0.5" />
                        <p className="text-xs text-industrial-200 leading-relaxed">
                          <strong>Managed via Environment Variable:</strong> This deployment reads its Neon connection from <code className="font-mono">DATABASE_URL</code> and cannot be overwritten from the UI.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4 pt-2 border-t border-obsidian-700/60">
                        {dbConfig.runtime === 'electron' && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setTargetProvider('sqlite')}
                              className={`py-2.5 px-3 rounded text-xs font-bold uppercase tracking-widest transition-all border flex items-center justify-center gap-2 ${
                                targetProvider === 'sqlite'
                                  ? 'bg-electric-500/15 border-electric-500 text-electric-500'
                                  : 'bg-obsidian-900 border-obsidian-600 text-industrial-400 hover:border-obsidian-500 hover:text-industrial-50'
                              }`}
                            >
                              <HardDrive className="w-4 h-4" />
                              SQLite
                            </button>
                            <button
                              type="button"
                              onClick={() => setTargetProvider('neon')}
                              className={`py-2.5 px-3 rounded text-xs font-bold uppercase tracking-widest transition-all border flex items-center justify-center gap-2 ${
                                targetProvider === 'neon'
                                  ? 'bg-electric-500/15 border-electric-500 text-electric-500'
                                  : 'bg-obsidian-900 border-obsidian-600 text-industrial-400 hover:border-obsidian-500 hover:text-industrial-50'
                              }`}
                            >
                              <Cloud className="w-4 h-4" />
                              Neon
                            </button>
                          </div>
                        )}

                        {targetProvider === 'neon' && (
                          <NeonConnectionInput
                            label="New Neon Connection String"
                            value={newNeonUri}
                            onChange={setNewNeonUri}
                            disabled={switchingDb}
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (targetProvider === 'neon' && !newNeonUri.trim()) {
                              toast.error('Enter a new Neon connection string to update.');
                              return;
                            }
                            if (targetProvider === 'sqlite' && dbConfig.provider === 'sqlite') {
                              toast.info('Already using Local SQLite.');
                              return;
                            }
                            setShowDbConfirm(true);
                          }}
                          disabled={
                            switchingDb ||
                            (targetProvider === 'sqlite' && dbConfig.provider === 'sqlite') ||
                            (targetProvider === 'neon' && !newNeonUri.trim())
                          }
                          className="w-full px-4 py-2.5 bg-obsidian-700 border border-obsidian-600 text-industrial-100 rounded text-xs font-bold uppercase tracking-widest hover:border-electric-500 hover:text-electric-500 transition-colors disabled:opacity-40"
                        >
                          {switchingDb ? 'Applying Database Change...' : 'Apply Database Change'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column — WhatsApp Settings */}
          <div className="flex flex-col gap-6 min-w-0">

            {/* WhatsApp Automation Section */}
            <div className="space-y-5 bg-obsidian-900 p-4 sm:p-6 border border-obsidian-700/50 rounded-lg">
              <h3 className="text-[10px] font-bold text-green-500 uppercase tracking-widest flex items-center gap-2">
                <span className="w-1 h-3 bg-green-500 rounded-sm inline-block"></span>
                WhatsApp Automation
              </h3>

              {/* Mode Toggle */}
              <div className="space-y-3">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Sending Mode</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(['manual', 'automated'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSettings(prev => ({ ...prev, whatsapp_mode: mode }))}
                      className={`py-3 px-4 rounded text-xs font-bold uppercase tracking-widest transition-all border ${
                        settings.whatsapp_mode === mode
                          ? mode === 'manual'
                            ? 'bg-blue-500/10 border-blue-500/50 text-blue-400'
                            : 'bg-green-500/10 border-green-500/50 text-green-400'
                          : 'bg-obsidian-800 border-obsidian-600 text-industrial-400 hover:border-obsidian-500'
                      }`}
                    >
                      {mode === 'manual' ? '📲 Manual (wa.me)' : '🤖 Automated (API)'}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-industrial-500">
                  {settings.whatsapp_mode === 'manual'
                    ? 'Opens WhatsApp Web/App with the message pre-filled. Free, no credits required.'
                    : 'Sends WhatsApp messages automatically via the GymEase API. Requires credits.'}
                </p>
              </div>

              {/* API Key */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">GymEase API Key</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showApiKey ? 'text' : 'password'}
                      name="api_key"
                      value={settings.api_key || ''}
                      onChange={handleChange}
                      aria-invalid={apiKeyStatus.state === 'invalid'}
                      className={`w-full bg-obsidian-800 border text-industrial-50 rounded p-3 pr-10 text-sm font-mono focus:outline-none transition-colors ${
                        apiKeyStatus.state === 'invalid'
                          ? 'border-red-500 focus:border-red-500'
                          : apiKeyStatus.state === 'valid'
                          ? 'border-green-500/70 focus:border-green-500'
                          : 'border-obsidian-600 focus:border-green-500'
                      }`}
                      placeholder="ge_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey(p => !p)}
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-industrial-500 hover:text-industrial-300 transition-colors"
                    >
                      {showApiKey ? '🙈' : '👁️'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshBalance}
                    disabled={refreshingBalance || !settings.api_key.trim()}
                    className="px-4 py-2.5 sm:py-0 bg-obsidian-800 border border-obsidian-600 text-industrial-200 rounded text-xs font-bold uppercase tracking-widest hover:border-electric-500 hover:text-electric-500 transition-colors disabled:opacity-40 shrink-0"
                  >
                    {refreshingBalance ? 'Verifying…' : 'Verify Key'}
                  </button>
                </div>

                {apiKeyStatus.state === 'invalid' && (
                  <div role="alert" className="p-3 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-bold text-red-500 uppercase tracking-wider">
                        {apiKeyStatus.title || 'Invalid API Key'}
                      </p>
                      <p className="text-xs text-industrial-200 leading-relaxed">
                        {apiKeyStatus.message}
                      </p>
                      {apiKeyStatus.detail && apiKeyStatus.detail !== apiKeyStatus.message && (
                        <p className="text-[11px] font-mono text-red-400/90 break-words">
                          Server response: {apiKeyStatus.detail}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {apiKeyStatus.state === 'error' && (
                  <div role="alert" className="p-3 bg-amber-500/10 border border-amber-500/40 rounded-lg flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-bold text-amber-500 uppercase tracking-wider">
                        {apiKeyStatus.title || 'Verification Issue'}
                      </p>
                      <p className="text-xs text-industrial-200 leading-relaxed">
                        {apiKeyStatus.message}
                      </p>
                    </div>
                  </div>
                )}

                {apiKeyStatus.state === 'valid' && (
                  <div className="p-2.5 bg-green-500/10 border border-green-500/30 rounded-lg flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-green-500 shrink-0" />
                    <p className="text-xs text-green-500 font-medium">{apiKeyStatus.message}</p>
                  </div>
                )}

                {apiKeyStatus.state === 'idle' && settings.whatsapp_mode === 'automated' && !settings.api_key.trim() && (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <p className="text-xs text-industrial-200 leading-relaxed">
                      Automated mode requires a valid GymEase API key. Enter your key above and click <strong>Verify Key</strong> or <strong>Save Settings</strong>.
                    </p>
                  </div>
                )}

                <p className="text-[10px] text-industrial-500">
                  Paste the API key provided by your GymEase platform administrator.
                </p>
              </div>

              {/* Balance Display */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Available Credits</label>
                <div className="flex flex-wrap items-center gap-3 bg-obsidian-800 border border-obsidian-600 rounded p-3">
                  <div className="flex items-baseline gap-2">
                    <span className={`text-2xl font-bold font-mono ${creditColor}`}>
                      {settings.available_credits.toLocaleString()}
                    </span>
                    <span className="text-industrial-500 text-sm">credits</span>
                  </div>
                  <div className="w-full sm:w-auto sm:ml-auto flex flex-wrap items-center gap-2">
                    {settings.available_credits === 0 && (
                      <span className="px-2 py-0.5 bg-red-500/10 border border-red-500/30 text-red-400 text-[10px] font-bold uppercase tracking-wider rounded">
                        Low Balance
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowRechargeModal(true)}
                      disabled={!settings.api_key}
                      className="px-3 py-1.5 bg-electric-500 text-white rounded text-xs font-bold uppercase tracking-widest hover:bg-electric-600 transition-colors disabled:opacity-40 flex items-center gap-1.5 shadow-[0_0_10px_rgba(0,102,255,0.2)]"
                      title={settings.api_key ? 'Top up credits' : 'Enter API key first'}
                    >
                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                      </svg>
                      Top Up
                    </button>
                    <button
                      type="button"
                      onClick={handleRefreshBalance}
                      disabled={refreshingBalance || !settings.api_key}
                      className="px-3 py-1.5 bg-obsidian-700 border border-obsidian-600 text-industrial-300 rounded text-xs font-bold uppercase tracking-widest hover:border-green-500 hover:text-green-400 transition-colors disabled:opacity-40 flex items-center gap-1.5"
                    >
                      {refreshingBalance ? (
                        <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" /></svg>
                      ) : (
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                      )}
                      Sync
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* WhatsApp Message Template */}
            <div className="space-y-5 bg-obsidian-900 p-4 sm:p-6 border border-obsidian-700/50 rounded-lg">
              <h3 className="text-[10px] font-bold text-green-500 uppercase tracking-widest flex items-center gap-2">
                <span className="w-1 h-3 bg-green-500 rounded-sm inline-block"></span>
                WhatsApp Message Template
              </h3>

              {/* Variables */}
              <div className="bg-obsidian-800 border border-obsidian-600 rounded p-4">
                <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-3">Available Variables</p>
                <div className="flex flex-wrap gap-2">
                  {['{member_name}', '{gym_name}', '{last_payment_date}', '{subscription_end_date}'].map(v => (
                    <span key={v}
                      className="px-2 py-1 bg-green-500/10 border border-green-500/30 text-green-400 text-[11px] font-mono rounded cursor-pointer hover:bg-green-500/20 transition-colors"
                      onClick={() => {
                        const el = document.getElementById('whatsapp-template-area') as HTMLTextAreaElement | null;
                        if (!el) return;
                        const start = el.selectionStart;
                        const end = el.selectionEnd;
                        const current = settings.whatsapp_message_template;
                        setSettings(prev => ({
                          ...prev,
                          whatsapp_message_template: current.slice(0, start) + v + current.slice(end)
                        }));
                        setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = start + v.length; }, 0);
                      }}
                    >{v}</span>
                  ))}
                </div>
              </div>

              {/* Template Editor */}
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="block text-xs font-bold text-industrial-400 uppercase tracking-widest">Message Content</label>
                  <span className="text-[10px] text-industrial-500 font-mono">
                    {settings.whatsapp_message_template?.length || 0} characters
                  </span>
                </div>
                <textarea
                  id="whatsapp-template-area"
                  name="whatsapp_message_template"
                  value={settings.whatsapp_message_template}
                  onChange={handleChange}
                  rows={10}
                  className="w-full bg-obsidian-800 border text-industrial-50 border-obsidian-600 rounded p-3 text-sm font-mono focus:outline-none focus:border-green-500 transition-colors"
                  placeholder="Enter message template..."
                />
              </div>

              {/* Preview Button */}
              <div className="flex flex-wrap gap-2.5 sm:gap-3">
                <button type="button" onClick={() => setShowPreview(p => !p)}
                  className="px-4 py-2 bg-obsidian-800 border border-obsidian-600 text-industrial-300 rounded text-xs font-bold uppercase tracking-widest hover:border-green-500 hover:text-green-400 transition-colors">
                  {showPreview ? 'Hide Preview' : 'Show Preview'}
                </button>
                <button type="button" onClick={() => setSettings(prev => ({ ...prev, whatsapp_message_template: DEFAULT_WHATSAPP_TEMPLATE }))}
                  className="px-4 py-2 bg-obsidian-700 border border-obsidian-600 text-industrial-300 rounded text-xs font-bold uppercase tracking-widest hover:border-yellow-500 hover:text-yellow-400 transition-colors">
                  Reset to Default
                </button>
              </div>

              {showPreview && (
                <div className="bg-[#0a1a10] border border-green-500/20 rounded-lg p-4">
                  <p className="text-[10px] font-bold text-green-500 uppercase tracking-widest mb-3">WhatsApp Preview (sample data)</p>
                  <div className="bg-[#128C7E]/10 border border-[#128C7E]/20 rounded-lg p-4">
                    <pre className="text-sm text-green-100 whitespace-pre-wrap font-sans leading-relaxed">
                      {(settings.whatsapp_message_template || DEFAULT_WHATSAPP_TEMPLATE)
                        .replace(/\{member_name\}/g, 'Rahul Sharma')
                        .replace(/\{gym_name\}/g, settings.gym_name || 'Gym Ease')
                        .replace(/\{last_payment_date\}/g, '01/04/2025')
                        .replace(/\{subscription_end_date\}/g, '30/04/2025')}
                    </pre>
                  </div>
                </div>
              )}
            </div>

          </div>
        </div>
      </form>

      {showRechargeModal && settings.api_key.trim() && (
        <LowBalanceModal
          apiKey={settings.api_key.trim()}
          initialCredits={settings.available_credits}
          mode="topup"
          onClose={() => setShowRechargeModal(false)}
          onBalanceSynced={(newCredits) => {
            setSettings(prev => ({ ...prev, available_credits: newCredits }));
          }}
          onInvalidApiKey={(err) => {
            setApiKeyStatus({
              state: 'invalid',
              title: err.title,
              message: err.message,
              detail: err.detail,
            });
          }}
        />
      )}

      <ConfirmDialog
        isOpen={showDbConfirm}
        title="Switch Active Database?"
        message={
          `You are about to connect to ${targetProvider === 'sqlite' ? 'Local SQLite' : 'the new Neon PostgreSQL database'}. Existing gym data is NOT automatically migrated between databases. You will be signed out and reloaded against the target database.` +
          (dbConfig?.source === 'cloudflare-kv'
            ? ' Note: On Cloudflare KV, edge PoP cache propagation after an update can take up to 60 seconds.'
            : '')
        }
        confirmLabel="SWITCH DATABASE"
        loadingLabel="SWITCHING..."
        loading={switchingDb}
        variant="warning"
        onConfirm={handleApplyDatabaseChange}
        onCancel={() => { if (!switchingDb) setShowDbConfirm(false); }}
      />
    </motion.div>
  );
}
