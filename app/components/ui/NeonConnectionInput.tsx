'use client';

import { useState } from 'react';
import { Eye, EyeOff, CheckCircle2, ShieldAlert, AlertTriangle, Loader2, PlugZap } from 'lucide-react';

interface NeonConnectionInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  onTestResult?: (ok: boolean) => void;
  label?: string;
}

interface TestState {
  status: 'idle' | 'testing' | 'success' | 'error';
  title?: string;
  message?: string;
  detail?: string;
  latencyMs?: number;
  warning?: string;
}

function normalizePastedUri(raw: string): { normalized: string; strippedPsql: boolean } {
  let trimmed = raw.trim();
  let strippedPsql = false;

  const psqlMatch = trimmed.match(/^psql\s+(['"]?)([\s\S]+?)\1$/i);
  if (psqlMatch && psqlMatch[2]) {
    trimmed = psqlMatch[2].trim();
    strippedPsql = true;
  } else if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
    strippedPsql = true;
  }

  return { normalized: trimmed, strippedPsql };
}

function validateUriFormat(raw: string): { valid: boolean; error?: string; warning?: string } {
  const { normalized } = normalizePastedUri(raw);
  if (!normalized) return { valid: false };

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return { valid: false, error: 'Connection string must start with postgresql:// or postgres://.' };
    }
    if (!parsed.hostname) {
      return { valid: false, error: 'Missing database hostname.' };
    }
    if (!parsed.username) {
      return { valid: false, error: 'Missing database username.' };
    }
    const dbName = parsed.pathname.replace(/^\/+/, '');
    if (!dbName) {
      return { valid: false, error: 'Missing database name at the end of the URI (e.g. /neondb).' };
    }
    const warning =
      parsed.hostname.endsWith('.neon.tech') && !parsed.searchParams.get('sslmode')
        ? 'Neon recommends keeping ?sslmode=require at the end of the connection string.'
        : undefined;
    return { valid: true, warning };
  } catch {
    return {
      valid: false,
      error: 'Expected format: postgresql://user:password@ep-example.neon.tech/neondb?sslmode=require',
    };
  }
}

