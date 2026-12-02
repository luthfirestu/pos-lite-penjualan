// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { App } from './App';

describe('application access', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the login screen and keeps POS navigation inaccessible to guests', () => {
    render(<App />);

    expect(
      screen.getByRole('heading', { name: 'Selamat datang' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Sales')).not.toBeInTheDocument();
    expect(screen.queryByText('Receipts')).not.toBeInTheDocument();
  });

  it('returns to login when the active session expires', () => {
    vi.useFakeTimers();
    const expiresAt = Date.now() + 1_000;
    sessionStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin', expiresAt })
    );

    render(<App />);
    expect(screen.getAllByText('Sales').length).toBeGreaterThan(0);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(
      screen.getByRole('heading', { name: 'Selamat datang' })
    ).toBeInTheDocument();
    expect(sessionStorage.getItem('pos-lite-session')).toBeNull();
  });
});
