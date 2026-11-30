'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Send, X } from 'lucide-react';

export interface BulkReminderEligibleItem {
  memberId: string;
  name: string;
  phone: string;
  formattedDate: string;
  templateType: 'expiring' | 'overdue' | 'winback';
  label: string;
}

export interface BulkReminderPreview {
  availableCredits: number;
  totalEligible: number;
  byTemplate: { expiring: number; overdue: number; winback: number };
  eligible: BulkReminderEligibleItem[];
}

interface BulkReminderModalProps {
  isOpen: boolean;
  loading: boolean;
  sending: boolean;
  preview: BulkReminderPreview | null;
  error?: string | null;
  selectedIds: Set<string>;
  onToggleMember: (memberId: string) => void;
  onSetSelectedIds: (next: Set<string>) => void;
  onRetry?: () => void;
  onClose: () => void;
  onSend: () => void;
}

type CategoryFilter = 'all' | 'expiring' | 'overdue' | 'winback';

const STAGE_BADGE_CLASS: Record<BulkReminderEligibleItem['templateType'], string> = {
  expiring: 'bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500',
  overdue: 'bg-red-500/10 border-red-500/30 text-red-500',
  winback: 'bg-electric-500/10 border-electric-500/30 text-electric-500',
};

const CATEGORY_TILES: Array<{
  key: 'expiring' | 'overdue' | 'winback';
  label: string;
  borderAccent: string;
  textColor: string;
  activeRing: string;
}> = [
  {
    key: 'expiring',
    label: 'Expiring',
    borderAccent: 'border-l-steelgold-500',
    textColor: 'text-steelgold-500',
    activeRing: 'border-steelgold-500/70 bg-steelgold-500/5',
  },
  {
    key: 'overdue',
    label: 'Overdue',
    borderAccent: 'border-l-red-500',
    textColor: 'text-red-500',
    activeRing: 'border-red-500/70 bg-red-500/5',
  },
  {
    key: 'winback',
    label: 'Win-Back',
    borderAccent: 'border-l-electric-500',
    textColor: 'text-electric-500',
    activeRing: 'border-electric-500/70 bg-electric-500/5',
  },
];

