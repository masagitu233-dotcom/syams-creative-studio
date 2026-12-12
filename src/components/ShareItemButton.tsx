import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Link2,
  MessageCircle,
  Share2,
  X,
} from 'lucide-react';
import { useStudioData } from '../contexts/StudioDataContext';
import {
  buildProductShareNarrative,
  buildServiceShareNarrative,
  buildWhatsappShareIntentUrl,
  performClipboardCopy,
} from '../utils/studioLogic';
import type {
  DigitalProductCategory,
  DigitalProductItem,
  ServiceCategory,
  ServiceItem,
} from '../types/studio';

export type ShareItemKind = 'product' | 'service';

export interface ShareableItemSummary {
  id: string;
  slug: string;
  title: string;
  summary?: string;
  shortDescription?: string;
  price?: number;
  showPrice?: boolean;
  priceLabel?: string;
  category?: DigitalProductCategory | ServiceCategory;
}

interface ShareItemButtonProps {
  kind: ShareItemKind;
  item: ShareableItemSummary;
  variant?: 'card' | 'card-overlay' | 'detail';
  className?: string;
}

const SHARE_COPY_META: Record<
  ShareItemKind,
  {
    noun: string;
    modalTitle: string;
    linkToastTitle: string;
    textToastTitle: string;
  }
> = {
  product: {
    noun: 'produk',
    modalTitle: 'Bagikan Produk Digital',
    linkToastTitle: 'Link produk berhasil disalin!',
    textToastTitle: 'Narasi bagikan berhasil disalin!',
  },
  service: {
    noun: 'layanan',
    modalTitle: 'Bagikan Layanan Studio',
    linkToastTitle: 'Link layanan berhasil disalin!',
    textToastTitle: 'Narasi bagikan berhasil disalin!',
  },
};

function copyWithExecCommand(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  const selection = document.getSelection();
  const prevRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
    if (selection && prevRange) {
      selection.removeAllRanges();
      selection.addRange(prevRange);
    }
  }
  return ok;
}

