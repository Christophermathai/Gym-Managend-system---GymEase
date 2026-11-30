'use client';

import { useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import {
  X,
  Phone,
  Copy,
  Check,
  Mail,
  User,
  Droplets,
  Calendar,
  CreditCard,
  AlertCircle,
  Receipt,
  RotateCcw,
  Trash2,
  Loader2,
} from 'lucide-react';
import { formatDate, formatCurrency } from '@/app/lib/utils';
import LottieLoader from './LottieLoader';
import { ConfirmDialog } from './ConfirmDialog';

interface MemberDetailProps {
  memberId: string;
  onClose: () => void;
}

interface Member {
  id: string;
  name: string;
  phone: string;
  email?: string;
  gender?: string;
  blood_group?: string;
  is_active: boolean;
  created_at: number;
}

interface Subscription {
  id: string;
  member_id: string;
  fee_plan_id: string;
  start_date: number;
  end_date: number;
  status: string;
  plan_name: string;
  duration: number;
  monthly_fee: number;
}

interface Payment {
  id: string;
  member_id: string;
  subscription_id: string;
  amount: number;
  amount_due?: number;
  balance?: number;
  status?: string;
  payment_type: string;
  payment_mode: string;
  transaction_id: string;
  payment_date: number;
  notes: string;
  is_active: boolean | number;
}

export function MemberDetail({ memberId, onClose }: MemberDetailProps) {
  const { token } = useAuth();
  const [member, setMember] = useState<Member | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmPaymentId, setConfirmPaymentId] = useState<string | null>(null);
  const [confirmPaymentActive, setConfirmPaymentActive] = useState(true);
  const [clearingBalance, setClearingBalance] = useState(false);
  const [mobileTab, setMobileTab] = useState<'overview' | 'payments'>('overview');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [togglingPayment, setTogglingPayment] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetchMemberDetails();
  }, [memberId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmPaymentId) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmPaymentId, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchMemberDetails = async () => {
    try {
      setLoading(true);
      const response = await fetch(`/api/members/${memberId}`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (response.ok) {
        const data = await response.json();
        setMember(data.member);
        setSubscription(data.subscription);
      } else {
        toast.error('Failed to load member details');
      }

      // Fetch payments
      const paymentsResponse = await fetch(`/api/payments?memberId=${memberId}&includeInactive=true`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (paymentsResponse.ok) {
        const paymentsData = await paymentsResponse.json();
        setPayments(Array.isArray(paymentsData) ? paymentsData : []);
      }
    } catch (error) {
      console.error('Error fetching member details:', error);
      toast.error('Error loading member details');
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePayment = async (paymentId: string, currentlyActive: boolean | number) => {
    const isActive = currentlyActive === true || currentlyActive === 1;
    setConfirmPaymentId(paymentId);
    setConfirmPaymentActive(isActive);
  };

  const executeTogglePayment = async () => {
    if (!confirmPaymentId || togglingPayment) return;
    try {
      setTogglingPayment(true);
      const response = await fetch('/api/payments', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ id: confirmPaymentId, is_active: !confirmPaymentActive }),
      });
      if (response.ok) {
        toast.success(confirmPaymentActive ? 'Payment removed from totals' : 'Payment restored');
        fetchMemberDetails();
      } else {
        toast.error('Failed to update payment');
      }
    } catch {
      toast.error('Error updating payment');
    } finally {
      setTogglingPayment(false);
      setConfirmPaymentId(null);
    }
  };

  const handleCopyPhone = async () => {
    if (!member?.phone) return;
    try {
      await navigator.clipboard?.writeText(member.phone);
      setCopiedPhone(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedPhone(false), 1800);
      toast.success('Phone number copied');
    } catch {
      toast.error('Unable to copy phone number');
    }
  };

  const handleClearBalance = async () => {
    const activePayments = payments.filter((p) => p.is_active === true || p.is_active === 1 || p.is_active === undefined);
    const partialPayments = activePayments.filter((p) => p.status === 'partial');
    if (partialPayments.length === 0) {
      toast.error('No outstanding balance found');
      return;
    }

    const activePartial = partialPayments[0];
    const outstandingAmount = activePartial.balance || 0;
    if (outstandingAmount <= 0) {
      toast.error('No outstanding balance to clear');
      return;
    }

    try {
      setClearingBalance(true);
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          memberId: member?.id,
          amount: outstandingAmount,
          amount_due: outstandingAmount,
          paymentType: 'other',
          paymentMode: 'cash',
          paymentDate: Date.now(),
          notes: 'Cleared outstanding balance',
          settlePaymentId: activePartial.id,
        }),
      });

      if (response.ok) {
        toast.success('Balance cleared and payment recorded');
        fetchMemberDetails();
      } else {
        toast.error('Failed to clear balance');
      }
    } catch (error) {
      console.error('Error clearing balance:', error);
      toast.error('Error clearing balance');
    } finally {
      setClearingBalance(false);
    }
  };

  if (loading) {
    return (
      <div className="fixed inset-0 bg-obsidian-900/80 flex items-center justify-center z-50 backdrop-blur-sm p-4">
        <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg p-6 max-w-sm w-full shadow-2xl">
          <div className="flex justify-center items-center min-h-[200px]">
            <AnimatePresence>
              <LottieLoader size={96} key="member-detail-loader" />
            </AnimatePresence>
          </div>
        </div>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="fixed inset-0 bg-obsidian-900/80 flex items-center justify-center z-50 backdrop-blur-sm">
        <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg p-8 max-w-2xl w-full mx-4 shadow-2xl text-center">
          <p className="text-red-500 font-bold uppercase tracking-widest text-sm mb-4">[ MEMBER NOT FOUND ]</p>
          <button
            onClick={onClose}
            className="px-6 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider hover:text-industrial-50 transition-colors"
          >
            CLOSE
          </button>
        </div>
      </div>
    );
  }

  const activePayments = payments.filter((p) => p.is_active === true || p.is_active === 1 || p.is_active === undefined);
  const activePaymentCount = activePayments.length;
  const partialPayments = activePayments.filter((p) => p.status === 'partial');
  const totalPartialBalance = partialPayments.reduce((sum, p) => sum + (p.balance || 0), 0);
  const totalPartialDue = partialPayments.reduce((sum, p) => sum + (p.amount_due || 0), 0);
  const totalPaid = activePayments.reduce((sum, p) => sum + (p.amount || 0), 0);

  const daysRemaining = subscription
    ? Math.ceil((subscription.end_date - Date.now()) / (1000 * 60 * 60 * 24))
    : null;

  const memberInitials =
    member.name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'M';

  const totalDurationMs = subscription ? subscription.end_date - subscription.start_date : 0;
  const remainingMs = subscription ? subscription.end_date - Date.now() : 0;
  const subscriptionProgress =
    subscription && totalDurationMs > 0
      ? Math.max(0, Math.min(100, Math.round((remainingMs / totalDurationMs) * 100)))
      : subscription && remainingMs > 0
        ? 100
        : 0;

  return (
    <>
      {/* Mobile Bottom Sheet (< 768px) */}
      <div
        className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-obsidian-950/75 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          onClick={(e) => e.stopPropagation()}
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: 'spring', damping: 32, stiffness: 380 }}
          className="w-full h-[94dvh] max-h-[94dvh] bg-obsidian-900 border-t border-obsidian-600/80 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Sticky Sheet Handle & Header Bar */}
          <div className="shrink-0 px-4 pt-2.5 pb-3 border-b border-obsidian-700/80 bg-obsidian-900">
            <div className="w-10 h-1 rounded-full bg-obsidian-600 mx-auto mb-2.5" />
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-industrial-400">
                  MEMBER DOSSIER
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                    member.is_active
                      ? 'bg-electric-500/10 border-electric-500/30 text-electric-500'
                      : 'bg-red-500/10 border-red-500/30 text-red-500'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      member.is_active ? 'bg-electric-500' : 'bg-red-500'
                    }`}
                  />
                  {member.is_active ? 'Active' : 'Inactive'}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close member details"
                className="h-11 w-11 -mr-2 flex items-center justify-center rounded-xl text-industrial-400 hover:text-industrial-50 hover:bg-obsidian-800 active:scale-95 transition-all shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Single Scrollable Mobile Body */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-4 custom-scrollbar">
            {/* Hero Member Identity Block */}
            <div className="bg-obsidian-800 border border-obsidian-700 rounded-xl p-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`h-12 w-12 rounded-xl shrink-0 flex items-center justify-center font-bold text-base tracking-tight border ${
                    member.is_active
                      ? 'bg-electric-500/15 border-electric-500/30 text-electric-500'
                      : 'bg-red-500/15 border-red-500/30 text-red-500'
                  }`}
                >
                  {memberInitials}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-bold text-industrial-50 tracking-tight leading-snug break-words">
                    {member.name}
                  </h2>
                  <p className="font-mono text-sm text-industrial-300 tabular-nums mt-0.5 break-all">
                    {member.phone}
                  </p>
                  <p className="text-[11px] font-mono text-industrial-400 mt-0.5">
                    Member since {formatDate(member.created_at)}
                  </p>
                </div>
              </div>

              {/* One-Tap Quick Actions */}
              <div className="grid grid-cols-2 gap-2.5 mt-3.5">
                <a
                  href={`tel:${member.phone}`}
                  className="min-h-[44px] px-3 bg-electric-500 hover:bg-electric-600 text-white active:scale-[0.98] rounded-lg font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all"
                >
                  <Phone className="w-4 h-4 shrink-0" />
                  <span>Call</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyPhone}
                  className="min-h-[44px] px-3 bg-obsidian-900 border border-obsidian-600 text-industrial-100 hover:border-industrial-400 active:scale-[0.98] rounded-lg font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all"
                >
                  {copiedPhone ? (
                    <>
                      <Check className="w-4 h-4 shrink-0 text-green-500" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 shrink-0" />
                      <span>Copy Phone</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* 3-Up Compact KPI Strip */}
            <div className="grid grid-cols-3 divide-x divide-obsidian-700/80 bg-obsidian-800 border border-obsidian-700 rounded-xl overflow-hidden">
              <div className="p-3 min-w-0">
                <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                  PLAN LEFT
                </p>
                <p
                  className={`text-sm min-[380px]:text-base font-mono font-bold tabular-nums truncate mt-1 ${
                    daysRemaining === null
                      ? 'text-industrial-400'
                      : daysRemaining > 30
                        ? 'text-green-500'
                        : daysRemaining > 0
                          ? 'text-steelgold-500'
                          : 'text-red-500'
                  }`}
                >
                  {daysRemaining !== null ? (daysRemaining > 0 ? `${daysRemaining}d` : 'EXPIRED') : 'NONE'}
                </p>
              </div>
              <div className="p-3 min-w-0">
                <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                  PAID
                </p>
                <p className="text-sm min-[380px]:text-base font-mono font-bold tabular-nums truncate mt-1 text-green-500">
                  {formatCurrency(totalPaid)}
                </p>
              </div>
              <div className="p-3 min-w-0">
                <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                  DUE
                </p>
                <p
                  className={`text-sm min-[380px]:text-base font-mono font-bold tabular-nums truncate mt-1 ${
                    totalPartialBalance > 0 ? 'text-red-500' : 'text-industrial-400'
                  }`}
                >
                  {formatCurrency(totalPartialBalance)}
                </p>
              </div>
            </div>

            {/* Segmented Control */}
            <div
              role="tablist"
              aria-label="Member dossier sections"
              className="grid grid-cols-2 gap-1 p-1 bg-obsidian-800 border border-obsidian-700 rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'overview'}
                onClick={() => setMobileTab('overview')}
                className={`min-h-[44px] px-3 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                  mobileTab === 'overview'
                    ? 'bg-obsidian-900 text-industrial-50 border border-obsidian-600 shadow-sm'
                    : 'text-industrial-400 hover:text-industrial-200 border border-transparent'
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'payments'}
                onClick={() => setMobileTab('payments')}
                className={`min-h-[44px] px-3 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${
                  mobileTab === 'payments'
                    ? 'bg-obsidian-900 text-industrial-50 border border-obsidian-600 shadow-sm'
                    : 'text-industrial-400 hover:text-industrial-200 border border-transparent'
                }`}
              >
                <span>Payments</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums ${
                    mobileTab === 'payments'
                      ? 'bg-electric-500/15 text-electric-500'
                      : 'bg-obsidian-700 text-industrial-300'
                  }`}
                >
                  {payments.length}
                </span>
              </button>
            </div>

            {mobileTab === 'overview' ? (
              <div className="space-y-4">
                {/* Outstanding Balance Action Card */}
                {totalPartialBalance > 0 && (
                  <div className="bg-orange-500/10 border border-orange-500/35 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-orange-500 shrink-0" />
                        <h3 className="text-xs font-bold uppercase tracking-wider text-industrial-100 truncate">
                          Outstanding Balance
                        </h3>
                      </div>
                      <span className="font-mono text-lg font-bold text-red-500 tabular-nums shrink-0">
                        {formatCurrency(totalPartialBalance)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs font-mono text-industrial-300 pt-1">
                      <div className="min-w-0 truncate">
                        <span className="text-industrial-400">Paid: </span>
                        <span className="text-green-500 font-semibold tabular-nums">
                          {formatCurrency(totalPaid)}
                        </span>
                      </div>
                      <div className="min-w-0 truncate text-right">
                        <span className="text-industrial-400">Owed: </span>
                        <span className="text-steelgold-500 font-semibold tabular-nums">
                          {formatCurrency(totalPartialDue)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleClearBalance}
                      disabled={clearingBalance}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition-all"
                    >
                      {clearingBalance && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                      <span>{clearingBalance ? 'Clearing Balance...' : 'Clear Balance'}</span>
                    </button>
                  </div>
                )}

                {/* Subscription Plan Card */}
                {subscription ? (
                  <div className="bg-obsidian-800 border border-obsidian-700 rounded-xl p-4 space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-industrial-400 mb-1">
                          Active Fee Plan
                        </p>
                        <h3 className="text-base font-bold text-steelgold-500 uppercase tracking-tight break-words">
                          {subscription.plan_name}
                        </h3>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border shrink-0 ${
                          subscription.status === 'active'
                            ? 'bg-green-500/10 border-green-500/30 text-green-500'
                            : subscription.status === 'expiring_soon'
                              ? 'bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500'
                              : 'bg-red-500/10 border-red-500/30 text-red-500'
                        }`}
                      >
                        {subscription.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1 min-w-0">
                        <span className="text-xl font-mono font-bold text-industrial-50 tabular-nums">
                          {formatCurrency(subscription.monthly_fee)}
                        </span>
                        <span className="text-xs font-mono text-industrial-400">/ mo</span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-obsidian-900 border border-obsidian-600 text-[11px] font-mono font-semibold text-industrial-200 uppercase shrink-0">
                        {subscription.duration} mo
                      </span>
                    </div>

                    {daysRemaining !== null && (
                      <div className="space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-obsidian-700 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              daysRemaining > 30
                                ? 'bg-green-500'
                                : daysRemaining > 0
                                  ? 'bg-steelgold-500'
                                  : 'bg-red-500'
                            }`}
                            style={{ width: `${subscriptionProgress}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="text-industrial-400">Plan Time Remaining</span>
                          <span
                            className={`font-semibold tabular-nums ${
                              daysRemaining > 30
                                ? 'text-green-500'
                                : daysRemaining > 0
                                  ? 'text-steelgold-500'
                                  : 'text-red-500'
                            }`}
                          >
                            {daysRemaining > 0 ? `${daysRemaining} days left` : 'Expired'}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-obsidian-700/70">
                      <div className="min-w-0">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400">
                          Start Date
                        </p>
                        <p className="font-mono text-xs text-industrial-200 tabular-nums mt-0.5 truncate">
                          {formatDate(subscription.start_date)}
                        </p>
                      </div>
                      <div className="min-w-0 text-right">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400">
                          End Date
                        </p>
                        <p className="font-mono text-xs text-industrial-200 tabular-nums mt-0.5 truncate">
                          {formatDate(subscription.end_date)}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-obsidian-800 border border-red-500/30 rounded-xl p-4 flex items-center gap-3">
                    <CreditCard className="w-5 h-5 text-red-500 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-wider text-red-500">
                        No Active Fee Plan
                      </p>
                      <p className="text-xs text-industrial-400 mt-0.5">
                        Record a payment to assign a membership plan.
                      </p>
                    </div>
                  </div>
                )}

                {/* Member Profile Details List */}
                <div className="space-y-2">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-widest text-industrial-400 px-0.5">
                    Profile Details
                  </p>
                  <div className="bg-obsidian-800 border border-obsidian-700 rounded-xl divide-y divide-obsidian-700/70">
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="flex items-center gap-2.5 text-industrial-400 shrink-0">
                        <Mail className="w-4 h-4" />
                        <span className="text-xs font-medium">Email</span>
                      </div>
                      <span className="font-mono text-xs text-industrial-200 text-right break-all">
                        {member.email || 'Not provided'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="flex items-center gap-2.5 text-industrial-400 shrink-0">
                        <User className="w-4 h-4" />
                        <span className="text-xs font-medium">Gender</span>
                      </div>
                      <span className="text-xs font-semibold text-industrial-200 capitalize text-right">
                        {member.gender || 'Not specified'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="flex items-center gap-2.5 text-industrial-400 shrink-0">
                        <Droplets className="w-4 h-4" />
                        <span className="text-xs font-medium">Blood Group</span>
                      </div>
                      <span className="font-mono text-xs font-semibold text-industrial-200 uppercase text-right">
                        {member.blood_group || 'Not specified'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="flex items-center gap-2.5 text-industrial-400 shrink-0">
                        <Calendar className="w-4 h-4" />
                        <span className="text-xs font-medium">Joined</span>
                      </div>
                      <span className="font-mono text-xs text-industrial-200 tabular-nums text-right">
                        {formatDate(member.created_at)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {payments && payments.length > 0 ? (
                  <>
                    {/* Compact Payment Summary Strip */}
                    <div className="bg-obsidian-800 border border-obsidian-700 rounded-xl p-3 grid grid-cols-3 gap-2 divide-x divide-obsidian-700/70">
                      <div className="min-w-0 pr-1">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                          Active Total
                        </p>
                        <p className="text-sm font-mono font-bold text-green-500 tabular-nums truncate mt-0.5">
                          {formatCurrency(totalPaid)}
                        </p>
                      </div>
                      <div className="min-w-0 pl-2 pr-1">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                          Active
                        </p>
                        <p className="text-sm font-mono font-bold text-industrial-50 tabular-nums truncate mt-0.5">
                          {activePaymentCount}
                        </p>
                      </div>
                      <div className="min-w-0 pl-2">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-industrial-400 truncate">
                          Latest
                        </p>
                        <p className="text-xs font-mono font-semibold text-industrial-200 tabular-nums truncate mt-1">
                          {formatDate(payments[0]?.payment_date)}
                        </p>
                      </div>
                    </div>

                    {/* Payment Receipt Cards */}
                    <div className="space-y-3">
                      {payments.map((payment) => {
                        const isActive =
                          payment.is_active === true ||
                          payment.is_active === 1 ||
                          payment.is_active === undefined;
                        return (
                          <div
                            key={payment.id}
                            className={`bg-obsidian-800 border border-obsidian-700 rounded-xl p-3.5 space-y-2.5 ${
                              !isActive ? 'opacity-60' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <span
                                className={`text-base font-mono font-bold tabular-nums ${
                                  isActive ? 'text-green-500' : 'text-industrial-400 line-through'
                                }`}
                              >
                                {formatCurrency(payment.amount)}
                              </span>
                              <span className="text-xs font-mono text-industrial-400 tabular-nums shrink-0">
                                {formatDate(payment.payment_date)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-obsidian-900 border border-obsidian-600 text-industrial-200">
                                {payment.payment_type}
                              </span>
                              <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-obsidian-900 border border-obsidian-600 text-industrial-200">
                                {payment.payment_mode}
                              </span>
                              {!isActive && (
                                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-red-500/10 border border-red-500/30 text-red-500">
                                  Removed
                                </span>
                              )}
                            </div>

                            {(payment.transaction_id || payment.notes) && (
                              <div className="space-y-1 pt-0.5">
                                {payment.transaction_id && (
                                  <p className="font-mono text-[11px] text-industrial-400 break-all">
                                    TXN: {payment.transaction_id}
                                  </p>
                                )}
                                {payment.notes && (
                                  <p className="text-xs text-industrial-300 leading-relaxed break-words">
                                    {payment.notes}
                                  </p>
                                )}
                              </div>
                            )}

                            <div className="pt-2 border-t border-obsidian-700/60">
                              <button
                                type="button"
                                onClick={() => handleTogglePayment(payment.id, payment.is_active)}
                                className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors active:scale-[0.98] ${
                                  isActive
                                    ? 'bg-red-500/10 text-red-500 border border-red-500/30 hover:bg-red-500/20'
                                    : 'bg-green-500/10 text-green-500 border border-green-500/30 hover:bg-green-500/20'
                                }`}
                              >
                                {isActive ? (
                                  <>
                                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Remove from Totals</span>
                                  </>
                                ) : (
                                  <>
                                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                    <span>Restore Payment</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="bg-obsidian-800 border border-obsidian-700 rounded-xl py-10 px-4 text-center">
                    <Receipt className="w-8 h-8 text-industrial-500 mx-auto mb-2.5" />
                    <p className="text-xs font-mono uppercase tracking-wider text-industrial-400">
                      No payments recorded yet
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sticky Bottom Action Bar */}
          <div className="shrink-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-obsidian-700/80 bg-obsidian-900/95 backdrop-blur-md">
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] py-2.5 bg-obsidian-800 hover:bg-obsidian-700 text-industrial-100 border border-obsidian-600 rounded-lg text-xs font-bold uppercase tracking-widest active:scale-[0.98] transition-all"
            >
              Close Details
            </button>
          </div>
        </motion.div>
      </div>

      {/* Desktop Modal (>= 768px — untouched) */}
      <div className="hidden md:flex fixed inset-0 bg-obsidian-900/80 items-center justify-center z-50 p-2.5 sm:p-4 backdrop-blur-sm">
        <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg p-4 sm:p-6 lg:p-8 max-w-7xl w-full max-h-[92dvh] overflow-y-auto shadow-2xl flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between mb-4 sm:mb-6 pb-3 sm:pb-4 border-b border-obsidian-700 shrink-0">
            <h2 className="text-xl sm:text-2xl font-bold text-industrial-50 uppercase tracking-wide">Member Details</h2>
            <button
              onClick={onClose}
              className="p-1.5 text-industrial-400 hover:text-industrial-50 transition-colors"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.5fr] gap-5 sm:gap-8 flex-1 min-h-0">
            {/* Left Column: Details & Subscription */}
            <div className="space-y-4 sm:space-y-6 flex flex-col lg:overflow-y-auto lg:pr-2 custom-scrollbar">
              {/* Member Info Card */}
              <div className="bg-obsidian-900 border border-obsidian-700/50 rounded-lg p-4 sm:p-6 border-l-4 border-l-electric-500 relative shrink-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Name</p>
                    <p className="text-xl font-bold text-industrial-50 uppercase">{member.name}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Phone</p>
                    <p className="text-lg font-mono text-industrial-300">{member.phone}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Email</p>
                    <p className="text-sm font-mono text-industrial-300">{member.email || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Gender</p>
                    <p className="text-sm text-industrial-50 uppercase tracking-wider">{member.gender || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Blood Group</p>
                    <p className="text-sm text-industrial-50 uppercase font-mono">{member.blood_group || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Status</p>
                    <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border inline-block ${member.is_active ? 'bg-electric-500/10 border-electric-500/30 text-electric-500' : 'bg-red-500/10 border-red-500/30 text-red-500'}`}>
                      {member.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              </div>

              {totalPartialBalance > 0 && (
                <div className="bg-obsidian-900 border border-obsidian-700/50 rounded-lg p-6 border-l-4 border-l-electric-500 shrink-0">
                  <h3 className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-4">Balance Summary</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="bg-obsidian-800 border border-obsidian-700 rounded-lg p-4">
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-2">Amount Paid</p>
                      <p className="text-lg font-bold text-green-500 font-mono">{formatCurrency(totalPaid)}</p>
                    </div>
                    <div className="bg-obsidian-800 border border-obsidian-700 rounded-lg p-4">
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-2">Total Owed</p>
                      <p className="text-lg font-bold text-steelgold-500 font-mono">{formatCurrency(totalPartialDue)}</p>
                    </div>
                    <div className="bg-obsidian-800 border border-obsidian-700 rounded-lg p-4">
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-2">Balance Due</p>
                      <p className="text-lg font-bold text-red-500 font-mono">{formatCurrency(totalPartialBalance)}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-[10px] text-industrial-400 font-mono uppercase tracking-widest">There is an outstanding balance. Clear it with a single payment record.</p>
                    <button
                      onClick={handleClearBalance}
                      disabled={clearingBalance}
                      className="px-4 py-2 bg-orange-500 text-white text-xs font-bold uppercase tracking-widest rounded-lg hover:bg-orange-600 transition-colors disabled:opacity-50 shadow-lg shadow-orange-500/20"
                    >
                      {clearingBalance ? 'CLEARING...' : 'Clear Balance'}
                    </button>
                  </div>
                </div>
              )}

              {/* Fee Plan Card */}
              {subscription ? (
                <div className="bg-obsidian-900 border border-obsidian-700/50 rounded-lg p-6 border-l-4 border-l-steelgold-500 shrink-0">
                  <h3 className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-4">Fee Plan Subscription</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Plan Name</p>
                      <p className="text-lg font-bold text-steelgold-500 uppercase">{subscription.plan_name}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Monthly Fee</p>
                      <p className="text-lg font-mono font-bold text-industrial-50">{formatCurrency(subscription.monthly_fee)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Duration</p>
                      <p className="text-sm font-mono text-industrial-300">{subscription.duration} MONTHS</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Status</p>
                      <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase tracking-wider border inline-block ${subscription.status === 'active' ? 'bg-green-500/10 border-green-500/30 text-green-500' :
                        subscription.status === 'expiring_soon' ? 'bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500' :
                          'bg-red-500/10 border-red-500/30 text-red-500'
                        }`}>
                        {subscription.status}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6 pt-4 border-t border-obsidian-700/50">
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Start Date</p>
                      <p className="text-sm font-mono text-industrial-300">{formatDate(subscription.start_date)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">End Date</p>
                      <p className="text-sm font-mono text-industrial-300">{formatDate(subscription.end_date)}</p>
                    </div>
                  </div>

                  {daysRemaining !== null && (
                    <div className="mt-6 p-4 rounded bg-obsidian-800 border border-obsidian-600 flex justify-between items-center">
                      <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest">Days Remaining</p>
                      <p className={`text-xl font-mono font-bold ${daysRemaining > 30 ? 'text-green-500' :
                        daysRemaining > 0 ? 'text-steelgold-500' :
                          'text-red-500'
                        }`}>
                        {daysRemaining > 0 ? daysRemaining : 'EXPIRED'}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-obsidian-900 border border-obsidian-700/50 rounded-lg p-6 border-l-4 border-l-red-500 shrink-0">
                  <p className="text-[10px] font-bold text-red-500 uppercase tracking-widest">[ NO ACTIVE FEE PLAN ]</p>
                </div>
              )}
            </div>

            {/* Right Column: Payments */}
            <div className="flex flex-col min-w-0">
              {/* Payments Section */}
              <div className="bg-obsidian-900 border border-obsidian-700/50 rounded-lg p-4 sm:p-6 border-l-4 border-l-green-500 flex-1 flex flex-col h-full min-h-0">
                <h3 className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-4">Payment History</h3>

                {payments && payments.length > 0 ? (
                  <div className="flex flex-col h-full">
                    <div className="overflow-x-auto overflow-y-auto border border-obsidian-600 rounded flex-1 max-h-[50dvh] lg:max-h-none custom-scrollbar">
                      <table className="w-full text-sm">
                        <thead className="bg-obsidian-900 border-b border-obsidian-600 sticky top-0 z-10">
                          <tr>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Date</th>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Amount</th>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Type</th>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Mode</th>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Txn ID</th>
                            <th className="text-left py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Notes</th>
                            <th className="text-right py-3 px-4 font-semibold text-[10px] text-industrial-400 uppercase tracking-widest">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-obsidian-700/50">
                          {payments.map((payment) => {
                            const isActive = payment.is_active === true || payment.is_active === 1 || payment.is_active === undefined;
                            return (
                              <tr key={payment.id} className={`transition-colors group ${isActive ? 'hover:bg-obsidian-700/30' : 'opacity-40 line-through bg-obsidian-900/30'}`}>
                                <td className="py-3 px-4 font-mono text-xs text-industrial-300">{formatDate(payment.payment_date)}</td>
                                <td className={`py-3 px-4 font-mono font-bold ${isActive ? 'text-green-500' : 'text-industrial-500'}`}>{formatCurrency(payment.amount)}</td>
                                <td className="py-3 px-4">
                                  <span className="px-2 py-0.5 bg-obsidian-700 border border-obsidian-600 text-industrial-300 text-[10px] font-bold uppercase tracking-wider rounded-[2px] inline-block">
                                    {payment.payment_type}
                                  </span>
                                </td>
                                <td className="py-3 px-4">
                                  <span className="px-2 py-0.5 bg-obsidian-700 border border-obsidian-600 text-industrial-300 text-[10px] font-bold uppercase tracking-wider rounded-[2px] inline-block">
                                    {payment.payment_mode}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-industrial-400 text-xs font-mono">{payment.transaction_id || '-'}</td>
                                <td className="py-3 px-4 text-industrial-400 text-xs">{payment.notes || '-'}</td>
                                <td className="py-3 px-4 text-right">
                                  <button
                                    onClick={() => handleTogglePayment(payment.id, payment.is_active)}
                                    className={`px-3 py-1.5 rounded text-xs font-bold tracking-wider transition-colors uppercase opacity-100 lg:opacity-0 lg:group-hover:opacity-100 ${isActive
                                      ? 'bg-red-500/10 text-red-500 border border-red-500/30 hover:bg-red-500/20'
                                      : 'bg-green-500/10 text-green-500 border border-green-500/30 hover:bg-green-500/20'
                                      }`}
                                  >
                                    {isActive ? 'DEL' : 'RESTORE'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Payment Summary */}
                    <div className="mt-6 p-4 rounded bg-obsidian-800 border border-obsidian-600">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        <div>
                          <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Total</p>
                          <p className="text-2xl font-mono font-bold text-green-500">
                            {formatCurrency(totalPaid)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Active Payments</p>
                          <p className="text-2xl font-mono font-bold text-industrial-50">{activePaymentCount}</p>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Latest</p>
                          <p className="text-lg font-mono text-industrial-300">
                            {formatDate(payments[0]?.payment_date)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest font-mono">[ NO PAYMENTS RECORDED YET ]</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Close Button */}
          <div className="mt-5 sm:mt-8 flex justify-end shrink-0">
            <button
              onClick={onClose}
              className="w-full sm:w-auto px-8 py-3 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded text-xs font-bold uppercase tracking-wider hover:text-industrial-50 hover:border-industrial-400 transition-colors"
            >
              CLOSE DETAILS
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={!!confirmPaymentId}
        title={confirmPaymentActive ? 'Remove Payment?' : 'Restore Payment?'}
        message={confirmPaymentActive
          ? 'This payment will be greyed out and excluded from all totals and reports. The linked subscription will be cancelled.'
          : 'This payment will be restored and included in totals again. The linked subscription will be reactivated.'}
        confirmLabel={confirmPaymentActive ? 'REMOVE' : 'RESTORE'}
        loading={togglingPayment}
        variant={confirmPaymentActive ? 'danger' : 'info'}
        onConfirm={executeTogglePayment}
        onCancel={() => setConfirmPaymentId(null)}
      />
    </>
  );
}
