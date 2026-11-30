'use client';

import { useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { toast } from 'sonner';
import { X, ChevronDown, ChevronUp } from 'lucide-react';
import { fetchCachedFeePlans, fetchCachedSettings } from '@/app/lib/clientCache';

interface RecordPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface Member {
  id: string;
  name: string;
  phone: string;
  subscription?: any;
  payments?: any[];
}

interface FeePlan {
  id: string;
  name: string;
  monthly_fee: number;
  admission_fee: number;
  duration: number;
  is_couple_package?: boolean;
}

export function RecordPaymentModal({ isOpen, onClose, onSuccess }: RecordPaymentModalProps) {
  const { token } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [feePlans, setFeePlans] = useState<FeePlan[]>([]);
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [targetYearMonth, setTargetYearMonth] = useState<{ year: number; month: number }>({
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
  });
  const [formData, setFormData] = useState({
    memberId: '',
    subscriptionId: '',
    amountDue: '',
    amountPaid: '',
    feePlanId: '',
    paymentType: 'membership',
    paymentMode: 'cash',
    transactionId: '',
    receiptNo: '',
    paymentDate: Date.now(),
    notes: '',
    coupleMemberId: '',
    settlePaymentId: '',
  });
  const [loading, setLoading] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [memberSearchTerm, setMemberSearchTerm] = useState('');
  const [showMemberDropdown, setShowMemberDropdown] = useState(false);
  const [partnerSearchTerm, setPartnerSearchTerm] = useState('');
  const [showPartnerDropdown, setShowPartnerDropdown] = useState(false);
  const [mobileStep, setMobileStep] = useState<1 | 2>(1);
  const [showOptionalFields, setShowOptionalFields] = useState(false);

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const [showTransactionIdSetting, setShowTransactionIdSetting] = useState<boolean>(true);

  useEffect(() => {
    if (isOpen) {
      fetchMembers();
      fetchFeePlans();
      fetchSettings();
    }
  }, [isOpen]);

  const fetchSettings = async () => {
    try {
      const data = await fetchCachedSettings(token || '');
      if (data && data.show_transaction_id !== undefined) {
        setShowTransactionIdSetting(data.show_transaction_id !== 0);
      }
    } catch {
      // fallback default to true
    }
  };

  const fetchMembers = async () => {
    try {
      setLoadingMembers(true);
      const response = await fetch('/api/members?limit=1000', {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        setMembers(data.members || []);
      }
    } catch (error) {
      toast.error('Failed to load members');
    } finally {
      setLoadingMembers(false);
    }
  };

  const fetchFeePlans = async () => {
    try {
      setLoadingPlans(true);
      const plans = await fetchCachedFeePlans(token || '');
      setFeePlans(plans);
    } catch (error) {
      toast.error('Failed to load fee plans');
    } finally {
      setLoadingPlans(false);
    }
  };

  const handleFeePlanChange = (feePlanId: string) => {
    const plan = feePlans.find(p => p.id === feePlanId);
    if (plan) {
      const hasEverPaidAdmission = selectedMember?.payments?.some(
        (payment: any) => payment.payment_type === 'admission'
      );
      const shouldChargeAdmission = !hasEverPaidAdmission && (plan.admission_fee || 0) > 0;
      const totalAmount = shouldChargeAdmission
        ? plan.monthly_fee + (plan.admission_fee || 0)
        : plan.monthly_fee;

      setFormData(prev => ({
        ...prev,
        feePlanId,
        amountDue: totalAmount.toString(),
        amountPaid: totalAmount.toString(),
      }));
    } else {
      setFormData(prev => ({ ...prev, feePlanId, amountDue: '', amountPaid: '' }));
    }
  };

  const handleMemberChange = (memberId: string) => {
    const member = members.find(m => m.id === memberId);
    setSelectedMember(member || null);
    setMemberSearchTerm(member ? `${member.name} (${member.phone})` : '');
    setShowMemberDropdown(false);

    // Smart Month pre-selection
    const now = new Date();
    if (member?.subscription?.end_date) {
      const endDate = new Date(member.subscription.end_date);
      const diffDays = Math.floor((now.getTime() - endDate.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays > 35) {
        // If member missed payments for > 35 days, default to current month
        setTargetYearMonth({ year: now.getFullYear(), month: now.getMonth() });
      } else {
        // Default to the month of the last subscription end date
        setTargetYearMonth({ year: endDate.getFullYear(), month: endDate.getMonth() });
      }
    } else {
      setTargetYearMonth({ year: now.getFullYear(), month: now.getMonth() });
    }

    setFormData({
      ...formData,
      memberId,
      feePlanId: '',
      amountDue: '',
      amountPaid: '',
      settlePaymentId: '',
    });
  };

  const filteredMembers = members.filter(member =>
    member.name.toLowerCase().includes(memberSearchTerm.toLowerCase()) ||
    member.phone.includes(memberSearchTerm)
  ).slice(0, 3); // Limit to top 3 results

  const filteredPartners = members.filter(m =>
    m.id !== formData.memberId && (
      m.name.toLowerCase().includes(partnerSearchTerm.toLowerCase()) ||
      m.phone.includes(partnerSearchTerm)
    )
  ).slice(0, 3); // Limit to top 3 results

  const handlePartnerChange = (partnerId: string) => {
    const partner = members.find(m => m.id === partnerId);
    setPartnerSearchTerm(partner ? `${partner.name} (${partner.phone})` : '');
    setShowPartnerDropdown(false);
    setFormData({ ...formData, coupleMemberId: partnerId });
  };

  const resetForm = () => {
    const now = new Date();
    setFormData({
      memberId: '',
      subscriptionId: '',
      amountDue: '',
      amountPaid: '',
      feePlanId: '',
      paymentType: 'membership',
      paymentMode: 'cash',
      transactionId: '',
      receiptNo: '',
      paymentDate: Date.now(),
      notes: '',
      coupleMemberId: '',
      settlePaymentId: '',
    });
    setTargetYearMonth({ year: now.getFullYear(), month: now.getMonth() });
    setSelectedMember(null);
    setMemberSearchTerm('');
    setShowMemberDropdown(false);
    setPartnerSearchTerm('');
    setShowPartnerDropdown(false);
    setMobileStep(1);
    setShowOptionalFields(false);
  };

  // Helper calculations for automatic start day and date ranges
  const getMemberStartDay = (
    member: Member | null,
    targetYear: number,
    targetMonth: number
  ): { startDay: number; isResumedToday: boolean } => {
    const now = new Date();
    const todayDay = now.getDate();

    if (!member || !member.subscription?.end_date) {
      return { startDay: todayDay, isResumedToday: true };
    }

    const lastEndDate = new Date(member.subscription.end_date);
    const diffDays = Math.floor((now.getTime() - lastEndDate.getTime()) / (1000 * 60 * 60 * 24));

    // Check if the selected target month & year is the next consecutive month after last subscription
    const expectedNextMonth = (lastEndDate.getMonth() + 1) % 12;
    const expectedNextYear = lastEndDate.getMonth() === 11 ? lastEndDate.getFullYear() + 1 : lastEndDate.getFullYear();

    const isSelectedMonthLastExpiryMonth = (targetYear === lastEndDate.getFullYear() && targetMonth === lastEndDate.getMonth());
    const isSelectedMonthNextMonth = (targetYear === expectedNextYear && targetMonth === expectedNextMonth);

    // If the member has been absent / missed payments for > 35 days AND staff is selecting Current Month or later:
    if (diffDays > 35 && (targetYear > now.getFullYear() || (targetYear === now.getFullYear() && targetMonth >= now.getMonth()))) {
      return { startDay: todayDay, isResumedToday: true };
    }

    // If selecting next renewal month or continuous renewal:
    if (isSelectedMonthLastExpiryMonth || isSelectedMonthNextMonth || diffDays <= 35) {
      return { startDay: lastEndDate.getDate(), isResumedToday: false };
    }

    // Default fallback:
    return { startDay: todayDay, isResumedToday: true };
  };

  const { startDay, isResumedToday } = getMemberStartDay(selectedMember, targetYearMonth.year, targetYearMonth.month);
  const selectedPlan = feePlans.find(p => p.id === formData.feePlanId);
  const durationMonths = selectedPlan ? selectedPlan.duration : 1;

  const daysInSelectedMonth = new Date(targetYearMonth.year, targetYearMonth.month + 1, 0).getDate();
  const actualStartDay = Math.min(startDay, daysInSelectedMonth);
  const computedStartDate = new Date(targetYearMonth.year, targetYearMonth.month, actualStartDay, 12, 0, 0);
  const computedEndDate = new Date(computedStartDate);
  computedEndDate.setMonth(computedEndDate.getMonth() + durationMonths);

  const getMonthOptions = () => {
    const options = [];
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    for (let offset = -6; offset <= 6; offset++) {
      const d = new Date(currentYear, currentMonth + offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();

      let tag = '';
      if (offset === 0) tag = ' (Current Month)';

      if (selectedMember?.subscription?.end_date) {
        const lastEnd = new Date(selectedMember.subscription.end_date);
        if (lastEnd.getFullYear() === y && lastEnd.getMonth() === m) {
          tag = ' ★ (Next Renewal Month)';
        }
      }

      options.push({
        year: y,
        month: m,
        value: `${y}-${m}`,
        label: `${monthNames[m]} ${y}${tag}`,
      });
    }
    return options;
  };

  const handleSubmit = async () => {
    if (!formData.memberId || !formData.amountPaid || !formData.paymentMode) {
      toast.error('Please fill required fields');
      return;
    }

    const amountPaid = parseFloat(formData.amountPaid);
    const amountDue = parseFloat(formData.amountDue) || amountPaid;

    if (amountPaid <= 0) {
      toast.error('Amount paid must be greater than 0');
      return;
    }
    if (amountPaid > amountDue) {
      toast.error('Amount paid cannot exceed total due');
      return;
    }

    try {
      setLoading(true);
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          memberId: formData.memberId,
          subscriptionId: formData.subscriptionId,
          feePlanId: formData.feePlanId,
          amount: amountPaid,
          amount_due: amountDue,
          paymentType: formData.paymentType,
          paymentMode: formData.paymentMode,
          transactionId: formData.transactionId,
          receiptNo: formData.receiptNo,
          paymentDate: formData.paymentDate,
          notes: formData.notes,
          coupleMemberId: formData.coupleMemberId,
          settlePaymentId: formData.settlePaymentId,
          startDate: computedStartDate.getTime(),
        }),
      });

      if (response.ok) {
        const result = await response.json();
        const balance = result.balance || 0;
        if (balance > 0) {
          toast.success(`Payment recorded — ₹${balance.toFixed(2)} balance remaining`);
        } else {
          toast.success('Payment recorded successfully');
        }
        resetForm();
        onSuccess();
        onClose();
      } else {
        toast.error('Failed to record payment');
      }
    } catch (error) {
      toast.error('Error recording payment');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  if (!isOpen) return null;

  const isNewMember = selectedMember && !selectedMember.subscription;
  const admissionFee = isNewMember && selectedPlan ? (selectedPlan.admission_fee || 0) : 0;

  const amountDueNum = parseFloat(formData.amountDue) || 0;
  const amountPaidNum = parseFloat(formData.amountPaid) || 0;
  const balance = Math.max(0, Math.round(((amountDueNum - amountPaidNum) + Number.EPSILON) * 100) / 100);
  const isPartial = amountDueNum > 0 && amountPaidNum < amountDueNum && amountPaidNum > 0;

  return (
    <div className="fixed inset-0 bg-obsidian-900/80 flex items-end md:items-center justify-center z-50 backdrop-blur-sm p-0 md:p-4">
      <div className="bg-obsidian-800 border-t md:border border-obsidian-600 rounded-t-2xl md:rounded-xl shadow-2xl w-full max-w-[56rem] h-[92dvh] md:h-auto max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Sticky Header */}
        <div className="shrink-0 px-4 pt-2.5 pb-3 md:px-6 md:pt-6 md:pb-4 border-b border-obsidian-700 bg-obsidian-800">
          <div className="md:hidden w-10 h-1 bg-obsidian-600 rounded-full mx-auto mb-2.5" />
          <div className="flex items-center justify-between">
            <h3 className="text-lg sm:text-xl font-bold text-industrial-50 uppercase tracking-tight">Record Payment</h3>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close modal"
              className="p-2 hover:bg-obsidian-700 rounded-lg transition-colors group"
            >
              <X className="w-5 h-5 text-obsidian-400 group-hover:text-industrial-50" />
            </button>
          </div>

          {/* Mobile 2-Step Segmented Control */}
          <div className="md:hidden grid grid-cols-2 gap-1 p-1 mt-3 bg-obsidian-900 border border-obsidian-700 rounded-lg">
            <button
              type="button"
              onClick={() => setMobileStep(1)}
              className={`min-h-[38px] px-2.5 rounded-md text-[11px] font-bold uppercase tracking-wider transition-all truncate ${
                mobileStep === 1
                  ? 'bg-obsidian-800 text-industrial-50 border border-obsidian-600 shadow-sm'
                  : 'text-industrial-400 hover:text-industrial-200 border border-transparent'
              }`}
            >
              1. Member &amp; Plan
            </button>
            <button
              type="button"
              onClick={() => setMobileStep(2)}
              className={`min-h-[38px] px-2.5 rounded-md text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all truncate ${
                mobileStep === 2
                  ? 'bg-obsidian-800 text-industrial-50 border border-obsidian-600 shadow-sm'
                  : 'text-industrial-400 hover:text-industrial-200 border border-transparent'
              }`}
            >
              <span>2. Payment</span>
              {amountPaidNum > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-electric-500/15 text-electric-400 font-mono text-[10px] tabular-nums">
                  ₹{amountPaidNum}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 md:px-6 md:py-5 custom-scrollbar">
          <div className="grid gap-5 md:gap-6 lg:grid-cols-[1.05fr_0.95fr]">
            <div className={`${mobileStep === 1 ? 'block' : 'hidden'} md:block space-y-3.5 md:space-y-5`}>
            {/* Member Search Select */}
            <div className="relative">
              <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Member *</label>
              <input
                type="text"
                value={memberSearchTerm}
                onChange={(e) => {
                  setMemberSearchTerm(e.target.value);
                  setShowMemberDropdown(true);
                  if (e.target.value === '') {
                    handleMemberChange('');
                  }
                }}
                onFocus={() => setShowMemberDropdown(true)}
                onBlur={() => setTimeout(() => setShowMemberDropdown(false), 200)}
                placeholder={loadingMembers ? "LOADING MEMBERS..." : "SEARCH BY NAME OR PHONE..."}
                className="w-full px-4 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all placeholder:text-obsidian-500 uppercase tracking-wide"
                disabled={loadingMembers}
              />
              {showMemberDropdown && memberSearchTerm && (
                <div className="absolute z-10 w-full mt-1 bg-obsidian-900 border border-obsidian-600 rounded-lg shadow-xl max-h-60 overflow-y-auto font-mono">
                  {filteredMembers.length > 0 ? (
                    filteredMembers.map((member) => (
                      <div
                        key={member.id}
                        onClick={() => handleMemberChange(member.id)}
                        className="px-4 py-3 hover:bg-obsidian-800 cursor-pointer border-b border-obsidian-800 last:border-0 transition-colors"
                      >
                        <div className="font-bold text-industrial-50">{member.name}</div>
                        <div className="text-xs text-obsidian-400 mt-1">{member.phone} {member.subscription ? '' : <span className="text-electric-500 ml-2 font-sans uppercase tracking-widest text-[10px]">• New Member</span>}</div>
                      </div>
                    ))
                  ) : (
                    <div className="px-4 py-4 text-xs text-obsidian-400 text-center uppercase tracking-widest">[ NO MEMBERS FOUND ]</div>
                  )}
                </div>
              )}
            </div>

            {/* Member Status Indicator */}
            {selectedMember && (() => {
              const sub = selectedMember.subscription;
              const isExpired = sub && (sub.status === 'expired' || sub.end_date < Date.now());

              return (
                <div className={`p-3.5 rounded-lg border text-xs font-mono transition-all ${!sub ? 'bg-yellow-500/10 border-yellow-500/30' :
                  isExpired ? 'bg-red-500/10 border-red-500/30' :
                    'bg-electric-500/10 border-electric-500/30'
                  }`}>
                  <p className={`font-bold uppercase tracking-wider text-[11px] ${!sub ? 'text-yellow-400' :
                    isExpired ? 'text-red-400' :
                      'text-electric-400'
                    }`}>
                    {!sub ? '★ New Member — First Time Payment' :
                      isExpired ? '⚠ Expired Member — Renewal Required' :
                        '✓ Existing Member — Renewal (No Admission Fee)'}
                  </p>
                  {sub && (
                    <p className="text-industrial-300 mt-1.5">
                      {isExpired ? 'Last Plan: ' : 'Current Plan: '}
                      <span className="text-industrial-50 font-bold">{sub.plan_name}</span>
                      {isExpired && sub.end_date && (
                        <span className="ml-2 text-red-400/80">
                          (Expired {new Date(sub.end_date).toLocaleDateString()})
                        </span>
                      )}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Settle Balance Banner */}
            {(() => {
              const partialPayments = selectedMember?.payments?.filter((p: any) => p.status === 'partial') || [];
              if (partialPayments.length === 0) return null;
              const activePartial = partialPayments[0];

              if (formData.settlePaymentId === activePartial.id) return null;

              return (
                <div className="bg-red-500/10 border border-red-500/30 p-3.5 rounded-lg flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold text-red-500 uppercase tracking-widest flex items-center gap-1.5">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z"></path></svg>
                      Outstanding Balance
                    </p>
                    <p className="text-xs text-red-400 mt-0.5 font-mono">Unpaid balance: <span className="font-bold text-red-300">₹{activePartial.balance.toFixed(2)}</span></p>
                  </div>
                  <button
                    onClick={() => {
                      setFormData({
                        ...formData,
                        feePlanId: '',
                        amountDue: activePartial.balance.toString(),
                        amountPaid: activePartial.balance.toString(),
                        paymentType: 'other',
                        notes: 'Settling balance for previous payment',
                        settlePaymentId: activePartial.id
                      });
                    }}
                    className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-md transition-colors shadow-md shadow-red-500/20"
                  >
                    SETTLE BALANCE
                  </button>
                </div>
              );
            })()}

            {/* Fee Plan Select */}
            <div>
              <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Fee Plan *</label>
              <select
                value={formData.feePlanId}
                onChange={(e) => handleFeePlanChange(e.target.value)}
                className="w-full px-4 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all"
                disabled={loadingPlans || !formData.memberId}
              >
                <option value="">
                  {loadingPlans ? 'LOADING PLANS...' : 'SELECT A FEE PLAN'}
                </option>
                {feePlans.map((plan) => (
                  <option key={plan.id} value={plan.id} className="font-mono">
                    {plan.name} — ₹{plan.monthly_fee} ({plan.duration} month{plan.duration > 1 ? 's' : ''})
                  </option>
                ))}
              </select>
            </div>

            {/* Target Membership Month */}
            {formData.paymentType === 'membership' && (
              <div className="bg-obsidian-900 border border-obsidian-700/80 p-4 rounded-lg space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-[10px] font-bold text-industrial-300 uppercase tracking-wider">
                    Target Membership Month *
                  </label>
                  <div className="flex gap-1.5">
                    {selectedMember?.subscription?.end_date && (() => {
                      const lastEnd = new Date(selectedMember.subscription.end_date);
                      return (
                        <button
                          type="button"
                          onClick={() => setTargetYearMonth({ year: lastEnd.getFullYear(), month: lastEnd.getMonth() })}
                          className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 bg-electric-500/10 hover:bg-electric-500/20 text-electric-400 border border-electric-500/30 rounded transition-colors"
                        >
                          ⚡ Next Renewal
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => {
                        const now = new Date();
                        setTargetYearMonth({ year: now.getFullYear(), month: now.getMonth() });
                      }}
                      className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 bg-obsidian-700 hover:bg-obsidian-600 text-industrial-300 rounded transition-colors"
                    >
                      📅 Current Month
                    </button>
                  </div>
                </div>

                <select
                  value={`${targetYearMonth.year}-${targetYearMonth.month}`}
                  onChange={(e) => {
                    const [y, m] = e.target.value.split('-').map(Number);
                    setTargetYearMonth({ year: y, month: m });
                  }}
                  className="w-full px-4 py-2 bg-obsidian-800 border border-obsidian-600 rounded-md text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all"
                >
                  {getMonthOptions().map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <div className="p-3 bg-obsidian-800/80 rounded-md border border-obsidian-700/80 font-mono space-y-1">
                  <div className="flex justify-between items-center text-industrial-300">
                    <span className="uppercase text-[9px] font-bold tracking-widest text-industrial-400">AUTOMATIC COVERAGE:</span>
                    <span className="text-[9px] text-electric-400 font-bold uppercase">Starts on Day {actualStartDay}</span>
                  </div>
                  <div className="flex justify-between items-center font-bold text-xs pt-1 border-t border-obsidian-700/80">
                    <span className="text-electric-400">{computedStartDate.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                    <span className="text-obsidian-400">➔</span>
                    <span className="text-electric-400">{computedEndDate.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                  </div>
                  <p className="text-[9px] text-industrial-400 tracking-wider pt-0.5">
                    * Day {actualStartDay} {isResumedToday ? "(Today's date for resumed member)" : "(Carried over from last renewal)"}. Duration: {durationMonths} month{durationMonths > 1 ? 's' : ''}.
                  </p>
                </div>
              </div>
            )}

            {/* Fee Breakdown */}
            {formData.feePlanId && selectedPlan && selectedMember && (
              <div className="bg-obsidian-900 border border-obsidian-700/80 p-3.5 rounded-lg">
                <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-2">Fee Breakdown</p>
                <div className="space-y-1.5 text-xs font-mono">
                  <div className="flex justify-between text-industrial-300">
                    <span>Monthly Fee:</span>
                    <span className="font-bold text-industrial-50">₹{selectedPlan.monthly_fee}</span>
                  </div>
                  {isNewMember && admissionFee > 0 && (
                    <div className="flex justify-between text-yellow-400">
                      <span>Admission Fee (New Member):</span>
                      <span className="font-bold">₹{admissionFee}</span>
                    </div>
                  )}
                  <div className="border-t border-obsidian-700 pt-1.5 mt-1.5 flex justify-between font-bold text-electric-400 text-sm">
                    <span>TOTAL DUE:</span>
                    <span>₹{selectedPlan.monthly_fee + admissionFee}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Couple Package Partner Selection */}
            {!!feePlans.find(plan => plan.id === formData.feePlanId)?.is_couple_package && (
              <div className="bg-purple-500/10 border border-purple-500/30 p-4 rounded-lg space-y-3">
                <label className="block text-[10px] font-bold text-purple-400 uppercase tracking-widest">
                  Select Partner (Couple Package) *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={partnerSearchTerm}
                    onChange={(e) => {
                      setPartnerSearchTerm(e.target.value);
                      setShowPartnerDropdown(true);
                      if (e.target.value === '') {
                        handlePartnerChange('');
                      }
                    }}
                    onFocus={() => setShowPartnerDropdown(true)}
                    onBlur={() => setTimeout(() => setShowPartnerDropdown(false), 200)}
                    placeholder="SEARCH PARTNER BY NAME OR PHONE..."
                    className="w-full px-4 py-2.5 bg-obsidian-900 border border-purple-500/30 rounded-lg text-industrial-50 focus:border-purple-500 focus:outline-none font-mono text-sm transition-all placeholder:text-obsidian-500 uppercase tracking-wide"
                    required={!formData.coupleMemberId}
                  />
                  {showPartnerDropdown && partnerSearchTerm && (
                    <div className="absolute z-10 w-full mt-1 bg-obsidian-900 border border-purple-500/30 rounded-lg shadow-xl max-h-60 overflow-y-auto font-mono">
                      {filteredPartners.length > 0 ? (
                        filteredPartners.map((partner) => (
                          <div
                            key={partner.id}
                            onClick={() => handlePartnerChange(partner.id)}
                            className="px-4 py-3 hover:bg-obsidian-800 cursor-pointer border-b border-obsidian-800 last:border-0 transition-colors"
                          >
                            <div className="font-bold text-industrial-50">{partner.name}</div>
                            <div className="text-xs text-purple-400 mt-1">{partner.phone}</div>
                          </div>
                        ))
                      ) : (
                        <div className="px-4 py-4 text-xs text-obsidian-400 text-center uppercase tracking-widest">[ NO PARTNER FOUND ]</div>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-purple-400/80 font-mono leading-relaxed uppercase tracking-wide">
                  Note: Split 50/50 between <span className="text-industrial-50">{selectedMember?.name}</span> and partner.
                </p>
              </div>
            )}
          </div>

          <div className={`${mobileStep === 2 ? 'block' : 'hidden'} md:block space-y-3.5 md:space-y-5`}>
            {/* Payment Financial Summary Card */}
            <div className="bg-obsidian-900 border border-obsidian-700/80 p-3.5 md:p-4 rounded-lg space-y-3">
              <div className="flex justify-between items-center pb-2 border-b border-obsidian-800">
                <span className="text-[10px] font-bold text-industrial-300 uppercase tracking-wider">Payment Breakdown</span>
                {isPartial && (
                  <span className="text-[9px] font-bold text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded border border-orange-500/30 uppercase tracking-wider">
                    Partial Payment
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Total Due (₹) *</label>
                  <input
                    type="number"
                    value={formData.amountDue}
                    onChange={(e) => setFormData({ ...formData, amountDue: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-800 border border-obsidian-600 rounded-md text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm"
                    placeholder="0.00"
                    step="0.01"
                    min="0"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Amount Paid (₹) *</label>
                  <input
                    type="number"
                    value={formData.amountPaid}
                    onChange={(e) => setFormData({ ...formData, amountPaid: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-800 border border-obsidian-600 rounded-md text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm"
                    placeholder="0.00"
                    step="0.01"
                    min="0"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-1">Balance (₹)</label>
                  <div className={`w-full px-3 py-2 rounded-md border font-bold text-sm font-mono flex items-center h-[38px] ${balance > 0
                    ? 'bg-red-500/10 border-red-500/30 text-red-400'
                    : 'bg-green-500/10 border-green-500/30 text-green-400'
                    }`}>
                    ₹{balance.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* Payment Mode */}
            <div>
              <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Payment Mode *</label>
              <select
                value={formData.paymentMode}
                onChange={(e) => setFormData({ ...formData, paymentMode: e.target.value })}
                className="w-full px-4 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all"
              >
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>

            {/* Mobile Toggle for Optional Fields */}
            <button
              type="button"
              onClick={() => setShowOptionalFields((prev) => !prev)}
              className="md:hidden w-full min-h-[40px] px-3 py-2 bg-obsidian-900 border border-obsidian-700 rounded-lg text-[11px] font-bold uppercase tracking-wider text-industrial-300 flex items-center justify-between hover:border-obsidian-500 transition-colors"
            >
              <span>{showOptionalFields ? 'Hide optional details' : '+ Optional details (Txn ID, Receipt, Notes)'}</span>
              {showOptionalFields ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
            </button>

            <div className={`${showOptionalFields ? 'block' : 'hidden'} md:block space-y-3.5 md:space-y-5`}>
              {/* Transaction ID — Conditionally rendered based on settings */}
              {showTransactionIdSetting && (
                <div>
                  <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Transaction ID</label>
                  <input
                    type="text"
                    value={formData.transactionId}
                    onChange={(e) => setFormData({ ...formData, transactionId: e.target.value })}
                    className="w-full px-4 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all placeholder:text-obsidian-500 uppercase tracking-wide"
                    placeholder="TRANSACTION ID (OPTIONAL)"
                  />
                </div>
              )}

              {/* Receipt No & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Receipt No</label>
                  <input
                    type="text"
                    value={formData.receiptNo}
                    onChange={(e) => setFormData({ ...formData, receiptNo: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all placeholder:text-obsidian-500 uppercase tracking-wide"
                    placeholder="RECEIPT NO (OPTIONAL)"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-industrial-300 uppercase tracking-wider mb-1.5">Notes</label>
                  <input
                    type="text"
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded-lg text-industrial-50 focus:border-electric-500 focus:outline-none font-mono text-sm transition-all placeholder:text-obsidian-500 uppercase tracking-wide"
                    placeholder="ADDITIONAL NOTES"
                  />
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:py-4 border-t border-obsidian-700 bg-obsidian-800 flex items-center justify-between md:justify-end gap-2.5 sm:gap-3">
          {mobileStep === 1 ? (
            <button
              type="button"
              onClick={handleClose}
              disabled={loading}
              className="md:hidden flex-1 min-h-[44px] px-4 py-2.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded-lg text-xs font-bold uppercase tracking-wider hover:text-industrial-50 transition-colors disabled:opacity-50"
            >
              CANCEL
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileStep(1)}
              disabled={loading}
              className="md:hidden min-h-[44px] px-4 py-2.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded-lg text-xs font-bold uppercase tracking-wider hover:text-industrial-50 transition-colors disabled:opacity-50"
            >
              BACK
            </button>
          )}

          {/* Desktop Cancel Button */}
          <button
            type="button"
            onClick={handleClose}
            disabled={loading}
            className="hidden md:inline-flex px-6 py-2.5 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded-lg text-xs font-bold uppercase tracking-wider hover:text-industrial-50 transition-colors disabled:opacity-50"
          >
            CANCEL
          </button>

          {mobileStep === 1 && (
            <button
              type="button"
              onClick={() => setMobileStep(2)}
              className="md:hidden flex-1 min-h-[44px] px-4 py-2.5 bg-electric-500 hover:bg-electric-600 text-white rounded-lg text-xs font-bold uppercase tracking-wider transition-colors shadow-lg shadow-electric-500/20"
            >
              NEXT: PAYMENT
            </button>
          )}

          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            className={`${mobileStep === 2 ? 'flex-1 md:flex-initial flex items-center justify-center' : 'hidden md:inline-flex items-center justify-center'} min-h-[44px] md:min-h-0 px-6 py-2.5 text-white rounded-lg text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-50 shadow-lg ${isPartial ? 'bg-orange-500 hover:bg-orange-600 shadow-orange-500/20' : 'bg-electric-500 hover:bg-electric-600 shadow-electric-500/20'
              }`}
          >
            {loading ? 'RECORDING...' : isPartial ? 'RECORD PARTIAL PAYMENT' : 'RECORD PAYMENT'}
          </button>
        </div>
      </div>
    </div>
  );
}
