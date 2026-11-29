import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpenText,
  BookUser,
  Download,
  Lock,
  MessageCircle,
  Plus,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Customer,
  KhataTransaction,
  PaidNowMethod,
  ShopSettings,
} from '../types/pos';
import { formatINR, isValidIndianMobile } from '../services/barcodeUtils';
import { formatIstDateTime } from '../services/checkoutUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import { roundMoney } from '../services/billingEngine';
import {
  buildKhataReminderWhatsAppUrl,
  computeKhataKpis,
  downloadKhataCsv,
  type KhataMutationResult,
} from '../services/khataService';
import {
  CustomerKhataModal,
  type CustomerKhataModalMode,
} from '../components/CustomerKhataModal';
import { useOwnerAuth } from '../components/OwnerAuthContext';
import { useToast } from '../components/ToastProvider';

type KhataFilterTab = 'pending' | 'all' | 'settled';

interface KhataPageProps {
  customers: readonly Customer[];
  khataTransactions: readonly KhataTransaction[];
  settings: ShopSettings;
  onRecordPayment: (payload: {
    customerMobile: string;
    amount: number;
    paymentMethod: PaidNowMethod;
    note?: string;
  }) => KhataMutationResult;
  onAddManualCredit: (payload: {
    customerMobile: string;
    customerName?: string;
    amount: number;
    note?: string;
  }) => KhataMutationResult;
}