export function NeonConnectionInput({
  value,
  onChange,
  disabled = false,
  autoFocus = false,
  onTestResult,
  label = 'Neon PostgreSQL Connection String',
}: NeonConnectionInputProps) {
  const [visible, setVisible] = useState(false);
  const [strippedNotice, setStrippedNotice] = useState(false);
  const [touched, setTouched] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });

  const formatCheck = validateUriFormat(value);

  const handleInputChange = (nextRaw: string) => {
    setTestState({ status: 'idle' });
    onTestResult?.(false);

    const { normalized, strippedPsql } = normalizePastedUri(nextRaw);
    if (strippedPsql) {
      setStrippedNotice(true);
      onChange(normalized);
      return;
    }

    setStrippedNotice(false);
    onChange(nextRaw);
  };

  const handleBlur = () => {
    setTouched(true);
    const { normalized, strippedPsql } = normalizePastedUri(value);
    if (normalized !== value) {
      if (strippedPsql) setStrippedNotice(true);
      onChange(normalized);
    }
  };

  const handleTestConnection = async () => {
    setTouched(true);
    const { normalized } = normalizePastedUri(value);
    if (normalized !== value) {
      onChange(normalized);
    }

    if (!formatCheck.valid) {
      setTestState({
        status: 'error',
        title: 'Invalid Connection String',
        message: formatCheck.error || 'Please enter a valid Neon PostgreSQL connection string.',
      });
      onTestResult?.(false);
      return;
    }

    setTestState({ status: 'testing' });
    try {
      const res = await fetch('/api/database/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionString: normalized }),
      });

      const data = await res.json();
      if (res.ok && data.ok) {
        setTestState({
          status: 'success',
          title: 'Connection Verified',
          message: `Connected to Neon PostgreSQL cleanly (${data.latencyMs}ms).`,
          latencyMs: data.latencyMs,
          warning: data.warning,
        });
        onTestResult?.(true);
      } else {
        setTestState({
          status: 'error',
          title: data?.error?.title || 'Connection Failed',
          message: data?.error?.message || data?.error || 'Could not connect to Neon PostgreSQL.',
          detail: data?.error?.detail,
        });
        onTestResult?.(false);
      }
    } catch {
      setTestState({
        status: 'error',
        title: 'Network Error',
        message: 'Could not reach the application server to run the connection test.',
      });
      onTestResult?.(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[10px] font-bold text-industrial-400 uppercase tracking-widest">
          {label} <span className="text-red-500">*</span>
        </label>
        <span className="text-[10px] font-mono text-industrial-500">Accepts URI or psql snippet</span>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <input
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => handleInputChange(e.target.value)}
            onBlur={handleBlur}
            disabled={disabled || testState.status === 'testing'}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={touched && value.trim().length > 0 && !formatCheck.valid}
            placeholder="postgresql://user:password@ep-example.neon.tech/neondb?sslmode=require"
            className={`w-full px-3.5 py-2.5 pr-10 bg-obsidian-900 border rounded text-xs sm:text-sm font-mono text-industrial-50 placeholder:text-obsidian-400 focus:outline-none transition-colors disabled:opacity-60 ${
              touched && value.trim().length > 0 && !formatCheck.valid
                ? 'border-red-500 focus:border-red-500'
                : testState.status === 'success'
                ? 'border-green-500/70 focus:border-green-500'
                : 'border-obsidian-600 focus:border-electric-500'
            }`}
          />
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            disabled={disabled}
            aria-label={visible ? 'Hide connection string' : 'Show connection string'}
            title={visible ? 'Hide connection string' : 'Show connection string'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-industrial-400 hover:text-industrial-50 transition-colors focus:outline-none"
          >
            {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <button
          type="button"
          onClick={handleTestConnection}
          disabled={disabled || testState.status === 'testing' || !value.trim()}
          className="px-4 py-2.5 bg-obsidian-800 border border-obsidian-600 text-industrial-200 rounded text-xs font-bold uppercase tracking-widest hover:border-electric-500 hover:text-electric-500 transition-colors disabled:opacity-40 flex items-center justify-center gap-2 shrink-0"
        >
          {testState.status === 'testing' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-electric-500" />
              Testing...
            </>
          ) : (
            <>
              <PlugZap className="w-3.5 h-3.5" />
              Test Connection
            </>
          )}
        </button>
      </div>

      {strippedNotice && (
        <p className="text-[11px] font-mono text-electric-400">
          Extracted PostgreSQL connection string from pasted psql command.
        </p>
      )}

      {touched && value.trim().length > 0 && !formatCheck.valid && formatCheck.error && (
        <p className="text-xs text-red-500">{formatCheck.error}</p>
      )}

      {formatCheck.valid && formatCheck.warning && testState.status === 'idle' && (
        <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <p className="text-xs text-industrial-200">{formatCheck.warning}</p>
        </div>
      )}

      {testState.status === 'testing' && (
        <p className="text-[11px] font-mono text-industrial-400">
          Connecting to Neon (may take a few seconds if your database compute is waking up)...
        </p>
      )}

      {testState.status === 'success' && (
        <div className="p-3 bg-green-500/10 border border-green-500/30 rounded-lg flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-green-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-green-500 uppercase tracking-wider">{testState.title}</p>
            <p className="text-xs text-industrial-200 mt-0.5">{testState.message}</p>
            {testState.warning && (
              <p className="text-[11px] text-amber-400 mt-1">{testState.warning}</p>
            )}
          </div>
        </div>
      )}

      {testState.status === 'error' && (
        <div role="alert" className="p-3 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-bold text-red-500 uppercase tracking-wider">{testState.title}</p>
            <p className="text-xs text-industrial-200 leading-relaxed">{testState.message}</p>
            {testState.detail && testState.detail !== testState.message && (
              <p className="text-[11px] font-mono text-red-400/90 break-words">{testState.detail}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
