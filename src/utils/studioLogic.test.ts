import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendMediaCacheVersion,
  buildDrivePublicCdnUrl,
  buildMediaImageCandidates,
  buildMediaProxyUrl,
  buildProductShareNarrative,
  buildProductShareUrl,
  buildProductWhatsappMessage,
  buildServiceShareNarrative,
  buildServiceShareUrl,
  buildWhatsappShareIntentUrl,
  canDeleteMediaAsset,
  classifyMediaHttpFailure,
  computeCatalogStats,
  computeOrderStats,
  DEFAULT_PRODUCT_SHARE_TEMPLATE,
  DEFAULT_SERVICE_SHARE_TEMPLATE,
  DEFAULT_VISUAL_THEME,
  extractDriveFileId,
  extractMediaCacheVersion,
  filterAndSortOrders,
  filterDigitalProducts,
  findMediaUsages,
  findProductByUrlParam,
  findServiceByUrlParam,
  formatRupiah,
  formatServicePriceLabel,
  generateOrderCode,
  getProductGridColsClass,
  isDarkColorHex,
  isPublicPublishedMediaAsset,
  isValidVisualTheme,
  isValidWhatsappNumber,
  isVideoMimeType,
  normalizeBrandDisplayText,
  normalizeMediaCacheVersion,
  normalizeVisualTheme,
  normalizeWhatsappNumber,
  performClipboardCopy,
  promoteGalleryItemToPrimary,
  readCachedVisualTheme,
  renderShareNarrative,
  reorderGalleryItems,
  resolveEffectiveVisualTheme,
  resolveInitialThemeState,
  resolveShareTemplateText,
  sanitizeExternalUrl,
  sanitizeHttpUrl,
  SHARE_TEMPLATE_VARIABLES,
  THEME_CACHE_STORAGE_KEY,
  validateContactInput,
  validateDigitalProductInput,
  validateMediaFileBeforeUpload,
  validateOptionalSocialUrls,
  validateOrderInput,
  validatePortfolioInput,
  validateServiceInput,
  validateShareTemplateInput,
  VISUAL_THEME_OPTIONS,
  writeCachedVisualTheme,
} from './studioLogic';
import { handler as createOrderHandler } from '../../netlify/functions/create-order';
import type { DigitalProductItem, OrderItem } from '../types/studio';

test('formatRupiah and formatServicePriceLabel format Indonesian Rupiah accurately', () => {
  assert.equal(formatRupiah(50000), 'Rp50.000');
  assert.equal(formatRupiah(300000), 'Rp300.000');
  assert.equal(
    formatServicePriceLabel(50000, 300000, 'proyek'),
    'Rp50.000–Rp300.000'
  );
  assert.equal(
    formatServicePriceLabel(25000, 35000, 'per menit'),
    'Rp25.000–Rp35.000 per menit'
  );
  assert.equal(
    formatServicePriceLabel(15000, 15000, 'per slide'),
    'Rp15.000 per slide'
  );
  assert.equal(
    formatServicePriceLabel(10000, 10000, 'per halaman'),
    'Rp10.000 per halaman'
  );
});

test('generateOrderCode produces valid deterministic SCS-YYYYMMDD-XXXXXX format', () => {
  const fixedDate = new Date('2026-11-26T08:00:00.000Z');
  const code = generateOrderCode(fixedDate, 'AB12CD');
  assert.equal(code, 'SCS-20261126-AB12CD');
  assert.match(generateOrderCode(fixedDate), /^SCS-20261126-[A-Z0-9]{6}$/);
});

test('WhatsApp normalization and validation handles 08, +62, and rejects invalid inputs', () => {
  assert.equal(normalizeWhatsappNumber('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeWhatsappNumber('+62 812 3456 7890'), '6281234567890');
  assert.equal(isValidWhatsappNumber('081234567890'), true);
  assert.equal(isValidWhatsappNumber('+6281234567890'), true);
  assert.equal(isValidWhatsappNumber('12345'), false);
  assert.equal(isValidWhatsappNumber('abcde'), false);
});

test('sanitizeExternalUrl blocks javascript: and data: XSS URLs while allowing https and relative paths', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeExternalUrl('https://syamscreativestudio.com/work'), 'https://syamscreativestudio.com/work');
  assert.equal(sanitizeExternalUrl('/src/assets/images/hero.jpg'), '/src/assets/images/hero.jpg');
});

test('buildMediaProxyUrl validates Drive fileId and distinguishes public vs private', () => {
  assert.equal(buildMediaProxyUrl('1A2b3C_4d-5E', 'public'), '/api/media/1A2b3C_4d-5E');
  assert.equal(
    buildMediaProxyUrl('1A2b3C_4d-5E', 'private'),
    '/api/media/1A2b3C_4d-5E?visibility=private'
  );
  assert.equal(buildMediaProxyUrl('../../etc/passwd', 'public'), '');
});

test('validateOrderInput rejects empty/past deadline and accepts complete order', () => {
  const badResult = validateOrderInput(
    {
      customerName: 'A',
      customerEmail: 'bukan-email',
      customerWhatsapp: '081',
      serviceId: '',
      quantityEstimate: 0,
      projectTitle: 'Hi',
      projectBrief: 'Terlalu singkat',
      deadline: '2026-11-01',
    },
    '2026-11-26'
  );
  assert.equal(badResult.valid, false);
  assert.ok(badResult.errors.customerName);
  assert.ok(badResult.errors.customerEmail);
  assert.ok(badResult.errors.customerWhatsapp);
  assert.ok(badResult.errors.serviceId);
  assert.ok(badResult.errors.deadline);

  const okResult = validateOrderInput(
    {
      customerName: 'Nadia Pratama',
      customerEmail: 'nadia@example.com',
      customerWhatsapp: '081234567890',
      serviceId: 'website-aplikasi',
      quantityEstimate: 1,
      projectTitle: 'Company Profile Sekolah',
      projectBrief: 'Membutuhkan website profil sekolah dengan katalog program dan formulir PPDB.',
      deadline: '2026-12-10',
    },
    '2026-11-26'
  );
  assert.equal(okResult.valid, true);
  assert.deepEqual(okResult.errors, {});
});

