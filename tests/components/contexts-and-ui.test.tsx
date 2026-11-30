// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ThemeProvider, useTheme } from '@/app/components/ThemeContext';
import { ModalProvider, useModals } from '@/app/components/ModalContext';
import { AuthProvider, useAuth } from '@/app/components/AuthContext';
import { ThemeToggle } from '@/app/components/ui/ThemeToggle';
import { PasswordInput } from '@/app/components/ui/PasswordInput';
import { ConfirmDialog } from '@/app/components/ConfirmDialog';
import { AnimatedButton } from '@/app/components/ui/AnimatedButton';
import { GlassCard } from '@/app/components/ui/GlassCard';
import { SignOutButton } from '@/app/components/SignOutButton';
import { Footer } from '@/app/components/Footer';
import LottieLoader from '@/app/components/LottieLoader';

vi.mock('lottie-react', () => ({
  default: ({ style }: { style?: React.CSSProperties }) =>
    React.createElement('div', { 'data-testid': 'lottie-canvas', style }),
}));

function ThemeHarness() {
  const { theme, toggleTheme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme-val">{theme}</span>
      <button onClick={toggleTheme}>toggle</button>
      <button onClick={() => setTheme('light')}>set-light</button>
      <ThemeToggle showLabel />
    </div>
  );
}

function ModalHarness() {
  const m = useModals();
  return (
    <div>
      <span data-testid="modal-state">
        {[m.showAddMemberModal, m.showPaymentModal, m.showAddLeadModal, m.showAddUtilityModal].join(',')}
      </span>
      <button onClick={() => m.setShowAddMemberModal(true)}>open-member</button>
      <button onClick={() => m.setShowPaymentModal(true)}>open-pay</button>
      <button onClick={() => m.setShowAddLeadModal(true)}>open-lead</button>
      <button onClick={() => m.setShowAddUtilityModal(true)}>open-util</button>
    </div>
  );
}

function AuthHarness() {
  const { user, loading, token, signIn, signUp, signOut, createProfile } = useAuth();
  return (
    <div>
      <span data-testid="auth-loading">{String(loading)}</span>
      <span data-testid="auth-email">{user?.email || 'none'}</span>
      <span data-testid="auth-token">{token || 'none'}</span>
      <button onClick={() => signIn('a@b.com', 'pw123')}>do-signin</button>
      <button onClick={() => signUp('c@d.com', 'pw123')}>do-signup</button>
      <button onClick={() => createProfile('Owner', 'owner', '999')}>do-profile</button>
      <SignOutButton />
      <button onClick={() => signOut()}>manual-signout</button>
    </div>
  );
}

describe('UI Contexts & Primitive Components', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ThemeProvider, useTheme & ThemeToggle persist and switch themes', () => {
    localStorage.setItem('gym_ease_theme', 'light');
    render(
      <ThemeProvider>
        <ThemeHarness />
      </ThemeProvider>
    );

    expect(screen.getByTestId('theme-val')).toHaveTextContent('light');
    fireEvent.click(screen.getByText('toggle'));
    expect(screen.getByTestId('theme-val')).toHaveTextContent('dark');
    expect(localStorage.getItem('gym_ease_theme')).toBe('dark');

    fireEvent.click(screen.getByText('set-light'));
    expect(screen.getByTestId('theme-val')).toHaveTextContent('light');
  });

  it('ModalProvider & useModals manage modal visibility booleans', () => {
    render(
      <ModalProvider>
        <ModalHarness />
      </ModalProvider>
    );

    expect(screen.getByTestId('modal-state')).toHaveTextContent('false,false,false,false');
    fireEvent.click(screen.getByText('open-member'));
    fireEvent.click(screen.getByText('open-pay'));
    fireEvent.click(screen.getByText('open-lead'));
    fireEvent.click(screen.getByText('open-util'));
    expect(screen.getByTestId('modal-state')).toHaveTextContent('true,true,true,true');
  });

  it('AuthProvider handles initial session check, signIn, signUp, createProfile, and SignOutButton', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/users/current-user')) {
        return new Response(JSON.stringify({ id: 'u1', email: 'boot@gym.test', profile: null }), { status: 200 });
      }
      if (url.includes('/api/auth/sign-in')) {
        return new Response(
          JSON.stringify({ token: 't', userId: 'u1', user: { id: 'u1', email: 'signed@gym.test', profile: null } }),
          { status: 200 }
        );
      }
      if (url.includes('/api/auth/sign-out')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('auth-loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('auth-email')).toHaveTextContent('boot@gym.test');

    fireEvent.click(screen.getByText('do-signin'));
    await waitFor(() => expect(screen.getByTestId('auth-email')).toHaveTextContent('signed@gym.test'));

    fireEvent.click(screen.getByText('do-profile'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/users/current-user', expect.objectContaining({ method: 'POST' })));

    fireEvent.click(screen.getByText('Sign Out'));
    await waitFor(() => expect(screen.getByTestId('auth-email')).toHaveTextContent('none'));
    expect(screen.getByTestId('auth-token')).toHaveTextContent('none');

    fireEvent.click(screen.getByText('do-signup'));
    await waitFor(() => expect(screen.getByTestId('auth-token')).toHaveTextContent('http-only-cookie-active'));
  });

  it('PasswordInput, ConfirmDialog, AnimatedButton, GlassCard, Footer, and LottieLoader render and interact cleanly', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onBtnClick = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ v: '5.0', layers: [] }), { status: 200 }))
    );

    const { rerender } = render(
      <div>
        <PasswordInput placeholder="Secret" />
        <ConfirmDialog
          isOpen={true}
          title="Delete Item"
          message="Are you sure?"
          loading={false}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
        <AnimatedButton onClick={onBtnClick} variant="success">
          Click Me
        </AnimatedButton>
        <GlassCard gradient>
          <span>Glass Body</span>
        </GlassCard>
        <Footer />
        <LottieLoader size={64} />
      </div>
    );

    const pwInput = screen.getByPlaceholderText('Secret') as HTMLInputElement;
    expect(pwInput.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pwInput.type).toBe('text');

    fireEvent.click(screen.getByText('CONFIRM'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('CANCEL'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Click Me'));
    expect(onBtnClick).toHaveBeenCalledTimes(1);

    expect(screen.getByText('PARALLAX MACHINE INC')).toBeInTheDocument();
    expect(screen.getByText('Glass Body')).toBeInTheDocument();

    // Closed ConfirmDialog returns null
    rerender(
      <ConfirmDialog
        isOpen={false}
        title="Hidden"
        message="Hidden"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
  });
});
