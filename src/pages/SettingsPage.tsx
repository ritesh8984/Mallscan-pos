import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Unlock,
  Upload,
  Webhook,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AppBackupPayload, DeliveryMode, ShopSettings } from '../types/pos';
import {
  GSTIN_REGEX,
  isValidIndianMobile,
  normalizeIndianMobile,
  UPI_ID_REGEX,
} from '../services/barcodeUtils';
import { testWebhookConnection } from '../services/deliveryRouter';
import { hashPin, isValidPin, verifyPin } from '../services/pinAuthService';
import {
  inspectPwaCacheStatus,
  type PwaRuntimeStatus,
} from '../services/pwaService';
import { validateBackupPayload } from '../services/storageRepo';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { ConfirmModal } from '../components/ConfirmModal';
import { CloudSyncSettingsCard } from '../components/CloudSyncSettingsCard';
import { useOwnerAuth } from '../components/OwnerAuthContext';
import { useToast } from '../components/ToastProvider';

interface SettingsPageProps {
  settings: ShopSettings;
  productsCount: number;
  focusCloudSyncNonce?: number;
  onSaveSettings: (next: ShopSettings) => void;
  onExportBackup: () => AppBackupPayload;
  onImportBackup: (payload: AppBackupPayload) => {
    productsCount: number;
    customersCount: number;
    invoicesCount: number;
  };
  onResetSeedProducts: () => void;
}

interface DeliveryOption {
  id: DeliveryMode;
  title: string;
  subtitle: string;
  description: string;
  icon: typeof MessageSquare;
}

const DELIVERY_OPTIONS: readonly DeliveryOption[] = [
  {
    id: 'whatsapp_instant',
    title: 'WhatsApp Instant',
    subtitle: 'Zero-Cost Default',
    description:
      'Formats an itemized bill and opens WhatsApp pre-addressed to the customer’s +91 mobile number.',
    icon: MessageSquare,
  },
  {
    id: 'sms_instant',
    title: 'SMS Instant',
    subtitle: 'Works Without Internet',
    description:
      'Opens the device SMS app pre-filled with the itemized bill targeting the customer’s locked mobile number.',
    icon: Smartphone,
  },
  {
    id: 'webhook_api',
    title: 'Webhook API',
    subtitle: '0-Tap Auto-Send',
    description:
      'Sends bill JSON via server-side proxy to WhatsApp Cloud API, MSG91, Fast2SMS, or Twilio with automatic Instant fallback.',
    icon: Webhook,
  },
] as const;

