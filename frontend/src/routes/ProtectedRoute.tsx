import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export const ProtectedRoute: React.FC<{
  perms?: string[];
  children: React.ReactNode;
}> = ({ perms, children }) => {
  const { user, isLoading, hasPermission } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f7f5] dark:bg-[#081410]">
        <div className="flex items-center gap-3 rounded-xl border border-[#d8e2dc] bg-white px-6 py-4 text-sm font-medium text-[#1b3a30] shadow-sm dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-white">
          <img
            src="/yantra-logo.png"
            alt="Yantra logo"
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-lg bg-white p-0.5 object-contain"
          />
          <span>Restoring <strong className="font-brand">Yantra</strong> session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (perms && perms.length > 0 && !hasPermission(...perms)) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-8 text-center dark:border-red-900/60 dark:bg-[#0f221b]">
        <h2 className="text-lg font-semibold text-[#0f241d] dark:text-white">Access Restricted</h2>
        <p className="mt-1 text-sm text-[#5e7368] dark:text-[#e2ebe6]">
          {user.roleNames.length > 0
            ? `Your active role (${user.roleNames.join(', ')}) does not have permission to view this module.`
            : 'No role is assigned to your account yet. Ask the Super Admin to assign a role and module permissions.'}
        </p>
      </div>
    );
  }

  return <>{children}</>;
};

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#f4f7f5] p-6 dark:bg-[#081410]">
          <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 text-center shadow-sm dark:border-red-900/60 dark:bg-[#0f221b]">
            <h2 className="text-base font-semibold text-[#0f241d] dark:text-white">Unexpected Interface Error</h2>
            <p className="mt-1 text-xs text-[#3c5649] dark:text-[#e2ebe6]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
