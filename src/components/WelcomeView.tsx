import { useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { BrandMark } from './ui/BrandMark.tsx';
import { PrimaryButton } from './ui/Primitives.tsx';

interface WelcomeViewProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  error: string | null;
}

export function WelcomeView({ onSignIn, signingIn, error }: WelcomeViewProps) {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div className="min-h-screen bg-surface text-ink flex flex-col">
      {/* Three-zone Top Bar Contract */}
      <header className="border-b border-line bg-surface sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0"
          >
            <BrandMark size={28} />
            <span style={{ fontFamily: 'var(--font-display)' }}>GroupSave</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-ink-secondary">
            <a href="#principles" className="hover:text-ink transition-colors whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#safeguards" className="hover:text-ink transition-colors whitespace-nowrap shrink-0">
              Safeguards
            </a>
            <a href="#roadmap" className="hover:text-ink transition-colors whitespace-nowrap shrink-0">
              Roadmap
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PrimaryButton onClick={() => void onSignIn()} disabled={signingIn}>
              {signingIn ? 'Signing in...' : 'Sign in'}
            </PrimaryButton>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Balanced 2-Column Editorial Hero */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 py-12 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-forest-900 mb-3">
                Collaborative savings for Kenya
              </p>
              <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-ink leading-[1.1]">
                Save Together. Achieve Together.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-ink-secondary leading-relaxed max-w-xl">
                Organise equal contributions in Kenyan Shillings with friends, family, or
                colleagues. Track every obligation, confirm M-Pesa Daraja receipts, and govern
                withdrawals transparently through a shared ledger.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <PrimaryButton
                  onClick={() => void onSignIn()}
                  disabled={signingIn}
                  className="min-h-[48px] px-6 text-sm"
                >
                  {signingIn ? 'Opening sign-in...' : 'Continue with Google'}
                  <ArrowRight className="w-4 h-4" />
                </PrimaryButton>
                <a
                  href="#principles"
                  className="text-sm font-medium text-ink-secondary hover:text-ink underline underline-offset-4 transition-colors px-2 py-2 whitespace-nowrap shrink-0"
                >
                  Explore architecture
                </a>
              </div>

              {error && (
                <p role="alert" className="mt-4 text-sm text-red-700 font-medium">
                  {error}
                </p>
              )}

              <div className="mt-10 pt-6 border-t border-line flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-ink-muted">
                <span>Currency: KES</span>
                <span aria-hidden="true">·</span>
                <span>Safaricom Daraja Sandbox ready</span>
                <span aria-hidden="true">·</span>
                <span>Append-only ledger</span>
              </div>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="w-full min-h-[280px] sm:min-h-[360px] lg:min-h-[420px] rounded-xl overflow-hidden border border-line bg-forest-50 relative">
                {!imageFailed ? (
                  <img
                    src="/src/assets/images/groupsave_welcome_hero_1797773198697.jpg"
                    alt="Members of a Kenyan savings group meeting together in a sunlit Nairobi boardroom"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-forest-50 to-slate-100">
                    <BrandMark size={44} className="mb-4" />
                    <p className="text-base font-semibold text-ink">GroupSave Workspace</p>
                    <p className="text-sm text-ink-secondary mt-1 max-w-xs">
                      Transparent equal-contribution tracking built for Kenyan groups.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-Column Metric & Readiness Strip */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border-t border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
            <div className="py-6 pr-6">
              <div className="font-mono text-2xl font-semibold text-ink tabular-nums">17</div>
              <div className="mt-1 text-xs text-ink-secondary">Relational PostgreSQL entities</div>
            </div>
            <div className="py-6 lg:px-6 pl-4">
              <div className="font-mono text-2xl font-semibold text-ink tabular-nums">KES</div>
              <div className="mt-1 text-xs text-ink-secondary">Integer minor-unit accounting</div>
            </div>
            <div className="py-6 pr-6 lg:px-6">
              <div className="font-mono text-2xl font-semibold text-ink tabular-nums">4</div>
              <div className="mt-1 text-xs text-ink-secondary">Withdrawal approval models</div>
            </div>
            <div className="py-6 pl-4 lg:pl-6">
              <div className="font-mono text-2xl font-semibold text-ink tabular-nums">Sandbox</div>
              <div className="mt-1 text-xs text-ink-secondary">Daraja STK callback isolation</div>
            </div>
          </div>
        </section>

        {/* Core Safeguards */}
        <section id="principles" className="bg-canvas border-t border-line py-16">
          <div className="max-w-6xl mx-auto px-5 sm:px-8">
            <div className="max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                Built around financial accountability
              </h2>
              <p className="mt-2 text-sm sm:text-base text-ink-secondary leading-relaxed">
                Every design decision protects member visibility, group ownership of funds, and
                verifiable transaction history.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              <div>
                <div className="w-10 h-10 rounded-lg bg-surface border border-line flex items-center justify-center text-forest-900 mb-4">
                  <Users className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-ink">Equal Contribution Engine</h3>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Weekly, monthly, and quarterly cycles with automatic obligations and partial
                  payment support.
                </p>
              </div>
              <div>
                <div className="w-10 h-10 rounded-lg bg-surface border border-line flex items-center justify-center text-forest-900 mb-4">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-ink">M-Pesa Daraja Ready</h3>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Server-verified STK Push initiation, idempotent callbacks, and zero PIN storage.
                </p>
              </div>
              <div id="safeguards">
                <div className="w-10 h-10 rounded-lg bg-surface border border-line flex items-center justify-center text-forest-900 mb-4">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-ink">Group-Owned Accounts</h3>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Groups link their own Paybill, Till, bank, or licensed PSP account prior to live
                  collections.
                </p>
              </div>
              <div>
                <div className="w-10 h-10 rounded-lg bg-surface border border-line flex items-center justify-center text-forest-900 mb-4">
                  <Lock className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-ink">Append-Only Ledger</h3>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Corrections post compensating entries so historical contribution records are
                  never silently altered.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Staged Delivery Roadmap */}
        <section id="roadmap" className="border-t border-line py-16">
          <div className="max-w-6xl mx-auto px-5 sm:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  Phased platform rollout
                </h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  Phase 1 establishes authentication, profiles, relational database schema, and
                  responsive navigation.
                </p>
              </div>
            </div>

            <div className="border border-line rounded-xl overflow-hidden bg-surface divide-y divide-line">
              {[
                { phase: 'Phase 1', scope: 'Authentication, user profiles, 17-table PostgreSQL schema, design system, and navigation shell', state: 'Active' },
                { phase: 'Phase 2', scope: 'Group creation wizard, expiring invite links, join codes, and equal contribution plans', state: 'Next' },
                { phase: 'Phase 3', scope: 'Contribution schedule generation, partial payments, immutable ledger, and reconciliation', state: 'Planned' },
                { phase: 'Phase 4', scope: 'Safaricom Daraja Sandbox STK Push, callback verification, and payment receipts', state: 'Planned' },
                { phase: 'Phase 5', scope: 'Group chat, announcements, activity feed with milestone celebrations, and alerts', state: 'Planned' },
                { phase: 'Phase 6', scope: 'Versioned withdrawal rules, voting approvals, and platform administration console', state: 'Planned' },
              ].map((row) => (
                <div
                  key={row.phase}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-5 min-w-0">
                    <span className="font-mono text-xs font-semibold text-ink w-20 shrink-0">
                      {row.phase}
                    </span>
                    <span className="text-ink-secondary">{row.scope}</span>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      row.state === 'Active' ? 'text-forest-900' : 'text-ink-muted'
                    }`}
                  >
                    {row.state}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-ink-muted">
          <span>GroupSave — Save Together. Achieve Together.</span>
          <span>Kenyan Shillings (KES) · Non-custodial architecture</span>
        </div>
      </footer>
    </div>
  );
}