export function BulkReminderModal({
  isOpen,
  loading,
  sending,
  preview,
  error,
  selectedIds,
  onToggleMember,
  onSetSelectedIds,
  onRetry,
  onClose,
  onSend,
}: BulkReminderModalProps) {
  const [activeFilter, setActiveFilter] = useState<CategoryFilter>('all');

  useEffect(() => {
    if (isOpen) {
      setActiveFilter('all');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, sending, onClose]);

  if (!isOpen) return null;

  const eligible = preview?.eligible ?? [];
  const filteredEligible =
    activeFilter === 'all'
      ? eligible
      : eligible.filter((item) => item.templateType === activeFilter);
  const availableCredits = preview?.availableCredits ?? 0;
  const sendableCount = Math.min(selectedIds.size, availableCredits);
  const creditsAfterSend = Math.max(0, availableCredits - sendableCount);
  const isCreditCapped = Boolean(preview && availableCredits < selectedIds.size);

  // Track which selected members fit inside available credits in priority order.
  const willSendIds = new Set<string>();
  const priorityIndexMap = new Map<string, number>();
  eligible.forEach((item, index) => {
    priorityIndexMap.set(item.memberId, index + 1);
    if (selectedIds.has(item.memberId) && willSendIds.size < availableCredits) {
      willSendIds.add(item.memberId);
    }
  });

  const allFilteredSelected =
    filteredEligible.length > 0 && filteredEligible.every((item) => selectedIds.has(item.memberId));

  const toggleSelectFiltered = () => {
    const next = new Set(selectedIds);
    if (allFilteredSelected) {
      filteredEligible.forEach((item) => next.delete(item.memberId));
    } else {
      filteredEligible.forEach((item) => next.add(item.memberId));
    }
    onSetSelectedIds(next);
  };

  const renderCreditCapBanner = () => {
    if (!isCreditCapped) return null;
    return (
      <div
        role="alert"
        className="p-3.5 bg-amber-500/10 border border-amber-500/35 rounded-lg flex items-start gap-2.5 text-xs text-industrial-200 leading-relaxed"
      >
        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <strong className="text-amber-500 uppercase tracking-wider block mb-0.5">
            Credit Cap Active ({availableCredits} credits available)
          </strong>
          Only the highest-priority <strong>{availableCredits}</strong> of {selectedIds.size}{' '}
          selected members will be sent automatically. Recharge or use Manual mode for the remaining{' '}
          {selectedIds.size - availableCredits}.
        </div>
      </div>
    );
  };

  const renderErrorState = () => (
    <div
      role="alert"
      className="py-10 px-5 text-center bg-red-500/5 border border-red-500/30 rounded-lg space-y-3"
    >
      <AlertTriangle className="w-7 h-7 text-red-500 mx-auto" />
      <div className="space-y-1">
        <p className="text-xs font-mono font-bold uppercase tracking-wider text-red-500">
          Failed to Load Reminder Queue
        </p>
        <p className="text-xs text-industrial-300 max-w-md mx-auto">
          {error || 'Unable to load eligible reminders.'}
        </p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-4 py-2 bg-obsidian-700 hover:bg-obsidian-600 text-industrial-100 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider transition-colors"
        >
          Retry
        </button>
      )}
    </div>
  );

  const handleBackdropClick = () => {
    if (!sending) onClose();
  };

  return (
    <>
      {/* Mobile Bottom Sheet (< 768px) */}
      <div
        onClick={handleBackdropClick}
        className="md:hidden fixed inset-0 bg-obsidian-900/80 flex items-end justify-center z-50 backdrop-blur-sm"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-obsidian-800 border-t border-obsidian-600 rounded-t-2xl shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden"
        >
          <div className="px-4 pt-2.5 pb-3.5 border-b border-obsidian-700 shrink-0">
            <div className="w-10 h-1 bg-obsidian-600 rounded-full mx-auto mb-2.5" />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-industrial-50 uppercase tracking-wide">
                  Bulk WhatsApp Reminders
                </h3>
                <p className="text-[11px] font-mono text-industrial-400 mt-0.5 truncate">
                  Pre-Expiry &amp; Post-Expiry scheduled batch queue
                </p>
              </div>
              <button
                type="button"
                onClick={() => !sending && onClose()}
                aria-label="Close bulk reminder modal"
                className="p-2 text-industrial-400 hover:text-industrial-50 rounded-lg shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4 custom-scrollbar">
            {loading ? (
              <div className="flex justify-center items-center py-12">
                <Loader2 className="w-7 h-7 animate-spin text-electric-500" />
              </div>
            ) : preview ? (
              <>
                <div className="grid grid-cols-4 gap-1.5">
                  {CATEGORY_TILES.map((tile) => (
                    <div
                      key={tile.key}
                      className="bg-obsidian-900 border border-obsidian-700 rounded p-2 text-center"
                    >
                      <p className="text-[9px] font-mono uppercase text-industrial-400 truncate">
                        {tile.label}
                      </p>
                      <p className={`text-sm font-mono font-bold tabular-nums ${tile.textColor}`}>
                        {preview.byTemplate[tile.key]}
                      </p>
                    </div>
                  ))}
                  <div className="bg-obsidian-900 border border-obsidian-700 rounded p-2 text-center">
                    <p className="text-[9px] font-mono uppercase text-industrial-400 truncate">
                      Credits
                    </p>
                    <p
                      className={`text-sm font-mono font-bold tabular-nums ${
                        availableCredits > 0 ? 'text-green-500' : 'text-red-500'
                      }`}
                    >
                      {availableCredits}
                    </p>
                  </div>
                </div>

                {renderCreditCapBanner()}

                {eligible.length > 0 ? (
                  <div className="divide-y divide-obsidian-700/70 border border-obsidian-700 rounded-lg bg-obsidian-900">
                    {eligible.map((item) => {
                      const checked = selectedIds.has(item.memberId);
                      return (
                        <label
                          key={item.memberId}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-obsidian-800/50"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleMember(item.memberId)}
                              className="h-4 w-4 rounded border-obsidian-600 bg-obsidian-800 text-electric-500"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-industrial-50 truncate">
                                {item.name}
                              </p>
                              <p className="text-[11px] font-mono text-industrial-400 truncate">
                                {item.phone} · {item.formattedDate}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase shrink-0 border ${
                              STAGE_BADGE_CLASS[item.templateType]
                            }`}
                          >
                            {item.label}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-10 text-center space-y-1.5 border border-obsidian-700 border-dashed rounded-lg bg-obsidian-900/50 px-4">
                    <p className="text-xs font-mono font-bold uppercase tracking-wider text-industrial-300">
                      No reminders due today
                    </p>
                    <p className="text-xs text-industrial-400">
                      Members are automatically skipped between cadence milestones or if already
                      reminded for their current stage.
                    </p>
                  </div>
                )}
              </>
            ) : (
              renderErrorState()
            )}
          </div>

          <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-obsidian-700 bg-obsidian-800 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              className="min-h-[40px] px-4 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider hover:text-industrial-50 disabled:opacity-50"
            >
              Cancel
            </button>
            {eligible.length > 0 && (
              <button
                type="button"
                onClick={onSend}
                disabled={sending || selectedIds.size === 0 || availableCredits === 0}
                className="min-h-[40px] px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded text-xs font-bold uppercase tracking-wider flex items-center gap-2 disabled:opacity-50"
              >
                {sending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {sending
                    ? 'Sending Batch...'
                    : `Send ${sendableCount} Reminder${sendableCount === 1 ? '' : 's'}`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Desktop Modal (>= 768px) */}
      <div
        onClick={handleBackdropClick}
        className="hidden md:flex fixed inset-0 bg-obsidian-900/80 items-center justify-center z-50 backdrop-blur-sm p-4"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-reminder-desktop-title"
          onClick={(e) => e.stopPropagation()}
          className="bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-2xl w-full max-w-4xl max-h-[88dvh] flex flex-col overflow-hidden"
        >
          {/* 1. Header */}
          <div className="px-6 py-4 border-b border-obsidian-700 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2 rounded-lg bg-green-500/10 border border-green-500/30 text-green-500 shrink-0">
                <Send className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3
                  id="bulk-reminder-desktop-title"
                  className="text-xl font-bold text-industrial-50 uppercase tracking-wide"
                >
                  Bulk WhatsApp Reminders
                </h3>
                <p className="text-xs font-mono text-industrial-400 mt-0.5">
                  Pre-Expiry &amp; Post-Expiry scheduled batch queue
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !sending && onClose()}
              aria-label="Close bulk reminder modal"
              className="p-2 text-industrial-400 hover:text-industrial-50 hover:bg-obsidian-700 rounded-lg transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5 custom-scrollbar">
            {loading ? (
              <div className="flex flex-col justify-center items-center py-16 gap-3">
                <Loader2 className="w-8 h-8 animate-spin text-electric-500" />
                <p className="text-xs font-mono uppercase tracking-widest text-industrial-400">
                  Scanning eligible members...
                </p>
              </div>
            ) : preview ? (
              <>
                {/* 2. Summary Strip */}
                <div className="grid grid-cols-4 gap-3">
                  {CATEGORY_TILES.map((tile) => {
                    const isSelectedFilter = activeFilter === tile.key;
                    return (
                      <button
                        key={tile.key}
                        type="button"
                        onClick={() =>
                          setActiveFilter((prev) => (prev === tile.key ? 'all' : tile.key))
                        }
                        className={`bg-obsidian-900 border border-obsidian-700/60 border-l-4 ${tile.borderAccent} rounded-lg p-3.5 text-left transition-all hover:border-obsidian-500 ${
                          isSelectedFilter ? tile.activeRing : ''
                        }`}
                      >
                        <p className="text-[10px] font-bold font-mono uppercase tracking-widest text-industrial-400">
                          {tile.label}
                        </p>
                        <p
                          className={`text-2xl font-mono font-bold tabular-nums mt-1 ${tile.textColor}`}
                        >
                          {preview.byTemplate[tile.key]}
                        </p>
                      </button>
                    );
                  })}
                  <div
                    className={`bg-obsidian-900 border border-obsidian-700/60 border-l-4 ${
                      availableCredits > 0 ? 'border-l-green-500' : 'border-l-red-500'
                    } rounded-lg p-3.5 text-left`}
                  >
                    <p className="text-[10px] font-bold font-mono uppercase tracking-widest text-industrial-400">
                      Available Credits
                    </p>
                    <p
                      className={`text-2xl font-mono font-bold tabular-nums mt-1 ${
                        availableCredits > 0 ? 'text-green-500' : 'text-red-500'
                      }`}
                    >
                      {availableCredits.toLocaleString()}
                    </p>
                  </div>
                </div>

                {/* 3. Credit Cap Alert */}
                {renderCreditCapBanner()}

                {/* 4. Filter Toolbar & Recipient Table */}
                {eligible.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'all', label: 'All', count: eligible.length },
                            { id: 'expiring', label: 'Expiring', count: preview.byTemplate.expiring },
                            { id: 'overdue', label: 'Overdue', count: preview.byTemplate.overdue },
                            { id: 'winback', label: 'Win-Back', count: preview.byTemplate.winback },
                          ] as const
                        ).map((tab) => {
                          const active = activeFilter === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setActiveFilter(tab.id)}
                              className={`px-3 py-1.5 rounded text-xs font-bold uppercase tracking-wider border transition-colors ${
                                active
                                  ? 'bg-electric-500/15 border-electric-500/50 text-electric-500'
                                  : 'bg-obsidian-900 border-obsidian-700 text-industrial-400 hover:text-industrial-100 hover:border-obsidian-500'
                              }`}
                            >
                              {tab.label} ({tab.count})
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono text-industrial-400 tabular-nums">
                          {selectedIds.size} of {eligible.length} selected
                        </span>
                        <button
                          type="button"
                          onClick={toggleSelectFiltered}
                          disabled={filteredEligible.length === 0}
                          className="px-3 py-1.5 bg-obsidian-700 hover:bg-obsidian-600 text-industrial-100 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-40"
                        >
                          {allFilteredSelected ? 'Clear Visible' : 'Select All'}
                        </button>
                      </div>
                    </div>

                    {filteredEligible.length > 0 ? (
                      <div className="overflow-x-auto border border-obsidian-600 rounded bg-obsidian-900">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-obsidian-900 border-b border-obsidian-600">
                            <tr>
                              <th className="w-10 px-4 py-3">
                                <input
                                  type="checkbox"
                                  aria-label="Toggle all visible recipients"
                                  checked={allFilteredSelected}
                                  onChange={toggleSelectFiltered}
                                  className="h-4 w-4 rounded border-obsidian-600 bg-obsidian-800 text-electric-500 cursor-pointer"
                                />
                              </th>
                              <th className="w-12 px-2 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">
                                #
                              </th>
                              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">
                                Member
                              </th>
                              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">
                                Contact
                              </th>
                              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">
                                Due / Expiry
                              </th>
                              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">
                                Stage
                              </th>
                              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px] text-right">
                                Queue Status
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-obsidian-700/50">
                            {filteredEligible.map((item) => {
                              const checked = selectedIds.has(item.memberId);
                              const queued = willSendIds.has(item.memberId);
                              const priorityRank = priorityIndexMap.get(item.memberId) ?? 0;

                              return (
                                <tr
                                  key={item.memberId}
                                  onClick={() => onToggleMember(item.memberId)}
                                  className={`cursor-pointer transition-colors hover:bg-obsidian-800/70 ${
                                    !checked ? 'opacity-65' : ''
                                  }`}
                                >
                                  <td
                                    className="px-4 py-3 align-middle"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <input
                                      type="checkbox"
                                      aria-label={`Select ${item.name}`}
                                      checked={checked}
                                      onChange={() => onToggleMember(item.memberId)}
                                      className="h-4 w-4 rounded border-obsidian-600 bg-obsidian-800 text-electric-500 cursor-pointer"
                                    />
                                  </td>
                                  <td className="px-2 py-3 align-middle font-mono text-xs text-industrial-500 tabular-nums">
                                    {String(priorityRank).padStart(2, '0')}
                                  </td>
                                  <td className="px-4 py-3 align-middle font-semibold text-industrial-50 uppercase">
                                    {item.name}
                                  </td>
                                  <td className="px-4 py-3 align-middle font-mono text-xs text-industrial-300 tabular-nums">
                                    {item.phone}
                                  </td>
                                  <td className="px-4 py-3 align-middle font-mono text-xs text-industrial-300 tabular-nums">
                                    {item.formattedDate}
                                  </td>
                                  <td className="px-4 py-3 align-middle">
                                    <span
                                      className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold font-mono uppercase tracking-wider border inline-block ${
                                        STAGE_BADGE_CLASS[item.templateType]
                                      }`}
                                    >
                                      {item.label}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 align-middle text-right">
                                    {!checked ? (
                                      <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold font-mono uppercase tracking-wider border bg-obsidian-800 border-obsidian-600 text-industrial-400">
                                        Skipped
                                      </span>
                                    ) : queued ? (
                                      <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold font-mono uppercase tracking-wider border bg-green-500/10 border-green-500/30 text-green-500">
                                        Queued
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold font-mono uppercase tracking-wider border bg-amber-500/10 border-amber-500/35 text-amber-500">
                                        Credit Cap
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-8 text-center bg-obsidian-900/60 border border-obsidian-700 border-dashed rounded-lg space-y-1.5">
                        <p className="text-xs font-mono font-bold uppercase tracking-wider text-industrial-300">
                          [ NO REMINDERS IN THIS CATEGORY ]
                        </p>
                        <p className="text-xs text-industrial-400">
                          Switch back to All or pick another reminder stage above.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-10 text-center bg-obsidian-900/60 border border-obsidian-700 border-dashed rounded-lg space-y-1.5">
                    <p className="text-xs font-mono font-bold uppercase tracking-wider text-industrial-300">
                      [ NO REMINDERS DUE TODAY ]
                    </p>
                    <p className="text-xs text-industrial-400 max-w-md mx-auto">
                      Members are automatically skipped between cadence milestones or if already
                      reminded for their current stage.
                    </p>
                  </div>
                )}
              </>
            ) : (
              renderErrorState()
            )}
          </div>

          {/* 5. Footer */}
          <div className="px-6 py-4 border-t border-obsidian-700 bg-obsidian-800 flex items-center justify-between gap-4 shrink-0">
            <div className="text-xs font-mono text-industrial-400 tabular-nums">
              {loading ? (
                <span>Loading queue...</span>
              ) : !preview ? (
                <span className="text-red-400">Unable to load queue</span>
              ) : eligible.length > 0 ? (
                <span>
                  Selected: <strong className="text-industrial-100">{selectedIds.size}</strong> ·
                  Will Send: <strong className="text-green-500">{sendableCount}</strong> · Credits
                  After: <strong className="text-industrial-100">{creditsAfterSend}</strong>
                </span>
              ) : (
                <span>
                  Credits Available:{' '}
                  <strong className={availableCredits > 0 ? 'text-green-500' : 'text-red-500'}>
                    {availableCredits}
                  </strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                disabled={sending}
                className="px-5 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider hover:text-industrial-50 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              {eligible.length > 0 && (
                <button
                  type="button"
                  onClick={onSend}
                  disabled={sending || selectedIds.size === 0 || availableCredits === 0}
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white rounded text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {sending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {sending
                      ? 'Sending Batch...'
                      : `Send ${sendableCount} Reminder${sendableCount === 1 ? '' : 's'}`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
