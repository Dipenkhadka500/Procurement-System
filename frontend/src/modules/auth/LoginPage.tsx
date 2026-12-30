import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { apiPost } from '../../services/api';
import { OfflineStatusBanner } from '../../components/ui/DesktopPwaControls';
import { ThemeToggle } from '../../components/ui/ThemeToggle';
import type { AuthUser, LoginChallengeResponse, TotpSetupInitResponse } from '../../types/erp';

const ROLE_QUICK_ACCOUNTS = [
  { role: 'Super Admin (MD)', username: 'admin', desc: 'Full system access & MD approvals' },
  { role: 'Operations Manager', username: 'manager', desc: 'Executive oversight & approvals' },
  { role: 'Procurement Officer', username: 'procurement', desc: 'Indents, Quotations, POs, LC/TT, Shipments' },
  { role: 'Tender & e-GP Officer', username: 'tender', desc: 'Tenders, Excel import/export & bidding' },
  { role: 'Store Officer', username: 'store', desc: 'Item Master, GRN Posting, Inventory Ledger' },
  { role: 'Inventory Officer', username: 'inventory', desc: 'Stores, stock monitoring & receipts' },
  { role: 'Production Officer', username: 'production', desc: 'BOM, Production Planning, Issue & Receipt' },
  { role: 'QC & BOM Officer', username: 'qc', desc: 'Quality control, specifications & BOM' },
  { role: 'Dispatch Officer', username: 'dispatch', desc: 'Customers, Delivery Challans, Dispatch' },
  { role: 'Logistics Coordinator', username: 'logistics', desc: 'Dispatch tracking & customer delivery' },
];

