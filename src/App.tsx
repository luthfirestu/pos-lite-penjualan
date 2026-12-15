import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Network } from '@capacitor/network';
import {
  ShoppingBag,
  Receipt,
  Package,
  BarChart3,
  RefreshCw,
  LogOut,
  Wifi,
  WifiOff,
  Users,
  LayoutDashboard,
  Store,
} from 'lucide-react';
import { db, type UserRole } from './db/schema';
import { seedDatabase } from './db/seed';
import { runSync, startAutoSync } from './sync/syncEngine';
import { PosPage } from './pages/PosPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { ItemsPage } from './pages/ItemsPage';
import { ReportsPage } from './pages/ReportsPage';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { DashboardPage } from './pages/DashboardPage';
import {
  isSuperuser,
  roleLabel,
  login,
  logout,
  readSession,
  revalidateSession,
  type AuthSession,
} from './auth/session';
import { useAuthStore } from './stores/authStore';
import { usePosStore } from './stores/posStore';
import { IS_STAGING } from './config/appEnv';
import { StagingBanner } from './components/StagingBanner';

type NavTab =
  | 'dashboard'
  | 'pos'
  | 'bazaar'
  | 'transactions'
  | 'products'
  | 'reports'
  | 'users';

/**
 * Superuser mendarat di Dashboard; laporan detail ada di dalam Dashboard
 * (tab "Laporan Detail"), jadi menu Reports hanya untuk sales & bazaar.
 * Akun bazaar jualan di kasir Bazaar (harga patokan dari Items) dan boleh
 * mengelola Items, tapi tidak bisa membuka kasir harian sales.
 */
const NAV_ITEMS: {
  id: NavTab;
  label: string;
  icon: typeof ShoppingBag;
  roles: UserRole[];
}[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['superuser'] },
  { id: 'pos', label: 'Sales', icon: ShoppingBag, roles: ['superuser', 'sales'] },
  { id: 'bazaar', label: 'Bazaar', icon: Store, roles: ['superuser', 'bazaar'] },
  { id: 'transactions', label: 'Receipts', icon: Receipt, roles: ['superuser', 'sales', 'bazaar'] },
  { id: 'products', label: 'Items', icon: Package, roles: ['superuser', 'sales', 'bazaar'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['sales', 'bazaar'] },
  { id: 'users', label: 'Users', icon: Users, roles: ['superuser'] },
];

function homeTabFor(role: UserRole): NavTab {
  if (role === 'superuser') return 'dashboard';
  if (role === 'bazaar') return 'bazaar';
  return 'pos';
}

export function App() {
  // Sesi disimpan di store global supaya posStore & halaman bisa tahu siapa
  // yang sedang login (untuk mencap transaksi & menyaring data per sales).
  useState(() => {
    useAuthStore.getState().setSession(readSession());
    return true;
  });
  const session = useAuthStore((state) => state.session);
  const setSession = useAuthStore((state) => state.setSession);

  const handleLogin = async (
    username: string,
    password: string
  ): Promise<boolean> => {
    const newSession = await login(username, password);
    if (!newSession) return false;
    usePosStore.getState().resetPos();
    setSession(newSession);
    return true;
  };

  const handleLogout = useCallback(() => {
    logout();
    usePosStore.getState().resetPos();
    setSession(null);
  }, [setSession]);

  if (!session) {
    return (
      <>
        {IS_STAGING && <StagingBanner />}
        <LoginPage onLogin={handleLogin} />
      </>
    );
  }

  return <PosApp session={session} onLogout={handleLogout} />;
}

