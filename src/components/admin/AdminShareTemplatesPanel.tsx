import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  MessageCircle,
  Package,
  Briefcase,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import {
  fetchAdminShareTemplates,
  resetShareTemplateByAdmin,
  saveShareTemplateByAdmin,
} from '../../services/firestoreService';
import { formatUserFriendlyError } from '../../lib/firestoreErrors';
import {
  buildProductShareNarrative,
  buildServiceShareNarrative,
  buildWhatsappShareIntentUrl,
  DEFAULT_PRODUCT_SHARE_TEMPLATE,
  DEFAULT_SERVICE_SHARE_TEMPLATE,
  getDefaultShareTemplate,
  performClipboardCopy,
  SHARE_TEMPLATE_VARIABLES,
  validateShareTemplateInput,
} from '../../utils/studioLogic';
import type {
  DigitalProductItem,
  ServiceItem,
  ShareTemplateKind,
} from '../../types/studio';

interface AdminShareTemplatesPanelProps {
  products: DigitalProductItem[];
  services: ServiceItem[];
  studioName?: string;
  actor: { uid: string; email: string };
  onRefresh: () => Promise<void>;
  onToast: (t: { type: 'success' | 'error' | 'info'; title: string; description?: string }) => void;
}

const FALLBACK_SAMPLE_PRODUCT: DigitalProductItem = {
  id: 'sample-product-ppt',
  slug: 'template-ppt-pembelajaran-interaktif',
  title: 'Template PPT Pembelajaran Interaktif (45 Slide)',
  category: 'template_ppt',
  price: 29000,
  showPrice: true,
  format: 'PPTX & Google Slides',
  fileSize: '18,4 MB',
  compatibility: 'PowerPoint & Google Slides',
  summary: '45 slide edukatif modern lengkap dengan bagan, linimasa, dan kuis kelas.',
  description: 'Paket slide presentasi terstruktur untuk guru, dosen, dan pemateri.',
  includes: ['45 layout slide unik'],
  imageUrl: '/src/assets/images/product_ppt_deck_1795694063042.jpg',
  isFeatured: true,
  isPublished: true,
  sortOrder: 1,
};

const FALLBACK_SAMPLE_SERVICE: ServiceItem = {
  id: 'website-aplikasi',
  slug: 'website-aplikasi',
  title: 'Pembuatan Website & Aplikasi',
  category: 'web_app',
  shortDescription:
    'Landing page, situs profil lembaga, hingga aplikasi web interaktif yang responsif dan cepat diakses di semua perangkat.',
  fullDescription: 'Layanan pembuatan website modern dan responsif.',
  priceMin: 50000,
  priceMax: 300000,
  priceUnit: 'proyek',
  priceLabel: 'Rp50.000–Rp300.000',
  estimatedTurnaround: '3–7 hari kerja',
  deliverables: ['Desain antarmuka responsif'],
  accentColor: '#0F3D3A',
  imageUrl: '/src/assets/images/service_web_app_1795683063620.jpg',
  sortOrder: 1,
  isFeatured: true,
  isPublished: true,
};

