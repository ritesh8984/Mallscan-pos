import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BookUser,
  CheckCircle2,
  CreditCard,
  Lock,
  MessageCircle,
  Plus,
  ReceiptText,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Customer,
  KhataTransaction,
  PaidNowMethod,
  ShopSettings,
} from '../types/pos';
import { formatINR } from '../services/barcodeUtils';
import { formatIstDateTime, formatPaymentMethodLabel } from '../services/checkoutUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import { roundMoney } from '../services/billingEngine';
import {
  buildKhataPaymentReceiptWhatsAppUrl,
  buildKhataReminderWhatsAppUrl,
  type KhataMutationResult,
} from '../services/khataService';
import { useOwnerAuth } from './OwnerAuthContext';
import { useToast } from './ToastProvider';

export type CustomerKhataModalMode = 'passbook' | 'receive_payment' | 'manual_credit';

interface CustomerKhataModalProps {
  customer: Customer | null;
  transactions: readonly KhataTransaction[];
  settings: ShopSettings;
  initialMode?: CustomerKhataModalMode;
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
  onClose: () => void;
}

const PAYMENT_MODES: ReadonlyArray<{
  id: PaidNowMethod;
  label: string;
  icon: typeof Banknote;
}> = [
  { id: 'cash', label: 'Cash', icon: Banknote },
  { id: 'upi', label: 'UPI', icon: Smartphone },
  { id: 'card', label: 'Card', icon: CreditCard },
];

function getTxMeta(tx: KhataTransaction): {
  title: string;
  isCredit: boolean;
} {
  switch (tx.type) {
    case 'credit_sale':
      return {
        title: tx.invoiceId ? `Credit Bill #${tx.invoiceId}` : 'Credit Bill',
        isCredit: true,
      };
    case 'manual_credit':
      return {
        title: 'Old Balance Added',
        isCredit: true,
      };
    case 'payment_received':
      return {
        title: `Payment Received (${
          tx.paymentMethod ? formatPaymentMethodLabel(tx.paymentMethod) : 'Cash'
        })`,
        isCredit: false,
      };
    case 'return_adjustment':
      return {
        title: tx.invoiceId ? `Return Adjustment #${tx.invoiceId}` : 'Return Adjustment',
        isCredit: false,
      };
  }
}

