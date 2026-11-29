import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Award,
  Phone,
  RefreshCw,
  User,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { Customer } from '../types/pos';
import { formatINR, isValidIndianMobile } from '../services/barcodeUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';

export interface ActiveCustomerSession {
  isGuest: boolean;
  mobile: string;
  name: string;
  isReturning: boolean;
  totalVisits: number;
  totalSpent: number;
  creditBalance?: number;
}

interface CustomerCheckInCardProps {
  shopName: string;
  lookupCustomer: (mobile: string) => Customer | undefined;
  onStartSession: (session: ActiveCustomerSession) => void;
}

export function CustomerCheckInCard({
  shopName,
  lookupCustomer,
  onStartSession,
}: CustomerCheckInCardProps) {
  const [mobile, setMobile] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [matchedCustomer, setMatchedCustomer] = useState<Customer | null>(null);

  useEffect(() => {
    if (mobile.length === 10 && isValidIndianMobile(mobile)) {
      const existing = lookupCustomer(mobile);
      if (existing) {
        setMatchedCustomer(existing);
        setName(existing.name ?? '');
      } else {
        setMatchedCustomer(null);
      }
      setError(null);
    } else {
      setMatchedCustomer(null);
    }
  }, [mobile, lookupCustomer]);

  const handleMobileChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 10);
    setMobile(digits);
    if (error) {
      setError(null);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValidIndianMobile(mobile)) {
      setError(
        'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
      );
      return;
    }

    const existing = lookupCustomer(mobile);
    onStartSession({
      isGuest: false,
      mobile,
      name: name.trim(),
      isReturning: existing !== undefined,
      totalVisits: existing ? existing.totalVisits : 1,
      totalSpent: existing ? existing.totalSpent : 0,
      creditBalance: existing?.creditBalance ?? 0,
    });
  };

  const handleGuestContinue = () => {
    onStartSession({
      isGuest: true,
      mobile: '',
      name: 'Walk-in Guest',
      isReturning: false,
      totalVisits: 0,
      totalSpent: 0,
      creditBalance: 0,
    });
  };

  const isMobileCompleteValid = mobile.length === 10 && isValidIndianMobile(mobile);

  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:py-14">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <Phone aria-hidden="true" className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-indigo-600">{shopName}</p>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Customer Check-In
            </h1>
          </div>
        </div>

        <p className="mt-3 text-sm leading-6 text-slate-600">
          Lock the customer&rsquo;s 10-digit Indian mobile number before scanning items so their itemized digital bill is routed automatically at checkout.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {/* +91 Mobile Input */}
          <div>
            <label
              htmlFor="checkin-mobile-input"
              className="block text-sm font-medium text-slate-700"
            >
              Customer Mobile Number <span className="text-rose-600">*</span>
            </label>
            <div className="mt-1.5 flex">
              <span className="inline-flex h-12 items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-3.5 font-mono text-base font-semibold text-slate-600">
                +91
              </span>
              <input
                id="checkin-mobile-input"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={10}
                autoFocus
                value={mobile}
                onChange={(e) => handleMobileChange(e.target.value)}
                placeholder="9876543210"
                aria-invalid={error !== null}
                aria-describedby={error ? 'checkin-mobile-error' : undefined}
                className={`h-12 w-full rounded-r-lg border bg-white px-4 font-mono text-lg font-semibold tracking-wider text-slate-900 tabular-nums placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 ${
                  error
                    ? 'border-rose-400 focus:border-rose-500 focus-visible:ring-rose-500/20'
                    : 'border-slate-300 focus:border-emerald-600 focus-visible:ring-emerald-600/20'
                }`}
              />
            </div>

            {error && (
              <p
                id="checkin-mobile-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-rose-600"
              >
                {error}
              </p>
            )}

            {mobile.length > 0 && mobile.length < 10 && !error && (
              <p className="mt-1.5 font-mono text-xs text-slate-500 tabular-nums">
                {10 - mobile.length} more {10 - mobile.length === 1 ? 'digit' : 'digits'} required
              </p>
            )}
          </div>

          {/* Returning Customer Emerald Badge + Pending Khata Pill */}
          {matchedCustomer && (
            <div
              data-testid="returning-customer-badge"
              className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3"
            >
              <Award
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-emerald-800">
                    Returning Customer
                  </p>
                  {(matchedCustomer.creditBalance ?? 0) > 0 && (
                    <span
                      data-testid="checkin-pending-khata-pill"
                      className="inline-flex rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 tabular-nums"
                    >
                      Pending Khata: {formatINR(matchedCustomer.creditBalance ?? 0)}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 font-mono text-xs text-emerald-700 tabular-nums">
                  {matchedCustomer.totalVisits}{' '}
                  {matchedCustomer.totalVisits === 1 ? 'visit' : 'visits'} · Total spent{' '}
                  {formatINR(matchedCustomer.totalSpent)}
                </p>
              </div>
            </div>
          )}

          {/* Optional Customer Name */}
          <div>
            <label
              htmlFor="checkin-name-input"
              className="block text-sm font-medium text-slate-700"
            >
              Customer Name <span className="font-normal text-slate-400">(Optional)</span>
            </label>
            <div className="relative mt-1.5">
              <User
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="checkin-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ramesh Sharma"
                className="h-11 w-full rounded-lg border border-slate-300 bg-white pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              />
            </div>
          </div>

          {/* Primary CTA */}
          <button
            type="submit"
            className={`flex h-12 w-full items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold text-white transition-colors ${
              isMobileCompleteValid
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-emerald-600/90 hover:bg-emerald-700'
            }`}
          >
            <span>Start Billing Session</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </form>

        {/* Secondary Walk-in Guest Link */}
        <div className="mt-5 border-t border-slate-200 pt-4 text-center">
          <button
            type="button"
            onClick={handleGuestContinue}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
          >
            <UserX aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Continue as Walk-in Guest</span>
          </button>
          <p className="text-[11px] text-slate-400">
            Guest sessions skip automated mobile receipt dispatch.
          </p>
        </div>
      </div>
    </div>
  );
}

