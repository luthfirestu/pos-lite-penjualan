// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './App';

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
  });
});