export function CustomerKhataModal({
  customer,
  transactions,
  settings,
  initialMode = 'passbook',
  onRecordPayment,
  onAddManualCredit,
  onClose,
}: CustomerKhataModalProps) {
  const { showToast } = useToast();
  const { isPinEnabled, isOwnerUnlocked, requireOwnerAccess } = useOwnerAuth();

  const [activeForm, setActiveForm] = useState<'none' | 'receive_payment' | 'manual_credit'>(
    'none'
  );
  const [payAmountInput, setPayAmountInput] = useState<string>('');
  const [payMethod, setPayMethod] = useState<PaidNowMethod>('upi');
  const [payNote, setPayNote] = useState<string>('');
  const [lastPaymentReceipt, setLastPaymentReceipt] = useState<{
    customer: Customer;
    transaction: KhataTransaction;
    whatsappUrl: string;
  } | null>(null);

  const [manualAmountInput, setManualAmountInput] = useState<string>('');
  const [manualNote, setManualNote] = useState<string>('Old notebook balance');

  const customerMobile = customer?.mobile ?? null;
  const pendingBalance = roundMoney(Math.max(0, customer?.creditBalance ?? 0));

  useEffect(() => {
    if (!customerMobile) {
      setActiveForm('none');
      setLastPaymentReceipt(null);
      return;
    }
    setLastPaymentReceipt(null);
    setPayNote('');
    setPayMethod('upi');
    setManualAmountInput('');
    setManualNote('Old notebook balance');

    if (initialMode === 'receive_payment' && pendingBalance > 0) {
      setActiveForm('receive_payment');
      setPayAmountInput(pendingBalance.toFixed(2));
    } else if (initialMode === 'manual_credit') {
      setActiveForm('manual_credit');
    } else {
      setActiveForm('none');
      setPayAmountInput(pendingBalance > 0 ? pendingBalance.toFixed(2) : '');
    }
    // Only reset form state when switching customer or opening modal mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerMobile, initialMode]);

  useEffect(() => {
    if (!customer) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [customer, onClose]);

  const customerPassbook = useMemo(() => {
    if (!customer) return [];
    return transactions
      .filter((tx) => tx.customerMobile === customer.mobile)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }, [customer, transactions]);

  const reminderUrl = useMemo(() => {
    if (!customer || pendingBalance <= 0) return null;
    try {
      return buildKhataReminderWhatsAppUrl(customer, settings);
    } catch {
      return null;
    }
  }, [customer, pendingBalance, settings]);

  if (!customer) return null;

  const parsedPayAmount = Number.parseFloat(payAmountInput);
  const validPayAmount = Number.isFinite(parsedPayAmount) ? roundMoney(parsedPayAmount) : 0;
  const effectivePayAmount = Math.min(pendingBalance, Math.max(0, validPayAmount));
  const projectedBalanceAfterPay = Math.max(
    0,
    roundMoney(pendingBalance - effectivePayAmount)
  );

  const handleOpenReceiveForm = () => {
    if (pendingBalance <= 0) {
      showToast('info', 'Balance already settled', 'This customer has ₹0.00 pending Khata.');
      return;
    }
    setLastPaymentReceipt(null);
    setPayAmountInput(pendingBalance.toFixed(2));
    setActiveForm('receive_payment');
  };

  const handleOpenManualCreditForm = () => {
    requireOwnerAccess(
      () => {
        setLastPaymentReceipt(null);
        setManualAmountInput('');
        setManualNote('Old notebook balance');
        setActiveForm('manual_credit');
      },
      'always',
      'Enter Owner PIN to add manual old Khata balance.'
    );
  };

  const handleSubmitPayment = (event: FormEvent) => {
    event.preventDefault();
    if (validPayAmount <= 0) {
      showToast('error', 'Enter a valid amount', 'Payment amount must be greater than ₹0.');
      return;
    }
    try {
      const result = onRecordPayment({
        customerMobile: customer.mobile,
        amount: validPayAmount,
        paymentMethod: payMethod,
        note: payNote.trim() || undefined,
      });
      const whatsappUrl = buildKhataPaymentReceiptWhatsAppUrl(
        result.customer,
        result.transaction,
        settings
      );
      setLastPaymentReceipt({
        customer: result.customer,
        transaction: result.transaction,
        whatsappUrl,
      });
      setPayNote('');
      setPayAmountInput(
        (result.customer.creditBalance ?? 0) > 0
          ? (result.customer.creditBalance ?? 0).toFixed(2)
          : ''
      );
      setActiveForm('none');
      showToast(
        'success',
        `Received ${formatINR(result.transaction.amount)}`,
        (result.customer.creditBalance ?? 0) <= 0
          ? 'Customer Khata balance is now ₹0.00 (Settled!).'
          : `Remaining Khata due: ${formatINR(result.customer.creditBalance ?? 0)}.`
      );
    } catch (error) {
      showToast(
        'error',
        'Could not record payment',
        error instanceof Error ? error.message : 'Please check the entered amount.'
      );
    }
  };

  const handleSubmitManualCredit = (event: FormEvent) => {
    event.preventDefault();
    const parsedManual = Number.parseFloat(manualAmountInput);
    const cleanManual = Number.isFinite(parsedManual) ? roundMoney(parsedManual) : 0;
    if (cleanManual <= 0) {
      showToast('error', 'Enter a valid amount', 'Old balance amount must be greater than ₹0.');
      return;
    }
    try {
      const result = onAddManualCredit({
        customerMobile: customer.mobile,
        customerName: customer.name,
        amount: cleanManual,
        note: manualNote.trim() || 'Old notebook balance',
      });
      setManualAmountInput('');
      setManualNote('Old notebook balance');
      setActiveForm('none');
      showToast(
        'success',
        `Added ${formatINR(result.transaction.amount)} to Khata`,
        `Updated pending balance: ${formatINR(result.customer.creditBalance ?? 0)}.`
      );
    } catch (error) {
      showToast(
        'error',
        'Could not add balance',
        error instanceof Error ? error.message : 'Please check the entered amount.'
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="khata-modal-title"
      data-testid="customer-khata-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <BookUser aria-hidden="true" className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="khata-modal-title"
                className="truncate text-base font-bold text-slate-900"
              >
                {customer.name?.trim() || 'Customer Passbook'}
              </h2>
              <p className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                {formatIndianMobileDisplay(customer.mobile)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer Khata passbook"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Customer Summary Banner */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Pending Khata Balance
              </p>
              <p
                data-testid="modal-pending-khata-balance"
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  pendingBalance > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {formatINR(pendingBalance)}
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {pendingBalance > 0 ? 'Udhaar due from customer' : 'Account settled'}
              </p>
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Visits
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {customer.totalVisits}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                Last: {formatIstDateTime(customer.lastVisit)}
              </p>
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Lifetime Spent
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {formatINR(customer.totalSpent)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {customerPassbook.length} ledger{' '}
                {customerPassbook.length === 1 ? 'entry' : 'entries'}
              </p>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pendingBalance <= 0}
              data-testid="open-receive-payment-btn"
              onClick={handleOpenReceiveForm}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              <Wallet aria-hidden="true" className="h-4 w-4" />
              <span>+ Receive Payment</span>
            </button>

            {reminderUrl && (
              <a
                href={reminderUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="modal-whatsapp-remind-btn"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
              >
                <MessageCircle aria-hidden="true" className="h-4 w-4" />
                <span>WhatsApp Remind</span>
              </a>
            )}

            <button
              type="button"
              data-testid="open-manual-khata-btn"
              onClick={handleOpenManualCreditForm}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              {isPinEnabled && !isOwnerUnlocked ? (
                <Lock aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
              ) : (
                <Plus aria-hidden="true" className="h-4 w-4 text-slate-500" />
              )}
              <span>Add Manual Old Balance</span>
            </button>
          </div>

          {/* Post-Payment Instant WhatsApp Receipt Banner */}
          {lastPaymentReceipt && (
            <div
              data-testid="khata-payment-success-banner"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2
                    aria-hidden="true"
                    className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
                  />
                  <div>
                    <p className="text-sm font-bold text-emerald-950">
                      Payment of{' '}
                      <span className="font-mono tabular-nums">
                        {formatINR(lastPaymentReceipt.transaction.amount)}
                      </span>{' '}
                      recorded
                    </p>
                    <p className="mt-0.5 text-xs text-emerald-800">
                      Updated Khata Balance:{' '}
                      <span className="font-mono font-bold tabular-nums">
                        {lastPaymentReceipt.transaction.balanceAfter <= 0
                          ? '₹0.00 — Settled!'
                          : formatINR(lastPaymentReceipt.transaction.balanceAfter)}
                      </span>
                    </p>
                  </div>
                </div>
                <a
                  href={lastPaymentReceipt.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="send-khata-receipt-whatsapp-btn"
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                >
                  <MessageCircle aria-hidden="true" className="h-4 w-4" />
                  <span>Send Receipt on WhatsApp</span>
                </a>
              </div>
            </div>
          )}

          {/* Receive Payment Inline Form */}
          {activeForm === 'receive_payment' && pendingBalance > 0 && (
            <form
              onSubmit={handleSubmitPayment}
              data-testid="khata-receive-payment-form"
              className="space-y-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Receive Khata Payment</h3>
                <button
                  type="button"
                  onClick={() => setActiveForm('none')}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="khata-pay-amount"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Amount Received (₹)
                  </label>
                  <input
                    id="khata-pay-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    max={pendingBalance}
                    required
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 tabular-nums focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/20"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPayAmountInput(pendingBalance.toFixed(2))}
                      className="rounded-md border border-emerald-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      Full Due ({formatINR(pendingBalance)})
                    </button>
                    {pendingBalance >= 100 && (
                      <button
                        type="button"
                        onClick={() => setPayAmountInput('100.00')}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-50 tabular-nums"
                      >
                        ₹100
                      </button>
                    )}
                    {pendingBalance >= 500 && (
                      <button
                        type="button"
                        onClick={() => setPayAmountInput('500.00')}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-50 tabular-nums"
                      >
                        ₹500
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-700">Payment Mode</p>
                  <div className="mt-1 grid grid-cols-3 gap-1.5">
                    {PAYMENT_MODES.map((mode) => {
                      const Icon = mode.icon;
                      const selected = payMethod === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          data-testid={`khata-pay-mode-${mode.id}`}
                          onClick={() => setPayMethod(mode.id)}
                          className={`flex h-11 flex-col items-center justify-center rounded-lg border text-xs font-semibold transition-colors ${
                            selected
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>{mode.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2">
                    <input
                      type="text"
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="Optional note (e.g. GPay ref, part payment)"
                      aria-label="Payment note"
                      className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 border-t border-emerald-200/80 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-700">
                  Balance after payment:{' '}
                  <span className="font-mono font-bold text-emerald-700 tabular-nums">
                    {formatINR(projectedBalanceAfterPay)}
                  </span>
                </p>
                <button
                  type="submit"
                  data-testid="confirm-khata-payment-btn"
                  disabled={effectivePayAmount <= 0}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                  <span>Confirm Payment</span>
                </button>
              </div>
            </form>
          )}

          {/* Add Manual Old Balance Form (Owner PIN guarded) */}
          {activeForm === 'manual_credit' && (
            <form
              onSubmit={handleSubmitManualCredit}
              data-testid="khata-manual-credit-form"
              className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Add Manual Old Balance (Udhaar)
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveForm('none')}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Use this to carry forward an existing paper notebook balance into digital Khata.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="khata-manual-amount"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Old Balance Amount (₹)
                  </label>
                  <input
                    id="khata-manual-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={manualAmountInput}
                    onChange={(e) => setManualAmountInput(e.target.value)}
                    placeholder="e.g. 250.00"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="khata-manual-note"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Note
                  </label>
                  <input
                    id="khata-manual-note"
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    placeholder="Old notebook balance"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  data-testid="confirm-manual-khata-btn"
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  <span>Add Old Balance</span>
                </button>
              </div>
            </form>
          )}

          {/* Chronological Passbook List */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                <ReceiptText aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Khata Passbook History</span>
              </h3>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {customerPassbook.length}{' '}
                {customerPassbook.length === 1 ? 'transaction' : 'transactions'}
              </span>
            </div>

            {customerPassbook.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  No Khata transactions yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Credit bills from POS Checkout or manual old balances will appear here.
                </p>
              </div>
            ) : (
              <ul
                data-testid="khata-passbook-list"
                className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white"
              >
                {customerPassbook.map((tx) => {
                  const meta = getTxMeta(tx);
                  return (
                    <li
                      key={tx.id}
                      data-testid={`khata-tx-${tx.id}`}
                      className="flex items-start justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            meta.isCredit
                              ? 'bg-rose-50 text-rose-600'
                              : 'bg-emerald-50 text-emerald-600'
                          }`}
                        >
                          {meta.isCredit ? (
                            <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
                          ) : (
                            <ArrowDownLeft aria-hidden="true" className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">{meta.title}</p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatIstDateTime(tx.timestamp)}
                          </p>
                          {tx.note && (
                            <p className="mt-1 text-xs text-slate-600">{tx.note}</p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <p
                          className={`text-sm font-bold ${
                            meta.isCredit ? 'text-rose-600' : 'text-emerald-600'
                          }`}
                        >
                          {meta.isCredit ? '+' : '−'}
                          {formatINR(tx.amount)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Bal: {formatINR(tx.balanceAfter)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