test('validateContactInput validates email and message length', () => {
  const invalid = validateContactInput({
    name: 'B',
    email: 'invalid',
    subject: 'Hi',
    message: 'Pendek',
  });
  assert.equal(invalid.valid, false);

  const valid = validateContactInput({
    name: 'Budi Santoso',
    email: 'budi@instansi.id',
    whatsapp: '081299887766',
    subject: 'Konsultasi Website',
    message: 'Halo tim SYAMS, kami ingin konsultasi pembuatan portal kegiatan sekolah.',
  });
  assert.equal(valid.valid, true);
});

test('computeOrderStats and filterAndSortOrders calculate accurate counts, revenue, and filtering', () => {
  const sampleOrders: OrderItem[] = [
    {
      id: '1',
      orderCode: 'SCS-20261126-AAA111',
      customerUid: 'u1',
      customerName: 'Raka',
      customerEmail: 'raka@mail.com',
      customerWhatsapp: '6281234567890',
      serviceId: 'website-aplikasi',
      serviceTitle: 'Pembuatan Website & Aplikasi',
      estimatedPriceLabel: 'Rp50.000–Rp300.000',
      quantityEstimate: 1,
      projectTitle: 'Landing Page UMKM',
      projectBrief: 'Landing page modern untuk produk kopi lokal.',
      deadline: '2026-12-05',
      status: 'selesai',
      finalPrice: 250000,
      adminNote: 'Selesai tepat waktu',
      createdAt: 1700000000000,
    },
    {
      id: '2',
      orderCode: 'SCS-20261126-BBB222',
      customerUid: 'u2',
      customerName: 'Siti',
      customerEmail: 'siti@mail.com',
      customerWhatsapp: '6281234567891',
      serviceId: 'poster-desain',
      serviceTitle: 'Pembuatan Poster & Desain Grafis',
      estimatedPriceLabel: 'Rp15.000–Rp30.000 per desain',
      quantityEstimate: 3,
      projectTitle: 'Poster Kajian Akbar',
      projectBrief: 'Tiga poster ukuran feed Instagram dan cetak A3.',
      deadline: '2026-11-30',
      status: 'menunggu_konfirmasi',
      finalPrice: null,
      adminNote: '',
      createdAt: 1700005000000,
    },
    {
      id: '3',
      orderCode: 'SCS-20261126-CCC333',
      customerUid: 'u3',
      customerName: 'Doni',
      customerEmail: 'doni@mail.com',
      customerWhatsapp: '6281234567892',
      serviceId: 'video-editing',
      serviceTitle: 'Editing Video & Konten Digital',
      estimatedPriceLabel: 'Rp25.000–Rp35.000 per menit',
      quantityEstimate: 5,
      projectTitle: 'Video Profil',
      projectBrief: 'Video profil berdurasi 5 menit untuk acara wisuda.',
      deadline: '2026-12-01',
      status: 'dibatalkan',
      finalPrice: 150000,
      adminNote: 'Dibatalkan klien',
      createdAt: 1700002000000,
    },
  ];

  const stats = computeOrderStats(sampleOrders);
  assert.equal(stats.total, 3);
  assert.equal(stats.selesai, 1);
  assert.equal(stats.menungguKonfirmasi, 1);
  assert.equal(stats.dibatalkan, 1);
  assert.equal(stats.totalConfirmedRevenue, 250000);

  const filtered = filterAndSortOrders(sampleOrders, {
    search: 'poster',
    status: 'menunggu_konfirmasi',
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].orderCode, 'SCS-20261126-BBB222');

  const sortedByDeadline = filterAndSortOrders(sampleOrders, { sortBy: 'deadline' });
  assert.equal(sortedByDeadline[0].id, '2');
});

test('getProductGridColsClass keeps fixed 5-col desktop, 3-col tablet, 2-col phone regardless of item count', () => {
  for (const count of [1, 2, 3, 4, 5, 10]) {
    const cls = getProductGridColsClass(count);
    assert.match(cls, /min-\[340px\]:grid-cols-2/);
    assert.match(cls, /md:grid-cols-3/);
    assert.match(cls, /lg:grid-cols-5/);
  }
});

test('filterDigitalProducts filters by published status, category, and query and formats WhatsApp text', () => {
  const sampleProducts: DigitalProductItem[] = [
    {
      id: 'p1',
      slug: 'deck-kuliah-modern',
      title: 'Deck Presentasi Kuliah Modern',
      category: 'template_ppt',
      price: 25000,
      showPrice: true,
      format: 'PPTX',
      fileSize: '14 MB',
      compatibility: 'PowerPoint & Google Slides',
      summary: '40 slide edukatif siap edit',
      description: 'Deskripsi lengkap deck presentasi.',
      includes: ['40 slide'],
      imageUrl: '/src/assets/images/product_ppt_deck_1795694063042.jpg',
      isFeatured: true,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: 'p2',
      slug: 'draf-tersembunyi',
      title: 'Produk Draf',
      category: 'template_ppt',
      price: 15000,
      showPrice: false,
      format: 'PPTX',
      fileSize: '5 MB',
      compatibility: 'PowerPoint',
      summary: 'Tidak dipublikasikan',
      description: 'Draf.',
      includes: [],
      imageUrl: '/src/assets/images/product_ppt_deck_1795694063042.jpg',
      isFeatured: false,
      isPublished: false,
      sortOrder: 2,
    },
  ];

  const publishedOnly = filterDigitalProducts(sampleProducts, { category: 'all' });
  assert.equal(publishedOnly.length, 1);
  assert.equal(publishedOnly[0].id, 'p1');

  const searched = filterDigitalProducts(sampleProducts, { category: 'template_ppt', search: 'kuliah' });
  assert.equal(searched.length, 1);

  const msg = buildProductWhatsappMessage(sampleProducts[0]);
  assert.match(msg, /Deck Presentasi Kuliah Modern/);
  assert.match(msg, /Rp25\.000/);

  const hiddenPriceMsg = buildProductWhatsappMessage(sampleProducts[1]);
  assert.doesNotMatch(hiddenPriceMsg, /Rp15\.000/);
});

