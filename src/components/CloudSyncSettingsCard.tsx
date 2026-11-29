import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Copy,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Unplug,
  UserPlus,
} from 'lucide-react';
import {
  parseFirebaseConfigSnippet,
  validateFirebaseConfig,
} from '../services/firebaseConfig';
import { formatIstDateTime } from '../services/checkoutUtils';
import { useCloudSync } from './CloudSyncContext';
import { useOwnerAuth } from './OwnerAuthContext';
import { useToast } from './ToastProvider';
import { ConfirmModal } from './ConfirmModal';

export const FIRESTORE_SECURITY_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /shops/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}`;

export function CloudSyncSettingsCard() {
  const {
    firebaseConfigured,
    configSource,
    projectId,
    databaseId,
    user,
    syncStatus,
    lastSyncedAt,
    syncError,
    isBusy,
    saveConfigAndConnect,
    disconnectFirebase,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOutCloud,
    triggerPushToCloud,
    triggerPullFromCloud,
  } = useCloudSync();
  const { requireOwnerAccess } = useOwnerAuth();
  const { showToast } = useToast();

  // State 1 / Custom Override — Config snippet & 4 fields
  const [showCustomOverrideForm, setShowCustomOverrideForm] = useState(false);
  const [snippetText, setSnippetText] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [authDomain, setAuthDomain] = useState('');
  const [configProjectId, setConfigProjectId] = useState('');
  const [appId, setAppId] = useState('');
  const [configError, setConfigError] = useState<string | null>(null);
  const [parseFeedback, setParseFeedback] = useState<string | null>(null);

  // State 2 — Email/Password auth
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authFormError, setAuthFormError] = useState<string | null>(null);

  // Rules & disconnect modal
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [rulesCopied, setRulesCopied] = useState(false);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);

  const handleSnippetChange = (raw: string) => {
    setSnippetText(raw);
    setConfigError(null);
    if (!raw.trim()) {
      setParseFeedback(null);
      return;
    }
    const { parsed, matchedKeys } = parseFirebaseConfigSnippet(raw);
    if (matchedKeys.length > 0) {
      if (parsed.apiKey) setApiKey(parsed.apiKey);
      if (parsed.authDomain) setAuthDomain(parsed.authDomain);
      if (parsed.projectId) setConfigProjectId(parsed.projectId);
      if (parsed.appId) setAppId(parsed.appId);
      const requiredMatched = ['apiKey', 'authDomain', 'projectId', 'appId'].filter(
        (k) => matchedKeys.includes(k)
      ).length;
      setParseFeedback(
        requiredMatched === 4
          ? 'Detected all 4 Firebase config fields cleanly.'
          : `Detected ${requiredMatched} of 4 required fields — fill any missing values below.`
      );
    } else {
      setParseFeedback(null);
    }
  };

  const handleConnectSubmit = (e: FormEvent) => {
    e.preventDefault();
    setConfigError(null);
    const validation = validateFirebaseConfig({
      apiKey,
      authDomain,
      projectId: configProjectId,
      appId,
    });
    if (!validation.valid) {
      setConfigError(validation.error);
      return;
    }

    requireOwnerAccess(
      () => {
        void saveConfigAndConnect(validation.config)
          .then(() => {
            setSnippetText('');
            setParseFeedback(null);
            setShowCustomOverrideForm(false);
            showToast(
              'success',
              'Firebase connected',
              `Connected to ${validation.config.projectId}. Sign in to start syncing.`
            );
          })
          .catch((err) => {
            setConfigError(err instanceof Error ? err.message : 'Failed to connect Firebase.');
          });
      },
      'settings',
      'Enter Owner PIN to connect Firebase Cloud Sync.'
    );
  };

  const handleEmailAuthSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAuthFormError(null);
    if (!email.trim() || !email.includes('@')) {
      setAuthFormError('Please enter a valid shop email address.');
      return;
    }
    if (password.length < 6) {
      setAuthFormError('Password must be at least 6 characters.');
      return;
    }

    const action = authMode === 'signin' ? signInWithEmail : signUpWithEmail;
    void action(email.trim(), password)
      .then(() => {
        setPassword('');
        showToast(
          'success',
          authMode === 'signin' ? 'Signed in to Cloud Sync' : 'Shop account created',
          'Real-time multi-device sync is now active.'
        );
      })
      .catch((err) => {
        setAuthFormError(err instanceof Error ? err.message : 'Authentication failed.');
      });
  };

  const handleGoogleSignIn = () => {
    setAuthFormError(null);
    void signInWithGoogle()
      .then(() => {
        showToast(
          'success',
          'Signed in with Google',
          'Real-time multi-device sync is now active.'
        );
      })
      .catch((err) => {
        setAuthFormError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      });
  };

  const handlePushLocalToCloud = () => {
    requireOwnerAccess(
      () => {
        void triggerPushToCloud()
          .then((summary) => {
            showToast(
              'success',
              'Local data uploaded to Cloud',
              `Synced ${summary.uploadedDocs} records across ${summary.batchesCommitted} batch${summary.batchesCommitted === 1 ? '' : 'es'}.`
            );
          })
          .catch((err) => {
            showToast(
              'error',
              'Cloud upload failed',
              err instanceof Error ? err.message : 'Could not upload local data.'
            );
          });
      },
      'settings',
      'Enter Owner PIN to upload local shop data to cloud.'
    );
  };

  const handlePullCloudToLocal = () => {
    requireOwnerAccess(
      () => {
        void triggerPullFromCloud()
          .then((summary) => {
            showToast(
              'success',
              'Cloud data pulled to this device',
              `Loaded ${summary.productsCount} SKUs, ${summary.customersCount} customers, and ${summary.invoicesCount} bills.`
            );
          })
          .catch((err) => {
            showToast(
              'error',
              'Cloud pull failed',
              err instanceof Error ? err.message : 'Could not download cloud data.'
            );
          });
      },
      'settings',
      'Enter Owner PIN to pull cloud shop data to this device.'
    );
  };

  const handleSignOut = () => {
    requireOwnerAccess(
      () => {
        void signOutCloud()
          .then(() => {
            showToast(
              'info',
              'Signed out of Cloud Sync',
              'Local POS data remains intact on this device.'
            );
          })
          .catch((err) => {
            showToast(
              'error',
              'Sign out failed',
              err instanceof Error ? err.message : 'Unable to sign out.'
            );
          });
      },
      'settings',
      'Enter Owner PIN to sign out of Cloud Sync.'
    );
  };

  const handleConfirmDisconnect = () => {
    setDisconnectModalOpen(false);
    void disconnectFirebase().then(() => {
      setApiKey('');
      setAuthDomain('');
      setConfigProjectId('');
      setAppId('');
      setConfigError(null);
      setAuthFormError(null);
      showToast(
        'info',
        'Firebase disconnected',
        'MallScan POS switched back to Local Only mode.'
      );
    });
  };

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(FIRESTORE_SECURITY_RULES_SNIPPET);
      setRulesCopied(true);
      showToast('success', 'Firestore rules copied', 'Paste them in Firebase Console → Firestore → Rules.');
      setTimeout(() => setRulesCopied(false), 2500);
    } catch {
      showToast('error', 'Clipboard blocked', 'Select and copy the rules text manually.');
    }
  };

  const statusBadge = (() => {
    if (!firebaseConfigured) {
      return {
        label: 'Local Only',
        cls: 'border-slate-200 bg-slate-100 text-slate-700',
        icon: CloudOff,
      };
    }
    if (!user) {
      return {
        label: 'Sign In Ready',
        cls: 'border-indigo-200 bg-indigo-50 text-indigo-700',
        icon: Cloud,
      };
    }
    switch (syncStatus) {
      case 'synced':
        return {
          label: 'Cloud Synced ✓',
          cls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
          icon: CheckCircle2,
        };
      case 'syncing':
      case 'connecting':
        return {
          label: syncStatus === 'connecting' ? 'Connecting...' : 'Syncing...',
          cls: 'border-indigo-200 bg-indigo-50 text-indigo-700',
          icon: RefreshCw,
        };
      case 'offline_queued':
        return {
          label: 'Offline (Queued)',
          cls: 'border-amber-200 bg-amber-50 text-amber-800',
          icon: CloudOff,
        };
      case 'error':
        return {
          label: 'Sync Error',
          cls: 'border-rose-200 bg-rose-50 text-rose-700',
          icon: AlertCircle,
        };
      default:
        return {
          label: 'Local Only',
          cls: 'border-slate-200 bg-slate-100 text-slate-700',
          icon: CloudOff,
        };
    }
  })();

  const StatusIcon = statusBadge.icon;

  return (
    <section
      id="cloud-sync-settings-card"
      data-testid="cloud-sync-settings-card"
      className="mt-6 rounded-xl border border-slate-200 bg-white p-6 scroll-mt-20"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Cloud aria-hidden="true" className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Multi-Device Cloud Sync (Firebase Spark — ₹0)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Optional real-time sync across shop counter PC &amp; owner mobile using Firebase&apos;s free Spark tier (Cloud Firestore + Email/Google Sign-In).
            </p>
          </div>
        </div>

        <span
          data-testid="cloud-sync-status-badge"
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${statusBadge.cls}`}
        >
          <StatusIcon
            aria-hidden="true"
            className={`h-3.5 w-3.5 ${
              syncStatus === 'syncing' || syncStatus === 'connecting' ? 'animate-spin' : ''
            }`}
          />
          <span>{statusBadge.label}</span>
        </span>
      </div>

      {/* STATE 1 ( OR OPTIONAL CUSTOM OVERRIDE FORM ): SETUP */}
      {(!firebaseConfigured || showCustomOverrideForm) && (
        <div data-testid="cloud-sync-state-setup" className="mt-5 space-y-5">
          {firebaseConfigured && showCustomOverrideForm && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
              <span>
                Currently using{' '}
                <strong className="font-mono font-semibold text-slate-900">
                  {projectId}
                </strong>{' '}
                ({configSource === 'builtin' ? 'Built-in Firebase' : 'Custom Config'}). Paste another project config below to override.
              </span>
              <button
                type="button"
                data-testid="cancel-custom-firebase-override-btn"
                onClick={() => {
                  setShowCustomOverrideForm(false);
                  setConfigError(null);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Keep Current Project
              </button>
            </div>
          )}
          {/* 3-Step Free Spark Setup Guide */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              3-Step Free Spark Plan Setup (₹0 — No Credit Card Needed)
            </p>
            <ol className="mt-2.5 space-y-2 text-xs text-slate-600">
              <li className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-mono text-[11px] font-bold text-indigo-700">
                  1
                </span>
                <span>
                  Create a free project at{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    console.firebase.google.com
                  </span>{' '}
                  on the no-cost <strong className="text-slate-800">Spark Plan</strong> and register a Web App (<span className="font-mono">&lt;/&gt;</span>).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-mono text-[11px] font-bold text-indigo-700">
                  2
                </span>
                <span>
                  Enable <strong className="text-slate-800">Cloud Firestore</strong> (paste the Security Rules below) and enable <strong className="text-slate-800">Email/Password</strong> &amp; <strong className="text-slate-800">Google</strong> under Authentication → Sign-in method.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-mono text-[11px] font-bold text-indigo-700">
                  3
                </span>
                <span>
                  Paste your <span className="font-mono">firebaseConfig</span> snippet below (or fill the 4 fields) and click <strong className="text-slate-800">Save &amp; Connect Firebase</strong>.
                </span>
              </li>
            </ol>
          </div>

          <form onSubmit={handleConnectSubmit} className="space-y-4">
            {/* Quick Paste Snippet Box */}
            <div>
              <label
                htmlFor="firebase-config-snippet"
                className="block text-xs font-semibold text-slate-700"
              >
                Paste Firebase Web Config Snippet or JSON (Auto-Fills Below)
              </label>
              <textarea
                id="firebase-config-snippet"
                data-testid="firebase-config-snippet-input"
                rows={4}
                value={snippetText}
                onChange={(e) => handleSnippetChange(e.target.value)}
                placeholder={`const firebaseConfig = {\n  apiKey: "AIza...",\n  authDomain: "my-shop.firebaseapp.com",\n  projectId: "my-shop-pos",\n  appId: "1:123456:web:abcdef"\n};`}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
              {parseFeedback && (
                <p
                  data-testid="firebase-snippet-parse-feedback"
                  className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-700"
                >
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  <span>{parseFeedback}</span>
                </p>
              )}
            </div>

            {/* 4 Individual Fields */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="fb-api-key"
                  className="block text-xs font-medium text-slate-700"
                >
                  apiKey <span className="text-rose-600">*</span>
                </label>
                <input
                  id="fb-api-key"
                  data-testid="firebase-field-apiKey"
                  type="text"
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setConfigError(null);
                  }}
                  placeholder="AIzaSy..."
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="fb-auth-domain"
                  className="block text-xs font-medium text-slate-700"
                >
                  authDomain <span className="text-rose-600">*</span>
                </label>
                <input
                  id="fb-auth-domain"
                  data-testid="firebase-field-authDomain"
                  type="text"
                  value={authDomain}
                  onChange={(e) => {
                    setAuthDomain(e.target.value);
                    setConfigError(null);
                  }}
                  placeholder="my-shop.firebaseapp.com"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="fb-project-id"
                  className="block text-xs font-medium text-slate-700"
                >
                  projectId <span className="text-rose-600">*</span>
                </label>
                <input
                  id="fb-project-id"
                  data-testid="firebase-field-projectId"
                  type="text"
                  value={configProjectId}
                  onChange={(e) => {
                    setConfigProjectId(e.target.value);
                    setConfigError(null);
                  }}
                  placeholder="my-shop-pos"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="fb-app-id"
                  className="block text-xs font-medium text-slate-700"
                >
                  appId <span className="text-rose-600">*</span>
                </label>
                <input
                  id="fb-app-id"
                  data-testid="firebase-field-appId"
                  type="text"
                  value={appId}
                  onChange={(e) => {
                    setAppId(e.target.value);
                    setConfigError(null);
                  }}
                  placeholder="1:1234567890:web:abcdef"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            {configError && (
              <div
                data-testid="firebase-config-error"
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{configError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500">
                Firebase Web config values are public app identifiers protected by your Firestore Security Rules.
              </p>
              <button
                type="submit"
                disabled={isBusy}
                data-testid="save-connect-firebase-btn"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <Cloud aria-hidden="true" className="h-4 w-4" />
                )}
                <span>Save &amp; Connect Firebase</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STATE 2: CONFIGURED, SIGNED OUT */}
      {firebaseConfigured && !user && !showCustomOverrideForm && (
        <div data-testid="cloud-sync-state-auth" className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-900">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-indigo-600" />
              <span>
                Connected to project{' '}
                <strong
                  data-testid="cloud-connected-project-id"
                  className="font-mono font-bold"
                >
                  {projectId}
                </strong>
                {databaseId && (
                  <span
                    data-testid="cloud-connected-database-id"
                    className="ml-1.5 font-mono text-[11px] text-indigo-700"
                  >
                    (DB: {databaseId})
                  </span>
                )}
              </span>
              {configSource === 'builtin' && (
                <span
                  data-testid="cloud-builtin-badge"
                  className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700"
                >
                  Built-in Firebase
                </span>
              )}
              {configSource === 'local_storage' && (
                <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700">
                  Custom Config
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="toggle-custom-firebase-config-btn"
                onClick={() =>
                  requireOwnerAccess(
                    () => setShowCustomOverrideForm(true),
                    'settings',
                    'Enter Owner PIN to configure a custom Firebase project.'
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <span>Use Custom Firebase Config</span>
              </button>
              {configSource === 'local_storage' && (
                <button
                  type="button"
                  data-testid="disconnect-firebase-btn"
                  onClick={() =>
                    requireOwnerAccess(
                      () => setDisconnectModalOpen(true),
                      'settings',
                      'Enter Owner PIN to disconnect custom Firebase config.'
                    )
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                >
                  <Unplug aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Disconnect</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-slate-600">
            Sign into the same shop account on your phone and shop PC to sync inventory, bills, and Khata in real time.
          </p>

          {/* Primary Google Sign-In CTA (pre-configured by built-in Firebase integration) */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-google-signin-btn"
              onClick={handleGoogleSignIn}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              {isBusy ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Cloud aria-hidden="true" className="h-4 w-4" />
              )}
              <span>Continue with Google</span>
            </button>
            <span className="text-xs text-slate-500">
              Instant 1-tap sign-in (recommended) — or use Email &amp; Password below:
            </span>
          </div>

          {/* Sign In / Create Account Mode Switcher */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              data-testid="cloud-auth-tab-signin"
              onClick={() => {
                setAuthMode('signin');
                setAuthFormError(null);
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                authMode === 'signin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              data-testid="cloud-auth-tab-signup"
              onClick={() => {
                setAuthMode('signup');
                setAuthFormError(null);
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                authMode === 'signup'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Create Shop Account</span>
            </button>
          </div>

          <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="cloud-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Shop Owner Email
                </label>
                <div className="relative mt-1">
                  <Mail
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    id="cloud-email"
                    data-testid="cloud-auth-email-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setAuthFormError(null);
                    }}
                    placeholder="owner@myshop.in"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cloud-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Password
                </label>
                <div className="relative mt-1">
                  <KeyRound
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    id="cloud-password"
                    data-testid="cloud-auth-password-input"
                    type="password"
                    autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setAuthFormError(null);
                    }}
                    placeholder="Minimum 6 characters"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>
            </div>

            {(authFormError || syncError) && (
              <div
                data-testid="cloud-auth-error"
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{authFormError ?? syncError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={isBusy}
                data-testid="cloud-email-submit-btn"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : authMode === 'signin' ? (
                  <LogIn aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <UserPlus aria-hidden="true" className="h-4 w-4" />
                )}
                <span>
                  {authMode === 'signin' ? 'Sign In with Email' : 'Create Shop Account'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STATE 3: SIGNED IN & SYNCING */}
      {firebaseConfigured && user && (
        <div data-testid="cloud-sync-state-active" className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Signed-In Shop Account
              </p>
              <p
                data-testid="cloud-signed-in-email"
                className="mt-1 truncate text-sm font-semibold text-slate-900"
              >
                {user.email || user.displayName || user.uid}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                Project: {projectId}
                {databaseId ? ` · DB: ${databaseId}` : ''}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Last Synced
              </p>
              <p
                data-testid="cloud-last-synced-at"
                className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums"
              >
                {lastSyncedAt ? formatIstDateTime(lastSyncedAt) : 'Waiting for first sync'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Local changes mirror automatically to Firestore &amp; queue offline.
              </p>
            </div>
          </div>

          {syncError && (
            <div
              data-testid="cloud-sync-error-banner"
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{syncError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-push-local-btn"
              onClick={handlePushLocalToCloud}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              {isBusy ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <CloudUpload aria-hidden="true" className="h-4 w-4" />
              )}
              <span>Upload Local Data to Cloud</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-pull-remote-btn"
              onClick={handlePullCloudToLocal}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-60"
            >
              <CloudDownload aria-hidden="true" className="h-4 w-4" />
              <span>Pull Cloud Data</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-sign-out-btn"
              onClick={handleSignOut}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
            {configSource === 'local_storage' && (
              <button
                type="button"
                disabled={isBusy}
                data-testid="disconnect-firebase-btn"
                onClick={() =>
                  requireOwnerAccess(
                    () => setDisconnectModalOpen(true),
                    'settings',
                    'Enter Owner PIN to disconnect Firebase.'
                  )
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                <Unplug aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Disconnect Firebase</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* COLLAPSIBLE COPY-PASTE FIRESTORE SECURITY RULES */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70">
        <button
          type="button"
          data-testid="toggle-firestore-rules-btn"
          onClick={() => setRulesExpanded((prev) => !prev)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/70 rounded-xl transition-colors"
        >
          <span className="flex items-center gap-2">
            <ShieldCheck aria-hidden="true" className="h-4 w-4 text-emerald-600" />
            <span>Copy Firestore Security Rules (Per-Shop Owner Isolation)</span>
          </span>
          {rulesExpanded ? (
            <ChevronUp aria-hidden="true" className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-500" />
          )}
        </button>

        {rulesExpanded && (
          <div
            data-testid="firestore-rules-box"
            className="border-t border-slate-200 px-4 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <p className="text-[11px] text-slate-600">
                Paste in Firebase Console → <strong className="text-slate-800">Firestore Database → Rules → Publish</strong> so only your signed-in shop account can read/write its own data.
              </p>
              <button
                type="button"
                data-testid="copy-firestore-rules-btn"
                onClick={() => void handleCopyRules()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {rulesCopied ? (
                  <>
                    <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Copy Rules</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-xs leading-relaxed text-emerald-300">
              {FIRESTORE_SECURITY_RULES_SNIPPET}
            </pre>
          </div>
        )}
      </div>

      <ConfirmModal
        open={disconnectModalOpen}
        title="Disconnect Firebase Cloud Sync?"
        description="This signs out and clears the saved Firebase config from this browser. All local products, bills, Khata entries, and settings on this device remain untouched."
        confirmLabel="Disconnect"
        variant="danger"
        onConfirm={handleConfirmDisconnect}
        onCancel={() => setDisconnectModalOpen(false)}
      />
    </section>
  );
}
