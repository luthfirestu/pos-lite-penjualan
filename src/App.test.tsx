// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './App';

vi.mock('./sync/syncEngine', () => ({
  runSync: vi.fn().mockResolvedValue({ pushed: 0, pulled: 0, failed: 0, skipped: true }),
  startAutoSync: vi.fn(() => () => undefined),
}));

describe('application access', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('shows the login screen and keeps POS navigation inaccessible to guests', () => {
    render(<App />);

    expect(
      screen.getByRole('heading', { name: 'Selamat datang' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Sales')).not.toBeInTheDocument();
    expect(screen.queryByText('Receipts')).not.toBeInTheDocument();
  });

  it('restores a saved session when the app is opened again', () => {
    window.localStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin' })
    );

    render(<App />);
    expect(screen.getAllByText('Sales').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Users').length).toBeGreaterThan(0);
  });

  it('lands superusers on the dashboard, with reports merged into it', () => {
    window.localStorage.setItem(
      'pos-lite-session',
      JSON.stringify({
        userId: 'admin',
        username: 'admin',
        displayName: 'Admin',
        role: 'superuser',
      })
    );

    render(<App />);
    expect(screen.getAllByText('Dashboard').length).toBeGreaterThan(0);
    expect(screen.getByText(/Selamat (pagi|siang|sore|malam), Admin/)).toBeInTheDocument();
    expect(screen.queryByText('Reports')).not.toBeInTheDocument();
  });

  it('hides account management from sales users', () => {
    window.localStorage.setItem(
      'pos-lite-session',
      JSON.stringify({
        userId: 'usr-budi',
        username: 'budi',
        displayName: 'Budi',
        role: 'sales',
      })
    );

    render(<App />);
    expect(screen.getByText('Budi')).toBeInTheDocument();
    expect(screen.queryByText('Users')).not.toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
    expect(screen.getAllByText('Reports').length).toBeGreaterThan(0);
  });
});
