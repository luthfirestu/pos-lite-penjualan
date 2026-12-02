import { useState, type FormEvent } from 'react';
import { ArrowRight, ShoppingBag } from 'lucide-react';

interface LoginPageProps {
  onLogin: (username: string, password: string) => boolean;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    if (!onLogin(username, password)) {
      setError('Username atau password salah. Coba lagi.');
    }
  };

  return (
    <main className="flex min-h-screen bg-white">
      <section className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-emerald-950 p-12 text-white lg:flex">
        <div className="absolute -top-32 -right-24 h-96 w-96 rounded-full bg-emerald-800/60 blur-3xl" />
        <div className="absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-teal-700/40 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10">
            <ShoppingBag className="h-5 w-5" />
          </div>
          <span className="text-lg font-semibold tracking-tight">
            POS Lite Penjualan
          </span>
        </div>

        <div className="relative max-w-lg">
          <p className="mb-4 text-sm font-semibold tracking-[0.2em] text-emerald-300 uppercase">
            Simple. Fast. Reliable.
          </p>
          <h1 className="text-5xl leading-tight font-semibold tracking-tight">
            Semua transaksi,
            <br />
            lebih teratur.
          </h1>
          <p className="mt-5 max-w-md text-base leading-7 text-emerald-100/75">
            Masuk ke workspace toko untuk mengelola penjualan, produk, dan
            laporan dalam satu tempat.
          </p>
        </div>

        <p className="relative text-xs text-emerald-100/50">
          POS Lite Penjualan · Workspace Admin
        </p>
      </section>

      <section className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex flex-col items-center text-center">
            <img
              src="/logo-ny.jpg"
              alt="Logo POS Lite Penjualan"
              className="mb-5 h-16 w-16 rounded-2xl object-cover shadow-sm"
            />
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900">
              Selamat datang
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              POS Lite Penjualan
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="username"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Username
              </label>
              <input
                id="username"
                name="username"
                type="text"
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Masukkan username"
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Masukkan password"
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10"
              />
            </div>

            {error && (
              <p role="alert" className="text-sm font-medium text-rose-600">
                {error}
              </p>
            )}

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-600/20"
            >
              Masuk ke POS
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}