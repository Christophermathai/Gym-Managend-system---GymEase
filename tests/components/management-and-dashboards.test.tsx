// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { OwnerDashboard } from '@/app/components/OwnerDashboard';
import { TrainerDashboard } from '@/app/components/TrainerDashboard';
import { Dashboard } from '@/app/components/Dashboard';
import { FeePlanManagement } from '@/app/components/FeePlanManagement';
import { ExpenseManagement } from '@/app/components/ExpenseManagement';
import { LeadManagement } from '@/app/components/LeadManagement';
import { StaffManagement } from '@/app/components/StaffManagement';
import { MemberManagement } from '@/app/components/MemberManagement';
import { MemberDetail } from '@/app/components/MemberDetail';
import { PaymentView } from '@/app/components/PaymentView';
import { Reports } from '@/app/components/Reports';
import { GymSettings } from '@/app/components/GymSettings';
import { ThemeProvider } from '@/app/components/ThemeContext';
import { ModalProvider } from '@/app/components/ModalContext';
import { clearAllClientCaches } from '@/app/lib/clientCache';

const authState = {
  token: 'tok-dash',
  signOut: vi.fn(async () => {}),
  user: {
    id: 'u_owner',
    email: 'owner@gym.test',
    profile: { id: 'p1', userId: 'u_owner', role: 'owner' as const, name: 'Gym Owner', isActive: true },
  },
};

vi.mock('@/app/components/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('@/app/components/LottieLoader', () => ({
  default: () => React.createElement('div', { 'data-testid': 'lottie-loader' }),
}));

vi.mock('@/app/components/charts/PaymentChart', () => ({
  PaymentChart: () => React.createElement('div', { 'data-testid': 'payment-chart' }),
}));

