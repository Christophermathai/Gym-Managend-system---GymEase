// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { BulkReminderModal, type BulkReminderPreview } from '@/app/components/BulkReminderModal';

const SAMPLE_PREVIEW: BulkReminderPreview = {
  availableCredits: 2,
  totalEligible: 3,
  byTemplate: { expiring: 1, overdue: 1, winback: 1 },
  eligible: [
    {
      memberId: 'm1',
      name: 'Alice Vance',
      phone: '9876543210',
      formattedDate: '30/11/2026',
      templateType: 'expiring',
      label: 'Expires Today',
    },
    {
      memberId: 'm2',
      name: 'Bob Thorne',
      phone: '9876543211',
      formattedDate: '25/11/2026',
      templateType: 'overdue',
      label: '5d Overdue',
    },
    {
      memberId: 'm3',
      name: 'Cara Singh',
      phone: '9876543212',
      formattedDate: '01/10/2026',
      templateType: 'winback',
      label: 'Month 2 Win-Back',
    },
  ],
};

function StatefulBulkModalHarness({
  preview = SAMPLE_PREVIEW,
  initialSelected = ['m1', 'm2', 'm3'],
  onSend = vi.fn(),
  onClose = vi.fn(),
}: {
  preview?: BulkReminderPreview | null;
  initialSelected?: string[];
  onSend?: () => void;
  onClose?: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(initialSelected));

  return (
    <BulkReminderModal
      isOpen
      loading={false}
      sending={false}
      preview={preview}
      selectedIds={selectedIds}
      onToggleMember={(id) => {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      }}
      onSetSelectedIds={setSelectedIds}
      onClose={onClose}
      onSend={onSend}
    />
  );
}

describe('BulkReminderModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders nothing when closed and shows summary + empty state when no reminders are due', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <BulkReminderModal
        isOpen={false}
        loading={false}
        sending={false}
        preview={null}
        selectedIds={new Set()}
        onToggleMember={vi.fn()}
        onSetSelectedIds={vi.fn()}
        onClose={onClose}
        onSend={vi.fn()}
      />
    );
    expect(screen.queryByText('Bulk WhatsApp Reminders')).toBeNull();

    rerender(
      <BulkReminderModal
        isOpen
        loading={false}
        sending={false}
        preview={{
          availableCredits: 12,
          totalEligible: 0,
          byTemplate: { expiring: 0, overdue: 0, winback: 0 },
          eligible: [],
        }}
        selectedIds={new Set()}
        onToggleMember={vi.fn()}
        onSetSelectedIds={vi.fn()}
        onClose={onClose}
        onSend={vi.fn()}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Available Credits')).toBeTruthy();
    expect(within(dialog).getAllByText('12')).toHaveLength(2);
    expect(within(dialog).getByText('[ NO REMINDERS DUE TODAY ]')).toBeTruthy();
  });

  it('shows sequence summary, credit-cap queue statuses, category filters, and selection actions', () => {
    const onSend = vi.fn();
    const onClose = vi.fn();

    render(<StatefulBulkModalHarness onSend={onSend} onClose={onClose} />);

    const dialog = screen.getByRole('dialog');
    // Summary & Credit Cap Banner
    expect(within(dialog).getByText('Available Credits')).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toContain('Credit Cap Active (2 credits available)');

    // Queue priority statuses: first 2 Queued, 3rd Credit Cap
    expect(within(dialog).getAllByText('Queued')).toHaveLength(2);
    expect(within(dialog).getAllByText('Credit Cap')).toHaveLength(1);
    expect(within(dialog).getByText('Send 2 Reminders')).toBeTruthy();

    // Unchecking one member turns it into Skipped and lifts credit cap on the remaining 2
    fireEvent.click(within(dialog).getByLabelText('Select Alice Vance'));
    expect(within(dialog).getAllByText('Skipped')).toHaveLength(1);
    expect(within(dialog).getAllByText('Queued')).toHaveLength(2);
    expect(within(dialog).queryByRole('alert')).toBeNull();

    // Filter by Overdue -> only Bob Thorne visible
    fireEvent.click(within(dialog).getByRole('button', { name: 'Overdue (1)' }));
    expect(within(dialog).getByText('Bob Thorne')).toBeTruthy();
    expect(within(dialog).queryByText('Alice Vance')).toBeNull();

    // Switch back to All, Clear Visible, verify Send disabled, then Select All
    fireEvent.click(within(dialog).getByRole('button', { name: 'All (3)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Select All' }));
    expect(within(dialog).getByText('3 of 3 selected')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear Visible' }));
    expect(within(dialog).getByText('0 of 3 selected')).toBeTruthy();
    const sendBtnDisabled = within(dialog).getByRole('button', { name: /Send 0 Reminders/i }) as HTMLButtonElement;
    expect(sendBtnDisabled.disabled).toBe(true);

    // Re-select all & trigger send
    fireEvent.click(within(dialog).getByRole('button', { name: 'Select All' }));
    const sendBtn = within(dialog).getByRole('button', { name: 'Send 2 Reminders' });
    fireEvent.click(sendBtn);
    expect(onSend).toHaveBeenCalledTimes(1);

    // Cancel & Escape trigger onClose
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('renders error state with Retry action when preview fetch fails', () => {
    const onRetry = vi.fn();
    render(
      <BulkReminderModal
        isOpen
        loading={false}
        sending={false}
        preview={null}
        error="Server unavailable"
        selectedIds={new Set()}
        onToggleMember={vi.fn()}
        onSetSelectedIds={vi.fn()}
        onRetry={onRetry}
        onClose={vi.fn()}
        onSend={vi.fn()}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toContain('Server unavailable');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
