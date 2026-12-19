import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-3xl',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#091e17]/55 p-4 backdrop-blur-[1px] dark:bg-black/65">
      <div
        className={`flex max-h-[90vh] w-full flex-col rounded-xl border border-[#d8e2dc] bg-white shadow-2xl dark:border-[#1f4236] dark:bg-[#0f221b] ${maxWidthClass}`}
      >
        <div className="flex items-start justify-between border-b border-[#e9efeb] px-6 py-4 dark:border-[#1f4236]">
          <div>
            <h2 className="text-lg font-semibold text-[#0f241d] dark:text-white">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#5e7368] dark:text-[#e2ebe6]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#738a7e] hover:bg-[#e9efeb] hover:text-[#0f241d] dark:text-[#e2ebe6] dark:hover:bg-[#19382d] dark:hover:text-[#ebf5f0]"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
};
