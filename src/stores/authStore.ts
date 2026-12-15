import { create } from 'zustand';
import type { AuthSession } from '../auth/session';

interface AuthState {
  session: AuthSession | null;
  setSession: (session: AuthSession | null) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
}));

export function getCurrentSession(): AuthSession | null {
  return useAuthStore.getState().session;
}