const ROUTE_PERMISSION_ORDER: Array<{ path: string; perms: string[] }> = [
  { path: '/dashboard', perms: ['DASHBOARD_VIEW'] },
  { path: '/indents', perms: ['INDENT_MANAGE', 'INDENT_APPROVE'] },
  { path: '/suppliers', perms: ['SUPPLIER_MANAGE', 'PO_MANAGE'] },
  { path: '/freight-forwarders', perms: ['SUPPLIER_MANAGE', 'SHIPMENT_MANAGE'] },
  { path: '/quotations', perms: ['QUOTATION_MANAGE', 'QUOTATION_MD_APPROVE'] },
  { path: '/purchase-orders', perms: ['PO_MANAGE', 'PO_APPROVE', 'GRN_POST'] },
  { path: '/payments', perms: ['PAYMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/freight-quotations', perms: ['SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/shipments', perms: ['SHIPMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/tenders', perms: ['TENDER_MANAGE'] },
  { path: '/items', perms: ['ITEM_MANAGE', 'INVENTORY_VIEW', 'BOM_MANAGE'] },
  { path: '/bom', perms: ['BOM_MANAGE', 'PRODUCTION_MANAGE'] },
  { path: '/production', perms: ['PRODUCTION_MANAGE'] },
  { path: '/inventory', perms: ['INVENTORY_VIEW'] },
  { path: '/grn', perms: ['GRN_POST', 'INVENTORY_VIEW'] },
  { path: '/dispatch', perms: ['DISPATCH_MANAGE', 'INVENTORY_VIEW'] },
  { path: '/reports', perms: ['REPORT_VIEW'] },
  { path: '/users', perms: ['USER_ADMIN'] },
];

type AuthStep = 'credentials' | 'setup' | 'verify' | 'backup_codes';

export const LoginPage: React.FC = () => {
  const { login, completeSession } = useAuth();
  const { notifyError, notifySuccess } = useNotification();
  const navigate = useNavigate();

  const [step, setStep] = useState<AuthStep>('credentials');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [challenge, setChallenge] = useState<LoginChallengeResponse | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<30 | 60>(30);
  const [setupData, setSetupData] = useState<TotpSetupInitResponse | null>(null);
  const [setupLoading, setSetupLoading] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);

  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [pendingUser, setPendingUser] = useState<AuthUser | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [secondsLeft, setSecondsLeft] = useState<number>(30);

  const activePeriod: 30 | 60 = step === 'setup' ? selectedPeriod : challenge?.period === 60 ? 60 : 30;

  useEffect(() => {
    if (step !== 'setup' && step !== 'verify') return;
    const tick = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      setSecondsLeft(activePeriod - (nowSec % activePeriod));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [step, activePeriod]);

  const navigateForUser = (loggedInUser: AuthUser) => {
    const target = loggedInUser.roles.includes('SUPER_ADMIN')
      ? '/dashboard'
      : ROUTE_PERMISSION_ORDER.find((r) =>
          r.perms.some((p) => loggedInUser.permissions.includes(p))
        )?.path || '/dashboard';
    navigate(target);
  };

  const initAuthenticatorSetup = async (challengeToken: string, period: 30 | 60) => {
    setSetupLoading(true);
    setSelectedPeriod(period);
    setOtpCode('');
    try {
      const res = await apiPost<TotpSetupInitResponse>('/auth/2fa/setup-init', {
        challengeToken,
        period,
      });
      setSetupData(res.data);
    } catch (err) {
      notifyError('Unable to initialize authenticator setup', err instanceof Error ? err.message : '');
    } finally {
      setSetupLoading(false);
    }
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const result = await login(username.trim(), password);
      setChallenge(result);
      setOtpCode('');
      setUseBackupCode(false);
      if (result.setupRequired) {
        setStep('setup');
        await initAuthenticatorSetup(result.challengeToken, 30);
      } else {
        setStep('verify');
      }
    } catch (err) {
      notifyError('Authentication failed', err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setSubmitting(true);
    try {
      const res = await apiPost<{ token: string; user: AuthUser; backupCodes: string[] }>(
        '/auth/2fa/setup-confirm',
        {
          challengeToken: challenge.challengeToken,
          otpCode: otpCode.replace(/\s+/g, ''),
        }
      );
      setPendingToken(res.data.token);
      setPendingUser(res.data.user);
      setBackupCodes(res.data.backupCodes || []);
      setStep('backup_codes');
      notifySuccess('Authenticator linked', 'Save your recovery codes before continuing.');
    } catch (err) {
      notifyError('Verification failed', err instanceof Error ? err.message : 'Invalid 6-digit code');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setSubmitting(true);
    try {
      const res = await apiPost<{
        token: string;
        user: AuthUser;
        usedBackupCode?: boolean;
        remainingBackupCodes?: number;
      }>('/auth/2fa/verify', {
        challengeToken: challenge.challengeToken,
        code: otpCode.trim(),
      });
      const loggedInUser = await completeSession(res.data.token, res.data.user);
      notifySuccess(
        'Signed in',
        res.data.usedBackupCode
          ? `Welcome ${loggedInUser.username} (${res.data.remainingBackupCodes ?? 0} backup codes left)`
          : `Welcome to Yantra (${loggedInUser.username})`
      );
      navigateForUser(loggedInUser);
    } catch (err) {
      notifyError('OTP verification failed', err instanceof Error ? err.message : 'Invalid code');
    } finally {
      setSubmitting(false);
    }
  };

  const handleContinueAfterBackup = async () => {
    if (!pendingToken || !pendingUser) return;
    setSubmitting(true);
    try {
      const loggedInUser = await completeSession(pendingToken, pendingUser);
      notifySuccess('Signed in', `Welcome to Yantra (${loggedInUser.username})`);
      navigateForUser(loggedInUser);
    } catch (err) {
      notifyError('Unable to enter ERP', err instanceof Error ? err.message : '');
    } finally {
      setSubmitting(false);
    }
  };

  const resetToCredentials = () => {
    setStep('credentials');
    setChallenge(null);
    setSetupData(null);
    setOtpCode('');
    setUseBackupCode(false);
  };

  const handleCopyManualKey = async () => {
    if (!setupData?.manualKey) return;
    try {
      await navigator.clipboard.writeText(setupData.manualKey.replace(/\s+/g, ''));
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      notifyError('Copy failed', 'Select and copy the setup key manually.');
    }
  };

  const handleCopyBackupCodes = async () => {
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'));
      setCopiedBackup(true);
      window.setTimeout(() => setCopiedBackup(false), 1800);
    } catch {
      notifyError('Copy failed', 'Select and copy the recovery codes manually.');
    }
  };

  const handleDownloadBackupCodes = () => {
    const content = [
      'Yantra ERP - Two-Factor Recovery Backup Codes',
      `Account: ${pendingUser?.username || username}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each code can be used ONCE if you lose access to your authenticator app.',
      '',
      ...backupCodes,
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yantra-backup-codes-${pendingUser?.username || username}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const progressPct = Math.max(0, Math.min(100, (secondsLeft / activePeriod) * 100));

  return (
    <div className="flex min-h-screen bg-[#08244b] dark:bg-[#07111f]">
      {/* Left Brand Panel */}
      <div className="hidden w-1/2 flex-col justify-between bg-[#08244b] p-12 text-white lg:flex dark:border-r dark:border-[#16345c]">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white p-1 shadow-sm">
            <img
              src="/yantra-logo.png"
              alt="Yantra logo"
              referrerPolicy="no-referrer"
              className="h-full w-full rounded-xl object-contain"
            />
          </div>
          <div>
            <span className="font-brand block text-[34px] font-semibold leading-none text-white">
              Yantra
            </span>
            <span className="mt-1 block text-xs font-normal text-white/80">
              Manufacturing ERP
            </span>
          </div>
        </div>

        <div className="max-w-lg">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight text-white [text-wrap:balance]">
            Track purchase orders, tenders, inventory, production, and dispatch for Birat Healthcare Industries in one workspace.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/80">
            Sign in with your username, password, and 6-digit authenticator app code.
          </p>
        </div>

        <p className="text-xs text-white/70">
          Birat Healthcare Industries Pvt. Ltd. · Biratnagar Industrial Corridor
        </p>
      </div>

      {/* Right Login Card */}
      <div className="relative flex flex-1 items-center justify-center bg-[#f5f7fa] p-6 lg:p-10 dark:bg-[#07111f]">
        <div className="absolute top-5 right-5">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-md rounded-xl border border-[#d8e0ea] bg-white p-7 shadow-sm dark:border-[#1c3657] dark:bg-[#0b192c]">
          {/* Mobile Brand */}
          <div className="mb-4 flex items-center gap-3 lg:hidden">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#d8e0ea] bg-white p-0.5 shadow-sm">
              <img
                src="/yantra-logo.png"
                alt="Yantra logo"
                referrerPolicy="no-referrer"
                className="h-full w-full rounded-lg object-contain"
              />
            </div>
            <div>
              <span className="font-brand block text-2xl font-semibold leading-none text-[#08244b] dark:text-white">
                Yantra
              </span>
              <span className="mt-0.5 block text-xs font-normal text-slate-600 dark:text-slate-300">
                Manufacturing ERP
              </span>
            </div>
          </div>

          {step === 'credentials' && (
            <>
              <div className="mb-5">
                <h2 className="text-xl font-semibold text-[#0f172a] dark:text-white">
                  Sign in to <span className="font-brand text-[#08244b] dark:text-white">Yantra</span>
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Step 1 of 2: Enter your username and password.
                </p>
              </div>

              <form onSubmit={handleCredentialsSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#0f172a] dark:text-slate-100">
                    Username or Email
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full rounded-lg border border-[#d8e0ea] bg-white py-2.5 pr-3 pl-9 text-sm text-[#0f172a] focus:border-[#08244b] focus:outline-none dark:border-[#24456d] dark:bg-[#132946] dark:text-white dark:placeholder:text-slate-400"
                      placeholder="Enter username"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#0f172a] dark:text-slate-100">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-lg border border-[#d8e0ea] bg-white py-2.5 pr-3 pl-9 text-sm text-[#0f172a] focus:border-[#08244b] focus:outline-none dark:border-[#24456d] dark:bg-[#132946] dark:text-white dark:placeholder:text-slate-400"
                      placeholder="Enter password"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-[#08244b] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0d3266] disabled:opacity-60 dark:bg-[#1c58a6] dark:hover:bg-[#2468bf]"
                >
                  {submitting ? 'Verifying...' : 'Continue to Authenticator OTP'}
                </button>
              </form>

              <div className="mt-5 border-t border-[#e5ebf2] pt-4 dark:border-[#1c3657]">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#0f172a] dark:text-slate-100">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-[#08244b] dark:text-slate-300" />
                    Team Accounts
                  </span>
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    Click to select username
                  </span>
                </div>
                <div className="grid max-h-48 gap-1.5 overflow-y-auto pr-1">
                  {ROLE_QUICK_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.username}
                      type="button"
                      onClick={() => setUsername(acc.username)}
                      className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-left text-xs transition-colors ${
                        username === acc.username
                          ? 'border-[#08244b] bg-[#eef3fa] text-[#08244b] dark:border-[#5f97e6] dark:bg-[#132946] dark:text-white'
                          : 'border-[#d8e0ea] bg-[#f5f7fa]/80 text-slate-700 hover:bg-[#eef2f7] dark:border-[#1c3657] dark:bg-[#0f223b] dark:text-slate-200 dark:hover:bg-[#163052]'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <span className="block truncate font-semibold">{acc.role}</span>
                        <span className="block truncate text-[11px] text-slate-500 dark:text-slate-300">
                          {acc.desc}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[#08244b] dark:text-slate-200">
                        {acc.username}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {step === 'setup' && challenge && (
            <>
              <div className="mb-4">
                <button
                  type="button"
                  onClick={resetToCredentials}
                  className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-green-300"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
                </button>
                <div className="flex items-center gap-2">
                  <Smartphone className="h-5 w-5 text-emerald-700 dark:text-green-300" />
                  <h2 className="text-lg font-bold text-[#0f241d] dark:text-white">
                    Setup Authenticator App
                  </h2>
                </div>
                <p className="mt-1 text-xs text-[#5e7368] dark:text-[#e2ebe6]">
                  Account: <span className="font-semibold text-[#0f241d] dark:text-white">{challenge.user.username}</span>. Scan this QR code once with your authenticator app.
                </p>
              </div>

              {/* Rotation Interval Selector */}
              <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] p-1 dark:border-[#1f4236] dark:bg-[#142d24]">
                <button
                  type="button"
                  disabled={setupLoading}
                  onClick={() => initAuthenticatorSetup(challenge.challengeToken, 30)}
                  className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                    selectedPeriod === 30
                      ? 'bg-[#08244b] text-white dark:bg-[#1c58a6]'
                      : 'text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-[#1c3657]'
                  }`}
                >
                  30s · Google / MS Auth
                </button>
                <button
                  type="button"
                  disabled={setupLoading}
                  onClick={() => initAuthenticatorSetup(challenge.challengeToken, 60)}
                  className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                    selectedPeriod === 60
                      ? 'bg-[#08244b] text-white dark:bg-[#1c58a6]'
                      : 'text-slate-700 hover:bg-white/70 dark:text-slate-200 dark:hover:bg-[#1c3657]'
                  }`}
                >
                  60s · 1-Min OTP
                </button>
              </div>
              <p className="mb-3 text-[11px] text-[#5e7368] dark:text-[#d5e3dc]">
                {selectedPeriod === 30
                  ? 'Recommended for Google Authenticator & Microsoft Authenticator (they always rotate every 30s).'
                  : '1-minute rotation works with apps supporting 60s TOTP (FreeOTP, 1Password, Bitwarden, Authy).'}
              </p>

              <div className="mb-4 flex flex-col items-center rounded-xl border border-[#d8e2dc] bg-[#f9fbfa] p-4 dark:border-[#1f4236] dark:bg-[#142d24]">
                {setupLoading || !setupData ? (
                  <div className="flex h-44 w-44 items-center justify-center text-xs text-[#5e7368] dark:text-[#e2ebe6]">
                    Generating QR code...
                  </div>
                ) : (
                  <>
                    <img
                      src={setupData.qrDataUrl}
                      alt="Authenticator QR Code"
                      className="h-44 w-44 rounded-lg border border-[#d8e2dc] bg-white p-1"
                    />
                    <div className="mt-3 w-full">
                      <span className="mb-1 block text-center text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Manual setup key
                      </span>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 dark:border-[#244c3d] dark:bg-[#0f221b]">
                        <code className="truncate font-mono text-xs font-semibold text-[#0f241d] dark:text-green-300">
                          {setupData.manualKey}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyManualKey}
                          className="shrink-0 rounded p-1 text-emerald-700 hover:bg-emerald-50 dark:text-green-300 dark:hover:bg-[#19382d]"
                          title="Copy setup key"
                        >
                          {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <form onSubmit={handleConfirmSetup} className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label className="font-semibold text-[#1b3a30] dark:text-emerald-100">
                      Enter 6-digit OTP to activate
                    </label>
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-green-300">
                      {secondsLeft}s left
                    </span>
                  </div>
                  <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[#e3ebe6] dark:bg-[#1f4236]">
                    <div
                      className="h-full bg-[#08244b] transition-all duration-700 dark:bg-[#4f8ee3]"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9\s]{6,8}"
                    required
                    maxLength={7}
                    autoFocus
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                    className="w-full rounded-lg border border-[#d8e0ea] bg-white px-3 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.4em] text-[#0f172a] focus:border-[#08244b] focus:outline-none dark:border-[#24456d] dark:bg-[#132946] dark:text-white"
                    placeholder="000000"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting || setupLoading || otpCode.length !== 6}
                  className="w-full rounded-lg bg-[#08244b] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0d3266] disabled:opacity-60 dark:bg-[#1c58a6] dark:hover:bg-[#2468bf]"
                >
                  {submitting ? 'Verifying...' : 'Activate Authenticator & Sign In'}
                </button>
              </form>
            </>
          )}

          {step === 'verify' && challenge && (
            <>
              <div className="mb-5">
                <button
                  type="button"
                  onClick={resetToCredentials}
                  className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-green-300"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
                </button>
                <div className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5 text-emerald-700 dark:text-green-300" />
                  <h2 className="text-xl font-bold text-[#0f241d] dark:text-white">
                    Authenticator Verification
                  </h2>
                </div>
                <p className="mt-1 text-sm text-[#5e7368] dark:text-[#e2ebe6]">
                  Step 2 of 2 for <span className="font-semibold text-[#0f241d] dark:text-white">{challenge.user.username}</span>.
                </p>
              </div>

              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label className="font-semibold text-[#1b3a30] dark:text-emerald-100">
                      {useBackupCode
                        ? 'Recovery Backup Code'
                        : `6-Digit OTP (${activePeriod}s code)`}
                    </label>
                    {!useBackupCode && (
                      <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-green-300">
                        Refreshes in {secondsLeft}s
                      </span>
                    )}
                  </div>
                  {!useBackupCode && (
                    <div className="mb-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#e3ebe6] dark:bg-[#1f4236]">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-700"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    autoFocus
                    inputMode={useBackupCode ? 'text' : 'numeric'}
                    value={otpCode}
                    onChange={(e) =>
                      setOtpCode(
                        useBackupCode
                          ? e.target.value.toUpperCase().slice(0, 12)
                          : e.target.value.replace(/[^\d]/g, '').slice(0, 6)
                      )
                    }
                    className={`w-full rounded-lg border border-[#d8e2dc] bg-white px-3 py-3 text-center font-mono font-bold text-[#0f241d] focus:border-emerald-600 focus:outline-none dark:border-[#244c3d] dark:bg-[#142d24] dark:text-white ${
                      useBackupCode ? 'text-lg tracking-widest' : 'text-2xl tracking-[0.45em]'
                    }`}
                    placeholder={useBackupCode ? 'XXXX-XXXX' : '000000'}
                  />
                </div>

                  <button
                    type="submit"
                    disabled={submitting || (useBackupCode ? otpCode.length < 8 : otpCode.length !== 6)}
                    className="w-full rounded-lg bg-[#08244b] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0d3266] disabled:opacity-60 dark:bg-[#1c58a6] dark:hover:bg-[#2468bf]"
                  >
                    {submitting ? 'Verifying OTP...' : 'Verify & Sign In'}
                  </button>

                <button
                  type="button"
                  onClick={() => {
                    setUseBackupCode((prev) => !prev);
                    setOtpCode('');
                  }}
                  className="w-full text-center text-xs font-medium text-emerald-700 hover:underline dark:text-green-300"
                >
                  {useBackupCode
                    ? 'Use 6-digit authenticator app code instead'
                    : 'Lost your phone? Use a single-use recovery code'}
                </button>
              </form>
            </>
          )}

          {step === 'backup_codes' && (
            <>
              <div className="mb-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-green-300" />
                  <h2 className="text-lg font-bold text-[#0f241d] dark:text-white">
                    Save Your Recovery Codes
                  </h2>
                </div>
                <p className="mt-1 text-xs text-[#5e7368] dark:text-[#e2ebe6]">
                  Authenticator setup is complete. Save these 8 single-use codes in a safe place in case you lose your phone.
                </p>
              </div>

              <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl border border-[#d8e2dc] bg-[#f9fbfa] p-3.5 dark:border-[#1f4236] dark:bg-[#142d24]">
                {backupCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-center font-mono text-xs font-bold tracking-wider text-[#0f241d] dark:border-[#244c3d] dark:bg-[#0f221b] dark:text-green-300"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className="mb-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyBackupCodes}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-semibold text-[#1b3a30] hover:bg-[#f4f7f5] dark:border-[#244c3d] dark:bg-[#142d24] dark:text-emerald-100"
                >
                  {copiedBackup ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedBackup ? 'Copied' : 'Copy Codes'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadBackupCodes}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-semibold text-[#1b3a30] hover:bg-[#f4f7f5] dark:border-[#244c3d] dark:bg-[#142d24] dark:text-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .txt
                </button>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleContinueAfterBackup}
                className="w-full rounded-lg bg-[#08244b] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0d3266] disabled:opacity-60 dark:bg-[#1c58a6] dark:hover:bg-[#2468bf]"
              >
                {submitting ? 'Opening ERP...' : 'Open Yantra ERP'}
              </button>
            </>
          )}
        </div>
      </div>
      <OfflineStatusBanner />
    </div>
  );
};
