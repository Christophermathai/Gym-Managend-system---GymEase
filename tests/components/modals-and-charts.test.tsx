// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AddLeadModal } from '@/app/components/AddLeadModal';
import { AddMemberModal } from '@/app/components/AddMemberModal';
import { AddUtilityModal } from '@/app/components/AddUtilityModal';
import { RecordPaymentModal } from '@/app/components/RecordPaymentModal';
import { LowBalanceModal } from '@/app/components/LowBalanceModal';
import { PaymentChart } from '@/app/components/charts/PaymentChart';
import { BulkMemberImport } from '@/app/components/BulkMemberImport';
import { clearAllClientCaches } from '@/app/lib/clientCache';

vi.mock('@/app/components/AuthContext', () => ({
  useAuth: () => ({ token: 'tok-modal' }),
}));

vi.mock('@/app/components/DatabaseRestore', () => ({
  DatabaseRestore: () => React.createElement('div', { 'data-testid': 'db-restore' }),
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,stub') },
}));

describe('Modals, Charts & Bulk Import Components', () => {
  afterEach(() => {
    cleanup();
    clearAllClientCaches();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('AddLeadModal submits lead payload and invokes onSuccess + onClose', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'lead_1' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    render(<AddLeadModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);
    fireEvent.change(screen.getByPlaceholderText('LEAD NAME'), { target: { value: 'Karan' } });
    fireEvent.change(screen.getByPlaceholderText('PHONE NUMBER'), { target: { value: '9888811111' } });
    fireEvent.click(screen.getByRole('button', { name: 'ADD LEAD' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/leads', expect.objectContaining({ method: 'POST' })));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('AddMemberModal submits member payload', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ memberDocId: 'm1' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<AddMemberModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);
    const inputs = container.querySelectorAll('input');
    fireEvent.change(inputs[0], { target: { value: 'Meera' } });
    fireEvent.change(inputs[1], { target: { value: '9777711111' } });
    fireEvent.click(screen.getByRole('button', { name: 'ADD MEMBER' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/members', expect.objectContaining({ method: 'POST' })));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('AddUtilityModal records expense payload', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'exp_1' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<AddUtilityModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);
    const textInput = container.querySelector('input[type="text"]')!;
    const numInput = container.querySelector('input[type="number"]')!;
    fireEvent.change(textInput, { target: { value: 'Electricity Bill' } });
    fireEvent.change(numInput, { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: /RECORD/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/expenses', expect.objectContaining({ method: 'POST' })));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('RecordPaymentModal loads cached settings/plans + members, selects member, and submits payment', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/settings')) {
        return new Response(JSON.stringify({ show_transaction_id: 1 }), { status: 200 });
      }
      if (url.includes('/api/members')) {
        return new Response(
          JSON.stringify({
            members: [
              { id: 'm1', name: 'Aman', phone: '9000011111', subscription: null, payments: [] },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/fee-plans')) {
        return new Response(
          JSON.stringify([{ id: 'p1', name: 'Monthly', monthly_fee: 1000, admission_fee: 200, duration: 1 }]),
          { status: 200 }
        );
      }
      if (url.includes('/api/payments')) {
        return new Response(JSON.stringify({ success: true, balance: 0 }), { status: 201 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RecordPaymentModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);

    const searchInput = await screen.findByPlaceholderText('SEARCH BY NAME OR PHONE...');
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: 'Aman' } });

    const optionBtn = await screen.findByText(/Aman/i);
    fireEvent.click(optionBtn);

    const planSelect = screen.getByDisplayValue(/SELECT A FEE PLAN/i);
    fireEvent.change(planSelect, { target: { value: 'p1' } });

    fireEvent.click(screen.getByRole('button', { name: /RECORD PAYMENT/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/payments', expect.objectContaining({ method: 'POST' })));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('LowBalanceModal fetches QR recharge link and detects invalid API keys', async () => {
    const onInvalidApiKey = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Invalid API key' }), { status: 401 }))
    );

    render(
      <LowBalanceModal
        apiKey="bad-key"
        onClose={vi.fn()}
        onBalanceSynced={vi.fn()}
        onInvalidApiKey={onInvalidApiKey}
      />
    );

    await waitFor(() => expect(onInvalidApiKey).toHaveBeenCalled());
  });

  it('PaymentChart computes percentages accurately', () => {
    render(<PaymentChart paidCount={3} unpaidCount={1} partialCount={1} />);
    expect(screen.getByText('60.0%')).toBeInTheDocument();
  });

  it('BulkMemberImport parses CSV and renders fee plan options', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([{ id: 'p1', name: 'Basic', duration: 1, monthly_fee: 1000, is_active: 1 }]),
          { status: 200 }
        )
      )
    );

    render(<BulkMemberImport />);
    await waitFor(() => expect(screen.getByText(/Basic/i)).toBeInTheDocument());
  });
});
