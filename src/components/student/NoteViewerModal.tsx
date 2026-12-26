import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Download, Loader2 } from 'lucide-react';
import type { Note } from '../../types';
import { downloadNoteBlob } from '../../lib/db';
import { supabase } from '../../lib/supabase';
import { useMobile } from '../../hooks/useMobile';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import PdfViewer from '../ui/PdfViewer';
import { MathText } from '../common/MathText';

interface NoteViewerModalProps {
  note: Note | null;
  onClose: () => void;
}

export const NoteViewerModal: React.FC<NoteViewerModalProps> = ({ note, onClose }) => {
  const isMobile = useMobile();
  const [activeUrl, setActiveUrl] = useState<string>('');
  const [authToken, setAuthToken] = useState<string>('');
  const [loadingUrl, setLoadingUrl] = useState<boolean>(false);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);

  useModalScrollLock(Boolean(note));

  useEffect(() => {
    let mounted = true;
    const fetchUrl = async () => {
      if (!note) {
        setActiveUrl('');
        setAuthToken('');
        return;
      }
      setLoadingUrl(true);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || '';
      if (mounted) {
        setAuthToken(token);
        const viewUrl = `/api/notes/view/${note.id}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
        setActiveUrl(viewUrl);
        setLoadingUrl(false);
      }
    };
    fetchUrl();
    return () => {
      mounted = false;
    };
  }, [note]);


  if (!note) return null;

  const fileType = note.file_type.toLowerCase();
  const isPdf = fileType === 'pdf';
  const isImage = ['image', 'png', 'jpg', 'jpeg', 'webp', 'gif'].includes(fileType);
  const isPreviewable = isPdf || isImage;

  const handleDownload = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (downloading) return;
    try {
      setDownloading(true);
      setProgress(0);
      await downloadNoteBlob({ ...note, file_url: activeUrl }, (p) => setProgress(p));
    } catch (err) {
      console.error('Download error:', err);
      alert('Failed to download note file. Please try again.');
    } finally {
      setDownloading(false);
      setProgress(0);
    }
  };

  return createPortal(
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      {/* Modal Container */}
      <div className={`bg-white w-full flex flex-col shadow-2xl border border-[#E5E5E5] overflow-hidden animate-in fade-in zoom-in-95 duration-200 ${
        isMobile ? 'h-[100dvh] rounded-none' : 'max-w-4xl h-[85dvh] max-h-[90dvh] rounded-2xl'
      }`}>
        
        {/* Header */}
        <div className="h-14 border-b border-[#E5E5E5] px-4 md:px-6 flex items-center justify-between bg-[#FAFAFA] shrink-0">
          <div className="min-w-0 pr-4">
            <h3 className="text-sm font-bold text-[#111111] truncate">
              <MathText text={note.chapter_name} />
            </h3>
            <p className="text-xs text-[#737373] truncate font-medium mt-0.5">
              <MathText text={note.title} />
            </p>
          </div>
          <div className="flex items-center gap-2">
            {activeUrl ? (
              <a
                href={activeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1.5 rounded-lg border border-[#E5E5E5] hover:bg-white text-[#525252] hover:text-[#111111] transition-colors flex items-center gap-1 text-[11px] font-bold"
              >
                <ExternalLink size={12} />
                {!isMobile && 'Open Tab'}
              </a>
            ) : (
              <span className="p-1.5 rounded-lg border border-[#E5E5E5] text-[#A3A3A3] text-[11px] font-bold flex items-center gap-1 opacity-50">
                <ExternalLink size={12} />
                {!isMobile && 'Open Tab'}
              </span>
            )}

            <button
              onClick={handleDownload}
              disabled={downloading || (!activeUrl && !note.file_path)}
              className="p-1.5 rounded-lg border border-[#E5E5E5] hover:bg-white text-[#525252] hover:text-[#111111] disabled:opacity-50 transition-colors flex items-center gap-1 text-[11px] font-bold cursor-pointer interactive"
            >
              {downloading ? (
                <>
                  <Loader2 size={12} className="animate-spin" />
                  {!isMobile && (progress > 0 ? `${progress}%` : 'Downloading...')}
                </>
              ) : (
                <>
                  <Download size={12} />
                  {!isMobile && 'Download'}
                </>
              )}
            </button>

            <button
              onClick={onClose}
              type="button"
              className="min-h-[44px] px-3 rounded-lg hover:bg-[#E5E5E5] flex items-center justify-center text-[#525252] text-xs font-bold hover:text-[#111111] transition-colors interactive"
            >
              Close
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto min-h-0 overscroll-contain p-4 bg-[#F5F5F5] flex items-center justify-center">
          {loadingUrl ? (
            <div className="flex flex-col items-center justify-center text-center p-6">
              <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mb-3" />
              <p className="text-xs font-semibold text-[#525252]">Preparing document view...</p>
            </div>
          ) : isPreviewable ? (
            isPdf ? (
              <div className="w-full h-full">
                <PdfViewer fileUrl={activeUrl} authHeaders={authToken ? { Authorization: `Bearer ${authToken}` } : undefined} />
              </div>
            ) : (
              <div className="max-w-full max-h-full flex items-center justify-center">
                <img
                  src={activeUrl || note.file_url}
                  alt={note.title}
                  className="max-w-full max-h-[70vh] rounded-xl shadow-md border border-[#E5E5E5] object-contain"
                />
              </div>
            )
          ) : (
            <div className="flex flex-col items-center justify-center text-center p-6 max-w-sm w-full mx-auto space-y-4">
               <div className="w-16 h-16 bg-blue-50 text-blue-500 rounded-2xl flex items-center justify-center">
                 <Download size={32} />
               </div>
               <div>
                 <h4 className="text-sm font-bold text-[#111111] mb-1"><MathText text={note.title || note.chapter_name || 'Document'} /></h4>
                 <p className="text-xs text-[#525252]">
                   Preview is not supported for <strong>{fileType.toUpperCase()}</strong> files. Please download the file to view its contents.
                 </p>
               </div>
               <button
                  onClick={handleDownload}
                  disabled={downloading}
                  className="mt-4 px-6 py-2.5 bg-[#111111] hover:bg-black text-white text-sm font-bold rounded-xl transition-all shadow-md hover:shadow-lg disabled:opacity-50 disabled:shadow-none flex items-center gap-2"
                >
                  {downloading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      {progress > 0 ? `${progress}%` : 'Downloading...'}
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      Download {fileType.toUpperCase()}
                    </>
                  )}
                </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default NoteViewerModal;
