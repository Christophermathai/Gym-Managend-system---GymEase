'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { MemberDetail } from './MemberDetail';
import { toast } from 'sonner';
import LottieLoader from './LottieLoader';
import { LowBalanceModal } from './LowBalanceModal';
import { BulkReminderModal, type BulkReminderPreview } from './BulkReminderModal';
import { ShieldAlert, AlertTriangle, X, Loader2, Send } from 'lucide-react';
import {
  ParsedBackendError,
  parseBackendResponse,
  parseBackendNetworkError,
} from '@/app/lib/messageBackend';
import { fetchCachedSettings, invalidateSettingsCache, subscribeSettingsCacheInvalidation } from '@/app/lib/clientCache';

interface Member {
  id: string;
  name: string;
  email: string;
  phone: string;
  gender: string;
  bloodGroup: string;
  is_active: boolean;
  subscriptions?: any[];
  payments?: any[];
}

export function MemberManagement({ initialFilter }: { initialFilter?: 'unpaid' | 'partial' | null } = {}) {
  const { token } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [formData, setFormData] = useState<Partial<Member>>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [showLowBalance, setShowLowBalance] = useState(false);
  const [gymSettings, setGymSettings] = useState<{ api_key?: string; whatsapp_mode?: string; available_credits?: number; gym_id?: string } | null>(null);
  const [whatsappError, setWhatsappError] = useState<ParsedBackendError | null>(null);
  const [sendingMemberIds, setSendingMemberIds] = useState<Set<string>>(new Set());
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [loadingBulkPreview, setLoadingBulkPreview] = useState(false);
  const [sendingBulk, setSendingBulk] = useState(false);
  const [bulkPreview, setBulkPreview] = useState<BulkReminderPreview | null>(null);
  const [bulkPreviewError, setBulkPreviewError] = useState<string | null>(null);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<string>>(new Set());

  // Filter & sort states
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid' | 'unpaid'>(initialFilter === 'unpaid' ? 'unpaid' : 'all');
  const [durationFilter, setDurationFilter] = useState<'all' | '1' | '3' | '6' | '12'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'personal' | 'normal'>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'has_balance' | 'no_balance'>(initialFilter === 'partial' ? 'has_balance' : 'all');
  const [sortBy, setSortBy] = useState<'name_asc' | 'name_desc' | 'date_newest' | 'date_oldest' | 'status'>('name_asc');

  useEffect(() => {
    if (initialFilter === 'unpaid') {
      setPaymentFilter('unpaid');
      setBalanceFilter('all');
    } else if (initialFilter === 'partial') {
      setPaymentFilter('all');
      setBalanceFilter('has_balance');
    } else if (!initialFilter) {
      setPaymentFilter('all');
      setBalanceFilter('all');
    }
  }, [initialFilter]);

  useEffect(() => {
    fetchMembers();
    if (!token) return;

    let mounted = true;
    const syncSettings = () => {
      fetchCachedSettings(token)
        .then((d) => {
          if (mounted && d) setGymSettings(d);
        })
        .catch(() => {});
    };

    syncSettings();
    const unsubscribe = subscribeSettingsCacheInvalidation(syncSettings);
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [token]);

  const fetchMembers = async () => {
    try {
      setLoading(true);
      if (!token) return;
      const response = await fetch(`/api/members?limit=2000`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        setMembers(data.members || []);
      } else {
        setMembers([]);
      }
    } catch (error) {
      toast.error('Failed to fetch members');
      setMembers([]);
    } finally {
      setLoading(false);
    }
  };

  const sendWhatsAppReminder = async (member: Member) => {
    if (sendingMemberIds.has(member.id)) return;
    setSendingMemberIds(prev => new Set(prev).add(member.id));
    setWhatsappError(null);
    try {
      // Read cached gym settings (avoids redundant Neon round trip on every WhatsApp click)
      const settings = gymSettings || (await fetchCachedSettings(token || '')) || {};
      if (!gymSettings && settings) {
        setGymSettings(settings);
      }
      const gymName = settings.gym_name || 'Gym Ease';
      const isAutomated = settings.whatsapp_mode === 'automated';
      const apiKey = (settings.api_key || '').trim();
      const availableCredits = settings.available_credits ?? 0;

      // Build message from template
      const DEFAULT_MSG = `Hello {member_name},\n\nThis is a friendly reminder from *{gym_name}* regarding your membership fees.\n\n*Payment Details:*\n- Last Payment: {last_payment_date}\n- Membership Expires: {subscription_end_date}\n- Status: Payment Pending\n\nYour payment is currently overdue. Please make the payment at your earliest convenience to continue enjoying our services without interruption.\n\nPlease visit the gym or contact us to complete your payment.\n\nThank you for your cooperation!\n\nBest regards,\n{gym_name} Team`;

      // member.payments is sorted DESC by payment_date, so index 0 is the latest payment
      const lastPayment = member.payments && member.payments.length > 0
        ? member.payments[0] : null;
      const activeSubscription =
        member.subscriptions?.find((sub: any) => sub.status === 'active') ||
        member.subscriptions?.[0] ||
        null;
      const lastPaymentDate = lastPayment ? new Date(lastPayment.payment_date).toLocaleDateString('en-IN') : 'N/A';
      const subscriptionEndDate = activeSubscription ? new Date(activeSubscription.end_date).toLocaleDateString('en-IN') : 'N/A';

      const template = settings.whatsapp_message_template || DEFAULT_MSG;
      const message = template
        .replace(/\{member_name\}/g, member.name)
        .replace(/\{gym_name\}/g, gymName)
        .replace(/\{last_payment_date\}/g, lastPaymentDate)
        .replace(/\{subscription_end_date\}/g, subscriptionEndDate);

      // AUTOMATED MODE — missing API key
      if (isAutomated && !apiKey) {
        const missingKeyErr: ParsedBackendError = {
          kind: 'INVALID_API_KEY',
          title: 'WhatsApp API Key Missing',
          message: 'Automated WhatsApp mode is enabled, but no API key is configured. Please open Settings → WhatsApp Automation to add your GymEase API key. Opening manual WhatsApp for now.',
        };
        setWhatsappError(missingKeyErr);
        toast.warning(missingKeyErr.title, {
          description: missingKeyErr.message,
          duration: 8000,
        });
      }

      // AUTOMATED MODE — send via messaging backend
      if (isAutomated && apiKey) {
        if (availableCredits <= 0) {
          setShowLowBalance(true);
          return;
        }

        try {
          const res = await fetch('/api/messages/send', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify({
              phone: member.phone,
              parameters: [member.name, gymName, lastPaymentDate, subscriptionEndDate],
            }),
          });

          const result = await parseBackendResponse<{ success?: boolean; remainingCredits?: number }>(res);

          if (result.ok && result.data) {
            const remaining = result.data.remainingCredits ?? Math.max(0, availableCredits - 1);
            await fetch('/api/settings', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ available_credits: remaining }),
            });
            invalidateSettingsCache();
            setGymSettings(prev => prev ? { ...prev, available_credits: remaining } : prev);
            toast.success(`WhatsApp sent to ${member.name}! (${remaining} credits left)`);
          } else if (result.error?.kind === 'INSUFFICIENT_CREDITS') {
            await fetch('/api/settings', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ available_credits: 0 }),
            });
            invalidateSettingsCache();
            setGymSettings(prev => prev ? { ...prev, available_credits: 0 } : prev);
            setShowLowBalance(true);
          } else {
            const errObj: ParsedBackendError = result.error || {
              kind: 'UNKNOWN',
              title: 'Failed to Send WhatsApp Message',
              message: 'The messaging backend could not send this reminder. Please try again.',
            };
            setWhatsappError(errObj);
            toast.error(errObj.title, {
              description: errObj.message,
              duration: 8000,
            });
          }
        } catch (sendErr) {
          console.error('Automated WhatsApp send error:', sendErr);
          const netErr = parseBackendNetworkError(sendErr);
          setWhatsappError(netErr);
          toast.error(netErr.title, {
            description: netErr.message,
            duration: 7000,
          });
        }
        return;
      }

      // MANUAL MODE — open wa.me URL
      let phoneNumber = member.phone.replace(/\D/g, '');
      if (phoneNumber.length > 10) {
        if (phoneNumber.startsWith('91') && phoneNumber.length === 12) phoneNumber = phoneNumber.substring(2);
        else if (phoneNumber.startsWith('0') && phoneNumber.length === 11) phoneNumber = phoneNumber.substring(1);
        else phoneNumber = phoneNumber.slice(-10);
      }
      const encodedMessage = encodeURIComponent(message);
      const waUrl = `https://wa.me/91${phoneNumber}?text=${encodedMessage}`;
      try {
        const { shell } = window.require('electron');
        await shell.openExternal(waUrl);
      } catch {
        window.open(waUrl, '_blank');
      }
    } catch (error) {
      console.error('Error sending WhatsApp reminder:', error);
      const netErr = parseBackendNetworkError(error);
      setWhatsappError(netErr);
      toast.error(netErr.title, {
        description: netErr.message,
        duration: 7000,
      });
    } finally {
      setSendingMemberIds(prev => {
        const next = new Set(prev);
        next.delete(member.id);
        return next;
      });
    }
  };

  const isAutomatedMode = gymSettings?.whatsapp_mode === 'automated';

  const openBulkRemindModal = async () => {
    if (!isAutomatedMode) return;
    setShowBulkModal(true);
    setLoadingBulkPreview(true);
    setBulkPreview(null);
    setBulkPreviewError(null);
    try {
      const res = await fetch('/api/messages/send-bulk', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const msg = err.error || 'Failed to load eligible reminders';
        setBulkPreviewError(msg);
        toast.error(msg);
        return;
      }
      const data = await res.json();
      setBulkPreview(data);
      setSelectedBulkIds(new Set((data.eligible || []).map((item: { memberId: string }) => item.memberId)));
    } catch {
      const msg = 'Failed to load eligible reminders';
      setBulkPreviewError(msg);
      toast.error(msg);
    } finally {
      setLoadingBulkPreview(false);
    }
  };

  const handleSendBulkReminders = async () => {
    if (sendingBulk || selectedBulkIds.size === 0) return;
    setSendingBulk(true);
    setWhatsappError(null);
    try {
      const res = await fetch('/api/messages/send-bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ memberIds: Array.from(selectedBulkIds) }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'INVALID_API_KEY') {
          setWhatsappError({
            kind: 'INVALID_API_KEY',
            title: 'WhatsApp API Key Missing',
            message: 'Configure your GymEase API key in Settings → WhatsApp Automation before sending bulk automated reminders.',
          });
        }
        toast.error(data.error || 'Failed to send bulk reminders');
        return;
      }

      if (typeof data.remainingCredits === 'number') {
        invalidateSettingsCache();
        setGymSettings(prev => (prev ? { ...prev, available_credits: data.remainingCredits } : prev));
      }

      if (data.creditsExhausted) {
        toast.warning(
          `Sent ${data.sentCount} of ${selectedBulkIds.size} reminders — credits finished`,
          {
            description: `${data.skippedCount} member${data.skippedCount === 1 ? '' : 's'} remaining. Please recharge or switch to Manual mode for the remaining members.`,
            duration: 9000,
          }
        );
      } else if (data.sentCount > 0) {
        toast.success(`Sent ${data.sentCount} WhatsApp reminder${data.sentCount === 1 ? '' : 's'} (${data.remainingCredits} credits left)`);
      } else if (data.error) {
        toast.error(data.error);
      } else {
        toast.info('No reminders needed sending.');
      }

      setShowBulkModal(false);
    } catch {
      toast.error('Network error while sending bulk reminders');
    } finally {
      setSendingBulk(false);
    }
  };

  const handleEditClick = (member: Member) => {
    setEditingMember(member);
    setFormData(member);
    setShowEditModal(true);
  };

  const handleSave = async () => {
    if (submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const response = await fetch(`/api/members/${editingMember?.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          memberId: editingMember?.id,
          ...formData,
          isActive: formData.is_active,
        }),
      });

      if (response.ok) {
        toast.success('Member updated successfully');
        setShowEditModal(false);
        fetchMembers();
      } else {
        toast.error('Failed to update member');
      }
    } catch (error) {
      toast.error('Error updating member');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setMemberToDelete(id);
    setShowDeleteConfirm(true);
  };

  const confirmDelete = async () => {
    if (!memberToDelete) return;
    const id = memberToDelete;

    try {
      const response = await fetch(`/api/members/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (response.ok) {
        toast.success('Member deleted successfully');
        if (selectedMemberId === id) setSelectedMemberId(null);
        if (editingMember?.id === id) {
          setEditingMember(null);
          setShowEditModal(false);
        }
        setShowDeleteConfirm(false);
        setMemberToDelete(null);
        fetchMembers();
      } else {
        toast.error('Failed to delete member');
      }
    } catch (error) {
      toast.error('Error deleting member');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[260px] sm:min-h-[340px]">
        <AnimatePresence>
          <LottieLoader size={96} key="member-loader" />
        </AnimatePresence>
      </div>
    );
  }

  // Check if member has active paid fees (active subscription AND no outstanding partial balance)
  const hasPaidFees = (member: Member) => {
    const hasActiveSub = member.subscriptions?.some((s: any) => s.status === 'active' && s.end_date >= Date.now());
    const hasBalance = member.payments?.some((p: any) => p.status === 'partial' && (p.balance ?? 0) > 0);
    return hasActiveSub && !hasBalance;
  };

  // Check if member has an outstanding balance
  const hasOutstandingBalance = (member: Member) =>
    member.payments?.some((p: any) => (p.balance ?? 0) > 0) || false;

  // Filter members
  const filtered = members.filter(member => {
    const matchesSearch = member.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      member.phone.includes(searchTerm) ||
      (member.email && member.email.toLowerCase().includes(searchTerm.toLowerCase()));
    if (!matchesSearch) return false;

    if (paymentFilter === 'paid' && !hasPaidFees(member)) return false;
    if (paymentFilter === 'unpaid' && hasPaidFees(member)) return false;

    if (durationFilter !== 'all') {
      const activeSub = member.subscriptions?.find((s: any) => s.status === 'active');
      if (!activeSub || activeSub.duration.toString() !== durationFilter) return false;
    }

    if (typeFilter !== 'all') {
      const activeSub = member.subscriptions?.find((s: any) => s.status === 'active');
      const isPersonal = activeSub?.is_personal_training || false;
      if (typeFilter === 'personal' && !isPersonal) return false;
      if (typeFilter === 'normal' && isPersonal) return false;
    }

    if (balanceFilter === 'has_balance' && !hasOutstandingBalance(member)) return false;
    if (balanceFilter === 'no_balance' && hasOutstandingBalance(member)) return false;

    return true;
  });

  // Sort members
  const filteredMembers = [...filtered].sort((a, b) => {
    if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
    if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
    if (sortBy === 'status') return (b.is_active ? 1 : 0) - (a.is_active ? 1 : 0);
    // date_newest / date_oldest — members don't have admission_date in state, fall back to array order
    return 0;
  });

  return (
    <>
      {showLowBalance && gymSettings?.api_key && (
        <LowBalanceModal
          gymId={gymSettings?.gym_id || ''}
          apiKey={gymSettings.api_key}
          onClose={() => setShowLowBalance(false)}
          onBalanceSynced={(credits) => {
            setGymSettings(prev => prev ? { ...prev, available_credits: credits } : prev);
            setShowLowBalance(false);
          }}
          onInvalidApiKey={(err) => setWhatsappError(err)}
        />
      )}
      <motion.div
        className="p-4 sm:p-6 bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-lg"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5 sm:mb-6 border-b border-obsidian-700 pb-4">
          <h2 className="text-xl sm:text-2xl font-bold text-industrial-50 font-sans tracking-tight">Members Directory</h2>
          <div className="flex items-center gap-2 sm:gap-3">
            {isAutomatedMode && (
              <button
                type="button"
                onClick={openBulkRemindModal}
                className="px-3 sm:px-4 py-2 bg-green-500/10 text-green-500 border border-green-500/30 rounded hover:bg-green-500/20 transition-colors flex items-center gap-2 text-xs sm:text-sm font-medium"
              >
                <Send className="w-3.5 h-3.5" />
                Bulk Remind
              </button>
            )}
            <button
              onClick={() => fetchMembers()}
              className="px-3 sm:px-4 py-2 bg-obsidian-700 text-industrial-50 border border-obsidian-600 rounded hover:border-electric-500 hover:text-electric-500 transition-colors flex items-center gap-2 text-xs sm:text-sm font-medium"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>
          </div>
        </div>

        {/* Messaging Backend / API Key Error Banner */}
        {whatsappError && (
          <div
            role="alert"
            className="mb-5 p-3.5 sm:p-4 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-3 min-w-0">
              {whatsappError.kind === 'INVALID_API_KEY' ? (
                <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-bold text-red-500 uppercase tracking-wider">
                  {whatsappError.title}
                </p>
                <p className="text-xs sm:text-sm text-industrial-200 leading-relaxed">
                  {whatsappError.message}
                </p>
                {whatsappError.detail && whatsappError.detail !== whatsappError.message && (
                  <p className="text-[11px] font-mono text-red-400/90 break-words">
                    Server response: {whatsappError.detail}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWhatsappError(null)}
              aria-label="Dismiss error"
              className="p-1 text-industrial-400 hover:text-industrial-50 rounded transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="mb-5 sm:mb-6 space-y-3 sm:space-y-4">
          {/* Search */}
          <div>
            <input
              type="text"
              placeholder="Search members by name or phone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full px-3.5 sm:px-4 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 text-sm focus:outline-none focus:border-electric-500 focus:ring-1 focus:ring-electric-500 placeholder:text-industrial-500"
            />
          </div>

          {/* Filter & Sort Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            {/* Payment Status Filter */}
            <div>
              <label className="block text-[11px] sm:text-xs font-bold text-industrial-400 uppercase tracking-wider mb-1.5 border-l-2 border-electric-500 pl-2">Payment Status</label>
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value as any)}
                className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50/90 text-sm focus:border-electric-500 focus:outline-none"
              >
                <option value="all">All Members</option>
                <option value="paid">Paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
            </div>

            {/* Balance Filter */}
            <div>
              <label className="block text-[11px] sm:text-xs font-bold text-industrial-400 uppercase tracking-wider mb-1.5 border-l-2 border-electric-500 pl-2">Balance</label>
              <select
                value={balanceFilter}
                onChange={(e) => setBalanceFilter(e.target.value as any)}
                className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50/90 text-sm focus:border-electric-500 focus:outline-none"
              >
                <option value="all">All</option>
                <option value="has_balance">Outstanding Balance</option>
                <option value="no_balance">No Balance</option>
              </select>
            </div>

            {/* Duration Filter */}
            <div>
              <label className="block text-[11px] sm:text-xs font-bold text-industrial-400 uppercase tracking-wider mb-1.5 border-l-2 border-electric-500 pl-2">Duration</label>
              <select
                value={durationFilter}
                onChange={(e) => setDurationFilter(e.target.value as any)}
                className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50/90 text-sm focus:border-electric-500 focus:outline-none"
              >
                <option value="all">All</option>
                <option value="1">1 Month</option>
                <option value="3">3 Months</option>
                <option value="6">6 Months</option>
                <option value="12">12 Months</option>
              </select>
            </div>

            {/* Sort By */}
            <div>
              <label className="block text-[11px] sm:text-xs font-bold text-industrial-400 uppercase tracking-wider mb-1.5 border-l-2 border-electric-500 pl-2">Sort By</label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50/90 text-sm focus:border-electric-500 focus:outline-none"
              >
                <option value="date_newest">Default</option>
                <option value="name_asc">Name A → Z</option>
                <option value="name_desc">Name Z → A</option>
                <option value="status">Status (Active first)</option>
              </select>
            </div>

            {/* Clear Filters */}
            <div className="flex items-end sm:col-span-2 md:col-span-1">
              <button
                onClick={() => {
                  setPaymentFilter('all');
                  setDurationFilter('all');
                  setTypeFilter('all');
                  setBalanceFilter('all');
                  setSortBy('date_newest');
                  setSearchTerm('');
                }}
                className="w-full px-3 py-2 text-sm bg-obsidian-700 text-industrial-300 border border-obsidian-600 hover:border-obsidian-500 rounded transition-colors font-medium"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {/* Filter Summary */}
          <div className="text-xs font-mono text-industrial-400 mt-2">
            DATABASE RESPONSE: {filteredMembers.length} OF {members.length} MEMBERS
          </div>
        </div>

        {/* Mobile Member Cards */}
        <div className="md:hidden space-y-3">
          {filteredMembers && filteredMembers.length > 0 ? (
            filteredMembers.map((member) => (
              <div
                key={member.id}
                className="p-4 bg-obsidian-900 border border-obsidian-700 rounded-lg space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      onClick={() => setSelectedMemberId(member.id)}
                      className="text-industrial-50 font-bold uppercase hover:text-electric-500 transition-colors text-left text-base break-words"
                    >
                      {member.name}
                    </button>
                    <div className="font-mono text-xs text-industrial-300 mt-1">{member.phone}</div>
                    {member.email && <div className="font-mono text-[11px] text-industrial-400 truncate">{member.email}</div>}
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5 shrink-0">
                    <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border ${member.is_active
                      ? 'bg-electric-500/10 border-electric-500/30 text-electric-500'
                      : 'bg-obsidian-600 border-obsidian-500 text-industrial-400'
                      }`}>
                      {member.is_active ? 'Active' : 'Inactive'}
                    </span>
                    {!hasPaidFees(member) && (
                      <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border bg-red-500/10 border-red-500/30 text-red-500">
                        Unpaid
                      </span>
                    )}
                    {hasOutstandingBalance(member) && (
                      <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500">
                        Bal Due
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-obsidian-800">
                  <button
                    onClick={() => setSelectedMemberId(member.id)}
                    className="flex-1 px-3 py-2 bg-obsidian-800 text-electric-400 border border-electric-500/30 rounded text-xs font-bold uppercase tracking-wider text-center"
                  >
                    Details
                  </button>
                  {!hasPaidFees(member) && (
                    <button
                      onClick={() => sendWhatsAppReminder(member)}
                      disabled={sendingMemberIds.has(member.id)}
                      className="px-3 py-2 bg-green-500/10 text-green-500 border border-green-500/30 rounded inline-flex items-center justify-center gap-1.5 text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                      title="Send WhatsApp Reminder"
                    >
                      <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                      </svg>
                      {sendingMemberIds.has(member.id) ? 'Sending...' : 'Remind'}
                    </button>
                  )}
                  <button
                    onClick={() => handleEditClick(member)}
                    className="px-3 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider"
                  >
                    EDIT
                  </button>
                  <button
                    onClick={() => handleDelete(member.id)}
                    className="px-3 py-2 bg-red-500/10 text-red-500 border border-red-500/30 rounded text-xs font-bold uppercase tracking-wider"
                  >
                    DEL
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="p-8 text-center text-industrial-400 font-mono text-xs border border-obsidian-700 border-dashed rounded">
              [ NO MEMBERS FOUND IN DATABASE ]
            </div>
          )}
        </div>

        {/* Desktop Members Table */}
        <div className="hidden md:block overflow-x-auto border border-obsidian-600 rounded">
          <table className="w-full text-sm text-left">
            <thead className="bg-obsidian-900 border-b border-obsidian-600">
              <tr>
                <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Name</th>
                <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Contact Data</th>
                <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Membership State</th>
                <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-obsidian-700/50">
              {filteredMembers && filteredMembers.length > 0 ? (
                filteredMembers.map((member, index) => (
                  <motion.tr
                    key={member.id}
                    className="hover:bg-obsidian-700/30 transition-colors group"
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.02 }}
                  >
                    <td className="px-4 py-3 align-middle">
                      <button
                        onClick={() => setSelectedMemberId(member.id)}
                        className="text-industrial-50 font-semibold uppercase hover:text-electric-500 transition-colors text-left"
                      >
                        {member.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 align-middle font-mono text-xs text-industrial-300">
                      <div>{member.phone}</div>
                      {member.email && <div className="text-industrial-400 text-[10px]">{member.email}</div>}
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <div className="flex flex-wrap gap-2">
                        <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border ${member.is_active
                          ? 'bg-electric-500/10 border-electric-500/30 text-electric-500'
                          : 'bg-obsidian-600 border-obsidian-500 text-industrial-400'
                          }`}>
                          {member.is_active ? 'Active' : 'Inactive'}
                        </span>
                        {!hasPaidFees(member) && (
                          <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border bg-red-500/10 border-red-500/30 text-red-500">
                            Unpaid
                          </span>
                        )}
                        {hasOutstandingBalance(member) && (
                          <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500">
                            Bal Due
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-middle text-right">
                      <div className="flex items-center justify-end gap-2 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                        {!hasPaidFees(member) && (
                          <button
                            onClick={() => sendWhatsAppReminder(member)}
                            disabled={sendingMemberIds.has(member.id)}
                            className="px-2 py-1.5 bg-green-500/10 text-green-500 border border-green-500/30 rounded inline-flex items-center gap-1 hover:bg-green-500/20 transition-colors disabled:opacity-50"
                            title="Send WhatsApp Reminder"
                          >
                            <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                            </svg>
                          </button>
                        )}
                        <button
                          onClick={() => handleEditClick(member)}
                          className="px-3 py-1.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs hover:border-industrial-400 transition-colors"
                        >
                          EDIT
                        </button>
                        <button
                          onClick={() => handleDelete(member.id)}
                          className="px-3 py-1.5 bg-red-500/10 text-red-500 border border-red-500/30 rounded text-xs hover:bg-red-500/20 transition-colors"
                        >
                          DEL
                        </button>
                      </div>
                    </td>
                  </motion.tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-industrial-400 font-mono text-xs">
                    [ NO MEMBERS FOUND IN DATABASE ]
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </motion.div>

      {/* Edit Modal */}
      {showEditModal && editingMember && (
        <div className="fixed inset-0 bg-obsidian-900/80 flex items-center justify-center z-50 backdrop-blur-sm p-3 sm:p-4">
          <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-2xl p-4 sm:p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto space-y-4">
            <h3 className="text-xl font-bold mb-6 text-industrial-50 border-b border-obsidian-700 pb-2">Edit Member</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1">Name</label>
                <input
                  type="text"
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1">Phone</label>
                <input
                  type="tel"
                  value={formData.phone || ''}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1">Email</label>
                <input
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-industrial-400 uppercase mb-1">Blood Group</label>
              <input
                type="text"
                value={formData.bloodGroup || ''}
                onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })}
                className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
              />
            </div>

            <div className="pt-2">
              <label className="flex items-center space-x-3 cursor-pointer">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={formData.is_active ?? true}
                    onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-6 bg-obsidian-900 border border-obsidian-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-obsidian-400 after:border-obsidian-400 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-electric-500 peer-checked:border-electric-500 peer-checked:after:bg-white"></div>
                </div>
                <span className="text-sm font-bold text-industrial-300 uppercase tracking-widest">
                  {formData.is_active !== false ? 'Active Member' : 'Inactive Member'}
                </span>
              </label>
            </div>

            <div className="mt-8 pt-4 border-t border-obsidian-700 flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                disabled={submitting}
                className="px-4 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded hover:text-industrial-50 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={submitting}
                className="px-4 py-2 bg-electric-500 text-white rounded hover:bg-electric-600 text-sm font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    SAVING...
                  </>
                ) : (
                  'SAVE CHANGES'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Reminder Modal (Automated mode only) */}
      <BulkReminderModal
        isOpen={showBulkModal && isAutomatedMode}
        loading={loadingBulkPreview}
        sending={sendingBulk}
        preview={bulkPreview}
        error={bulkPreviewError}
        selectedIds={selectedBulkIds}
        onToggleMember={(memberId) => {
          setSelectedBulkIds(prev => {
            const next = new Set(prev);
            if (next.has(memberId)) next.delete(memberId);
            else next.add(memberId);
            return next;
          });
        }}
        onSetSelectedIds={setSelectedBulkIds}
        onRetry={openBulkRemindModal}
        onClose={() => setShowBulkModal(false)}
        onSend={handleSendBulkReminders}
      />

      {/* Member Detail Modal */}
      {selectedMemberId && (
        <MemberDetail
          memberId={selectedMemberId}
          onClose={() => setSelectedMemberId(null)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-obsidian-900/80 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-2xl p-8 max-w-sm w-full text-center">
            <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 border border-red-500/20">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h3 className="text-xl font-bold text-industrial-50 uppercase tracking-wider mb-2">Delete Member?</h3>
            <p className="text-industrial-400 text-sm mb-8 leading-relaxed">
              This action cannot be undone. All subscription and payment history for this member will be permanently removed.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setMemberToDelete(null);
                }}
                className="px-4 py-2.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-widest hover:text-industrial-50 transition-colors"
              >
                CANCEL
              </button>
              <button
                onClick={confirmDelete}
                className="px-4 py-2.5 bg-red-600 text-white rounded text-xs font-bold uppercase tracking-widest hover:bg-red-700 transition-shadow shadow-lg shadow-red-600/20"
              >
                DELETE
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