interface ActiveCustomerBarProps {
  session: ActiveCustomerSession;
  onSwitchCustomer: () => void;
}

export function ActiveCustomerBar({
  session,
  onSwitchCustomer,
}: ActiveCustomerBarProps) {
  return (
    <div
      data-testid="active-customer-bar"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
        session.isGuest
          ? 'border-amber-200 bg-amber-50/70'
          : 'border-emerald-200 bg-emerald-50/60'
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
            session.isGuest
              ? 'bg-amber-100 text-amber-700'
              : 'bg-emerald-100 text-emerald-700'
          }`}
        >
          {session.isGuest ? (
            <UserX aria-hidden="true" className="h-5 w-5" />
          ) : (
            <UserCheck aria-hidden="true" className="h-5 w-5" />
          )}
        </div>

        <div className="min-w-0">
          {session.isGuest ? (
            <>
              <p className="text-sm font-semibold text-amber-950">Walk-in Guest</p>
              <p className="text-xs font-medium text-amber-700">
                Guest — No Auto-Bill Number
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  data-testid="locked-customer-mobile"
                  className="font-mono text-sm font-bold text-slate-900 tabular-nums"
                >
                  {formatIndianMobileDisplay(session.mobile)}
                </span>
                {session.name && (
                  <span className="truncate text-xs font-medium text-slate-700">
                    · {session.name}
                  </span>
                )}
                {(session.creditBalance ?? 0) > 0 && (
                  <span
                    data-testid="active-customer-khata-pill"
                    className="inline-flex rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 tabular-nums"
                  >
                    Pending Khata: {formatINR(session.creditBalance ?? 0)}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-emerald-700">
                {session.isReturning
                  ? `Returning Customer · ${session.totalVisits} ${session.totalVisits === 1 ? 'visit' : 'visits'}`
                  : 'New Customer · Auto-bill number locked'}
              </p>
            </>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onSwitchCustomer}
        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
      >
        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />
        <span>Switch Customer</span>
      </button>
    </div>
  );
}