export function AdminShareTemplatesPanel({
  products,
  services,
  studioName = 'OSAMA CREATIVE STUDIO',
  actor,
  onRefresh,
  onToast,
}: AdminShareTemplatesPanelProps) {
  const [activeTab, setActiveTab] = useState<ShareTemplateKind>('product');
  const [loading, setLoading] = useState(true);
  const [savingKind, setSavingKind] = useState<ShareTemplateKind | null>(null);
  const [resettingKind, setResettingKind] = useState<ShareTemplateKind | null>(null);

  // Completely isolated template states per content kind
  const [drafts, setDrafts] = useState<Record<ShareTemplateKind, string>>({
    product: DEFAULT_PRODUCT_SHARE_TEMPLATE,
    service: DEFAULT_SERVICE_SHARE_TEMPLATE,
  });
  const [savedTemplates, setSavedTemplates] = useState<Record<ShareTemplateKind, string>>({
    product: DEFAULT_PRODUCT_SHARE_TEMPLATE,
    service: DEFAULT_SERVICE_SHARE_TEMPLATE,
  });
  const [selectedSampleProductId, setSelectedSampleProductId] = useState<string>('');
  const [selectedSampleServiceId, setSelectedSampleServiceId] = useState<string>('');
  const [copiedPreview, setCopiedPreview] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const docs = await fetchAdminShareTemplates();
        if (cancelled) return;
        setDrafts({
          product: docs.product.template,
          service: docs.service.template,
        });
        setSavedTemplates({
          product: docs.product.template,
          service: docs.service.template,
        });
      } catch (err) {
        if (!cancelled) {
          onToast({
            type: 'info',
            title: 'Menggunakan Template Default',
            description: formatUserFriendlyError(
              err,
              'Template awal dimuat dari bawaan sistem dan siap disimpan ke Firestore.'
            ),
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onToast]);

  const publishedProducts = useMemo(
    () => products.filter((p) => p.isPublished !== false),
    [products]
  );
  const publishedServices = useMemo(
    () => services.filter((s) => s.isPublished !== false),
    [services]
  );

  const sampleProduct = useMemo(() => {
    const list = publishedProducts.length > 0 ? publishedProducts : products;
    if (list.length === 0) return FALLBACK_SAMPLE_PRODUCT;
    return list.find((p) => p.id === selectedSampleProductId) || list[0];
  }, [products, publishedProducts, selectedSampleProductId]);

  const sampleService = useMemo(() => {
    const list = publishedServices.length > 0 ? publishedServices : services;
    if (list.length === 0) return FALLBACK_SAMPLE_SERVICE;
    return list.find((s) => s.id === selectedSampleServiceId) || list[0];
  }, [services, publishedServices, selectedSampleServiceId]);

  const activeDraft = drafts[activeTab];
  const activeSaved = savedTemplates[activeTab];
  const isDirty = activeDraft.trim() !== activeSaved.trim();
  const isDefault = activeDraft.trim() === getDefaultShareTemplate(activeTab).trim();
  const validation = useMemo(() => validateShareTemplateInput(activeDraft), [activeDraft]);
  const hasLinkToken = /\{link\}/i.test(activeDraft);

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://studio.osamaaa.com';

  const previewResult = useMemo(() => {
    if (activeTab === 'service') {
      return buildServiceShareNarrative({
        service: sampleService,
        origin,
        allServices: services,
        template: activeDraft,
        brandName: studioName,
      });
    }
    return buildProductShareNarrative({
      product: sampleProduct,
      origin,
      allProducts: products,
      template: activeDraft,
      brandName: studioName,
    });
  }, [
    activeTab,
    activeDraft,
    origin,
    products,
    services,
    sampleProduct,
    sampleService,
    studioName,
  ]);

  function handleDraftChange(nextValue: string) {
    const targetKind = activeTab;
    setDrafts((prev) => ({
      ...prev,
      [targetKind]: nextValue,
    }));
  }

  function insertVariableAtCursor(token: string) {
    const targetKind = activeTab;
    const el = textareaRef.current;
    const current = drafts[targetKind];

    if (!el) {
      handleDraftChange(`${current}${current.endsWith('\n') || current === '' ? '' : ' '}${token}`);
      return;
    }

    const start = typeof el.selectionStart === 'number' ? el.selectionStart : current.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : current.length;
    const updated = `${current.slice(0, start)}${token}${current.slice(end)}`;

    setDrafts((prev) => ({
      ...prev,
      [targetKind]: updated,
    }));

    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const cursorPos = start + token.length;
        textareaRef.current.setSelectionRange(cursorPos, cursorPos);
      }
    });
  }

  async function handleSave() {
    const targetKind = activeTab;
    const templateValue = drafts[targetKind];
    const check = validateShareTemplateInput(templateValue);
    if (!check.valid) {
      onToast({
        type: 'error',
        title: 'Template Tidak Valid',
        description: check.errors.template,
      });
      return;
    }

    setSavingKind(targetKind);
    try {
      const savedDoc = await saveShareTemplateByAdmin(targetKind, templateValue, actor);
      setDrafts((prev) => ({
        ...prev,
        [targetKind]: savedDoc.template,
      }));
      setSavedTemplates((prev) => ({
        ...prev,
        [targetKind]: savedDoc.template,
      }));
      await onRefresh();
      onToast({
        type: 'success',
        title:
          targetKind === 'service'
            ? 'Narasi Bagikan Layanan Disimpan'
            : 'Narasi Bagikan Produk Disimpan',
        description:
          'Perubahan template langsung aktif untuk tombol Bagikan di halaman publik tanpa memengaruhi tab lainnya.',
      });
    } catch (err) {
      onToast({
        type: 'error',
        title: 'Gagal Menyimpan Template',
        description: formatUserFriendlyError(err, 'Gagal menyimpan template ke Firestore.'),
      });
    } finally {
      setSavingKind(null);
    }
  }

  async function handleResetDefault() {
    const targetKind = activeTab;
    setResettingKind(targetKind);
    try {
      const resetDoc = await resetShareTemplateByAdmin(targetKind, actor);
      setDrafts((prev) => ({
        ...prev,
        [targetKind]: resetDoc.template,
      }));
      setSavedTemplates((prev) => ({
        ...prev,
        [targetKind]: resetDoc.template,
      }));
      await onRefresh();
      onToast({
        type: 'success',
        title:
          targetKind === 'service'
            ? 'Template Layanan Dikembalikan ke Default'
            : 'Template Produk Dikembalikan ke Default',
        description: 'Narasi standar studio berhasil dipulihkan.',
      });
    } catch (err) {
      onToast({
        type: 'error',
        title: 'Gagal Mengembalikan Default',
        description: formatUserFriendlyError(err, 'Gagal memulihkan template default.'),
      });
    } finally {
      setResettingKind(null);
    }
  }

  async function handleCopyPreview() {
    const writeClipboard =
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
        ? (txt: string) => navigator.clipboard.writeText(txt)
        : undefined;

    const result = await performClipboardCopy(previewResult.narrative, { writeClipboard });
    if (result.copied) {
      setCopiedPreview(true);
      window.setTimeout(() => setCopiedPreview(false), 1800);
      onToast({
        type: 'success',
        title: 'Pratinjau Narasi Disalin',
        description: 'Hasil pratinjau berhasil disalin ke clipboard.',
      });
    } else {
      onToast({
        type: 'error',
        title: 'Penyalinan Otomatis Tidak Didukung',
        description: 'Silakan blok dan salin teks langsung dari kotak pratinjau.',
      });
    }
  }

  const productList = publishedProducts.length > 0 ? publishedProducts : products;
  const serviceList = publishedServices.length > 0 ? publishedServices : services;

  return (
    <div className="space-y-5">
      {/* Header & Isolated Tabs */}
      <div className="nb-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <h1 className="font-display font-bold text-lg sm:text-xl text-[#171717]">
              Pengaturan Narasi Bagikan
            </h1>
            <p className="text-xs sm:text-sm text-[#525252] leading-relaxed">
              Atur narasi promosi otomatis yang muncul saat pengunjung membagikan produk digital
              maupun layanan. Pengaturan Produk dan Layanan tersimpan terpisah sehingga perubahan
              pada salah satu tab tidak memengaruhi tab lainnya.
            </p>
          </div>
          {isDirty && (
            <span className="px-2.5 py-1 text-[11px] font-semibold bg-[#F3C95B] text-[#171717] border-2 border-[#171717] rounded-[4px]">
              Ada perubahan belum disimpan
            </span>
          )}
        </div>

        {/* Tab Switcher */}
        <div
          role="tablist"
          aria-label="Kategori template narasi bagikan"
          className="flex flex-wrap gap-2 pt-1 border-t border-[#171717]/15"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'product'}
            onClick={() => setActiveTab('product')}
            className={`nb-btn px-4 py-2 text-xs sm:text-sm ${
              activeTab === 'product'
                ? 'nb-btn-primary'
                : 'nb-btn-surface'
            }`}
          >
            <Package className="w-4 h-4 shrink-0" />
            <span>Narasi Bagikan Produk</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'service'}
            onClick={() => setActiveTab('service')}
            className={`nb-btn px-4 py-2 text-xs sm:text-sm ${
              activeTab === 'service'
                ? 'nb-btn-primary'
                : 'nb-btn-surface'
            }`}
          >
            <Briefcase className="w-4 h-4 shrink-0" />
            <span>Narasi Bagikan Layanan</span>
          </button>
        </div>
      </div>

      {/* Main Split Editor + Live Preview */}
      {loading ? (
        <div className="nb-card p-6 text-center text-xs sm:text-sm text-[#525252]">
          Memuat template narasi bagikan dari Cloud Firestore...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Editor & Dynamic Variables */}
          <div className="lg:col-span-7 nb-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-base text-[#171717]">
                  {activeTab === 'service'
                    ? 'Editor Template Narasi Layanan'
                    : 'Editor Template Narasi Produk'}
                </h2>
                <p className="text-xs text-[#525252]">
                  Klik variabel di bawah untuk menyisipkannya ke posisi kursor editor.
                </p>
              </div>
              <span className="font-mono text-[11px] text-[#525252] tabular-nums">
                {activeDraft.length}/3000 karakter
              </span>
            </div>

            {/* Dynamic Variable Chips */}
            <div className="p-3 bg-[#F8F8E1] border-2 border-[#171717] rounded-[4px] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-display font-bold text-[#171717]">
                <Sparkles className="w-3.5 h-3.5 text-[#0F3D3A]" />
                <span>Variabel Dinamis Tersedia</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {SHARE_TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    onClick={() => insertVariableAtCursor(v.token)}
                    className="flex items-start justify-between gap-2 p-2 bg-white hover:bg-[#F3C95B]/40 border border-[#171717]/30 rounded-[4px] text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <code className="font-mono text-xs font-bold text-[#0F3D3A]">
                        {v.token}
                      </code>
                      <p className="text-[11px] text-[#525252] leading-snug mt-0.5">
                        {v.description}
                      </p>
                    </div>
                    <span className="text-[10px] font-semibold text-[#6C151E] shrink-0 pt-0.5">
                      + Sisipkan
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Template Textarea */}
            <div className="space-y-1.5">
              <label
                htmlFor="share-template-editor"
                className="block text-xs font-display font-bold text-[#171717]"
              >
                Isi Template Narasi
              </label>
              <textarea
                id="share-template-editor"
                ref={textareaRef}
                rows={13}
                value={activeDraft}
                onChange={(e) => handleDraftChange(e.target.value)}
                maxLength={3000}
                placeholder="Tulis template narasi promosi dengan variabel seperti {name}, {description}, dan {link}..."
                className="nb-input w-full font-sans text-xs sm:text-sm leading-relaxed min-h-[260px]"
              />
              {!validation.valid && validation.errors.template && (
                <p className="text-xs text-[#6C151E] font-medium flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{validation.errors.template}</span>
                </p>
              )}
              {validation.valid && !hasLinkToken && (
                <p className="text-xs text-[#6C151E] bg-[#F3C95B]/35 border border-[#171717]/25 rounded-[4px] p-2 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Disarankan menyertakan variabel <code className="font-mono font-bold">{'{link}'}</code> agar tautan halaman detail ikut tampil di teks narasi.
                  </span>
                </p>
              )}
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#171717]/15">
              <button
                type="button"
                disabled={savingKind !== null || resettingKind !== null || isDefault}
                onClick={() => void handleResetDefault()}
                className="nb-btn nb-btn-surface nb-btn-sm disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {resettingKind === activeTab
                    ? 'Memulihkan...'
                    : 'Kembalikan ke Template Default'}
                </span>
              </button>

              <button
                type="button"
                disabled={savingKind !== null || resettingKind !== null || !validation.valid}
                onClick={() => void handleSave()}
                className="nb-btn nb-btn-primary nb-btn-md disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingKind === activeTab ? 'Menyimpan...' : 'Simpan Perubahan'}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Live Preview */}
          <div className="lg:col-span-5 nb-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#0F3D3A]" />
                <h2 className="font-display font-bold text-base text-[#171717]">
                  Pratinjau Hasil Narasi
                </h2>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-[#8ACCD5]/45 text-[#171717] border border-[#171717]/30 rounded-[3px]">
                Data Contoh
              </span>
            </div>

            {/* Sample Data Selector */}
            <div className="space-y-1">
              <label
                htmlFor="share-preview-sample-select"
                className="block text-[11px] font-semibold text-[#525252]"
              >
                {activeTab === 'service'
                  ? 'Pilih Contoh Layanan:'
                  : 'Pilih Contoh Produk Digital:'}
              </label>
              {activeTab === 'service' ? (
                <select
                  id="share-preview-sample-select"
                  value={sampleService.id}
                  onChange={(e) => setSelectedSampleServiceId(e.target.value)}
                  className="nb-input w-full text-xs"
                >
                  {(serviceList.length > 0 ? serviceList : [FALLBACK_SAMPLE_SERVICE]).map((srv) => (
                    <option key={srv.id} value={srv.id}>
                      {srv.title} ({srv.priceLabel})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  id="share-preview-sample-select"
                  value={sampleProduct.id}
                  onChange={(e) => setSelectedSampleProductId(e.target.value)}
                  className="nb-input w-full text-xs"
                >
                  {(productList.length > 0 ? productList : [FALLBACK_SAMPLE_PRODUCT]).map((prod) => (
                    <option key={prod.id} value={prod.id}>
                      {prod.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Rendered Preview Box */}
            <div className="p-3.5 bg-[#F8F8E1] border-2 border-[#171717] rounded-[4px] space-y-2">
              <div
                data-testid="admin-share-preview-output"
                className="text-xs sm:text-[13px] text-[#171717] leading-relaxed whitespace-pre-wrap break-words max-h-[360px] overflow-y-auto"
              >
                {previewResult.narrative || 'Isi template untuk melihat hasil pratinjau.'}
              </div>
            </div>

            <div className="text-[11px] text-[#525252] space-y-1">
              <p className="font-semibold text-[#171717]">Tautan Detail Contoh:</p>
              <p className="font-mono text-[11px] break-all bg-white border border-[#171717]/20 rounded-[4px] px-2.5 py-1.5 text-[#0F3D3A]">
                {previewResult.shareUrl}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <a
                href={buildWhatsappShareIntentUrl(previewResult.narrative)}
                target="_blank"
                rel="noopener noreferrer"
                className="nb-btn nb-btn-primary nb-btn-sm w-full"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Uji WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopyPreview()}
                className="nb-btn nb-btn-surface nb-btn-sm w-full"
              >
                {copiedPreview ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#0F3D3A]" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Pratinjau</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