describe('Management Views, Dashboards & Navigation', () => {
  afterEach(() => {
    cleanup();
    clearAllClientCaches();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('OwnerDashboard and TrainerDashboard fetch dashboard data without duplicate mount lead requests', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/dashboard/owner')) {
        return new Response(
          JSON.stringify({
            overview: {
              totalActiveMembers: 10, todayRevenue: 1500, monthRevenue: 15000, yearRevenue: 80000,
              monthExpenses: 4000, yearExpenses: 20000, netProfitMonth: 11000, netProfitYear: 60000,
              pendingPaymentsAmount: 500, pendingPaymentsCount: 1, paidMembersCount: 8,
              partialMembersCount: 1, newAdmissionsMonth: 3, expiringMemberships: 2,
            },
            recentPayments: [],
            expiringMembers: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dashboard/trainer')) {
        return new Response(
          JSON.stringify({
            overview: {
              totalActiveMembers: 10, pendingPaymentsCount: 2, paidMembersCount: 8,
              partialMembersCount: 1, newAdmissionsMonth: 3, expiringMemberships: 2,
            },
            pendingMembers: [],
            expiringMembers: [],
            recentLeads: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/leads/assigned')) {
        return new Response(JSON.stringify({ leads: [] }), { status: 200 });
      }
      if (url.includes('/api/expenses/my-expenses')) {
        return new Response(JSON.stringify({ expenses: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ModalProvider>
        <OwnerDashboard />
      </ModalProvider>
    );
    await waitFor(() => expect(screen.getByText('10')).toBeInTheDocument());

    render(
      <ModalProvider>
        <TrainerDashboard />
      </ModalProvider>
    );
    await waitFor(() => {
      const assignedCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/leads/assigned'));
      expect(assignedCalls).toHaveLength(1);
    });
  });

  it('FeePlanManagement, ExpenseManagement, LeadManagement, StaffManagement, MemberManagement, MemberDetail, PaymentView, Reports & GymSettings render & interact cleanly without window.location.reload', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/fee-plans')) {
        return new Response(JSON.stringify([{ id: 'fp1', name: 'Pro 1M', duration: 1, monthly_fee: 1500, is_active: true }]), { status: 200 });
      }
      if (url.includes('/api/expenses')) {
        return new Response(JSON.stringify({ expenses: [{ id: 'e1', category: 'rent', description: 'Rent', amount: 5000, expense_date: Date.now(), payment_mode: 'upi' }], total: 1, totalAmount: 5000 }), { status: 200 });
      }
      if (url.includes('/api/leads')) {
        return new Response(JSON.stringify({ leads: [{ id: 'l1', name: 'Lead A', phone: '9000012345', source: 'walk_in', interest_level: 'hot', status: 'new', created_at: '2026-01-01' }], total: 1 }), { status: 200 });
      }
      if (url.includes('/api/staff')) {
        return new Response(JSON.stringify([{ id: 's1', name: 'Coach A', role: 'trainer', email: 'c@g.com', phone: '9111', salary: 15000, joining_date: Date.now(), is_active: true }]), { status: 200 });
      }
      if (url.includes('/api/members/m1')) {
        return new Response(JSON.stringify({ member: { id: 'm1', name: 'Member A', phone: '9222', is_active: true, created_at: Date.now() }, subscription: null }), { status: 200 });
      }
      if (url.includes('/api/members')) {
        return new Response(JSON.stringify({ members: [{ id: 'm1', name: 'Member A', email: 'm@a.com', phone: '9222', gender: 'male', bloodGroup: 'O+', is_active: true, subscriptions: [], payments: [] }] }), { status: 200 });
      }
      if (url.includes('/api/payments')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/api/settings')) {
        return new Response(JSON.stringify({ gym_name: 'Iron Studio', whatsapp_mode: 'manual', api_key: '', available_credits: 0, show_transaction_id: 1 }), { status: 200 });
      }
      if (url.includes('/api/database/config')) {
        return new Response(JSON.stringify({ runtime: 'electron', provider: 'sqlite', isLockedByEnv: false, maskedConnectionString: null }), { status: 200 });
      }
      if (url.includes('/api/reports/generate')) {
        return new Response(JSON.stringify({ type: 'summary', generatedAt: Date.now(), summary: { totalRevenue: 0, totalExpenses: 0, netProfit: 0, profitMargin: '0.0', activeMembers: 0, revenueByType: {}, expensesByCategory: {} }, data: [] }), { status: 200 });
      }
      if (url.includes('/api/dashboard/owner')) {
        return new Response(JSON.stringify({ overview: { totalActiveMembers: 1, todayRevenue: 0, monthRevenue: 0, yearRevenue: 0, monthExpenses: 0, yearExpenses: 0, netProfitMonth: 0, netProfitYear: 0, pendingPaymentsAmount: 0, pendingPaymentsCount: 0, paidMembersCount: 0, partialMembersCount: 0, newAdmissionsMonth: 1, expiringMemberships: 0 }, recentPayments: [], expiringMembers: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <ModalProvider>
          <Dashboard />
          <FeePlanManagement />
          <ExpenseManagement />
          <LeadManagement />
          <StaffManagement />
          <MemberManagement />
          <MemberDetail memberId="m1" onClose={vi.fn()} />
          <PaymentView />
          <Reports />
          <GymSettings />
        </ModalProvider>
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getAllByText(/Pro 1M/i).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByText('Lead A').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByText('Coach A').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByText('Member A').length).toBeGreaterThan(0));

    // ExpenseManagement defers /api/staff fetch until its Add Modal opens
    const initialStaffCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/staff'));
    expect(initialStaffCalls.length).toBe(1); // Only StaffManagement fetched /api/staff, not ExpenseManagement!

    // Delete Fee Plan opens ConfirmDialog without calling window.location.reload
    fireEvent.click(screen.getAllByRole('button', { name: /DELETE/i })[0]);
    expect(screen.getByText('Delete Fee Plan?')).toBeInTheDocument();
  });

  it('MemberDetail mobile view switches between Overview and Payments tabs, copies phone, clears balance, and opens payment toggle confirmation', async () => {
    const onClose = vi.fn();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const now = Date.now();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/members/m_mobile')) {
        return new Response(
          JSON.stringify({
            member: {
              id: 'm_mobile',
              name: 'Aarav Sharma',
              phone: '9876543210',
              email: 'aarav@example.com',
              gender: 'male',
              blood_group: 'B+',
              is_active: true,
              created_at: now - 86400_000 * 30,
            },
            subscription: {
              id: 'sub_1',
              member_id: 'm_mobile',
              fee_plan_id: 'fp_1',
              start_date: now - 86400_000 * 10,
              end_date: now + 86400_000 * 20,
              status: 'active',
              plan_name: 'Gold Quarterly',
              duration: 3,
              monthly_fee: 2000,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/payments') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify([
            {
              id: 'pay_1',
              member_id: 'm_mobile',
              subscription_id: 'sub_1',
              amount: 1500,
              amount_due: 2000,
              balance: 500,
              status: 'partial',
              payment_type: 'subscription',
              payment_mode: 'upi',
              transaction_id: 'TXN12345',
              payment_date: now - 86400_000,
              notes: 'First installment',
              is_active: 1,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/payments') && init?.method === 'POST') {
        return new Response(JSON.stringify({ success: true }), { status: 201 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<MemberDetail memberId="m_mobile" onClose={onClose} />);

    await waitFor(() => expect(screen.getByText('MEMBER DOSSIER')).toBeInTheDocument());
    expect(screen.getAllByText('Aarav Sharma').length).toBeGreaterThan(0);

    // Copy Phone button
    fireEvent.click(screen.getByRole('button', { name: /Copy Phone/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('9876543210'));

    // Switch to Payments tab in mobile view
    const paymentsTab = screen.getByRole('tab', { name: /Payments/i });
    fireEvent.click(paymentsTab);
    expect(paymentsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/TXN: TXN12345/)).toBeInTheDocument();

    // Open payment toggle confirmation from mobile receipt card
    fireEvent.click(screen.getByRole('button', { name: /Remove from Totals/i }));
    expect(screen.getByText('Remove Payment?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'CANCEL' }));

    // Switch back to Overview and trigger Clear Balance
    fireEvent.click(screen.getByRole('tab', { name: /Overview/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /Clear Balance/i })[0]);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/payments', expect.objectContaining({ method: 'POST' }))
    );
  });

  it('Reports generates report data and toggles between mobile Cards and Table views cleanly', async () => {
    const now = Date.now();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          type: 'members',
          generatedAt: now,
          summary: { total: 1, active: 1, inactive: 0, withActiveSubscription: 1 },
          data: [
            {
              member_id: 'GM101',
              name: 'Neha Verma',
              phone: '9988776655',
              email: 'neha@example.com',
              gender: 'female',
              admission_date: now,
              is_active: 1,
              plan_name: 'Annual Pro',
              end_date: now + 86400_000 * 100,
              subscription_status: 'active',
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<Reports />);

    fireEvent.click(screen.getByRole('button', { name: 'GENERATE' }));

    await waitFor(() => expect(screen.getAllByText('Neha Verma').length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: /CSV/i })).toBeInTheDocument();

    const cardsBtn = screen.getByRole('button', { name: /Cards/i });
    const tableBtn = screen.getByRole('button', { name: /Table/i });
    expect(cardsBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(tableBtn);
    expect(tableBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Swipe horizontally/i)).toBeInTheDocument();
  });

  it('GymSettings hides Check for Updates on web/Cloudflare deployments and shows it on Electron', async () => {
    const fetchWeb = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/settings')) {
        return new Response(
          JSON.stringify({ gym_name: 'Cloud Gym', whatsapp_mode: 'manual', api_key: '', available_credits: 0 }),
          { status: 200 }
        );
      }
      if (url.includes('/api/database/config')) {
        return new Response(
          JSON.stringify({ runtime: 'web', provider: 'neon', isLockedByEnv: true, maskedConnectionString: 'postgres://***' }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchWeb);

    render(
      <ThemeProvider>
        <GymSettings />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByDisplayValue('Cloud Gym')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Check for Updates/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/WhatsApp Message Template/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Enter message template/i)).not.toBeInTheDocument();

    // Switching to Automated shows Pre-Expiry and Post-Expiry reminder toggles (no cron/MSG91 toggle)
    fireEvent.click(screen.getByRole('button', { name: /Automated \(API\)/i }));
    expect(screen.getByText('Pre-Expiry Reminders')).toBeInTheDocument();
    expect(screen.getByText('Post-Expiry Reminders')).toBeInTheDocument();
    expect(screen.queryByText(/Enable Daily Automated Reminders/i)).not.toBeInTheDocument();

    cleanup();

    const fetchElectron = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/settings')) {
        return new Response(
          JSON.stringify({ gym_name: 'Desktop Gym', whatsapp_mode: 'manual', api_key: '', available_credits: 0 }),
          { status: 200 }
        );
      }
      if (url.includes('/api/database/config')) {
        return new Response(
          JSON.stringify({ runtime: 'electron', provider: 'sqlite', isLockedByEnv: false, maskedConnectionString: null }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchElectron);

    render(
      <ThemeProvider>
        <GymSettings />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByDisplayValue('Desktop Gym')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Check for Updates/i })).toBeInTheDocument();
    expect(screen.queryByText(/WhatsApp Message Template/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Enter message template/i)).not.toBeInTheDocument();
  });
});
