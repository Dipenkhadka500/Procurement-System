import React, { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { apiClient } from '../../services/api';
import { Modal } from './Modal';

export interface PreviewAttachmentTarget {
  apiPath: string;
  fileName: string;
  mimeType?: string | null;
}

interface AttachmentPreviewModalProps {
  target: PreviewAttachmentTarget | null;
  onClose: () => void;
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({ target, onClose }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) {
      setBlobUrl(null);
      setResolvedMime('');
      setError(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);

    apiClient
      .get(target.apiPath, { responseType: 'blob' })
      .then((res) => {
        if (cancelled) return;
        const mime = target.mimeType || res.headers['content-type'] || 'application/octet-stream';
        const blob = new Blob([res.data], { type: String(mime) });
        createdUrl = URL.createObjectURL(blob);
        setResolvedMime(String(mime));
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load attachment file.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [target]);

  const isImage = resolvedMime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(target?.fileName || '');
  const isPdf = resolvedMime === 'application/pdf' || /\.pdf$/i.test(target?.fileName || '');

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={target ? target.fileName : 'Attachment Preview'}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-3">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600 dark:text-[#d8e5de]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading attachment...
          </div>
        )}
        {!loading && error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}
        {!loading && !error && blobUrl && (
          <>
            <div className="flex justify-end">
              <a
                href={blobUrl}
                download={target?.fileName || 'attachment'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
              >
                <Download className="h-3.5 w-3.5" /> Download File
              </a>
            </div>
            {isImage ? (
              <div className="flex max-h-[70vh] items-center justify-center overflow-auto rounded-lg border border-[#d8e2dc] bg-slate-50 p-2 dark:border-[#1f4236] dark:bg-[#0b1b15]">
                <img src={blobUrl} alt={target?.fileName || 'Attachment'} className="max-h-[65vh] w-auto rounded object-contain" />
              </div>
            ) : isPdf ? (
              <iframe
                src={blobUrl}
                title={target?.fileName || 'PDF Preview'}
                className="h-[68vh] w-full rounded-lg border border-[#d8e2dc] bg-white dark:border-[#1f4236]"
              />
            ) : (
              <div className="rounded-lg border border-[#d8e2dc] bg-slate-50 p-6 text-center text-xs text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#d8e5de]">
                Preview is not available for this file type. Use the Download File button above.
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};
