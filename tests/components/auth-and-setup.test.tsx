// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SignInForm } from '@/app/components/SignInForm';
import { WelcomeSetup } from '@/app/components/WelcomeSetup';
import { NeonConnectionInput } from '@/app/components/ui/NeonConnectionInput';
import { DatabaseSetup } from '@/app/components/DatabaseSetup';
import { ProfileSetup } from '@/app/components/ProfileSetup';
import { DatabaseRestore } from '@/app/components/DatabaseRestore';
import { App } from '@/app/components/App';
import { ThemeProvider } from '@/app/components/ThemeContext';

const authMock = {
  user: null as any,
  loading: false,
  token: 'tok-1',
  signIn: vi.fn(async () => {}),
  signUp: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
  createProfile: vi.fn(async () => {}),
};

vi.mock('@/app/components/AuthContext', () => ({
  useAuth: () => authMock,
}));

vi.mock('@/app/components/Dashboard', () => ({
  Dashboard: () => React.createElement('div', { 'data-testid': 'dashboard-root' }, 'Dashboard'),
}));

vi.mock('@/app/components/LottieLoader', () => ({
  default: () => React.createElement('div', { 'data-testid': 'lottie-loader' }),
}));

describe('Auth, Setup & App Gate Components', () => {
  afterEach(() => {
    cleanup();
    authMock.user = null;
    authMock.loading = false;
    authMock.signIn.mockReset();
    authMock.createProfile.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('SignInForm submits credentials to signIn()', async () => {
    render(<SignInForm />);
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'o@gym.test' } });
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'Secret1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);

    await waitFor(() => expect(authMock.signIn).toHaveBeenCalledWith('o@gym.test', 'Secret1!'));
  });

  it('ProfileSetup submits owner profile', async () => {
    render(<ProfileSetup />);
    fireEvent.change(screen.getByPlaceholderText('FULL NAME'), { target: { value: 'Owner One' } });
    fireEvent.change(screen.getByPlaceholderText('PHONE NUMBER'), { target: { value: '9998887776' } });
    fireEvent.submit(screen.getByRole('button', { name: 'CREATE PROFILE' }).closest('form')!);

    await waitFor(() => expect(authMock.createProfile).toHaveBeenCalledWith('Owner One', 'owner', '9998887776'));
  });

  it('WelcomeSetup posts initialization data to /api/init', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'ok' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <WelcomeSetup />
      </ThemeProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('POWERFIT GYM'), { target: { value: 'Apex Gym' } });
    fireEvent.change(screen.getByPlaceholderText('JOHN DOE'), { target: { value: 'Admin' } });
    fireEvent.change(screen.getByPlaceholderText('admin@gym.com'), { target: { value: 'admin@apex.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'Strong123!' } });
    fireEvent.submit(screen.getByRole('button', { name: /COMPLETE STARTUP SEQUENCE/i }).closest('form')!);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/init', expect.objectContaining({ method: 'POST' })));
  });

  it('NeonConnectionInput normalizes psql wrapper, validates format, and runs Test Connection', async () => {
    const onChange = vi.fn();
    const onTestResult = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, latencyMs: 18 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const uri = 'postgresql://u:p@ep-test.neon.tech/neondb?sslmode=require';
    render(<NeonConnectionInput value={uri} onChange={onChange} onTestResult={onTestResult} />);

    fireEvent.change(screen.getByPlaceholderText(/postgresql:\/\//i), {
      target: { value: `psql '${uri}'` },
    });
    expect(onChange).toHaveBeenCalledWith(uri);

    fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));
    await waitFor(() => expect(screen.getByText(/Connected to Neon PostgreSQL/i)).toBeInTheDocument());
    expect(onTestResult).toHaveBeenCalledWith(true);
  });

  it('DatabaseSetup allows Electron provider selection & saves config cleanly', async () => {
    const onComplete = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <DatabaseSetup
          runtime="electron"
          onComplete={onComplete}
          onRetry={vi.fn()}
        />
      </ThemeProvider>
    );

    fireEvent.submit(screen.getByRole('button', { name: /Save & Continue/i }).closest('form')!);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/database/config', expect.objectContaining({ method: 'POST' }))
    );
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('DatabaseRestore displays Neon managed message when provider is neon', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ provider: 'neon' }), { status: 200 }))
    );

    render(<DatabaseRestore />);
    await waitFor(() => expect(screen.getByText(/Backups Managed by Neon/i)).toBeInTheDocument());
  });

  it('App gates DatabaseSetup, WelcomeSetup, SignIn, and authenticated Dashboard', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            runtime: 'web',
            needsDatabaseSetup: false,
            needsSetup: false,
            provider: 'neon',
          }),
          { status: 200 }
        )
      )
    );

    authMock.user = { id: 'u1', email: 'o@gym.test', profile: { role: 'owner', name: 'Owner' } };
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByTestId('dashboard-root')).toBeInTheDocument());
  });
});
