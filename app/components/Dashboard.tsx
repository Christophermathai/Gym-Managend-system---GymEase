'use client';

import { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { fetchCachedSettings, invalidateSettingsCache, subscribeSettingsCacheInvalidation } from '@/app/lib/clientCache';
import { useAuth } from './AuthContext';
import { useModals } from './ModalContext';
import { OwnerDashboard } from './OwnerDashboard';
import { TrainerDashboard } from './TrainerDashboard';
import { MemberManagement } from './MemberManagement';
import { FeePlanManagement } from './FeePlanManagement';
import { ExpenseManagement } from './ExpenseManagement';
import { LeadManagement } from './LeadManagement';
import { StaffManagement } from './StaffManagement';
import { PaymentView } from './PaymentView';
import { AddMemberModal } from './AddMemberModal';
import { RecordPaymentModal } from './RecordPaymentModal';
import { AddLeadModal } from './AddLeadModal';
import { AddUtilityModal } from './AddUtilityModal';
import { BulkMemberImport } from './BulkMemberImport';
import { Reports } from './Reports';
import { Footer } from './Footer';
import {
  Wallet, Settings, LayoutDashboard, Users, CreditCard, Receipt,
  Target, ShieldCheck, UploadCloud, BarChart3,
  LogOut, PlusCircle, ChevronLeft, ChevronRight, LayoutGrid, X
} from 'lucide-react';
import { GymSettings } from './GymSettings';
import LottieLoader from './LottieLoader';
import { ThemeToggle } from './ui/ThemeToggle';

export function Dashboard() {
  const { user, token, signOut } = useAuth();
  const {
    showAddMemberModal, setShowAddMemberModal,
    showPaymentModal, setShowPaymentModal,
    showAddLeadModal, setShowAddLeadModal,
    showAddUtilityModal, setShowAddUtilityModal,
  } = useModals();
  const [activeTab, setActiveTab] = useState('overview');
  const [memberFilter, setMemberFilter] = useState<'unpaid' | 'partial' | null>(null);
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(new Set(['overview']));
  const [refreshKey, setRefreshKey] = useState(0);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [creditCatchupBanner, setCreditCatchupBanner] = useState<{
    sentCount: number;
    skippedCount: number;
  } | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('gym_ease_sidebar_collapsed') === 'true';
    }
    return false;
  });

  const toggleSidebar = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('gym_ease_sidebar_collapsed', String(next));
      return next;
    });
  };

  const scrollMainTop = () => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleViewUnpaidMembers = () => {
    setMemberFilter('unpaid');
    setVisitedTabs(prev => new Set(prev).add('members'));
    setActiveTab('members');
    setShowMobileMenu(false);
    scrollMainTop();
  };

  const handleViewPartialMembers = () => {
    setMemberFilter('partial');
    setVisitedTabs(prev => new Set(prev).add('members'));
    setActiveTab('members');
    setShowMobileMenu(false);
    scrollMainTop();
  };

  const handleTabChange = (tab: string) => {
    if (tab !== 'members') setMemberFilter(null);
    setVisitedTabs(prev => new Set(prev).add(tab));
    setActiveTab(tab);
    setShowMobileMenu(false);
    scrollMainTop();
  };

  const triggerRefresh = () => {
    setRefreshKey(prev => prev + 1);
  };

  useEffect(() => {
    if (!user || !user.profile || user.profile.role !== 'owner') return;

    const api = (window as unknown as {
      electronAPI?: {
        onAutoReminderResult?: (cb: (data: {
          sentCount?: number;
          skippedCount?: number;
          remainingCredits?: number;
          creditsExhausted?: boolean;
        }) => void) => void;
        removeAutoReminderResultListener?: () => void;
      };
    }).electronAPI;

    if (api?.onAutoReminderResult) {
      api.onAutoReminderResult((data) => {
        invalidateSettingsCache();
        if (data.creditsExhausted) {
          setCreditCatchupBanner({
            sentCount: data.sentCount ?? 0,
            skippedCount: data.skippedCount ?? 0,
          });
          toast.warning(
            `Auto-reminders stopped: ${data.sentCount ?? 0} sent, ${data.skippedCount ?? 0} remaining`,
            {
              description: 'WhatsApp credits finished. Please recharge or switch to Manual mode for remaining members.',
              duration: 9000,
            }
          );
        } else if ((data.sentCount ?? 0) > 0) {
          toast.success(
            `Daily WhatsApp reminders sent (${data.sentCount} delivered, ${data.remainingCredits ?? 0} credits left)`
          );
        }
      });
    }

    // Catch-up banner for CF-1 cron runs when credits are still exhausted in automated mode
    let mounted = true;
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('gym_ease_token') || '' : '');
    const IST_OFFSET_MS = 330 * 60_000;
    const checkCreditCatchup = () => {
      if (!activeToken) return;
      fetchCachedSettings(activeToken)
        .then((settings) => {
          if (!mounted) return;
          if (
            !settings ||
            settings.whatsapp_mode !== 'automated' ||
            Number(settings.available_credits ?? 0) > 0 ||
            !settings.last_reminder_summary
          ) {
            setCreditCatchupBanner(null);
            return;
          }
          const todayStr = new Date(Date.now() + IST_OFFSET_MS).toISOString().split('T')[0];
          const summary = JSON.parse(settings.last_reminder_summary) as {
            runDate?: string;
            creditsExhausted?: boolean;
            sentCount?: number;
            skippedCount?: number;
          };
          if (summary.runDate === todayStr && summary.creditsExhausted) {
            setCreditCatchupBanner({
              sentCount: summary.sentCount ?? 0,
              skippedCount: summary.skippedCount ?? 0,
            });
          } else {
            setCreditCatchupBanner(null);
          }
        })
        .catch(() => {
          /* ignore */
        });
    };

    checkCreditCatchup();
    const unsubscribe = subscribeSettingsCacheInvalidation(checkCreditCatchup);

    return () => {
      mounted = false;
      unsubscribe();
      api?.removeAutoReminderResultListener?.();
    };
  }, [user, token]);

  if (!user || !user.profile) {
    return (
      <div className="flex justify-center items-center h-screen h-[100dvh] bg-obsidian-900">
        <AnimatePresence>
          <LottieLoader size={130} />
        </AnimatePresence>
      </div>
    );
  }

  const userRole = user.profile.role;

  const NAV_ITEMS = userRole === 'owner' ? [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'members', label: 'Members', icon: Users },
    { id: 'plans', label: 'Fee Plans', icon: CreditCard },
    { id: 'expenses', label: 'Expenses', icon: Receipt },
    { id: 'leads', label: 'Leads', icon: Target },
    { id: 'staff', label: 'Staff', icon: ShieldCheck },
    { id: 'import', label: 'Import', icon: UploadCloud },
    { id: 'payments', label: 'Payments', icon: Wallet },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings }
  ] : [
    { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'members', label: 'Members', icon: Users }
  ];

  const PRIMARY_OWNER_IDS = ['overview', 'members', 'payments', 'expenses'];
  const mobilePrimaryNav = userRole === 'owner'
    ? PRIMARY_OWNER_IDS.map(id => NAV_ITEMS.find(item => item.id === id)!).filter(Boolean)
    : NAV_ITEMS;
  const mobileOverflowNav = userRole === 'owner'
    ? NAV_ITEMS.filter(item => !PRIMARY_OWNER_IDS.includes(item.id))
    : [];
  const isOverflowTabActive = mobileOverflowNav.some(item => item.id === activeTab);
  const activeNavItem = NAV_ITEMS.find(item => item.id === activeTab);

  return (
    <div className="flex h-screen h-[100dvh] w-full max-w-full bg-obsidian-900 text-industrial-300 overflow-hidden font-sans selection:bg-electric-500 selection:text-white">
      {/* Desktop Sidebar */}
      {/* Desktop Sidebar */}
      <aside className={`hidden md:flex flex-col border-r border-obsidian-600 bg-obsidian-900 shrink-0 transition-all duration-300 overflow-hidden ${isSidebarCollapsed ? 'w-16' : 'w-64'}`}>
        <div className={`p-6 pb-2 transition-all duration-300 ${isSidebarCollapsed ? 'px-4' : 'px-6'}`}>
          <div className={`flex mb-8 gap-3 items-center ${isSidebarCollapsed ? 'flex-col justify-center' : 'justify-between'}`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded bg-electric-500 flex items-center justify-center text-white font-bold text-xl select-none shrink-0" title="PARALLAX_CORE">
                G
              </div>
              <div className={`transition-all duration-300 flex flex-col justify-center whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'opacity-0 w-0 h-0 pointer-events-none' : 'opacity-100 w-auto'}`}>
                <h1 className="text-industrial-50 font-bold text-lg tracking-tight uppercase">Gym Ease</h1>
                <p className="text-xs text-industrial-500 uppercase">{userRole} TERMINAL</p>
              </div>
            </div>
            
            {/* Collapse/Expand Toggle Button */}
            <button
              onClick={toggleSidebar}
              title={isSidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
              className="p-1.5 text-obsidian-500 hover:text-industrial-300 hover:bg-obsidian-800 rounded transition-colors shrink-0"
            >
              {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>

          {userRole === 'owner' && (
            <div className="space-y-2 mb-8 overflow-hidden">
              <button
                onClick={() => setShowAddMemberModal(true)}
                title={isSidebarCollapsed ? "Add Member" : ""}
                className={`w-full flex items-center px-3 py-2 bg-electric-500 hover:bg-electric-600 text-white rounded text-sm font-medium transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span className={`transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'w-0 opacity-0 ml-0' : 'w-auto opacity-100 ml-2'}`}>Add Member</span>
              </button>
              <button
                onClick={() => setShowPaymentModal(true)}
                title={isSidebarCollapsed ? "Record Payment" : ""}
                className={`w-full flex items-center px-3 py-2 border border-obsidian-600 hover:border-electric-500 text-industrial-50 hover:text-electric-500 rounded text-sm font-medium transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Wallet className="w-4 h-4 shrink-0" />
                <span className={`transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'w-0 opacity-0 ml-0' : 'w-auto opacity-100 ml-2'}`}>Record Payment</span>
              </button>
            </div>
          )}
        </div>

        <nav className={`flex-1 overflow-y-auto space-y-1 pb-4 transition-all duration-300 ${isSidebarCollapsed ? 'px-2' : 'px-4'}`}>
          {NAV_ITEMS.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleTabChange(item.id)}
                title={isSidebarCollapsed ? item.label : ""}
                className={`w-full flex items-center py-2.5 rounded text-sm font-medium transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${isActive
                  ? 'bg-obsidian-800 text-industrial-50 shadow-sm border border-obsidian-600/50'
                  : 'text-industrial-400 hover:text-industrial-50 hover:bg-obsidian-800/50'
                  }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-electric-500' : ''}`} />
                <span className={`transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'w-0 opacity-0 ml-0' : 'w-auto opacity-100 ml-3'}`}>
                  {item.label}
                </span>
              </button>
            )
          })}
        </nav>

        <div className={`p-4 border-t border-obsidian-600 transition-all duration-300 ${isSidebarCollapsed ? 'px-2' : ''}`}>
          <div className={`flex items-center gap-3 mb-4 transition-all duration-300 ${isSidebarCollapsed ? 'justify-center px-0' : 'px-2'}`}>
            <div className="w-8 h-8 rounded-full bg-obsidian-800 border border-obsidian-600 flex items-center justify-center text-xs text-industrial-50 font-bold shrink-0">
              {user.profile.name.charAt(0)}
            </div>
            <div className={`transition-all duration-300 flex flex-col justify-center whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'opacity-0 w-0' : 'opacity-100 w-auto flex-1'}`}>
              <div className="text-sm font-bold text-industrial-50 truncate">{user.profile.name}</div>
              <div className="text-xs text-industrial-400 truncate">{user.email}</div>
            </div>
          </div>
          <ThemeToggle showLabel collapsed={isSidebarCollapsed} className="mb-1" />
          <button
            onClick={signOut}
            title={isSidebarCollapsed ? "Sign Out" : ""}
            className={`w-full flex items-center py-2 text-sm font-medium text-industrial-400 hover:text-red-400 hover:bg-obsidian-800/50 rounded transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'justify-center px-0' : 'px-3'}`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span className={`transition-all duration-300 whitespace-nowrap overflow-hidden ${isSidebarCollapsed ? 'w-0 opacity-0 ml-0' : 'w-auto opacity-100 ml-2'}`}>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="md:hidden fixed top-0 inset-x-0 h-16 border-b border-obsidian-600 bg-obsidian-900/95 backdrop-blur-md z-40 flex items-center justify-between px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded bg-electric-500 text-white flex items-center justify-center font-bold text-sm shrink-0">G</div>
          <div className="min-w-0">
            <div className="font-bold text-industrial-50 text-sm leading-tight uppercase tracking-wider truncate">Gym Ease</div>
            {activeNavItem && (
              <div className="text-[10px] font-mono text-industrial-400 uppercase tracking-widest leading-tight truncate">
                {activeNavItem.label}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle className="h-9 w-9" />
          {userRole === 'owner' && (
            <>
              <button
                onClick={() => setShowAddMemberModal(true)}
                aria-label="Add Member"
                title="Add Member"
                className="p-2 text-electric-500 bg-electric-500/10 border border-electric-500/20 rounded hover:bg-electric-500/20 transition-colors"
              >
                <PlusCircle className="w-5 h-5" />
              </button>
              <button
                onClick={() => setShowPaymentModal(true)}
                aria-label="Record Payment"
                title="Record Payment"
                className="p-2 text-industrial-300 bg-obsidian-800 border border-obsidian-600 hover:text-industrial-50 hover:border-electric-500 rounded transition-colors"
              >
                <Wallet className="w-5 h-5" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main
        ref={mainRef}
        className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden bg-obsidian-900 md:bg-transparent pt-16 md:pt-0 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0"
      >
        <div className="max-w-7xl mx-auto px-3 py-4 sm:px-5 sm:py-6 md:p-8 min-h-full flex flex-col">
          <div className="flex-1 min-w-0">
            {creditCatchupBanner && userRole === 'owner' && (
              <div
                role="alert"
                className="mb-4 p-3.5 bg-amber-500/10 border border-amber-500/40 rounded-lg flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-500 uppercase tracking-wider">
                    WhatsApp Credits Finished During Automated Batch
                  </p>
                  <p className="text-xs text-industrial-200 mt-0.5">
                    Sent {creditCatchupBanner.sentCount} reminders today; {creditCatchupBanner.skippedCount} eligible member{creditCatchupBanner.skippedCount === 1 ? '' : 's'} left. Recharge credits or send manually from Members.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTabChange('settings')}
                    className="px-3 py-1.5 bg-electric-500 text-white rounded text-xs font-bold uppercase tracking-wider hover:bg-electric-600 transition-colors"
                  >
                    Recharge
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTabChange('members')}
                    className="px-3 py-1.5 bg-obsidian-800 border border-obsidian-600 text-industrial-200 rounded text-xs font-bold uppercase tracking-wider hover:border-industrial-400 transition-colors"
                  >
                    Members
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditCatchupBanner(null)}
                    aria-label="Dismiss credit alert"
                    className="p-1 text-industrial-400 hover:text-industrial-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
            {userRole === 'owner' ? (
              <>
                <div className={activeTab === 'overview' ? 'block' : 'hidden'}>
                  <OwnerDashboard key={`overview-${refreshKey}`} onViewUnpaidMembers={handleViewUnpaidMembers} onViewPartialMembers={handleViewPartialMembers} />
                </div>
                <div className={activeTab === 'members' ? 'block' : 'hidden'}>
                  {(activeTab === 'members' || visitedTabs.has('members')) && (
                    <MemberManagement key={`members-${refreshKey}`} initialFilter={memberFilter} />
                  )}
                </div>
                <div className={activeTab === 'plans' ? 'block' : 'hidden'}>
                  {(activeTab === 'plans' || visitedTabs.has('plans')) && <FeePlanManagement />}
                </div>
                <div className={activeTab === 'expenses' ? 'block' : 'hidden'}>
                  {(activeTab === 'expenses' || visitedTabs.has('expenses')) && <ExpenseManagement />}
                </div>
                <div className={activeTab === 'leads' ? 'block' : 'hidden'}>
                  {(activeTab === 'leads' || visitedTabs.has('leads')) && <LeadManagement />}
                </div>
                <div className={activeTab === 'staff' ? 'block' : 'hidden'}>
                  {(activeTab === 'staff' || visitedTabs.has('staff')) && <StaffManagement />}
                </div>
                <div className={activeTab === 'import' ? 'block' : 'hidden'}>
                  {(activeTab === 'import' || visitedTabs.has('import')) && <BulkMemberImport />}
                </div>
                <div className={activeTab === 'payments' ? 'block' : 'hidden'}>
                  {(activeTab === 'payments' || visitedTabs.has('payments')) && <PaymentView />}
                </div>
                <div className={activeTab === 'reports' ? 'block' : 'hidden'}>
                  {(activeTab === 'reports' || visitedTabs.has('reports')) && <Reports />}
                </div>
                <div className={activeTab === 'settings' ? 'block' : 'hidden'}>
                  {(activeTab === 'settings' || visitedTabs.has('settings')) && <GymSettings />}
                </div>

                {/* Modals */}
                <AddMemberModal isOpen={showAddMemberModal} onClose={() => setShowAddMemberModal(false)} onSuccess={triggerRefresh} />
                <RecordPaymentModal isOpen={showPaymentModal} onClose={() => setShowPaymentModal(false)} onSuccess={() => { triggerRefresh(); setActiveTab('overview'); }} />
                <AddLeadModal isOpen={showAddLeadModal} onClose={() => setShowAddLeadModal(false)} onSuccess={() => { triggerRefresh(); setActiveTab('overview'); }} />
                <AddUtilityModal isOpen={showAddUtilityModal} onClose={() => setShowAddUtilityModal(false)} onSuccess={() => { triggerRefresh(); setShowAddUtilityModal(false); setActiveTab('expenses'); }} />
              </>
            ) : (
              <>
                {activeTab === 'overview' && <TrainerDashboard key={`overview-trainer-${refreshKey}`} />}
                {activeTab === 'members' && <MemberManagement key={`members-trainer-${refreshKey}`} initialFilter={memberFilter} />}

                <AddMemberModal isOpen={showAddMemberModal} onClose={() => setShowAddMemberModal(false)} onSuccess={triggerRefresh} />
                <RecordPaymentModal isOpen={showPaymentModal} onClose={() => setShowPaymentModal(false)} onSuccess={triggerRefresh} />
                <AddLeadModal isOpen={showAddLeadModal} onClose={() => setShowAddLeadModal(false)} onSuccess={triggerRefresh} />
                <AddUtilityModal isOpen={showAddUtilityModal} onClose={() => setShowAddUtilityModal(false)} onSuccess={() => { triggerRefresh(); setShowAddUtilityModal(false); }} />
              </>
            )}
          </div>
          <Footer />
        </div>
      </main>

      {/* Mobile Overflow Navigation Sheet */}
      <AnimatePresence>
        {showMobileMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowMobileMenu(false)}
            className="md:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-obsidian-800 border-t border-obsidian-600 rounded-t-2xl p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto shadow-2xl"
            >
              <div className="w-10 h-1 bg-obsidian-600 rounded-full mx-auto mb-4" />

              <div className="flex items-center justify-between mb-4 pb-3 border-b border-obsidian-700">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-electric-500/15 border border-electric-500/30 flex items-center justify-center text-sm text-electric-500 font-bold shrink-0">
                    {user.profile.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-industrial-50 truncate">{user.profile.name}</div>
                    <div className="text-xs text-industrial-400 truncate font-mono">{user.email}</div>
                  </div>
                </div>
                <button
                  onClick={() => setShowMobileMenu(false)}
                  aria-label="Close menu"
                  className="p-2 text-industrial-400 hover:text-industrial-50 rounded-lg hover:bg-obsidian-700 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {mobileOverflowNav.length > 0 && (
                <div className="mb-5">
                  <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-3">More Sections</p>
                  <div className="grid grid-cols-3 gap-2.5">
                    {mobileOverflowNav.map(item => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          onClick={() => handleTabChange(item.id)}
                          className={`flex flex-col items-center justify-center gap-2 p-3.5 rounded-lg border transition-colors ${
                            isActive
                              ? 'bg-electric-500/15 border-electric-500/50 text-electric-500'
                              : 'bg-obsidian-900/80 border-obsidian-700 text-industrial-300 hover:border-obsidian-500 hover:text-industrial-50'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                          <span className="text-xs font-semibold text-center leading-tight">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {userRole !== 'owner' && (
                <div className="mb-5">
                  <p className="text-[10px] font-bold text-industrial-400 uppercase tracking-widest mb-3">Quick Actions</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => { setShowMobileMenu(false); setShowAddMemberModal(true); }}
                      className="flex items-center justify-center gap-2 p-3 rounded-lg bg-electric-500/15 border border-electric-500/30 text-electric-500 text-xs font-bold uppercase tracking-wider"
                    >
                      <PlusCircle className="w-4 h-4" />
                      Add Member
                    </button>
                    <button
                      onClick={() => { setShowMobileMenu(false); setShowPaymentModal(true); }}
                      className="flex items-center justify-center gap-2 p-3 rounded-lg bg-green-500/15 border border-green-500/30 text-green-400 text-xs font-bold uppercase tracking-wider"
                    >
                      <Wallet className="w-4 h-4" />
                      Record Fee
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <ThemeToggle
                  showLabel
                  className="justify-center py-3 px-4 bg-obsidian-900/80 border border-obsidian-700 hover:border-obsidian-500 rounded-lg text-xs font-bold uppercase tracking-widest text-industrial-300 hover:text-industrial-50"
                />
                <button
                  onClick={() => { setShowMobileMenu(false); signOut(); }}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 rounded-lg text-xs font-bold uppercase tracking-widest transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed inset-x-0 bottom-0 bg-obsidian-900/95 backdrop-blur-md border-t border-obsidian-600/80 z-40 pb-[env(safe-area-inset-bottom)]"
      >
        <div className={`grid h-16 ${userRole === 'owner' ? 'grid-cols-5' : 'grid-cols-3'}`}>
          {mobilePrimaryNav.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id && !showMobileMenu;
            return (
              <button
                key={item.id}
                onClick={() => handleTabChange(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 min-w-0 px-1 transition-colors ${
                  isActive ? 'text-electric-500' : 'text-industrial-400 active:text-industrial-200'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-electric-500 rounded-full" />
                )}
                <span className={`p-1 rounded-md transition-colors ${isActive ? 'bg-electric-500/15' : ''}`}>
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-[10px] font-semibold tracking-wide truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
          <button
            onClick={() => setShowMobileMenu(prev => !prev)}
            aria-expanded={showMobileMenu}
            className={`relative flex flex-col items-center justify-center gap-1 min-w-0 px-1 transition-colors ${
              showMobileMenu || isOverflowTabActive ? 'text-electric-500' : 'text-industrial-400 active:text-industrial-200'
            }`}
          >
            {(showMobileMenu || isOverflowTabActive) && (
              <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-electric-500 rounded-full" />
            )}
            <span className={`relative p-1 rounded-md transition-colors ${showMobileMenu || isOverflowTabActive ? 'bg-electric-500/15' : ''}`}>
              <LayoutGrid className="w-5 h-5" />
              {isOverflowTabActive && !showMobileMenu && (
                <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-electric-500" />
              )}
            </span>
            <span className="text-[10px] font-semibold tracking-wide truncate max-w-full">
              {userRole === 'owner' ? 'More' : 'Menu'}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