export function ShareItemButton({
  kind,
  item,
  variant = 'card',
  className = '',
}: ShareItemButtonProps) {
  const { products, services, shareTemplates, siteSettings, pushToast } = useStudioData();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'text' | 'link' | null>(null);
  const [manualCopyTarget, setManualCopyTarget] = useState<'text' | 'link' | null>(null);

  const timerRef = useRef<number | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const meta = SHARE_COPY_META[kind];

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!dialogOpen) {
      setManualCopyTarget(null);
      setCopiedMode(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDialogOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialogOpen]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const sharePayload = useMemo(() => {
    if (kind === 'service') {
      const matched = services.find((s) => s.id === item.id) as ServiceItem | undefined;
      const resolvedService: Pick<
        ServiceItem,
        'id' | 'slug' | 'title' | 'shortDescription' | 'priceLabel' | 'category'
      > = {
        id: matched?.id ?? item.id,
        slug: matched?.slug ?? item.slug,
        title: matched?.title ?? item.title,
        shortDescription: matched?.shortDescription ?? item.shortDescription ?? item.summary ?? '',
        priceLabel: matched?.priceLabel ?? item.priceLabel ?? '',
        category: (matched?.category ?? item.category ?? 'web_app') as ServiceCategory,
      };
      return buildServiceShareNarrative({
        service: resolvedService,
        origin,
        allServices: services,
        template: shareTemplates.service,
        brandName: siteSettings.studioName,
      });
    }

    const matched = products.find((p) => p.id === item.id) as DigitalProductItem | undefined;
    const resolvedProduct: Pick<
      DigitalProductItem,
      'id' | 'slug' | 'title' | 'summary' | 'price' | 'showPrice' | 'category'
    > = {
      id: matched?.id ?? item.id,
      slug: matched?.slug ?? item.slug,
      title: matched?.title ?? item.title,
      summary: matched?.summary ?? item.summary ?? item.shortDescription ?? '',
      price: matched?.price ?? item.price ?? 0,
      showPrice: matched?.showPrice ?? item.showPrice ?? false,
      category: (matched?.category ?? item.category ?? 'template_ppt') as DigitalProductCategory,
    };
    return buildProductShareNarrative({
      product: resolvedProduct,
      origin,
      allProducts: products,
      template: shareTemplates.product,
      brandName: siteSettings.studioName,
    });
  }, [kind, item, origin, products, services, shareTemplates.product, shareTemplates.service, siteSettings.studioName]);

  const whatsappUrl = useMemo(
    () => buildWhatsappShareIntentUrl(sharePayload.narrative),
    [sharePayload.narrative]
  );

  const canUseWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  function scheduleCopiedReset(mode: 'text' | 'link') {
    setCopiedMode(mode);
    setManualCopyTarget(null);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopiedMode(null), 2000);
  }

  async function copyContent(mode: 'text' | 'link') {
    const value = mode === 'text' ? sharePayload.narrative : sharePayload.shareUrl;
    const writeClipboard =
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
        ? (txt: string) => navigator.clipboard.writeText(txt)
        : undefined;

    const result = await performClipboardCopy(value, {
      writeClipboard,
      execCopyFallback: copyWithExecCommand,
    });

    if (result.copied) {
      scheduleCopiedReset(mode);
      pushToast({
        type: 'success',
        title: mode === 'text' ? meta.textToastTitle : meta.linkToastTitle,
        description: mode === 'link' ? sharePayload.shareUrl : item.title,
      });
      return;
    }

    setManualCopyTarget(mode);
    pushToast({
      type: 'error',
      title: 'Penyalinan Otomatis Diblokir',
      description:
        mode === 'text'
          ? 'Silakan salin teks narasi yang sudah ditandai secara manual.'
          : 'Silakan salin tautan yang sudah ditandai secara manual.',
    });

    window.setTimeout(() => {
      if (mode === 'text' && textAreaRef.current) {
        textAreaRef.current.focus();
        textAreaRef.current.select();
      } else if (mode === 'link' && urlInputRef.current) {
        urlInputRef.current.focus();
        urlInputRef.current.select();
      }
    }, 30);
  }

  async function handleNativeShare() {
    if (!canUseWebShare) return;
    try {
      await navigator.share({
        title: item.title,
        text: sharePayload.narrative,
        url: sharePayload.shareUrl,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      pushToast({
        type: 'info',
        title: 'Gunakan Salin Teks atau Tautan',
        description:
          'Menu bagikan perangkat tidak tersedia di jendela ini. Gunakan tombol Salin Teks atau Salin Tautan.',
      });
    }
  }

  function handleOpenDialog(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDialogOpen(true);
  }

  const label = `Bagikan ${meta.noun} ${item.title}`;

  const buttonNode =
    variant === 'detail' ? (
      <button
        type="button"
        onClick={handleOpenDialog}
        aria-label={label}
        title={`Bagikan ${meta.noun}`}
        className={`nb-btn nb-btn-surface nb-btn-sm shrink-0 ${className}`}
      >
        <Share2 className="w-3.5 h-3.5" />
        <span>Bagikan</span>
      </button>
    ) : variant === 'card-overlay' ? (
      <button
        type="button"
        onClick={handleOpenDialog}
        aria-label={label}
        title={`Bagikan ${meta.noun}`}
        className={`nb-btn nb-btn-surface w-8 h-8 !p-0 text-[#171717] ${className}`}
      >
        <Share2 className="w-3.5 h-3.5" />
      </button>
    ) : (
      <button
        type="button"
        onClick={handleOpenDialog}
        aria-label={label}
        title={`Bagikan ${meta.noun}`}
        className={`nb-btn nb-btn-surface w-7 h-7 sm:w-8 sm:h-8 !p-0 shrink-0 ${className}`}
      >
        <Share2 className="w-3.5 h-3.5" />
      </button>
    );

  const shareModal =
    dialogOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-dialog-title"
            className="fixed inset-0 z-[70] bg-[#171717]/70 flex items-center justify-center p-3 sm:p-4"
            onClick={() => setDialogOpen(false)}
          >
            <div
              className="nb-card bg-white w-full max-w-lg max-h-[90vh] overflow-y-auto p-4 sm:p-5 space-y-3.5"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <h2
                    id="share-dialog-title"
                    className="font-display font-bold text-base sm:text-lg text-[#171717]"
                  >
                    {meta.modalTitle}
                  </h2>
                  <p className="text-xs text-[#525252] truncate">{item.title}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDialogOpen(false)}
                  aria-label="Tutup dialog bagikan"
                  className="p-1.5 rounded hover:bg-[#171717]/5 text-[#525252] hover:text-[#171717] transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Narrative Preview */}
              <div className="space-y-1.5">
                <label
                  htmlFor="share-narrative-preview"
                  className="block text-[11px] font-display font-bold text-[#171717]"
                >
                  Narasi Promosi Siap Bagikan
                </label>
                <textarea
                  id="share-narrative-preview"
                  ref={textAreaRef}
                  readOnly
                  rows={8}
                  value={sharePayload.narrative}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                  className={`nb-input w-full text-xs leading-relaxed bg-[#F8F8E1]/70 resize-none ${
                    manualCopyTarget === 'text' ? 'ring-2 ring-[#6C151E]' : ''
                  }`}
                />
                {manualCopyTarget === 'text' && (
                  <p className="text-[11px] text-[#6C151E] font-medium">
                    Tekan Ctrl+C (Windows/Linux) atau Cmd+C (Mac) untuk menyalin teks di atas.
                  </p>
                )}
              </div>

              {/* Direct URL Box */}
              <div className="space-y-1">
                <label
                  htmlFor="share-direct-url-input"
                  className="block text-[11px] font-display font-bold text-[#171717]"
                >
                  Tautan Halaman Detail
                </label>
                <input
                  id="share-direct-url-input"
                  ref={urlInputRef}
                  type="text"
                  readOnly
                  value={sharePayload.shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                  className={`nb-input w-full font-mono text-xs ${
                    manualCopyTarget === 'link' ? 'ring-2 ring-[#6C151E]' : ''
                  }`}
                />
                {manualCopyTarget === 'link' && (
                  <p className="text-[11px] text-[#6C151E] font-medium">
                    Tekan Ctrl+C (Windows/Linux) atau Cmd+C (Mac) untuk menyalin tautan di atas.
                  </p>
                )}
              </div>

              {/* Share Channels & Copy Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nb-btn nb-btn-primary nb-btn-sm w-full"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </a>

                {canUseWebShare && (
                  <button
                    type="button"
                    onClick={() => void handleNativeShare()}
                    className="nb-btn nb-btn-mustard nb-btn-sm w-full"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Bagikan lainnya</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void copyContent('text')}
                  className="nb-btn nb-btn-surface nb-btn-sm w-full"
                >
                  {copiedMode === 'text' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0F3D3A]" />
                      <span>Teks Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin teks</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void copyContent('link')}
                  className={`nb-btn nb-btn-surface nb-btn-sm w-full ${
                    canUseWebShare ? '' : 'sm:col-span-2'
                  }`}
                >
                  {copiedMode === 'link' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0F3D3A]" />
                      <span>Tautan Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Salin tautan</span>
                    </>
                  )}
                </button>
              </div>

              {!canUseWebShare && (
                <p className="text-[11px] text-[#525252] text-center">
                  Gunakan <strong>WhatsApp</strong>, <strong>Salin teks</strong>, atau{' '}
                  <strong>Salin tautan</strong> untuk membagikan ke aplikasi pilihan Anda.
                </p>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {buttonNode}
      {shareModal}
    </>
  );
}
