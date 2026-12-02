import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ShoppingBag,
  Receipt,
  Package,
  BarChart3,
  RefreshCw,
  LogOut,
} from 'lucide-react';
import { db } from './db/schema';
import { seedDatabase } from './db/seed';
import { runSync, startAutoSync } from './sync/syncEngine';
import { PosPage } from './pages/PosPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { ItemsPage } from './pages/ItemsPage';
import { ReportsPage } from './pages/ReportsPage';
import { LoginPage } from './pages/LoginPage';
import { login, logout, readSession, type AuthSession } from './auth/session';

type NavTab = 'pos' | 'transactions' | 'products' | 'reports';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof ShoppingBag }[] = [
  { id: 'pos', label: 'Sales', icon: ShoppingBag },
  { id: 'transactions', label: 'Receipts', icon: Receipt },
  { id: 'products', label: 'Items', icon: Package },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
];

export function App() {
  const [session, setSession] = useState<AuthSession | null>(() =>
    readSession()
  );

  useEffect(() => {
    if (!session) return;

    const timeout = window.setTimeout(() => {
      logout();
      setSession(null);
    }, Math.max(0, session.expiresAt - Date.now()));

    return () => window.clearTimeout(timeout);
  }, [session]);

  const handleLogin = (username: string, password: string): boolean => {
    const newSession = login(username, password);
    if (!newSession) return false;
    setSession(newSession);
    return true;
  };

  const handleLogout = () => {
    logout();
    setSession(null);
  };

  if (!session) {
    return <LoginPage onLogin={handleLogin} />;
  }

  return <PosApp username={session.username} onLogout={handleLogout} />;
}

function PosApp({
  username,
  onLogout,
}: {
  username: string;
  onLogout: () => void;
}) {
  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const pendingSyncCount =
    useLiveQuery(async () => {
      return db.syncQueue.where('status').equals('pending').count();
    }, []) ?? 0;

  useEffect(() => {
    void seedDatabase();
    const stopAutoSync = startAutoSync(60000);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      stopAutoSync();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (pendingSyncCount > 0 && isOnline) {
      void runSync();
    }
  }, [pendingSyncCount, isOnline]);

  const handleManualSync = async () => {
    if (syncing || !isOnline) return;
    setSyncing(true);
    try {
      const result = await runSync({ retryFailed: true });
      if (result.message) {
        window.alert(result.message);
      }
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-4 lg:gap-6">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src="/logo-ny.jpg"
              alt="POS Lite Penjualan"
              className="h-8 w-8 shrink-0 rounded-lg object-cover"
            />
            <span className="truncate text-sm font-semibold tracking-tight whitespace-nowrap text-emerald-700 sm:text-base">
              POS Lite Penjualan
            </span>
          </div>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition ${
                    isActive
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncing || !isOnline}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                syncing ? 'animate-spin text-emerald-600' : ''
              }`}
            />
            <span>Sync</span>
            {pendingSyncCount > 0 && (
              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                {pendingSyncCount}
              </span>
            )}
          </button>

          <div
            title={isOnline ? 'Online' : 'Offline Mode'}
            aria-label={isOnline ? 'Online' : 'Offline Mode'}
            className={`flex h-7 w-7 items-center justify-center rounded-full ${
              isOnline ? 'bg-emerald-50' : 'bg-amber-50'
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                isOnline ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          </div>

          <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 sm:flex">
            <span className="text-xs font-medium text-slate-600">{username}</span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Keluar"
            aria-label="Keluar"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto p-4">
        {activeTab === 'pos' && <PosPage />}
        {activeTab === 'transactions' && <ReceiptsPage />}
        {activeTab === 'products' && <ItemsPage />}
        {activeTab === 'reports' && <ReportsPage />}
      </main>

      <nav className="flex shrink-0 items-center justify-around border-t border-slate-200 bg-white py-1.5 md:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium ${
                isActive ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default App;