test('computeCatalogStats counts published, draft, and featured products and services accurately', () => {
  const stats = computeCatalogStats(
    [
      { isPublished: true, isFeatured: true },
      { isPublished: true, isFeatured: false },
      { isPublished: false, isFeatured: false },
    ],
    [
      { isPublished: true, isFeatured: true },
      { isPublished: false, isFeatured: true },
    ]
  );

  assert.deepEqual(stats, {
    totalProducts: 3,
    publishedProducts: 2,
    draftProducts: 1,
    featuredProducts: 1,
    totalServices: 2,
    publishedServices: 1,
    draftServices: 1,
    featuredServices: 2,
  });
});

test('validateDigitalProductInput rejects unsafe URLs and short fields while accepting valid payload', () => {
  const invalid = validateDigitalProductInput({
    title: 'A',
    slug: 'x',
    category: 'template_ppt',
    price: -100,
    format: '',
    summary: 'Hi',
    description: 'Pendek',
    includes: [],
    imageUrl: 'javascript:alert(1)',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.title);
  assert.ok(invalid.errors.price);
  assert.ok(invalid.errors.imageUrl);
  assert.ok(invalid.errors.includes);

  const valid = validateDigitalProductInput({
    title: 'Template Pitch Deck Bisnis',
    slug: 'template-pitch-deck-bisnis',
    category: 'template_ppt',
    price: 35000,
    format: 'PPTX & Google Slides',
    summary: '50 slide siap pakai untuk presentasi investor.',
    description: 'Paket lengkap template presentasi investor dengan grafik dan tabel siap edit.',
    includes: ['50 slide 16:9', 'Panduan warna'],
    imageUrl: 'https://example.com/deck.jpg',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('validateServiceInput validates price range, descriptions, and deliverables', () => {
  const invalid = validateServiceInput({
    title: 'A',
    slug: '',
    category: 'web_app',
    shortDescription: 'Singkat',
    fullDescription: 'Terlalu singkat',
    priceMin: 100000,
    priceMax: 50000,
    priceUnit: '',
    estimatedTurnaround: '',
    deliverables: [],
    imageUrl: 'data:text/html,xss',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.priceMax);
  assert.ok(invalid.errors.imageUrl);
  assert.ok(invalid.errors.deliverables);

  const valid = validateServiceInput({
    title: 'Pembuatan Website Profil Sekolah',
    slug: 'website-profil-sekolah',
    category: 'web_app',
    shortDescription: 'Website cepat, responsif, dan mudah dikelola untuk instansi pendidikan.',
    fullDescription: 'Layanan pembuatan website profil sekolah lengkap dengan katalog program, berita, dan formulir pendaftaran.',
    priceMin: 150000,
    priceMax: 300000,
    priceUnit: 'proyek',
    estimatedTurnaround: '3–5 hari kerja',
    deliverables: ['Source code rapi', 'Panduan pengelolaan'],
    imageUrl: '/src/assets/images/service_web_app_1795655644279.jpg',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('validateMediaFileBeforeUpload accepts valid images/videos and blocks oversized or unsupported files', () => {
  assert.equal(
    validateMediaFileBeforeUpload({ name: 'banner.webp', type: 'image/webp', size: 2_000_000 }).valid,
    true
  );
  assert.equal(
    validateMediaFileBeforeUpload({ name: 'demo.mp4', type: 'video/mp4', size: 25_000_000 }).valid,
    true
  );
  assert.equal(
    validateMediaFileBeforeUpload({ name: 'huge.png', type: 'image/png', size: 12 * 1024 * 1024 }).valid,
    false
  );
  assert.equal(
    validateMediaFileBeforeUpload({ name: 'huge.mp4', type: 'video/mp4', size: 60 * 1024 * 1024 }).valid,
    false
  );
  assert.equal(
    validateMediaFileBeforeUpload({ name: 'malware.exe', type: 'application/x-msdownload', size: 5000 }).valid,
    false
  );
  assert.equal(isVideoMimeType('video/mp4'), true);
  assert.equal(isVideoMimeType('image/png'), false);
});

test('findMediaUsages detects active references across products, services, portfolio, banner, and orders', () => {
  const fileId = '1AbCdEfGhIjKlMnOpQr';
  const usages = findMediaUsages(fileId, {
    products: [
      {
        id: 'prod-1',
        title: 'Template Deck',
        driveFileId: fileId,
        imageUrl: `/api/media/${fileId}`,
        gallery: [{ fileId, fileName: 'slide.png', mimeType: 'image/png' }],
      },
    ],
    services: [
      {
        id: 'svc-1',
        title: 'Jasa Website',
        imageUrl: '/fallback.jpg',
        gallery: [{ fileId, fileName: 'demo.mp4', mimeType: 'video/mp4' }],
      },
    ],
    portfolio: [],
    siteSettings: {
      heroDriveFileId: fileId,
      heroImageUrl: `/api/media/${fileId}`,
    },
    orders: [
      {
        id: 'ord-1',
        orderCode: 'SCS-20261126-AA11BB',
        projectTitle: 'Profil Sekolah',
        attachmentDriveFileId: fileId,
      },
    ],
  });

  assert.equal(usages.length, 5);
  assert.ok(usages.some((u) => u.entityType === 'product' && u.role === 'primary'));
  assert.ok(usages.some((u) => u.entityType === 'product' && u.role === 'gallery'));
  assert.ok(usages.some((u) => u.entityType === 'service' && u.role === 'gallery'));
  assert.ok(usages.some((u) => u.entityType === 'site_settings' && u.role === 'banner'));
  assert.ok(usages.some((u) => u.entityType === 'order' && u.role === 'attachment'));
});

test('reorderGalleryItems and promoteGalleryItemToPrimary preserve data integrity and skip video promotion', () => {
  const gallery = [
    { fileId: 'file_a', fileName: 'a.jpg', mimeType: 'image/jpeg' },
    { fileId: 'file_b', fileName: 'b.mp4', mimeType: 'video/mp4' },
    { fileId: 'file_c', fileName: 'c.webp', mimeType: 'image/webp' },
  ];

  const reordered = reorderGalleryItems(gallery, 0, 2);
  assert.deepEqual(
    reordered.map((g) => g.fileId),
    ['file_b', 'file_c', 'file_a']
  );

  // Attempting to promote a video keeps primary unchanged
  const skipped = promoteGalleryItemToPrimary(
    { imageUrl: '/api/media/orig_1', driveFileId: 'orig_1' },
    gallery,
    1
  );
  assert.equal(skipped.driveFileId, 'orig_1');

  // Promoting an image swaps it to primary and retains previous primary in gallery
  const promoted = promoteGalleryItemToPrimary(
    { imageUrl: '/api/media/orig_1', driveFileId: 'orig_1' },
    gallery,
    2
  );
  assert.equal(promoted.driveFileId, 'file_c');
  assert.equal(promoted.imageUrl, '/api/media/file_c');
  assert.ok(promoted.gallery.some((g) => g.fileId === 'orig_1'));
  assert.ok(!promoted.gallery.some((g) => g.fileId === 'file_c'));
});

test('visual theme helpers validate enum, default to neo_brutalist, and prioritize preview mode', () => {
  assert.equal(DEFAULT_VISUAL_THEME, 'neo_brutalist');
  assert.deepEqual(
    VISUAL_THEME_OPTIONS.map((o) => o.id),
    ['neo_brutalist', 'clean_bento']
  );

  assert.equal(isValidVisualTheme('neo_brutalist'), true);
  assert.equal(isValidVisualTheme('clean_bento'), true);
  assert.equal(isValidVisualTheme('dark_mode'), false);
  assert.equal(isValidVisualTheme(''), false);
  assert.equal(isValidVisualTheme(undefined), false);

  assert.equal(normalizeVisualTheme(undefined), 'neo_brutalist');
  assert.equal(normalizeVisualTheme(null), 'neo_brutalist');
  assert.equal(normalizeVisualTheme('unknown_theme'), 'neo_brutalist');
  assert.equal(normalizeVisualTheme('clean_bento'), 'clean_bento');

  assert.equal(resolveEffectiveVisualTheme(undefined, null), 'neo_brutalist');
  assert.equal(resolveEffectiveVisualTheme('clean_bento', null), 'clean_bento');
  assert.equal(resolveEffectiveVisualTheme('neo_brutalist', 'clean_bento'), 'clean_bento');
  assert.equal(resolveEffectiveVisualTheme('clean_bento', 'neo_brutalist'), 'neo_brutalist');
});

test('theme cache and initial resolution prevent theme flash on both cached and uncached visits', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  // Uncached cold visit: hold rendering (themeReady = false) until Firestore resolves
  assert.equal(readCachedVisualTheme(mockStorage), null);
  const coldLoading = resolveInitialThemeState({
    cachedTheme: null,
    firestoreTheme: undefined,
    loadingSettings: true,
    previewTheme: null,
  });
  assert.equal(coldLoading.themeReady, false);

  // Cold visit once Firestore resolves to clean_bento: render directly in clean_bento
  const coldResolved = resolveInitialThemeState({
    cachedTheme: null,
    firestoreTheme: 'clean_bento',
    loadingSettings: false,
    previewTheme: null,
  });
  assert.equal(coldResolved.themeReady, true);
  assert.equal(coldResolved.activeTheme, 'clean_bento');
  assert.equal(coldResolved.persistedTheme, 'clean_bento');

  // Persist to cache and verify instant hydration on subsequent load before Firestore returns
  writeCachedVisualTheme('clean_bento', mockStorage);
  assert.equal(store.get(THEME_CACHE_STORAGE_KEY), 'clean_bento');
  assert.equal(readCachedVisualTheme(mockStorage), 'clean_bento');

  const warmLoading = resolveInitialThemeState({
    cachedTheme: readCachedVisualTheme(mockStorage),
    firestoreTheme: undefined,
    loadingSettings: true,
    previewTheme: null,
  });
  assert.equal(warmLoading.themeReady, true);
  assert.equal(warmLoading.activeTheme, 'clean_bento');

  // Firestore remains authoritative if Admin later switches theme back to neo_brutalist
  const firestoreOverride = resolveInitialThemeState({
    cachedTheme: 'clean_bento',
    firestoreTheme: 'neo_brutalist',
    loadingSettings: false,
    previewTheme: null,
  });
  assert.equal(firestoreOverride.themeReady, true);
  assert.equal(firestoreOverride.persistedTheme, 'neo_brutalist');
  assert.equal(firestoreOverride.activeTheme, 'neo_brutalist');
});

test('validateOrderInput and Netlify create-order handler allow optional empty buyer WhatsApp', async () => {
  const baseOrder = {
    customerName: 'Nadia Pratama',
    customerEmail: 'nadia@example.com',
    serviceId: 'website-aplikasi',
    quantityEstimate: 1,
    projectTitle: 'Company Profile Sekolah',
    projectBrief: 'Membutuhkan website profil sekolah dengan katalog program dan formulir PPDB.',
    deadline: '2026-12-10',
  };

  // Empty WhatsApp is accepted
  const emptyWa = validateOrderInput({ ...baseOrder, customerWhatsapp: '' }, '2026-11-26');
  assert.equal(emptyWa.valid, true);
  assert.deepEqual(emptyWa.errors, {});

  // Whitespace-only WhatsApp is accepted
  const spacesWa = validateOrderInput({ ...baseOrder, customerWhatsapp: '   ' }, '2026-11-26');
  assert.equal(spacesWa.valid, true);

  // Invalid non-empty WhatsApp is still rejected
  const invalidWa = validateOrderInput({ ...baseOrder, customerWhatsapp: '0812' }, '2026-11-26');
  assert.equal(invalidWa.valid, false);
  assert.ok(invalidWa.errors.customerWhatsapp);

  // Netlify create-order handler accepts empty WhatsApp, accepts valid WhatsApp, rejects malformed WhatsApp
  const authHeader = 'Bearer ' + 'a'.repeat(32);
  const resEmpty = await createOrderHandler({
    httpMethod: 'POST',
    headers: { authorization: authHeader },
    body: JSON.stringify({ ...baseOrder, customerWhatsapp: '' }),
  });
  assert.equal(resEmpty.statusCode, 200);
  assert.match(JSON.parse(resEmpty.body).orderCode, /^SCS-\d{8}-[A-Z0-9]{6}$/);

  const resValid = await createOrderHandler({
    httpMethod: 'POST',
    headers: { authorization: authHeader },
    body: JSON.stringify({ ...baseOrder, customerWhatsapp: '081234567890' }),
  });
  assert.equal(resValid.statusCode, 200);

  const resInvalid = await createOrderHandler({
    httpMethod: 'POST',
    headers: { authorization: authHeader },
    body: JSON.stringify({ ...baseOrder, customerWhatsapp: '123' }),
  });
  assert.equal(resInvalid.statusCode, 400);
});

test('validateOptionalSocialUrls and sanitizeHttpUrl allow empty/partial social URLs and reject invalid non-empty URLs', () => {
  // All empty is valid
  const allEmpty = validateOptionalSocialUrls({
    instagramUrl: '',
    tiktokUrl: '',
    youtubeUrl: '',
    linkedinUrl: '',
  });
  assert.equal(allEmpty.valid, true);
  assert.deepEqual(allEmpty.errors, {});

  // Partially filled is valid
  const partial = validateOptionalSocialUrls({
    instagramUrl: 'https://instagram.com/syamscreativestudio',
    tiktokUrl: '',
    youtubeUrl: '   ',
    linkedinUrl: 'https://linkedin.com/company/syams-creative-studio',
  });
  assert.equal(partial.valid, true);

  // Invalid non-empty URL is rejected
  const invalid = validateOptionalSocialUrls({
    instagramUrl: 'instagram.com/tanpa-protokol',
    tiktokUrl: 'javascript:alert(1)',
    youtubeUrl: 'https://youtube.com/@syamscreativestudio',
    linkedinUrl: '',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.instagramUrl);
  assert.ok(invalid.errors.tiktokUrl);
  assert.equal(invalid.errors.youtubeUrl, undefined);
  assert.equal(invalid.errors.linkedinUrl, undefined);

  // sanitizeHttpUrl blocks relative paths and XSS while allowing valid http/https domains
  assert.equal(sanitizeHttpUrl('/relative/path'), '');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpUrl('https://instagram.com/syams'), 'https://instagram.com/syams');
});

test('extractDriveFileId and buildDrivePublicCdnUrl normalize Drive URLs, proxy URLs, and raw IDs cleanly', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
  assert.equal(extractDriveFileId(sampleId), sampleId);
  assert.equal(extractDriveFileId(`/api/media/${sampleId}?visibility=public`), sampleId);
  assert.equal(
    extractDriveFileId(`https://drive.google.com/file/d/${sampleId}/view?usp=sharing`),
    sampleId
  );
  assert.equal(extractDriveFileId(`https://drive.google.com/open?id=${sampleId}`), sampleId);
  assert.equal(
    extractDriveFileId(`https://lh3.googleusercontent.com/d/${sampleId}=w1600`),
    sampleId
  );
  assert.equal(extractDriveFileId('https://example.com/photo.jpg'), '');

  assert.equal(
    buildDrivePublicCdnUrl(sampleId, 'thumbnail'),
    `https://drive.google.com/thumbnail?id=${sampleId}&sz=w1600`
  );
  assert.equal(
    buildDrivePublicCdnUrl(sampleId, 'lh3'),
    `https://lh3.googleusercontent.com/d/${sampleId}=w1600`
  );
  assert.equal(buildDrivePublicCdnUrl('../bad', 'thumbnail'), '');
});

test('buildMediaImageCandidates builds proxy -> CDN -> fallback chain for public images and strictly guards private files', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz';

  // Public Drive image with unrelated fallback src
  const pubWithFallback = buildMediaImageCandidates({
    driveFileId: sampleId,
    src: '/src/assets/images/hero.jpg',
    visibility: 'public',
    allowSrcFallback: true,
  });
  assert.deepEqual(
    pubWithFallback.map((c) => c.source),
    ['proxy', 'drive_thumbnail', 'drive_lh3', 'src_fallback']
  );
  assert.equal(pubWithFallback[0].url, `/api/media/${sampleId}`);

  // Media Manager / Picker mode: allowSrcFallback=false must NOT mask broken Drive images behind fallback assets
  const managerOnly = buildMediaImageCandidates({
    driveFileId: sampleId,
    src: '/src/assets/images/hero.jpg',
    visibility: 'public',
    allowSrcFallback: false,
  });
  assert.deepEqual(
    managerOnly.map((c) => c.source),
    ['proxy', 'drive_thumbnail', 'drive_lh3']
  );

  // Private files MUST ONLY use authenticated proxy URL and never public Drive CDN
  const priv = buildMediaImageCandidates({
    driveFileId: sampleId,
    src: '/src/assets/images/hero.jpg',
    visibility: 'private',
    allowSrcFallback: false,
  });
  assert.deepEqual(priv, [{ url: `/api/media/${sampleId}?visibility=private`, source: 'proxy' }]);

  // Pasted Google Drive viewer link extracts ID and excludes non-image viewer HTML URL
  const pastedViewer = buildMediaImageCandidates({
    src: `https://drive.google.com/file/d/${sampleId}/view?usp=sharing`,
    visibility: 'public',
  });
  assert.deepEqual(
    pastedViewer.map((c) => c.source),
    ['proxy', 'drive_thumbnail', 'drive_lh3']
  );
});

test('classifyMediaHttpFailure identifies Drive API, permissions, Netlify SPA fallback, and URL errors', () => {
  assert.equal(classifyMediaHttpFailure({ status: 401 }).source, 'file_permissions');
  assert.equal(classifyMediaHttpFailure({ status: 403 }).source, 'file_permissions');
  assert.equal(classifyMediaHttpFailure({ status: 404 }).source, 'google_drive_api');
  assert.equal(classifyMediaHttpFailure({ status: 503 }).source, 'google_drive_api');
  assert.equal(
    classifyMediaHttpFailure({ status: 200, contentType: 'text/html; charset=utf-8' }).source,
    'netlify_function'
  );
  assert.equal(classifyMediaHttpFailure({ status: 400 }).source, 'image_url');
});

test('per-asset cache version helpers update only targeted URLs without affecting unrelated assets', () => {
  const fileId = '1AbCdEfGhIjKlMnOpQr';
  assert.equal(normalizeMediaCacheVersion(1732670000123), '1732670000123');
  assert.equal(normalizeMediaCacheVersion({ toMillis: () => 1732670000999 }), '1732670000999');

  const versioned = appendMediaCacheVersion(`/api/media/${fileId}`, 1732670000123);
  assert.equal(versioned, `/api/media/${fileId}?v=1732670000123`);
  assert.equal(extractMediaCacheVersion(versioned), '1732670000123');

  // Re-versioning replaces ?v= cleanly without duplicating query keys
  const reVersioned = appendMediaCacheVersion(versioned, 1732670009999);
  assert.equal(reVersioned, `/api/media/${fileId}?v=1732670009999`);

  assert.equal(
    buildMediaProxyUrl(fileId, 'public', 1732670000123),
    `/api/media/${fileId}?v=1732670000123`
  );
  assert.equal(
    buildMediaProxyUrl(fileId, 'private', 1732670000123),
    `/api/media/${fileId}?visibility=private&v=1732670000123`
  );

  // Local static assets remain untouched
  assert.equal(
    appendMediaCacheVersion('/src/assets/images/hero.jpg', 1732670000123),
    '/src/assets/images/hero.jpg'
  );

  // buildMediaImageCandidates propagates cacheVersion to proxy candidate only
  const candidates = buildMediaImageCandidates({
    driveFileId: fileId,
    src: `/api/media/${fileId}`,
    visibility: 'public',
    cacheVersion: 1732670000555,
  });
  assert.equal(candidates[0].url, `/api/media/${fileId}?v=1732670000555`);
});

test('validatePortfolioInput rejects removed empty thumbnail and unsafe project URLs while accepting valid items', () => {
  const missingThumb = validatePortfolioInput({
    title: 'Portal Berita Sekolah',
    clientName: 'SMA Negeri 1',
    category: 'web_app',
    year: '2026',
    summary: 'Portal berita dan agenda sekolah dengan pencarian cepat.',
    outcome: 'Waktu publikasi artikel turun 60%.',
    metrics: '12.000+ pembaca/bulan',
    imageUrl: '',
    projectUrl: 'javascript:alert(1)',
  });
  assert.equal(missingThumb.valid, false);
  assert.ok(missingThumb.errors.imageUrl);
  assert.ok(missingThumb.errors.projectUrl);

  const valid = validatePortfolioInput({
    title: 'Portal Berita Sekolah',
    clientName: 'SMA Negeri 1',
    category: 'web_app',
    year: '2026',
    summary: 'Portal berita dan agenda sekolah dengan pencarian cepat.',
    outcome: 'Waktu publikasi artikel turun 60%.',
    metrics: '12.000+ pembaca/bulan',
    imageUrl: '/api/media/1AbCdEfGhIjKlMnOpQr?v=1732670000555',
    projectUrl: 'https://sman1.example.id',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('isPublicPublishedMediaAsset and canDeleteMediaAsset enforce draft visibility and safe deletion rules', () => {
  assert.equal(isPublicPublishedMediaAsset({ visibility: 'public', isPublished: true }), true);
  assert.equal(isPublicPublishedMediaAsset({ visibility: 'public', isPublished: undefined }), true);
  assert.equal(isPublicPublishedMediaAsset({ visibility: 'public', isPublished: false }), false);
  assert.equal(isPublicPublishedMediaAsset({ visibility: 'private', isPublished: true }), false);

  const allowed = canDeleteMediaAsset([]);
  assert.equal(allowed.allowed, true);

  const blocked = canDeleteMediaAsset([
    {
      entityType: 'product',
      entityId: 'prod-1',
      entityTitle: 'Template PPT Bisnis',
      role: 'primary',
    },
  ]);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reason && blocked.reason.includes('1 konten aktif'));
});

test('normalizeBrandDisplayText updates legacy brand names to OSAMA CREATIVE STUDIO while preserving URLs and emails', () => {
  assert.equal(normalizeBrandDisplayText('SYAMS CREATIVE STUDIO'), 'OSAMA CREATIVE STUDIO');
  assert.equal(
    normalizeBrandDisplayText('Lima Layanan Digital SYAMS Creative Studio'),
    'Lima Layanan Digital OSAMA Creative Studio'
  );
  assert.equal(
    normalizeBrandDisplayText('© 2026 SYAMS CREATIVE STUDIO. Hubungi halo@syamscreativestudio.id'),
    '© 2026 OSAMA CREATIVE STUDIO. Hubungi halo@syamscreativestudio.id'
  );
  assert.equal(
    normalizeBrandDisplayText('https://instagram.com/syamscreativestudio'),
    'https://instagram.com/syamscreativestudio'
  );
  assert.equal(normalizeBrandDisplayText('Tim SYAMS CREATIVE STUDIO'), 'Tim OSAMA CREATIVE STUDIO');
  assert.equal(normalizeBrandDisplayText('Tentang SYAMS Studio'), 'Tentang OSAMA Studio');
});

test('isDarkColorHex accurately classifies dark vs light hex surfaces and respects fallback', () => {
  assert.equal(isDarkColorHex('#0F3D3A'), true);
  assert.equal(isDarkColorHex('#171717'), true);
  assert.equal(isDarkColorHex('#6C151E'), true);
  assert.equal(isDarkColorHex('#F8F8E1'), false);
  assert.equal(isDarkColorHex('#FFFFFF'), false);
  assert.equal(isDarkColorHex('#fff'), false);
  assert.equal(isDarkColorHex('#000'), true);
  assert.equal(isDarkColorHex('', true), true);
  assert.equal(isDarkColorHex('', false), false);
});

test('product share path and URL helpers produce unique stable URLs without using array index', () => {
  const items = [
    { id: 'prod-ppt-edukasi-pro', slug: 'template-ppt-pembelajaran-interaktif', isPublished: true },
    { id: 'prod-poster-kajian-bundle', slug: 'paket-poster-kajian-dan-acara-kampus', isPublished: true },
  ];

  const url1 = buildProductShareUrl(items[0], 'https://studio.osamaaa.com/', items);
  const url2 = buildProductShareUrl(items[1], 'https://studio.osamaaa.com', items);

  assert.equal(url1, 'https://studio.osamaaa.com/produk/template-ppt-pembelajaran-interaktif');
  assert.equal(url2, 'https://studio.osamaaa.com/produk/paket-poster-kajian-dan-acara-kampus');
  assert.notEqual(url1, url2);

  // If two published items ever share the same slug, fallback to unique product.id guarantees uniqueness
  const colliding = [
    { id: 'prod-a', slug: 'produk-kembar', isPublished: true },
    { id: 'prod-b', slug: 'produk-kembar', isPublished: true },
  ];
  assert.equal(
    buildProductShareUrl(colliding[0], 'https://studio.osamaaa.com', colliding),
    'https://studio.osamaaa.com/produk/prod-a'
  );
  assert.equal(
    buildProductShareUrl(colliding[1], 'https://studio.osamaaa.com', colliding),
    'https://studio.osamaaa.com/produk/prod-b'
  );
});

test('findProductByUrlParam resolves published products by slug or id and rejects unavailable products', () => {
  const items = [
    { id: 'prod-1', slug: 'template-ppt-interaktif', isPublished: true, title: 'PPT Interaktif' },
    { id: 'prod-2', slug: 'paket-poster-kajian', isPublished: true, title: 'Poster Kajian' },
    { id: 'prod-3', slug: 'produk-draft', isPublished: false, title: 'Draft Product' },
  ];

  assert.equal(findProductByUrlParam(items, 'template-ppt-interaktif')?.id, 'prod-1');
  assert.equal(findProductByUrlParam(items, 'prod-2')?.id, 'prod-2');
  assert.equal(findProductByUrlParam(items, 'TEMPLATE-PPT-INTERAKTIF')?.id, 'prod-1');
  assert.equal(findProductByUrlParam(items, 'produk-draft'), undefined);
  assert.equal(findProductByUrlParam(items, 'produk-tidak-ada'), undefined);
  assert.equal(findProductByUrlParam(items, '0'), undefined);
});

test('performClipboardCopy uses Clipboard API first, then execCommand fallback, then manual mode', async () => {
  const primary = await performClipboardCopy('https://studio.osamaaa.com/produk/a', {
    writeClipboard: async () => {},
    execCopyFallback: () => false,
  });
  assert.deepEqual(primary, { copied: true, method: 'clipboard_api' });

  const secondary = await performClipboardCopy('https://studio.osamaaa.com/produk/a', {
    writeClipboard: async () => {
      throw new Error('NotAllowedError');
    },
    execCopyFallback: () => true,
  });
  assert.deepEqual(secondary, { copied: true, method: 'exec_command' });

  const manual = await performClipboardCopy('https://studio.osamaaa.com/produk/a', {
    writeClipboard: async () => {
      throw new Error('Blocked');
    },
    execCopyFallback: () => false,
  });
  assert.deepEqual(manual, { copied: false, method: 'manual' });
});

test('service share path and URL helpers produce unique stable URLs without using array index', () => {
  const items = [
    { id: 'website-aplikasi', slug: 'website-aplikasi', isPublished: true },
    { id: 'editing-video-konten', slug: 'editing-video-konten', isPublished: true },
  ];

  const url1 = buildServiceShareUrl(items[0], 'https://studio.osamaaa.com/', items);
  const url2 = buildServiceShareUrl(items[1], 'https://studio.osamaaa.com', items);

  assert.equal(url1, 'https://studio.osamaaa.com/layanan/website-aplikasi');
  assert.equal(url2, 'https://studio.osamaaa.com/layanan/editing-video-konten');
  assert.notEqual(url1, url2);

  // If two published services share the same slug, fallback to unique service.id preserves uniqueness
  const colliding = [
    { id: 'srv-a', slug: 'layanan-kembar', isPublished: true },
    { id: 'srv-b', slug: 'layanan-kembar', isPublished: true },
  ];
  assert.equal(
    buildServiceShareUrl(colliding[0], 'https://studio.osamaaa.com', colliding),
    'https://studio.osamaaa.com/layanan/srv-a'
  );
  assert.equal(
    buildServiceShareUrl(colliding[1], 'https://studio.osamaaa.com', colliding),
    'https://studio.osamaaa.com/layanan/srv-b'
  );
});

test('findServiceByUrlParam resolves published services by slug or id and rejects unavailable services', () => {
  const items = [
    { id: 'website-aplikasi', slug: 'website-aplikasi', isPublished: true, title: 'Website & Aplikasi' },
    { id: 'poster-desain-grafis', slug: 'poster-desain-grafis', isPublished: true, title: 'Poster & Desain' },
    { id: 'srv-draft', slug: 'layanan-draft', isPublished: false, title: 'Draft Service' },
  ];

  assert.equal(findServiceByUrlParam(items, 'website-aplikasi')?.id, 'website-aplikasi');
  assert.equal(findServiceByUrlParam(items, 'poster-desain-grafis')?.id, 'poster-desain-grafis');
  assert.equal(findServiceByUrlParam(items, 'WEBSITE-APLIKASI')?.id, 'website-aplikasi');
  assert.equal(findServiceByUrlParam(items, 'layanan-draft'), undefined);
  assert.equal(findServiceByUrlParam(items, 'layanan-tidak-ada'), undefined);
  assert.equal(findServiceByUrlParam(items, '0'), undefined);
});

test('share template defaults, dynamic variable substitution, and missing-value cleanup work accurately', () => {
  assert.deepEqual(
    SHARE_TEMPLATE_VARIABLES.map((v) => v.token),
    ['{name}', '{description}', '{price}', '{category}', '{link}', '{brand}']
  );

  // Default templates include required copy and placeholders
  assert.match(DEFAULT_PRODUCT_SHARE_TEMPLATE, /\*\*\{name\}\*\*/);
  assert.match(DEFAULT_PRODUCT_SHARE_TEMPLATE, /🔎 Lihat detail produk:\n\{link\}/);
  assert.match(DEFAULT_PRODUCT_SHARE_TEMPLATE, /OSAMA CREATIVE STUDIO/);

  assert.match(DEFAULT_SERVICE_SHARE_TEMPLATE, /\*\*Layanan \{name\}\*\*/);
  assert.match(DEFAULT_SERVICE_SHARE_TEMPLATE, /🔎 Lihat detail layanan:\n\{link\}/);
  assert.match(DEFAULT_SERVICE_SHARE_TEMPLATE, /OSAMA CREATIVE STUDIO/);

  // Product narrative with full values
  const prodRes = buildProductShareNarrative({
    product: {
      id: 'prod-1',
      slug: 'deck-presentasi-pro',
      title: 'Deck Presentasi Bisnis',
      summary: '50 slide modern siap pakai untuk presentasi perusahaan.',
      price: 35000,
      showPrice: true,
      category: 'template_ppt',
    },
    origin: 'https://studio.osamaaa.com',
  });
  assert.equal(prodRes.shareUrl, 'https://studio.osamaaa.com/produk/deck-presentasi-pro');
  assert.match(prodRes.narrative, /✨ \*\*Deck Presentasi Bisnis\*\*/);
  assert.match(prodRes.narrative, /50 slide modern siap pakai/);
  assert.match(prodRes.narrative, /https:\/\/studio\.osamaaa\.com\/produk\/deck-presentasi-pro/);
  assert.doesNotMatch(prodRes.narrative, /\{name\}|\{description\}|\{price\}|\{category\}|\{link\}|\{brand\}/);

  // Missing/empty description & hidden price do not leak raw {var} or 3+ blank lines
  const emptyVarsRes = buildProductShareNarrative({
    product: {
      id: 'prod-2',
      slug: 'aset-kosong',
      title: 'Produk Ringkas',
      summary: '',
      price: 0,
      showPrice: false,
      category: 'template_poster',
    },
    origin: 'https://studio.osamaaa.com',
    template: 'Promo {name}\n\n{description}\n\nHarga: {price}\nKategori: {category}\nBrand: {brand}\n{link}',
  });
  assert.doesNotMatch(emptyVarsRes.narrative, /\{[a-z]+\}/i);
  assert.doesNotMatch(emptyVarsRes.narrative, /\n{3,}/);
  assert.match(emptyVarsRes.narrative, /Kategori: Template Poster/);
  assert.match(emptyVarsRes.narrative, /Brand: OSAMA CREATIVE STUDIO/);

  // Case-insensitive token matching & whitespace cleanup
  const customRendered = renderShareNarrative('Halo {NAME} ({PRICE}) - {Brand} -> {LINK}', {
    name: 'Jasa Video',
    price: '',
    brand: 'OSAMA CREATIVE STUDIO',
    link: 'https://studio.osamaaa.com/layanan/video',
  });
  assert.equal(customRendered, 'Halo Jasa Video () - OSAMA CREATIVE STUDIO -> https://studio.osamaaa.com/layanan/video');
});

test('service narrative resolution stays isolated from product template and builds valid WhatsApp intent', () => {
  assert.equal(resolveShareTemplateText('product', ''), DEFAULT_PRODUCT_SHARE_TEMPLATE);
  assert.equal(resolveShareTemplateText('service', '   '), DEFAULT_SERVICE_SHARE_TEMPLATE);
  assert.equal(resolveShareTemplateText('product', 'Custom Produk {name}'), 'Custom Produk {name}');

  const serviceRes = buildServiceShareNarrative({
    service: {
      id: 'website-aplikasi',
      slug: 'website-aplikasi',
      title: 'Pembuatan Website & Aplikasi',
      shortDescription: 'Website cepat, responsif, dan terstruktur untuk bisnis.',
      priceLabel: 'Rp50.000–Rp300.000',
      category: 'web_app',
    },
    origin: 'https://studio.osamaaa.com',
  });

  assert.equal(serviceRes.shareUrl, 'https://studio.osamaaa.com/layanan/website-aplikasi');
  assert.match(serviceRes.narrative, /✨ \*\*Layanan Pembuatan Website & Aplikasi\*\*/);
  assert.match(serviceRes.narrative, /https:\/\/studio\.osamaaa\.com\/layanan\/website-aplikasi/);
  assert.doesNotMatch(serviceRes.narrative, /\{[a-z]+\}/i);

  const waUrl = buildWhatsappShareIntentUrl(serviceRes.narrative);
  assert.ok(waUrl.startsWith('https://wa.me/?text='));
  assert.equal(decodeURIComponent(waUrl.slice('https://wa.me/?text='.length)), serviceRes.narrative);

  assert.equal(validateShareTemplateInput('').valid, false);
  assert.equal(validateShareTemplateInput('abc').valid, false);
  assert.equal(validateShareTemplateInput('a'.repeat(3001)).valid, false);
  assert.equal(validateShareTemplateInput(DEFAULT_PRODUCT_SHARE_TEMPLATE).valid, true);
});