function PosApp({
  session,
  onLogout,
}: {
  session: AuthSession;
  onLogout: () => void;
}) {
  const [selectedTab, setActiveTab] = useState<NavTab>(() =>
    homeTabFor(session.role)
  );
  const setSession = useAuthStore((state) => state.setSession);
  const canManage = isSuperuser(session);
  const navItems = NAV_ITEMS.filter((item) => item.roles.includes(session.role));
  // Role bisa berubah lewat sync: tab yang tidak tersedia lagi jatuh ke tab utama.
  const activeTab: NavTab = navItems.some((item) => item.id === selectedTab)
    ? selectedTab
    : homeTabFor(session.role);

  // Akun bisa dinonaktifkan / diubah role-nya oleh superuser (mungkin dari
  // perangkat lain lewat sync): cek ulang sesi setiap tabel users berubah.
  const usersVersion = useLiveQuery(
    async () => {
      const users = await db.users.toArray();
      return users.map((u) => `${u.id}:${u.updatedAt}`).join('|');
    },
    []
  );

  useEffect(() => {
    if (usersVersion === undefined) return;
    let cancelled = false;
    void revalidateSession(session).then((next) => {
      if (cancelled) return;
      if (!next) {
        window.alert('Your account has been deactivated or deleted. Please log in again.');
        onLogout();
        return;
      }
      if (
        next.userId !== session.userId ||
        next.role !== session.role ||
        next.displayName !== session.displayName ||
        next.username !== session.username
      ) {
        setSession(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [usersVersion, session, onLogout, setSession]);


  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(false);

  const pendingSyncCount =
    useLiveQuery(async () => {
      return db.syncQueue
        .where('status')
        .anyOf('pending', 'error')
        .count();
    }, []) ?? 0;

  useEffect(() => {
    void seedDatabase();
    const stopAutoSync = startAutoSync(60000);
    let disposed = false;
    const updateNetworkStatus = ({ connected }: { connected: boolean }) => {
      setIsOnline(connected);
    };
    void Network.getStatus().then((status) => {
      if (!disposed) updateNetworkStatus(status);
    });
    const networkListener = Network.addListener(
      'networkStatusChange',
      updateNetworkStatus
    );

    return () => {
      disposed = true;
      stopAutoSync();
      void networkListener.then((listener) => listener.remove());
    };
  }, []);

  useEffect(() => {
    if (pendingSyncCount > 0 && isOnline) {
      void runSync({ retryFailed: true });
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
      {IS_STAGING && <StagingBanner />}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-4 lg:gap-6">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src="/logo-ny.jpg"
              alt="POS Lite"
              className="h-8 w-8 shrink-0 rounded-lg object-cover"
            />
            <span className="truncate text-sm font-semibold tracking-tight whitespace-nowrap text-emerald-700 sm:text-base">
              POS Lite
            </span>
          </div>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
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
            className={`flex h-7 w-7 items-center justify-center ${
              isOnline ? 'text-emerald-600' : 'text-slate-400'
            }`}
          >
            {isOnline ? (
              <Wifi className="h-5 w-5" />
            ) : (
              <WifiOff className="h-5 w-5" />
            )}
          </div>

          <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 sm:flex">
            <span className="text-xs font-medium text-slate-600">
              {session.displayName}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                canManage
                  ? 'bg-violet-100 text-violet-700'
                  : session.role === 'bazaar'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {roleLabel(session.role)}
            </span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Log out"
            aria-label="Log out"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto p-4">
        {activeTab === 'dashboard' && canManage && (
          <DashboardPage onNavigate={setActiveTab} />
        )}
        {activeTab === 'pos' && <PosPage key="pos" mode="sales" />}
        {activeTab === 'bazaar' && <PosPage key="bazaar" mode="bazaar" />}
        {activeTab === 'transactions' && <ReceiptsPage />}
        {activeTab === 'products' && <ItemsPage />}
        {activeTab === 'reports' && !canManage && <ReportsPage />}
        {activeTab === 'users' && canManage && <UsersPage />}
      </main>

      <nav className="flex shrink-0 items-center justify-around border-t border-slate-200 bg-white py-1.5 md:hidden">
        {navItems.map((item) => {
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