export function KhataPage({
  customers,
  khataTransactions,
  settings,
  onRecordPayment,
  onAddManualCredit,
}: KhataPageProps) {
  const { showToast } = useToast();
  const {
    isPinEnabled,
    isOwnerUnlocked,
    shouldMaskRevenue,
    openUnlockPrompt,
    requireOwnerAccess,
  } = useOwnerAuth();

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterTab, setFilterTab] = useState<KhataFilterTab>('pending');
  const [selectedModal, setSelectedModal] = useState<{
    mobile: string;
    mode: CustomerKhataModalMode;
  } | null>(null);

  // Quick "Add Old Balance" drawer for migrating paper Khata entries
  const [showAddOldModal, setShowAddOldModal] = useState<boolean>(false);
  const [oldMobile, setOldMobile] = useState<string>('');
  const [oldName, setOldName] = useState<string>('');
  const [oldAmount, setOldAmount] = useState<string>('');
  const [oldNote, setOldNote] = useState<string>('Old notebook balance');

  const kpis = useMemo(
    () => computeKhataKpis(customers, khataTransactions),
    [customers, khataTransactions]
  );

  const lastActivityByMobile = useMemo(() => {
    const map = new Map<string, string>();
    for (const tx of khataTransactions) {
      const existing = map.get(tx.customerMobile);
      if (!existing || Date.parse(tx.timestamp) > Date.parse(existing)) {
        map.set(tx.customerMobile, tx.timestamp);
      }
    }
    return map;
  }, [khataTransactions]);

  const tabCounts = useMemo(() => {
    let pending = 0;
    let settled = 0;
    for (const c of customers) {
      if (roundMoney(c.creditBalance ?? 0) > 0) {
        pending += 1;
      } else {
        settled += 1;
      }
    }
    return { pending, all: customers.length, settled };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const digitsOnly = searchQuery.replace(/\D/g, '');

    return [...customers]
      .filter((c) => {
        const due = roundMoney(c.creditBalance ?? 0);
        if (filterTab === 'pending' && due <= 0) return false;
        if (filterTab === 'settled' && due > 0) return false;
        if (!q) return true;
        const nameMatch = (c.name ?? '').toLowerCase().includes(q);
        const mobileMatch = digitsOnly
          ? c.mobile.includes(digitsOnly)
          : c.mobile.includes(q);
        return nameMatch || mobileMatch;
      })
      .sort((a, b) => {
        const diff = roundMoney(b.creditBalance ?? 0) - roundMoney(a.creditBalance ?? 0);
        if (diff !== 0) return diff;
        const aLast = lastActivityByMobile.get(a.mobile) || a.lastVisit;
        const bLast = lastActivityByMobile.get(b.mobile) || b.lastVisit;
        return Date.parse(bLast) - Date.parse(aLast);
      });
  }, [customers, filterTab, lastActivityByMobile, searchQuery]);

  const selectedCustomer = useMemo(
    () =>
      selectedModal
        ? customers.find((c) => c.mobile === selectedModal.mobile) ?? null
        : null,
    [customers, selectedModal]
  );

  const handleExportCsv = () => {
    if (customers.length === 0) {
      showToast('info', 'No customers to export', 'Khata ledger is currently empty.');
      return;
    }
    try {
      const filename = downloadKhataCsv(customers, khataTransactions);
      showToast('success', 'Khata CSV exported', `Downloaded ${filename}`);
    } catch (error) {
      showToast(
        'error',
        'CSV export failed',
        error instanceof Error ? error.message : 'Unable to download CSV file.'
      );
    }
  };

  const handleOpenAddOldBalance = () => {
    requireOwnerAccess(
      () => {
        setOldMobile('');
        setOldName('');
        setOldAmount('');
        setOldNote('Old notebook balance');
        setShowAddOldModal(true);
      },
      'always',
      'Enter Owner PIN to add manual old Khata balance.'
    );
  };

  const handleSubmitNewOldBalance = (event: FormEvent) => {
    event.preventDefault();
    const cleanedMobile = oldMobile.replace(/\D/g, '').slice(0, 10);
    if (!isValidIndianMobile(cleanedMobile)) {
      showToast(
        'error',
        'Invalid mobile number',
        'Enter a valid 10-digit Indian mobile number starting with 6–9.'
      );
      return;
    }
    const parsedAmt = Number.parseFloat(oldAmount);
    const cleanAmt = Number.isFinite(parsedAmt) ? roundMoney(parsedAmt) : 0;
    if (cleanAmt <= 0) {
      showToast('error', 'Invalid amount', 'Old balance must be greater than ₹0.');
      return;
    }

    try {
      const result = onAddManualCredit({
        customerMobile: cleanedMobile,
        customerName: oldName.trim() || undefined,
        amount: cleanAmt,
        note: oldNote.trim() || 'Old notebook balance',
      });
      setShowAddOldModal(false);
      setFilterTab('pending');
      showToast(
        'success',
        `Added ${formatINR(result.transaction.amount)} old balance`,
        `${result.customer.name || formatIndianMobileDisplay(result.customer.mobile)} now has ${formatINR(
          result.customer.creditBalance ?? 0
        )} pending Khata.`
      );
    } catch (error) {
      showToast(
        'error',
        'Could not add old balance',
        error instanceof Error ? error.message : 'Please check the entered details.'
      );
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Customer Khata
            </h1>
            <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
              Udhaar Ledger
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Track regular customer credit balances, record repayments, and send free WhatsApp
            reminders.
          </p>
        </div>

        <button
          type="button"
          data-testid="add-old-balance-top-btn"
          onClick={handleOpenAddOldBalance}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
        >
          {isPinEnabled && !isOwnerUnlocked ? (
            <Lock aria-hidden="true" className="h-4 w-4" />
          ) : (
            <Plus aria-hidden="true" className="h-4 w-4" />
          )}
          <span>Add Old Balance</span>
        </button>
      </div>

      {/* Top 4 KPI Cards */}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Total Pending Udhaar */}
        <div
          data-testid="kpi-pending-udhaar-card"
          className="rounded-xl border border-amber-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">
              Total Pending Udhaar
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <Wallet aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p
              data-testid="kpi-pending-udhaar-value"
              className="font-mono text-2xl font-bold text-amber-700 tabular-nums"
            >
              {shouldMaskRevenue ? '₹ •••••' : formatINR(kpis.totalPendingUdhaar)}
            </p>
            {shouldMaskRevenue && (
              <button
                type="button"
                data-testid="unlock-khata-revenue-btn"
                onClick={() =>
                  openUnlockPrompt('Enter 4-digit Owner PIN to reveal Khata totals.')
                }
                aria-label="Unlock Khata totals with Owner PIN"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <Lock aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Unlock</span>
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">Outstanding across all accounts</p>
        </div>

        {/* 2. Customers with Due */}
        <div
          data-testid="kpi-customers-due-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Customers with Due</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <Users aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <p
            data-testid="kpi-customers-due-value"
            className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums"
          >
            {kpis.customersWithDueCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Out of {customers.length} saved{' '}
            {customers.length === 1 ? 'customer' : 'customers'}
          </p>
        </div>

        {/* 3. Collected Today */}
        <div
          data-testid="kpi-collected-today-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Collected Today</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <ArrowDownLeft aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <p
            data-testid="kpi-collected-today-value"
            className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums"
          >
            {shouldMaskRevenue ? '₹ •••••' : formatINR(kpis.collectedToday)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Khata repayments received (IST)</p>
        </div>

        {/* 4. New Udhaar Today */}
        <div
          data-testid="kpi-new-udhaar-today-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">New Udhaar Today</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <p
            data-testid="kpi-new-udhaar-today-value"
            className="mt-2 font-mono text-2xl font-bold text-indigo-700 tabular-nums"
          >
            {shouldMaskRevenue ? '₹ •••••' : formatINR(kpis.newUdhaarToday)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Credit bills &amp; entries today (IST)</p>
        </div>
      </div>

      {/* Search, Filter Tabs & Export Bar */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              aria-label="Search Khata customers by mobile or name"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer mobile number or name..."
              className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear Khata search"
                className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter Khata customers"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1"
            >
              {(
                [
                  { id: 'pending', label: `Pending Due (${tabCounts.pending})` },
                  { id: 'all', label: `All (${tabCounts.all})` },
                  { id: 'settled', label: `Settled (${tabCounts.settled})` },
                ] as const
              ).map((tab) => {
                const active = filterTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`khata-filter-${tab.id}`}
                    onClick={() => setFilterTab(tab.id)}
                    className={`h-9 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="export-khata-csv-btn"
              onClick={handleExportCsv}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Download aria-hidden="true" className="h-4 w-4 text-indigo-600" />
              <span>Export Khata CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Customer Khata Ledger List */}
      <div className="mt-5">
        {filteredCustomers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <BookUser aria-hidden="true" className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              {customers.length === 0
                ? 'No Khata accounts yet'
                : filterTab === 'pending' && !searchQuery
                  ? 'All customer Khata balances are settled'
                  : 'No customers match your search'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
              {customers.length === 0
                ? 'Select the Khata / Udhaar tab during POS checkout, or add a customer’s old notebook balance above.'
                : 'Switch filter tabs to view all customers or clear your search query.'}
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <ul className="divide-y divide-slate-200">
              {filteredCustomers.map((customer) => {
                const due = roundMoney(Math.max(0, customer.creditBalance ?? 0));
                const lastActivity =
                  lastActivityByMobile.get(customer.mobile) || customer.lastVisit;
                let reminderHref: string | null = null;
                if (due > 0) {
                  try {
                    reminderHref = buildKhataReminderWhatsAppUrl(customer, settings);
                  } catch {
                    reminderHref = null;
                  }
                }

                return (
                  <li
                    key={customer.mobile}
                    data-testid={`khata-customer-row-${customer.mobile}`}
                    className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-slate-50/70 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
                  >
                    {/* Customer Identity & Activity */}
                    <div className="flex min-w-0 items-start gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg font-bold text-sm ${
                          due > 0
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {(customer.name?.trim()?.[0] || 'C').toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {customer.name?.trim() || 'Regular Customer'}
                          </p>
                          <span className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                            {formatIndianMobileDisplay(customer.mobile)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Last activity:{' '}
                          <span className="font-mono tabular-nums">
                            {formatIstDateTime(lastActivity)}
                          </span>{' '}
                          • {customer.totalVisits}{' '}
                          {customer.totalVisits === 1 ? 'visit' : 'visits'}
                        </p>
                      </div>
                    </div>

                    {/* Balance + 1-Tap Action Buttons */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between lg:justify-end">
                      <div className="sm:text-right">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          {due > 0 ? 'Pending Due' : 'Status'}
                        </p>
                        <p
                          data-testid={`khata-due-${customer.mobile}`}
                          className={`font-mono text-lg font-bold tabular-nums ${
                            due > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {due > 0 ? formatINR(due) : '₹0.00 Settled'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={due <= 0}
                          data-testid={`khata-receive-btn-${customer.mobile}`}
                          onClick={() =>
                            setSelectedModal({
                              mobile: customer.mobile,
                              mode: 'receive_payment',
                            })
                          }
                          className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap"
                        >
                          <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>Receive Payment</span>
                        </button>

                        {reminderHref ? (
                          <a
                            href={reminderHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`khata-remind-btn-${customer.mobile}`}
                            className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap"
                          >
                            <MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />
                            <span>WhatsApp Remind</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="inline-flex h-11 cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3.5 text-xs font-semibold text-slate-400 whitespace-nowrap"
                          >
                            <MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />
                            <span>WhatsApp Remind</span>
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`khata-passbook-btn-${customer.mobile}`}
                          onClick={() =>
                            setSelectedModal({
                              mobile: customer.mobile,
                              mode: 'passbook',
                            })
                          }
                          className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
                        >
                          <BookOpenText aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />
                          <span>Passbook</span>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* Customer Passbook & Receive Payment Modal */}
      <CustomerKhataModal
        customer={selectedCustomer}
        transactions={khataTransactions}
        settings={settings}
        initialMode={selectedModal?.mode ?? 'passbook'}
        onRecordPayment={onRecordPayment}
        onAddManualCredit={onAddManualCredit}
        onClose={() => setSelectedModal(null)}
      />

      {/* Add Manual Old Balance Modal (New or Existing Customer) */}
      {showAddOldModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-old-balance-title"
          data-testid="add-old-balance-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2
                  id="add-old-balance-title"
                  className="text-base font-bold text-slate-900"
                >
                  Add Old Khata Balance
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Carry forward an old register/notebook balance for any +91 customer.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddOldModal(false)}
                aria-label="Close Add Old Balance dialog"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitNewOldBalance} className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="old-khata-mobile"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Customer Mobile (+91)
                </label>
                <div className="mt-1 flex">
                  <span className="inline-flex h-11 items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-3 font-mono text-sm font-semibold text-slate-600">
                    +91
                  </span>
                  <input
                    id="old-khata-mobile"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={oldMobile}
                    onChange={(e) => setOldMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9876543210"
                    className="h-11 w-full rounded-r-lg border border-slate-300 bg-white px-3 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="old-khata-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Customer Name (Optional)
                </label>
                <input
                  id="old-khata-name"
                  type="text"
                  value={oldName}
                  onChange={(e) => setOldName(e.target.value)}
                  placeholder="e.g. Suresh Sharma"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="old-khata-amount"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Pending Old Balance (₹)
                </label>
                <input
                  id="old-khata-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={oldAmount}
                  onChange={(e) => setOldAmount(e.target.value)}
                  placeholder="e.g. 450.00"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="old-khata-note"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Note
                </label>
                <input
                  id="old-khata-note"
                  type="text"
                  value={oldNote}
                  onChange={(e) => setOldNote(e.target.value)}
                  placeholder="Old notebook balance"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddOldModal(false)}
                  className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="submit-old-balance-btn"
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  <span>Save to Khata</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
