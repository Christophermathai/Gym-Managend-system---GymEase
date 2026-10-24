'use client';

import { useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { toast } from 'sonner';
import { AlertTriangle, Zap, Copy, Check, RefreshCw, X } from 'lucide-react';

interface LowBalanceModalProps {
  gymId?: string;
  apiKey: string;
  onClose: () => void;
  onBalanceSynced: (newCredits: number) => void;
  initialCredits?: number;
  mode?: 'exhausted' | 'topup';
}

const BACKEND_URL = process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL || 'https://gymease-backend.vercel.app';

export function LowBalanceModal({
  apiKey,
  onClose,
  onBalanceSynced,
  initialCredits = 0,
  mode = 'exhausted',
}: LowBalanceModalProps) {
  const { token } = useAuth();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [loadingQR, setLoadingQR] = useState(true);
  const [qrError, setQrError] = useState(false);
  const [rechargeUrl, setRechargeUrl] = useState('');
  const [manualSyncing, setManualSyncing] = useState(false);
  const [copied, setCopied] = useState(false);

  const baselineCreditsRef = useRef(initialCredits);
  baselineCreditsRef.current = initialCredits;

  const generateQR = async () => {
    setLoadingQR(true);
    setQrError(false);
    setQrDataUrl(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/recharge/get-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      });

      const data = await res.json();
      if (!data.success || !data.token) {
        throw new Error(data.message || 'Failed to acquire recharge token');
      }

      const url = `${BACKEND_URL}/recharge?token=${data.token}`;
      setRechargeUrl(url);

      const QRCode = (await import('qrcode')).default;
      const dataUrl = await QRCode.toDataURL(url, {
        width: 220,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      console.error('QR generation error:', err);
      setQrError(true);
      toast.error('Could not generate recharge QR. Check your API key or connection.');
    } finally {
      setLoadingQR(false);
    }
  };

  useEffect(() => {
    generateQR();
  }, [apiKey]);

  // Hands-free auto-polling: checks balance every 4 seconds while modal is open
  useEffect(() => {
    let isMounted = true;
    const abortController = new AbortController();

    const checkBalance = async () => {
      if (!apiKey) return;
      try {
        const res = await fetch(`${BACKEND_URL}/api/messages/balance`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: abortController.signal,
        });
        if (!res.ok) return;

        const data = await res.json();
        if (!isMounted) return;

        if (data.success && typeof data.availableCredits === 'number') {
          const baseline = baselineCreditsRef.current;
          // Auto-sync triggers if credits increased above the initial baseline,
          // or if baseline was 0 and any positive balance is detected
          if (data.availableCredits > baseline || (baseline === 0 && data.availableCredits > 0)) {
            // Persist to local SQLite settings
            await fetch('/api/settings', {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ available_credits: data.availableCredits }),
              signal: abortController.signal,
            });

            if (!isMounted) return;

            toast.success(
              mode === 'topup'
                ? `Account topped up! ${data.availableCredits} credits now available.`
                : `${data.availableCredits} credits loaded! You can now send messages.`
            );
            onBalanceSynced(data.availableCredits);
            onClose();
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        // Suppress transient background polling errors
      }
    };

    const intervalId = setInterval(checkBalance, 4000);

    return () => {
      isMounted = false;
      abortController.abort();
      clearInterval(intervalId);
    };
  }, [apiKey, token, mode, onBalanceSynced, onClose]);

  const handleCopyLink = async () => {
    if (!rechargeUrl) return;
    try {
      await navigator.clipboard.writeText(rechargeUrl);
      setCopied(true);
      toast.success('Recharge link copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy link');
    }
  };

  const handleSyncBalance = async () => {
    setManualSyncing(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/messages/balance`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const data = await res.json();
      if (data.success && typeof data.availableCredits === 'number') {
        const baseline = baselineCreditsRef.current;
        if (data.availableCredits > baseline || (baseline === 0 && data.availableCredits > 0)) {
          await fetch('/api/settings', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ available_credits: data.availableCredits }),
          });

          toast.success(
            mode === 'topup'
              ? `Account topped up! ${data.availableCredits} credits now available.`
              : `${data.availableCredits} credits loaded! You can now send messages.`
          );
          onBalanceSynced(data.availableCredits);
          onClose();
        } else {
          toast.info(`Current balance is ${data.availableCredits} credits. Complete recharge if you just paid.`);
        }
      } else {
        toast.error(data.message || 'Balance check failed. Please try again.');
      }
    } catch {
      toast.error('Could not reach the message backend. Check your internet connection.');
    } finally {
      setManualSyncing(false);
    }
  };

  const isTopup = mode === 'topup';

  return (
    <div className="fixed inset-0 bg-obsidian-900/85 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-obsidian-800 border border-obsidian-600 rounded-md shadow-2xl p-6 sm:p-7 max-w-md w-full text-center relative animate-in fade-in zoom-in-95 duration-200">
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 text-industrial-400 hover:text-industrial-50 transition-colors p-1 rounded"
          title="Close"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Icon & Title */}
        <div
          className={`w-12 h-12 rounded flex items-center justify-center mx-auto mb-4 border ${
            isTopup
              ? 'bg-electric-500/10 border-electric-500/30 text-electric-400'
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          {isTopup ? <Zap className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
        </div>

        <h2 className="text-lg font-bold text-industrial-50 uppercase tracking-wider mb-1">
          {isTopup ? 'Top Up WhatsApp Credits' : 'No WhatsApp Credits'}
        </h2>
        <p className="text-industrial-400 text-xs mb-5 leading-relaxed">
          {isTopup
            ? 'Scan the QR code below on your phone to purchase automated WhatsApp message credits.'
            : 'Your automated WhatsApp credits are exhausted. Scan the QR code below on your phone to recharge instantly.'}
        </p>

        {/* QR Code Section */}
        <div className="flex flex-col items-center justify-center mb-4">
          {loadingQR ? (
            <div className="w-48 h-48 bg-obsidian-900 border border-obsidian-600 rounded flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-6 h-6 text-electric-500 animate-spin" />
              <span className="text-xs text-industrial-400 font-mono">Generating secure QR...</span>
            </div>
          ) : qrError ? (
            <div className="w-48 h-48 bg-obsidian-900 border border-red-500/30 rounded flex flex-col items-center justify-center p-4 text-center gap-3">
              <AlertTriangle className="w-8 h-8 text-red-400" />
              <span className="text-xs text-industrial-300">Unable to generate QR link</span>
              <button
                type="button"
                onClick={generateQR}
                className="px-3 py-1.5 bg-obsidian-700 hover:bg-obsidian-600 border border-obsidian-600 hover:border-electric-500 text-white rounded text-xs font-bold uppercase tracking-wider transition-colors flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry QR
              </button>
            </div>
          ) : qrDataUrl ? (
            <div className="p-3 bg-white rounded shadow-md border border-obsidian-600 inline-block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="Recharge QR Code" className="w-44 h-44" />
            </div>
          ) : null}

          {/* Auto-syncing pulse indicator */}
          <div className="flex items-center justify-center gap-2 text-[11px] text-industrial-400 mt-3 font-mono">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-electric-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-electric-500"></span>
            </span>
            Auto-sync active: polling balance every 4s
          </div>
        </div>

        {/* Recharge Link Display & Copy Button */}
        <div className="mt-3 p-2 bg-obsidian-900 border border-obsidian-700 rounded flex items-center justify-between gap-2 text-left">
          <div className="truncate text-[11px] font-mono text-industrial-300 select-all flex-1">
            {rechargeUrl || (loadingQR ? 'Generating link…' : 'Link unavailable')}
          </div>
          <button
            type="button"
            onClick={handleCopyLink}
            disabled={!rechargeUrl}
            className="shrink-0 px-2.5 py-1 bg-obsidian-800 border border-obsidian-600 hover:border-electric-500 text-industrial-200 hover:text-white rounded text-[11px] font-medium flex items-center gap-1 transition-colors disabled:opacity-40"
            title="Copy Link"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        {/* Actions */}
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider hover:text-industrial-50 hover:bg-obsidian-600 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSyncBalance}
            disabled={manualSyncing}
            className="px-4 py-2.5 bg-electric-500 text-white rounded text-xs font-bold uppercase tracking-wider hover:bg-electric-600 transition-colors disabled:opacity-50 flex items-center justify-center gap-2 shadow-[0_0_12px_rgba(0,102,255,0.25)]"
          >
            {manualSyncing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Syncing…
              </>
            ) : (
              'Check Now'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