export function SettingsPage({
  settings,
  productsCount,
  focusCloudSyncNonce = 0,
  onSaveSettings,
  onExportBackup,
  onImportBackup,
  onResetSeedProducts,
}: SettingsPageProps) {
  const { showToast } = useToast();
  const { isPinEnabled, isOwnerUnlocked, lockOwnerMode, unlockOwnerMode, requireOwnerAccess } =
    useOwnerAuth();
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePwaInstall();
  const [pwaStatus, setPwaStatus] = useState<PwaRuntimeStatus | null>(null);
  const [form, setForm] = useState<ShopSettings>(settings);
  const [errors, setErrors] = useState<Partial<Record<keyof ShopSettings, string>>>({});
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<AppBackupPayload | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Owner PIN inline workflow state: idle | enable | change | disable
  const [pinFlowMode, setPinFlowMode] = useState<'idle' | 'enable' | 'change' | 'disable'>('idle');
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinFlowError, setPinFlowError] = useState<string | null>(null);
  const [pinSaving, setPinSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (focusCloudSyncNonce <= 0) return;
    const el = document.getElementById('cloud-sync-settings-card');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusCloudSyncNonce]);

  useEffect(() => {
    let active = true;
    void inspectPwaCacheStatus().then((status) => {
      if (active) {
        setPwaStatus(status);
      }
    });
    return () => {
      active = false;
    };
  }, [isOnline]);

  const resetPinFlow = () => {
    setPinFlowMode('idle');
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setPinFlowError(null);
    setPinSaving(false);
  };

  const handleTogglePinSwitch = () => {
    setPinFlowError(null);
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    if (isPinEnabled) {
      setPinFlowMode(pinFlowMode === 'disable' ? 'idle' : 'disable');
    } else {
      setPinFlowMode(pinFlowMode === 'enable' ? 'idle' : 'enable');
    }
  };

  const handlePinFlowSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pinSaving) return;
    setPinFlowError(null);
    setPinSaving(true);

    try {
      if (pinFlowMode === 'enable') {
        if (!isValidPin(newPinInput)) {
          setPinFlowError('Enter a valid 4-digit numeric PIN.');
          return;
        }
        if (newPinInput !== confirmPinInput) {
          setPinFlowError('PIN and Confirm PIN do not match.');
          return;
        }
        const hashed = await hashPin(newPinInput);
        onSaveSettings({
          ...settings,
          ownerPinEnabled: true,
          ownerPinHash: hashed,
          pinProtectSettings: settings.pinProtectSettings ?? true,
          pinProtectInventoryEdit: settings.pinProtectInventoryEdit ?? true,
          pinProtectRefunds: settings.pinProtectRefunds ?? true,
          pinProtectRevenue: settings.pinProtectRevenue ?? false,
        });
        unlockOwnerMode();
        resetPinFlow();
        showToast(
          'success',
          'Owner PIN enabled',
          'SHA-256 PIN saved. Click Lock anytime to switch to Staff Mode.'
        );
        return;
      }

      if (pinFlowMode === 'change') {
        const validCurrent = await verifyPin(currentPinInput, settings.ownerPinHash ?? '');
        if (!validCurrent) {
          setPinFlowError('Current Owner PIN is incorrect.');
          return;
        }
        if (!isValidPin(newPinInput)) {
          setPinFlowError('New PIN must be exactly 4 numeric digits.');
          return;
        }
        if (newPinInput !== confirmPinInput) {
          setPinFlowError('New PIN and Confirm PIN do not match.');
          return;
        }
        const hashed = await hashPin(newPinInput);
        onSaveSettings({
          ...settings,
          ownerPinEnabled: true,
          ownerPinHash: hashed,
        });
        unlockOwnerMode();
        resetPinFlow();
        showToast('success', 'Owner PIN updated', 'Your new 4-digit Owner PIN is active.');
        return;
      }

      if (pinFlowMode === 'disable') {
        const validCurrent = await verifyPin(currentPinInput, settings.ownerPinHash ?? '');
        if (!validCurrent) {
          setPinFlowError('Current Owner PIN is incorrect.');
          return;
        }
        onSaveSettings({
          ...settings,
          ownerPinEnabled: false,
          ownerPinHash: '',
        });
        resetPinFlow();
        showToast('info', 'Owner PIN disabled', 'All counter controls are now unlocked.');
      }
    } catch (error) {
      setPinFlowError(
        error instanceof Error ? error.message : 'Unable to update Owner PIN.'
      );
    } finally {
      setPinSaving(false);
    }
  };

  const handleTogglePinScope = (
    field:
      | 'pinProtectSettings'
      | 'pinProtectInventoryEdit'
      | 'pinProtectRefunds'
      | 'pinProtectRevenue',
    checked: boolean
  ) => {
    requireOwnerAccess(
      () => {
        onSaveSettings({
          ...settings,
          [field]: checked,
        });
        showToast('success', 'Security preference updated', 'Owner PIN rule saved.');
      },
      'always',
      'Enter Owner PIN to change Staff Mode protection rules.'
    );
  };

  const handleTestWebhook = async () => {
    const trimmedUrl = form.webhookUrl.trim();
    if (!trimmedUrl) {
      setErrors((prev) => ({
        ...prev,
        webhookUrl: 'Enter an HTTPS webhook endpoint URL before testing.',
      }));
      showToast('warning', 'Webhook URL required', 'Enter an HTTPS endpoint URL first.');
      return;
    }

    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'https:') {
        setErrors((prev) => ({
          ...prev,
          webhookUrl: 'Webhook URL must start with https:// for security.',
        }));
        showToast('error', 'HTTPS required', 'Webhook URL must start with https://.');
        return;
      }
    } catch {
      setErrors((prev) => ({
        ...prev,
        webhookUrl: 'Enter a valid HTTPS webhook endpoint URL.',
      }));
      showToast('error', 'Invalid URL', 'Enter a valid HTTPS webhook endpoint URL.');
      return;
    }

    setTestingWebhook(true);
    try {
      const res = await testWebhookConnection(form);
      if (res.ok) {
        showToast('success', 'Webhook connected', res.message);
      } else {
        showToast('error', 'Webhook test failed', res.message);
      }
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Partial<Record<keyof ShopSettings, string>> = {};

    if (form.shopName.trim().length < 2) {
      nextErrors.shopName = 'Shop name must be at least 2 characters.';
    }

    const cleanedPhone = normalizeIndianMobile(form.phone);
    if (!isValidIndianMobile(cleanedPhone)) {
      nextErrors.phone = 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
    }

    const cleanedGstin = form.gstin.trim().toUpperCase();
    if (cleanedGstin && !GSTIN_REGEX.test(cleanedGstin)) {
      nextErrors.gstin = 'Enter a valid 15-character Indian GSTIN (e.g. 29ABCDE1234F1Z5) or leave blank.';
    }

    const cleanedUpi = form.upiId.trim();
    if (cleanedUpi && !UPI_ID_REGEX.test(cleanedUpi)) {
      nextErrors.upiId = 'Enter a valid UPI ID (e.g. smartmart@upi) or leave blank.';
    }

    if (form.invoicePrefix.trim().length < 1) {
      nextErrors.invoicePrefix = 'Invoice prefix cannot be empty.';
    }

    if (
      !Number.isInteger(form.nextInvoiceNumber) ||
      form.nextInvoiceNumber < 1
    ) {
      nextErrors.nextInvoiceNumber = 'Next invoice number must be 1 or greater.';
    }

    if (form.deliveryMode === 'webhook_api' && form.webhookUrl.trim()) {
      try {
        const parsed = new URL(form.webhookUrl.trim());
        if (parsed.protocol !== 'https:') {
          nextErrors.webhookUrl = 'Webhook URL must start with https:// for security.';
        }
      } catch {
        nextErrors.webhookUrl = 'Enter a valid HTTPS webhook endpoint URL.';
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      showToast('error', 'Please fix highlighted settings', 'Check the invalid fields below.');
      return;
    }

    const sanitized: ShopSettings = {
      ...settings,
      ...form,
      shopName: form.shopName.trim(),
      address: form.address.trim(),
      phone: cleanedPhone,
      gstin: cleanedGstin,
      upiId: cleanedUpi,
      invoicePrefix: form.invoicePrefix.trim(),
      webhookUrl: form.webhookUrl.trim(),
      webhookApiKey: form.webhookApiKey.trim(),
      ownerPinEnabled: settings.ownerPinEnabled,
      ownerPinHash: settings.ownerPinHash,
      pinProtectSettings: settings.pinProtectSettings,
      pinProtectInventoryEdit: settings.pinProtectInventoryEdit,
      pinProtectRefunds: settings.pinProtectRefunds,
      pinProtectRevenue: settings.pinProtectRevenue,
    };

    requireOwnerAccess(
      () => {
        onSaveSettings(sanitized);
        setErrors({});
        showToast(
          'success',
          'Shop settings saved',
          `${sanitized.shopName} configuration updated.`
        );
      },
      'settings',
      'Enter Owner PIN to save shop settings.'
    );
  };

  const handleExportBackup = () => {
    try {
      const payload = onExportBackup();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const today = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = url;
      link.download = `mallscan-backup-${today}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(
        'success',
        'Backup exported',
        `Downloaded mallscan-backup-${today}.json (${payload.products.length} SKUs).`
      );
    } catch (error) {
      showToast(
        'error',
        'Backup export failed',
        error instanceof Error ? error.message : 'Unable to export JSON backup.'
      );
    }
  };

  const handleBackupFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const validation = validateBackupPayload(parsed);
      if (!validation.valid) {
        showToast('error', 'Invalid backup file', validation.error);
        return;
      }
      setImportPreview(validation.payload);
    } catch {
      showToast('error', 'Could not read JSON file', 'Please select a valid MallScan POS backup JSON.');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleConfirmImport = () => {
    if (!importPreview) return;
    try {
      const summary = onImportBackup(importPreview);
      setImportPreview(null);
      showToast(
        'success',
        'Backup restored',
        `Restored ${summary.productsCount} products, ${summary.customersCount} customers, and ${summary.invoicesCount} bills.`
      );
    } catch (error) {
      setImportPreview(null);
      showToast(
        'error',
        'Restore failed',
        error instanceof Error ? error.message : 'Unable to restore backup.'
      );
    }
  };

  const handleConfirmReset = () => {
    onResetSeedProducts();
    setResetModalOpen(false);
    showToast('info', 'Sample catalog restored', 'Inventory reset to the 15 starter Indian retail SKUs.');
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Shop Settings &amp; Data Backup
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure store identity, GST billing preference, automated receipt delivery, and local JSON backups.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="mt-6 space-y-6" noValidate>
        {/* Section 1: Shop Profile */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="border-b border-slate-200 pb-4">
            <h2 className="text-base font-semibold text-slate-900">Shop Profile &amp; Tax</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Printed on customer receipts and displayed in the POS navigation header.
            </p>
          </div>

          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setting-shop-name"
                  className="block text-sm font-medium text-slate-700"
                >
                  Shop Name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="setting-shop-name"
                  type="text"
                  value={form.shopName}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, shopName: e.target.value }));
                    setErrors((prev) => ({ ...prev, shopName: undefined }));
                  }}
                  placeholder="e.g. SmartMart Superstore"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.shopName && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.shopName}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="setting-phone"
                  className="block text-sm font-medium text-slate-700"
                >
                  Shop Mobile Number <span className="text-rose-600">*</span>
                </label>
                <div className="mt-1.5 flex">
                  <span className="inline-flex h-11 items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-3 font-mono text-sm font-medium text-slate-600">
                    +91
                  </span>
                  <input
                    id="setting-phone"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={form.phone}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setForm((prev) => ({ ...prev, phone: digits }));
                      setErrors((prev) => ({ ...prev, phone: undefined }));
                    }}
                    placeholder="9876543210"
                    className="h-11 w-full rounded-r-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                  />
                </div>
                {errors.phone && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.phone}</p>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="setting-address"
                className="block text-sm font-medium text-slate-700"
              >
                Shop Address
              </label>
              <input
                id="setting-address"
                type="text"
                value={form.address}
                onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
                placeholder="Shop No., Street, Locality, City, PIN"
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setting-gstin"
                  className="block text-sm font-medium text-slate-700"
                >
                  GSTIN (Optional)
                </label>
                <input
                  id="setting-gstin"
                  type="text"
                  maxLength={15}
                  value={form.gstin}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, gstin: e.target.value.toUpperCase() }));
                    setErrors((prev) => ({ ...prev, gstin: undefined }));
                  }}
                  placeholder="29ABCDE1234F1Z5"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.gstin && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.gstin}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="setting-upi"
                  className="block text-sm font-medium text-slate-700"
                >
                  Shop UPI ID (for Dynamic QR Checkout)
                </label>
                <input
                  id="setting-upi"
                  type="text"
                  value={form.upiId}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, upiId: e.target.value }));
                    setErrors((prev) => ({ ...prev, upiId: undefined }));
                  }}
                  placeholder="shop@upi"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.upiId && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.upiId}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setting-invoice-prefix"
                  className="block text-sm font-medium text-slate-700"
                >
                  Invoice Prefix
                </label>
                <input
                  id="setting-invoice-prefix"
                  type="text"
                  value={form.invoicePrefix}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, invoicePrefix: e.target.value }));
                    setErrors((prev) => ({ ...prev, invoicePrefix: undefined }));
                  }}
                  placeholder="INV-2026-"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.invoicePrefix && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.invoicePrefix}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="setting-next-invoice"
                  className="block text-sm font-medium text-slate-700"
                >
                  Next Invoice Sequence
                </label>
                <input
                  id="setting-next-invoice"
                  type="number"
                  min={1}
                  step={1}
                  value={form.nextInvoiceNumber}
                  onChange={(e) => {
                    setForm((prev) => ({
                      ...prev,
                      nextInvoiceNumber: Math.max(1, Number(e.target.value) || 1),
                    }));
                    setErrors((prev) => ({ ...prev, nextInvoiceNumber: undefined }));
                  }}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.nextInvoiceNumber && (
                  <p className="mt-1 text-xs font-medium text-rose-600">
                    {errors.nextInvoiceNumber}
                  </p>
                )}
              </div>
            </div>

            {/* Enable GST Toggle */}
            <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3.5">
              <div>
                <p id="gst-toggle-label" className="text-sm font-semibold text-slate-900">
                  Enable GST Calculation
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Turn off for small kirana / composition-scheme shops that bill MRP without itemised GST tax.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.enableGst}
                aria-labelledby="gst-toggle-label"
                onClick={() => setForm((prev) => ({ ...prev, enableGst: !prev.enableGst }))}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${
                  form.enableGst ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    form.enableGst ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Section 2: Bill Delivery Mode */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="border-b border-slate-200 pb-4">
            <h2 className="text-base font-semibold text-slate-900">Automated Bill Delivery Mode</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Choose how receipts are dispatched to the customer’s locked +91 mobile number at checkout.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Bill delivery mode"
            className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3"
          >
            {DELIVERY_OPTIONS.map((option) => {
              const Icon = option.icon;
              const selected = form.deliveryMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setForm((prev) => ({ ...prev, deliveryMode: option.id }))}
                  className={`flex flex-col rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    selected
                      ? 'border-indigo-600 bg-indigo-50/40'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Icon
                      aria-hidden="true"
                      className={`h-5 w-5 ${selected ? 'text-indigo-600' : 'text-slate-500'}`}
                    />
                    {selected && (
                      <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-indigo-600" />
                    )}
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-900">{option.title}</p>
                  <p className="mt-0.5 text-xs font-medium text-emerald-700">{option.subtitle}</p>
                  <p className="mt-2 text-xs leading-5 text-slate-600">{option.description}</p>
                </button>
              );
            })}
          </div>

          {/* Auto-Send Immediately on Checkout Toggle */}
          <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Auto-Send Bill Immediately on Checkout
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Automatically trigger the active delivery channel as soon as payment is confirmed for a locked +91 mobile number.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={form.autoSendOnCheckout}
              aria-label="Auto-Send Bill Immediately on Checkout"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  autoSendOnCheckout: !prev.autoSendOnCheckout,
                }))
              }
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${
                form.autoSendOnCheckout ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  form.autoSendOnCheckout ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {form.deliveryMode === 'webhook_api' && (
            <div className="mt-5 space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-start gap-2.5 text-xs text-indigo-900">
                  <Send aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                  <p>
                    Dispatches bill JSON via our secure server proxy (<code className="font-mono">POST /api/send-bill</code>) over HTTPS only, with instant WhatsApp &amp; SMS fallback if your provider is unreachable.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={testingWebhook}
                  onClick={() => void handleTestWebhook()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap"
                >
                  {testingWebhook ? (
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  <span>{testingWebhook ? 'Testing...' : 'Test Webhook'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="setting-webhook-url"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Webhook Endpoint URL (HTTPS)
                  </label>
                  <input
                    id="setting-webhook-url"
                    type="url"
                    value={form.webhookUrl}
                    onChange={(e) => {
                      setForm((prev) => ({ ...prev, webhookUrl: e.target.value }));
                      setErrors((prev) => ({ ...prev, webhookUrl: undefined }));
                    }}
                    placeholder="https://api.provider.com/v1/send-receipt"
                    className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                  />
                  {errors.webhookUrl && (
                    <p className="mt-1 text-xs font-medium text-rose-600">{errors.webhookUrl}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="setting-webhook-key"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Optional API Bearer Token
                  </label>
                  <input
                    id="setting-webhook-key"
                    type="password"
                    value={form.webhookApiKey}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, webhookApiKey: e.target.value }))
                    }
                    placeholder="Optional provider token"
                    className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Save Settings CTA */}
          <div className="mt-6 flex justify-end border-t border-slate-200 pt-5">
            <button
              type="submit"
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
            >
              <Save aria-hidden="true" className="h-4 w-4" />
              <span>Save Shop Settings</span>
            </button>
          </div>
        </section>
      </form>

      {/* Section 3: Owner PIN & Staff Mode */}
      <section
        data-testid="owner-pin-settings-card"
        className="mt-6 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                isPinEnabled
                  ? 'bg-indigo-50 text-indigo-600'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {isPinEnabled ? (
                <Lock aria-hidden="true" className="h-5 w-5" />
              ) : (
                <Unlock aria-hidden="true" className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Owner PIN &amp; Staff Mode
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Protect sensitive shop controls with a 4-digit SHA-256 hashed PIN while keeping POS Checkout, Hold/Resume Bill, and Stock Inward fast &amp; unlocked.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {isPinEnabled && isOwnerUnlocked && (
              <button
                type="button"
                onClick={lockOwnerMode}
                data-testid="settings-lock-now-btn"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100"
              >
                <Lock aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
                <span>Lock Now</span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              data-testid="owner-pin-toggle"
              aria-checked={isPinEnabled}
              aria-label="Enable 4-digit Owner PIN"
              onClick={handleTogglePinSwitch}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${
                isPinEnabled ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  isPinEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Inline Setup / Change / Disable PIN Form */}
        {pinFlowMode !== 'idle' && (
          <form
            onSubmit={(e) => void handlePinFlowSubmit(e)}
            data-testid="owner-pin-setup-form"
            className="mt-4 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">
                {pinFlowMode === 'enable'
                  ? 'Set a 4-Digit Owner PIN'
                  : pinFlowMode === 'change'
                    ? 'Change 4-Digit Owner PIN'
                    : 'Verify Current PIN to Disable Protection'}
              </p>
              <button
                type="button"
                onClick={resetPinFlow}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(pinFlowMode === 'change' || pinFlowMode === 'disable') && (
                <div>
                  <label
                    htmlFor="current-owner-pin-input"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Current 4-Digit PIN
                  </label>
                  <input
                    id="current-owner-pin-input"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    value={currentPinInput}
                    onChange={(e) => {
                      setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                      setPinFlowError(null);
                    }}
                    placeholder="••••"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base tracking-[0.4em] text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              )}

              {(pinFlowMode === 'enable' || pinFlowMode === 'change') && (
                <>
                  <div>
                    <label
                      htmlFor="new-owner-pin-input"
                      className="block text-xs font-medium text-slate-700"
                    >
                      {pinFlowMode === 'change' ? 'New 4-Digit PIN' : 'Enter 4-Digit PIN'}
                    </label>
                    <input
                      id="new-owner-pin-input"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete="new-password"
                      value={newPinInput}
                      onChange={(e) => {
                        setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        setPinFlowError(null);
                      }}
                      placeholder="••••"
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base tracking-[0.4em] text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="confirm-owner-pin-input"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Confirm 4-Digit PIN
                    </label>
                    <input
                      id="confirm-owner-pin-input"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete="new-password"
                      value={confirmPinInput}
                      onChange={(e) => {
                        setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        setPinFlowError(null);
                      }}
                      placeholder="••••"
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base tracking-[0.4em] text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </>
              )}
            </div>

            {pinFlowError && (
              <p role="alert" className="text-xs font-semibold text-rose-600">
                {pinFlowError}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={pinSaving}
                data-testid="save-owner-pin-btn"
                className={`inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                  pinFlowMode === 'disable'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                <KeyRound aria-hidden="true" className="h-3.5 w-3.5" />
                <span>
                  {pinFlowMode === 'enable'
                    ? 'Enable Owner PIN'
                    : pinFlowMode === 'change'
                      ? 'Update PIN'
                      : 'Confirm Disable PIN'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Active Status & Protection Scope Checkboxes */}
        <div className="mt-4 space-y-3">
          {isPinEnabled && pinFlowMode === 'idle' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-emerald-800">
                4-Digit Owner PIN Active (SHA-256 Protected · Auto-locks after 15m idle)
              </span>
              <button
                type="button"
                onClick={() => {
                  setPinFlowError(null);
                  setCurrentPinInput('');
                  setNewPinInput('');
                  setConfirmPinInput('');
                  setPinFlowMode('change');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <KeyRound aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Change PIN</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <input
                type="checkbox"
                checked={settings.pinProtectSettings !== false}
                disabled={!isPinEnabled}
                onChange={(e) => handleTogglePinScope('pinProtectSettings', e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
              />
              <span className={!isPinEnabled ? 'opacity-60' : ''}>
                <span className="block text-xs font-semibold text-slate-900">
                  Protect Shop Settings &amp; Backup Restore
                </span>
                <span className="block text-[11px] text-slate-500">
                  Require PIN to edit store profile, UPI ID, or restore backups.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <input
                type="checkbox"
                checked={settings.pinProtectInventoryEdit !== false}
                disabled={!isPinEnabled}
                onChange={(e) =>
                  handleTogglePinScope('pinProtectInventoryEdit', e.target.checked)
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
              />
              <span className={!isPinEnabled ? 'opacity-60' : ''}>
                <span className="block text-xs font-semibold text-slate-900">
                  Protect Inventory Add / Edit / Delete
                </span>
                <span className="block text-[11px] text-slate-500">
                  Blocks price edits or deletions while Stock Inward (GRN) stays fast.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <input
                type="checkbox"
                checked={settings.pinProtectRefunds !== false}
                disabled={!isPinEnabled}
                onChange={(e) => handleTogglePinScope('pinProtectRefunds', e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
              />
              <span className={!isPinEnabled ? 'opacity-60' : ''}>
                <span className="block text-xs font-semibold text-slate-900">
                  Protect Returns &amp; Refunds
                </span>
                <span className="block text-[11px] text-slate-500">
                  Require Owner PIN before issuing partial or full refunds.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <input
                type="checkbox"
                data-testid="pin-protect-revenue-checkbox"
                checked={settings.pinProtectRevenue === true}
                disabled={!isPinEnabled}
                onChange={(e) => handleTogglePinScope('pinProtectRevenue', e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
              />
              <span className={!isPinEnabled ? 'opacity-60' : ''}>
                <span className="block text-xs font-semibold text-slate-900">
                  Hide Revenue Totals in Staff Mode
                </span>
                <span className="block text-[11px] text-slate-500">
                  Masks daily sales totals as ₹ ••••• until Owner PIN is entered.
                </span>
              </span>
            </label>
          </div>
        </div>
      </section>

      {/* Section 4: Data Backup & Maintenance */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Data Backup &amp; Maintenance</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Export all inventory, shop settings, customer records, and bills to a local JSON file or restore anytime.
            </p>
          </div>
          <ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-600" />
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="flex min-h-[52px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50"
          >
            <Download aria-hidden="true" className="h-4 w-4 text-indigo-600" />
            <span>Export JSON Backup</span>
          </button>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleBackupFileSelected}
              className="sr-only"
              id="import-backup-input"
            />
            <button
              type="button"
              onClick={() =>
                requireOwnerAccess(
                  () => fileInputRef.current?.click(),
                  'settings',
                  'Enter Owner PIN to import a JSON backup.'
                )
              }
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50"
            >
              <Upload aria-hidden="true" className="h-4 w-4 text-emerald-600" />
              <span>Import JSON Backup</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              requireOwnerAccess(
                () => setResetModalOpen(true),
                'settings',
                'Enter Owner PIN to reset inventory to sample SKUs.'
              )
            }
            className="flex min-h-[52px] items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50/40 px-4 py-3 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50"
          >
            <RotateCcw aria-hidden="true" className="h-4 w-4" />
            <span>Reset to 15 Sample SKUs</span>
          </button>
        </div>

        <p className="mt-4 font-mono text-xs text-slate-500 tabular-nums">
          Local repository currently holds {productsCount} SKUs under versioned storage keys (mallscan_pos_v1_*).
        </p>
      </section>

      {/* Section 5: App Installation & Offline Status (Phase 6D PWA) */}
      <section
        data-testid="pwa-settings-card"
        className="mt-6 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Smartphone aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                App Installation &amp; Offline Status
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Install MallScan POS on Android, iPhone, or Windows/Mac counter PCs for instant standalone launch and offline billing.
              </p>
            </div>
          </div>

          <span
            data-testid="pwa-connection-badge"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {isOnline ? (
              <Wifi aria-hidden="true" className="h-3.5 w-3.5" />
            ) : (
              <WifiOff aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            <span>{isOnline ? 'Online' : 'Offline Mode'}</span>
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <HardDrive aria-hidden="true" className="h-4 w-4 text-indigo-600" />
              <span>Offline Cache Status</span>
            </div>
            <p
              data-testid="pwa-sw-status-text"
              className="mt-1.5 text-xs font-medium text-slate-900"
            >
              {pwaStatus === null
                ? 'Checking offline cache...'
                : pwaStatus.swActive
                  ? pwaStatus.cacheReady
                    ? `Active — App shell cached (${pwaStatus.cachedEntriesCount} assets ready offline)`
                    : 'Service Worker active — caching app shell'
                  : pwaStatus.supported
                    ? 'Ready when opened directly in Chrome, Edge, or Safari'
                    : 'Local storage active (Service Worker unavailable in this browser)'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Barcode scanning, Cart, Checkout, Hold Bills, Khata ledger, and PDF download run 100% locally.
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div>
              <p className="text-xs font-semibold text-slate-700">Device Installation</p>
              <p className="mt-1 text-xs text-slate-600">
                {isInstalled
                  ? 'MallScan POS is installed and running in standalone app mode.'
                  : isIOS
                    ? 'Tap Share → Add to Home Screen in Safari to install MallScan POS.'
                    : isInstallable
                      ? 'Ready to install as a full-screen POS app on this device.'
                      : 'Open in Chrome or Edge and tap the browser Install icon (or menu → Install App).'}
              </p>
            </div>

            <div className="mt-3">
              {isInstalled ? (
                <span
                  data-testid="pwa-installed-badge"
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-700"
                >
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                  <span>Installed ✓</span>
                </span>
              ) : isInstallable ? (
                <button
                  type="button"
                  data-testid="settings-install-pwa-btn"
                  onClick={() => {
                    void promptInstall().then((outcome) => {
                      if (outcome === 'accepted') {
                        showToast(
                          'success',
                          'MallScan POS installed',
                          'You can now launch it directly from your home screen or desktop.'
                        );
                      }
                    });
                  }}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
                >
                  <Download aria-hidden="true" className="h-4 w-4" />
                  <span>Install MallScan POS on This Device</span>
                </button>
              ) : isIOS ? (
                <p
                  data-testid="pwa-ios-instructions"
                  className="inline-flex items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800"
                >
                  iPhone / iPad Safari: Tap Share → Add to Home Screen
                </p>
              ) : (
                <p className="text-[11px] font-medium text-slate-500">
                  Install button activates automatically when supported by the browser.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 6: Multi-Device Cloud Sync (Phase 6A — Firebase Spark ₹0) */}
      <CloudSyncSettingsCard />

      {/* Confirmation Modals */}
      <ConfirmModal
        open={resetModalOpen}
        title="Reset to 15 Sample SKUs?"
        description="This will replace your current inventory catalog with the 15 starter Indian retail SKUs. Your shop settings will remain intact."
        confirmLabel="Reset Inventory"
        variant="danger"
        onConfirm={handleConfirmReset}
        onCancel={() => setResetModalOpen(false)}
      />

      <ConfirmModal
        open={importPreview !== null}
        title="Restore JSON Backup?"
        description={
          importPreview
            ? `This backup contains ${importPreview.products.length} products, ${importPreview.customers.length} customers, and ${importPreview.invoices.length} invoices for "${importPreview.settings.shopName}". Restoring will overwrite current local data.`
            : ''
        }
        confirmLabel="Restore Backup"
        variant="primary"
        onConfirm={handleConfirmImport}
        onCancel={() => setImportPreview(null)}
      />
    </div>
  );
}
