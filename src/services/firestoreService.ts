import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  INITIAL_FAQS,
  INITIAL_PORTFOLIO,
  INITIAL_SERVICES,
  INITIAL_SITE_SETTINGS,
} from '../data/initialCatalog';
import { INITIAL_DIGITAL_PRODUCTS, PRODUCT_IMAGES } from '../data/digitalProducts';
import {
  appendMediaCacheVersion,
  DEFAULT_PRODUCT_SHARE_TEMPLATE,
  DEFAULT_SERVICE_SHARE_TEMPLATE,
  formatServicePriceLabel,
  getDefaultShareTemplate,
  normalizeVisualTheme,
  normalizeWhatsappNumber,
  sanitizeExternalUrl,
  sanitizeHttpUrl,
  slugify,
  validateShareTemplateInput,
} from '../utils/studioLogic';
import type {
  ActivityLog,
  AdminRecord,
  ContactMessage,
  CustomerProfile,
  DigitalProductItem,
  DriveFolderRecord,
  FaqItem,
  MediaAsset,
  MediaGalleryItem,
  OrderItem,
  OrderStatus,
  PortfolioItem,
  ServiceItem,
  ShareTemplateDoc,
  ShareTemplateKind,
  SiteSettings,
  VisualThemeMode,
} from '../types/studio';
import type { SiteDesignConfig } from '../types/design';
import {
  mergeSiteDesignConfig,
  sanitizeSiteDesignForFirestore,
} from '../utils/designSystem';
import type { MediaUsageReference } from '../utils/studioLogic';

function randomDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function sanitizeGalleryItems(gallery?: MediaGalleryItem[]): MediaGalleryItem[] {
  if (!Array.isArray(gallery)) return [];
  const seen = new Set<string>();
  const clean: MediaGalleryItem[] = [];
  for (const item of gallery) {
    if (!item || typeof item.fileId !== 'string') continue;
    const fileId = item.fileId.trim().slice(0, 200);
    if (fileId.length < 3 || seen.has(fileId)) continue;
    seen.add(fileId);
    const entry: MediaGalleryItem = {
      fileId,
      fileName: (item.fileName || 'Media').trim().slice(0, 200) || 'Media',
      mimeType: (item.mimeType || 'image/jpeg').trim().slice(0, 100) || 'image/jpeg',
    };
    if (item.caption && item.caption.trim()) {
      entry.caption = item.caption.trim().slice(0, 180);
    }
    if (item.imageUrl && sanitizeExternalUrl(item.imageUrl)) {
      entry.imageUrl = sanitizeExternalUrl(item.imageUrl).slice(0, 500);
    }
    clean.push(entry);
    if (clean.length >= 12) break;
  }
  return clean;
}

// -----------------------------------------------------------------------------
// Admin & Customer Checks
// -----------------------------------------------------------------------------

export async function checkIsAdminDocument(uid: string): Promise<boolean> {
  if (!uid) return false;
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists() && snap.data()?.role === 'super_admin';
  } catch {
    return false;
  }
}

export async function ensureAdminRecord(params: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const path = `admins/${params.uid}`;
  try {
    const ref = doc(db, 'admins', params.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: params.uid,
        email: params.email.slice(0, 200),
        displayName: (params.displayName || 'Administrator').slice(0, 120),
        role: 'super_admin',
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAdmins(): Promise<AdminRecord[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(collection(db, path));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCustomerProfile(uid: string): Promise<CustomerProfile | null> {
  const path = `customers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'customers', uid));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<CustomerProfile, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertCustomerProfile(params: {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  whatsapp: string;
}): Promise<void> {
  const path = `customers/${params.uid}`;
  try {
    const ref = doc(db, 'customers', params.uid);
    const existing = await getDoc(ref);
    const normalizedWa = params.whatsapp.trim()
      ? normalizeWhatsappNumber(params.whatsapp).slice(0, 25)
      : '';
    const safeName = (params.displayName || 'Pelanggan').trim().slice(0, 120);
    const safePhoto = sanitizeExternalUrl(params.photoURL).slice(0, 500);

    if (existing.exists()) {
      const existingWa =
        typeof existing.data()?.whatsapp === 'string' ? existing.data().whatsapp : '';
      await updateDoc(ref, {
        displayName: safeName,
        photoURL: safePhoto,
        whatsapp: normalizedWa || existingWa,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: params.uid,
        displayName: safeName,
        email: params.email.trim().slice(0, 200),
        photoURL: safePhoto,
        whatsapp: normalizedWa,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Public Catalog Subscriptions & Reads
// -----------------------------------------------------------------------------

export function subscribePublicServices(
  onData: (items: ServiceItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'services'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
      onData(items);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'services');
      } catch {
        // Error surfaced through onError callback for resilient public UI
      }
    }
  );
}

export function subscribePublicDigitalProducts(
  onData: (items: DigitalProductItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'digital_products'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DigitalProductItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
      onData(items);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'digital_products');
      } catch {
        // Error surfaced through onError callback for resilient public UI
      }
    }
  );
}

export function subscribePublicPortfolio(
  onData: (items: PortfolioItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'portfolio'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PortfolioItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
      onData(items);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'portfolio');
      } catch {
        // Error surfaced through onError callback
      }
    }
  );
}

export function subscribePublicFaqs(
  onData: (items: FaqItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'faqs'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FaqItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
      onData(items);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'faqs');
      } catch {
        // Error surfaced through onError callback
      }
    }
  );
}

export function subscribeSiteSettings(
  onData: (settings: SiteSettings | null) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const ref = doc(db, 'site_settings', 'general');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...(snap.data() as Omit<SiteSettings, 'id'>) });
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.GET, 'site_settings/general');
      } catch {
        // Error surfaced through onError callback
      }
    }
  );
}

// -----------------------------------------------------------------------------
// Customer Orders (Strict UID-Scoped Access)
// -----------------------------------------------------------------------------

export async function createOrderInFirestore(input: {
  orderCode: string;
  customerUid: string;
  customerName: string;
  customerEmail: string;
  customerWhatsapp: string;
  serviceId: string;
  serviceTitle: string;
  estimatedPriceLabel: string;
  quantityEstimate: number;
  projectTitle: string;
  projectBrief: string;
  deadline: string;
  attachmentName?: string;
  attachmentDriveFileId?: string;
  attachmentUrl?: string;
}): Promise<string> {
  const orderId = randomDocId('ord');
  const path = `orders/${orderId}`;
  try {
    const payload: Record<string, unknown> = {
      orderCode: input.orderCode.trim().slice(0, 32),
      customerUid: input.customerUid,
      customerName: input.customerName.trim().slice(0, 120),
      customerEmail: input.customerEmail.trim().slice(0, 200),
      customerWhatsapp: input.customerWhatsapp.trim()
        ? normalizeWhatsappNumber(input.customerWhatsapp).slice(0, 25)
        : '',
      serviceId: input.serviceId.trim().slice(0, 128),
      serviceTitle: input.serviceTitle.trim().slice(0, 140),
      estimatedPriceLabel: input.estimatedPriceLabel.trim().slice(0, 100),
      quantityEstimate: Math.min(1000, Math.max(1, Math.round(input.quantityEstimate))),
      projectTitle: input.projectTitle.trim().slice(0, 160),
      projectBrief: input.projectBrief.trim().slice(0, 3000),
      deadline: input.deadline.trim().slice(0, 30),
      status: 'menunggu_konfirmasi',
      finalPrice: null,
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.attachmentName) {
      payload.attachmentName = input.attachmentName.trim().slice(0, 200);
    }
    if (input.attachmentDriveFileId) {
      payload.attachmentDriveFileId = input.attachmentDriveFileId.trim().slice(0, 200);
    }
    if (input.attachmentUrl) {
      payload.attachmentUrl = sanitizeExternalUrl(input.attachmentUrl).slice(0, 500);
    }

    await setDoc(doc(db, 'orders', orderId), payload);
    return orderId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeCustomerOrders(
  customerUid: string,
  onData: (orders: OrderItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'orders'), where('customerUid', '==', customerUid));
  return onSnapshot(
    q,
    (snap) => {
      const orders = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }))
        .sort((a, b) => {
          const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          return bMs - aMs;
        });
      onData(orders);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, `orders?customerUid=${customerUid}`);
      } catch {
        // Surfaced via callback
      }
    }
  );
}

export async function cancelPendingOrderByCustomer(orderId: string): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'dibatalkan',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// -----------------------------------------------------------------------------
// Contact Messages (Public Submit + Admin Triage)
// -----------------------------------------------------------------------------

export async function submitContactMessage(input: {
  name: string;
  email: string;
  whatsapp?: string;
  subject: string;
  message: string;
}): Promise<string> {
  const id = randomDocId('msg');
  const path = `contact_messages/${id}`;
  try {
    const payload: Record<string, unknown> = {
      name: input.name.trim().slice(0, 120),
      email: input.email.trim().slice(0, 200),
      subject: input.subject.trim().slice(0, 160),
      message: input.message.trim().slice(0, 2000),
      status: 'baru',
      createdAt: serverTimestamp(),
    };
    if (input.whatsapp && input.whatsapp.trim()) {
      payload.whatsapp = normalizeWhatsappNumber(input.whatsapp).slice(0, 25);
    }
    await setDoc(doc(db, 'contact_messages', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// -----------------------------------------------------------------------------
// Admin Activity Logs (Append-only)
// -----------------------------------------------------------------------------

export async function logAdminActivity(input: {
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: ActivityLog['entityType'];
  entityId: string;
  summary: string;
}): Promise<void> {
  const id = randomDocId('log');
  const path = `activity_logs/${id}`;
  try {
    await setDoc(doc(db, 'activity_logs', id), {
      actorUid: input.actorUid,
      actorEmail: input.actorEmail.slice(0, 200),
      action: input.action.slice(0, 80),
      entityType: input.entityType,
      entityId: input.entityId.slice(0, 128),
      summary: input.summary.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// -----------------------------------------------------------------------------
// Admin Management CRUD & Paginated Queries
// -----------------------------------------------------------------------------

export interface PaginatedOrdersResult {
  orders: OrderItem[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function fetchOrdersPage(options: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  status?: OrderStatus | 'all';
}): Promise<PaginatedOrdersResult> {
  const pageSize = options.pageSize ?? 12;
  const path = 'orders';
  try {
    const constraints = [];
    if (options.status && options.status !== 'all') {
      constraints.push(where('status', '==', options.status));
    }
    constraints.push(orderBy('createdAt', 'desc'));
    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const orders = docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }));
    const lastDoc = docs.length > 0 ? docs[docs.length - 1] : null;
    return { orders, lastDoc, hasMore };
  } catch (error) {
    // Fallback without composite index if status + createdAt index is still building
    try {
      const snap = await getDocs(collection(db, path));
      const all = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }))
        .filter((o) => !options.status || options.status === 'all' || o.status === options.status)
        .sort((a, b) => {
          const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          return bMs - aMs;
        });
      return { orders: all, lastDoc: null, hasMore: false };
    } catch (fallbackErr) {
      handleFirestoreError(fallbackErr || error, OperationType.LIST, path);
    }
  }
}

export async function fetchAllAdminCollections(): Promise<{
  orders: OrderItem[];
  services: ServiceItem[];
  products: DigitalProductItem[];
  portfolio: PortfolioItem[];
  media: MediaAsset[];
  driveFolders: DriveFolderRecord[];
  faqs: FaqItem[];
  logs: ActivityLog[];
  messages: ContactMessage[];
  siteSettings: SiteSettings | null;
}> {
  try {
    const [
      ordersSnap,
      servicesSnap,
      productsSnap,
      portfolioSnap,
      mediaSnap,
      driveFoldersSnap,
      faqsSnap,
      logsSnap,
      messagesSnap,
      settingsSnap,
    ] = await Promise.all([
      getDocs(collection(db, 'orders')),
      getDocs(collection(db, 'services')),
      getDocs(collection(db, 'digital_products')),
      getDocs(collection(db, 'portfolio')),
      getDocs(collection(db, 'media')),
      getDocs(collection(db, 'drive_folders')).catch(() => null),
      getDocs(collection(db, 'faqs')),
      getDocs(collection(db, 'activity_logs')),
      getDocs(collection(db, 'contact_messages')),
      getDoc(doc(db, 'site_settings', 'general')),
    ]);

    const toMs = (v: unknown) =>
      (v as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;

    return {
      orders: ordersSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
      services: servicesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)),
      products: productsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DigitalProductItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)),
      portfolio: portfolioSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PortfolioItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)),
      media: mediaSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<MediaAsset, 'id'>) }))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
      driveFolders: driveFoldersSnap
        ? driveFoldersSnap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DriveFolderRecord, 'id'>),
          }))
        : [],
      faqs: faqsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FaqItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)),
      logs: logsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
      messages: messagesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ContactMessage, 'id'>) }))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
      siteSettings: settingsSnap.exists()
        ? { id: settingsSnap.id, ...(settingsSnap.data() as Omit<SiteSettings, 'id'>) }
        : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_dashboard');
  }
}

export async function updateOrderByAdmin(
  orderId: string,
  updates: { status: OrderStatus; finalPrice: number | null; adminNote: string },
  actor: { uid: string; email: string; orderCode: string }
): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: updates.status,
      finalPrice:
        updates.finalPrice === null || Number.isNaN(updates.finalPrice)
          ? null
          : Math.max(0, Math.round(updates.finalPrice)),
      adminNote: updates.adminNote.trim().slice(0, 1500),
      updatedAt: serverTimestamp(),
    });
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_ORDER',
      entityType: 'order',
      entityId: orderId,
      summary: `Memperbarui pesanan ${actor.orderCode} menjadi status "${updates.status}"${
        updates.finalPrice !== null ? ` dengan harga final Rp${updates.finalPrice.toLocaleString('id-ID')}` : ''
      }.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderByAdmin(
  orderId: string,
  actor: { uid: string; email: string; orderCode: string }
): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await deleteDoc(doc(db, 'orders', orderId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_ORDER',
      entityType: 'order',
      entityId: orderId,
      summary: `Menghapus pesanan ${actor.orderCode}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveServiceByAdmin(
  service: Omit<ServiceItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor: { uid: string; email: string }
): Promise<string> {
  const id = service.id && /^[a-zA-Z0-9_-]+$/.test(service.id) ? service.id : slugify(service.slug || service.title) || randomDocId('srv');
  const path = `services/${id}`;
  try {
    const ref = doc(db, 'services', id);
    const existing = await getDoc(ref);
    const cleanDeliverables = service.deliverables
      .map((item) => item.trim().slice(0, 180))
      .filter(Boolean)
      .slice(0, 12);
    if (cleanDeliverables.length === 0) {
      cleanDeliverables.push('Hasil akhir siap pakai sesuai kesepakatan brief');
    }
    const priceMin = Math.max(0, Math.round(service.priceMin));
    const priceMax = Math.max(priceMin, Math.round(service.priceMax));
    const priceLabel =
      service.priceLabel.trim() || formatServicePriceLabel(priceMin, priceMax, service.priceUnit);

    const payload: Record<string, unknown> = {
      slug: slugify(service.slug || service.title) || id,
      title: service.title.trim().slice(0, 140),
      category: service.category,
      shortDescription: service.shortDescription.trim().slice(0, 320),
      fullDescription: service.fullDescription.trim().slice(0, 3000),
      priceMin,
      priceMax,
      priceUnit: service.priceUnit.trim().slice(0, 40) || 'proyek',
      priceLabel: priceLabel.slice(0, 100),
      estimatedTurnaround: service.estimatedTurnaround.trim().slice(0, 60) || '2–5 hari kerja',
      deliverables: cleanDeliverables,
      accentColor: service.accentColor,
      imageUrl: sanitizeExternalUrl(service.imageUrl).slice(0, 500) || INITIAL_SERVICES[0].imageUrl,
      driveFileId: (service.driveFileId || '').trim().slice(0, 200),
      gallery: sanitizeGalleryItems(service.gallery),
      sortOrder: Math.max(0, Math.round(service.sortOrder ?? 1)),
      isFeatured: Boolean(service.isFeatured),
      isPublished: Boolean(service.isPublished),
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }

    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: existing.exists() ? 'UPDATE_SERVICE' : 'CREATE_SERVICE',
      entityType: 'service',
      entityId: id,
      summary: `${existing.exists() ? 'Memperbarui' : 'Menambahkan'} layanan "${payload.title}" (${payload.priceLabel}).`,
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteServiceByAdmin(
  serviceId: string,
  title: string,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `services/${serviceId}`;
  try {
    await deleteDoc(doc(db, 'services', serviceId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_SERVICE',
      entityType: 'service',
      entityId: serviceId,
      summary: `Menghapus layanan "${title}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveDigitalProductByAdmin(
  product: Omit<DigitalProductItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor: { uid: string; email: string }
): Promise<string> {
  const cleanSlug = slugify(product.slug || product.title) || randomDocId('prod').toLowerCase();
  const id =
    product.id && /^[a-zA-Z0-9_-]+$/.test(product.id)
      ? product.id
      : `prod-${cleanSlug}`.slice(0, 100);
  const path = `digital_products/${id}`;
  try {
    const ref = doc(db, 'digital_products', id);
    const existing = await getDoc(ref);

    const cleanIncludes = (product.includes || [])
      .map((item) => item.trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, 15);
    if (cleanIncludes.length === 0) {
      cleanIncludes.push('File produk digital siap pakai sesuai deskripsi');
    }

    const cleanPrice = Math.min(1000000000, Math.max(0, Math.round(Number(product.price) || 0)));
    const safeImageUrl =
      sanitizeExternalUrl(product.imageUrl).slice(0, 500) || PRODUCT_IMAGES.pptDeck;

    const payload: Record<string, unknown> = {
      slug: cleanSlug.slice(0, 80),
      title: product.title.trim().slice(0, 140),
      category: product.category,
      price: cleanPrice,
      showPrice: Boolean(product.showPrice),
      format: product.format.trim().slice(0, 80) || 'Digital File',
      fileSize: (product.fileSize || '').trim().slice(0, 40),
      compatibility: (product.compatibility || '').trim().slice(0, 160),
      summary: product.summary.trim().slice(0, 320),
      description: product.description.trim().slice(0, 3000),
      includes: cleanIncludes,
      imageUrl: safeImageUrl,
      driveFileId: (product.driveFileId || '').trim().slice(0, 200),
      gallery: sanitizeGalleryItems(product.gallery),
      isFeatured: Boolean(product.isFeatured),
      isPublished: Boolean(product.isPublished),
      sortOrder: Math.min(9999, Math.max(0, Math.round(Number(product.sortOrder) || 1))),
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }

    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: existing.exists() ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT',
      entityType: 'product',
      entityId: id,
      summary: `${existing.exists() ? 'Memperbarui' : 'Menambahkan'} produk digital "${payload.title}" (${
        payload.isPublished ? 'Publik' : 'Draf'
      }).`,
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDigitalProductByAdmin(
  productId: string,
  title: string,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `digital_products/${productId}`;
  try {
    await deleteDoc(doc(db, 'digital_products', productId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Menghapus produk digital "${title}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function savePortfolioByAdmin(
  item: Omit<PortfolioItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor: { uid: string; email: string }
): Promise<string> {
  const id = item.id && /^[a-zA-Z0-9_-]+$/.test(item.id) ? item.id : slugify(item.title) || randomDocId('pf');
  const path = `portfolio/${id}`;
  try {
    const ref = doc(db, 'portfolio', id);
    const existing = await getDoc(ref);
    const payload: Record<string, unknown> = {
      title: item.title.trim().slice(0, 140),
      clientName: item.clientName.trim().slice(0, 100),
      category: item.category,
      year: item.year.trim().slice(0, 10) || '2026',
      summary: item.summary.trim().slice(0, 350),
      outcome: item.outcome.trim().slice(0, 1200),
      metrics: item.metrics.trim().slice(0, 120),
      imageUrl: sanitizeExternalUrl(item.imageUrl).slice(0, 500) || INITIAL_PORTFOLIO[0].imageUrl,
      isFeatured: Boolean(item.isFeatured),
      isPublished: Boolean(item.isPublished),
      sortOrder: Math.max(0, Math.round(item.sortOrder ?? 1)),
      updatedAt: serverTimestamp(),
    };
    if (item.challenge && item.challenge.trim()) {
      payload.challenge = item.challenge.trim().slice(0, 1200);
    }
    payload.driveFileId = (item.driveFileId || '').trim().slice(0, 200);
    if (Array.isArray(item.gallery)) {
      payload.gallery = sanitizeGalleryItems(item.gallery);
    }
    if (item.projectUrl && item.projectUrl.trim()) {
      payload.projectUrl = sanitizeExternalUrl(item.projectUrl).slice(0, 500);
    }

    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }

    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: existing.exists() ? 'UPDATE_PORTFOLIO' : 'CREATE_PORTFOLIO',
      entityType: 'portfolio',
      entityId: id,
      summary: `${existing.exists() ? 'Memperbarui' : 'Menambahkan'} portofolio "${payload.title}".`,
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePortfolioByAdmin(
  portfolioId: string,
  title: string,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `portfolio/${portfolioId}`;
  try {
    await deleteDoc(doc(db, 'portfolio', portfolioId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_PORTFOLIO',
      entityType: 'portfolio',
      entityId: portfolioId,
      summary: `Menghapus portofolio "${title}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveFaqByAdmin(
  faq: Omit<FaqItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor: { uid: string; email: string }
): Promise<string> {
  const id = faq.id && /^[a-zA-Z0-9_-]+$/.test(faq.id) ? faq.id : randomDocId('faq');
  const path = `faqs/${id}`;
  try {
    const ref = doc(db, 'faqs', id);
    const existing = await getDoc(ref);
    const payload = {
      question: faq.question.trim().slice(0, 260),
      answer: faq.answer.trim().slice(0, 2000),
      category: faq.category,
      sortOrder: Math.max(0, Math.round(faq.sortOrder ?? 1)),
      isPublished: Boolean(faq.isPublished),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: existing.exists() ? 'UPDATE_FAQ' : 'CREATE_FAQ',
      entityType: 'faq',
      entityId: id,
      summary: `${existing.exists() ? 'Memperbarui' : 'Menambahkan'} FAQ: "${payload.question.slice(0, 70)}".`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFaqByAdmin(
  faqId: string,
  question: string,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `faqs/${faqId}`;
  try {
    await deleteDoc(doc(db, 'faqs', faqId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_FAQ',
      entityType: 'faq',
      entityId: faqId,
      summary: `Menghapus FAQ "${question.slice(0, 70)}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCachedDriveFolders(
  folders: Array<{
    folderKey: string;
    folderId: string;
    folderName: string;
    parentFolderId?: string;
    category: DriveFolderRecord['category'];
    entityId?: string;
    folderPath: string;
  }>
): Promise<void> {
  if (!folders.length) return;
  try {
    const batch = writeBatch(db);
    for (const f of folders) {
      const cleanKey = f.folderKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
      if (!cleanKey || !f.folderId) continue;
      const payload: Record<string, unknown> = {
        folderKey: cleanKey,
        folderId: f.folderId.trim().slice(0, 200),
        folderName: f.folderName.trim().slice(0, 160),
        category: f.category,
        folderPath: f.folderPath.trim().slice(0, 260),
        updatedAt: serverTimestamp(),
      };
      if (f.parentFolderId) {
        payload.parentFolderId = f.parentFolderId.trim().slice(0, 200);
      }
      if (f.entityId) {
        payload.entityId = f.entityId.trim().slice(0, 128);
      }
      batch.set(doc(db, 'drive_folders', cleanKey), payload, { merge: false });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'drive_folders');
  }
}

export async function saveMediaMetadata(
  asset: Omit<MediaAsset, 'id' | 'createdAt' | 'updatedAt'>,
  actor?: { uid: string; email: string; isAdmin: boolean }
): Promise<string> {
  const id = randomDocId('med');
  const path = `media/${id}`;
  try {
    const payload: Record<string, unknown> = {
      fileId: asset.fileId.trim().slice(0, 200),
      fileName: asset.fileName.trim().slice(0, 200),
      mimeType: asset.mimeType.trim().slice(0, 100) || 'application/octet-stream',
      sizeBytes: Math.max(0, Math.round(asset.sizeBytes || 0)),
      visibility: asset.visibility,
      usage: asset.usage,
      ownerUid: asset.ownerUid,
      isPublished: asset.isPublished ?? asset.visibility === 'public',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (asset.altText && asset.altText.trim()) {
      payload.altText = asset.altText.trim().slice(0, 240);
    }
    if (asset.folderId && asset.folderId.trim()) {
      payload.folderId = asset.folderId.trim().slice(0, 200);
    }
    if (asset.folderPath && asset.folderPath.trim()) {
      payload.folderPath = asset.folderPath.trim().slice(0, 260);
    }
    if (asset.entityType) {
      payload.entityType = asset.entityType;
    }
    if (asset.entityId && asset.entityId.trim()) {
      payload.entityId = asset.entityId.trim().slice(0, 128);
    }
    if (asset.entityName && asset.entityName.trim()) {
      payload.entityName = asset.entityName.trim().slice(0, 140);
    }
    await setDoc(doc(db, 'media', id), payload);

    if (actor?.isAdmin) {
      await logAdminActivity({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'REGISTER_MEDIA',
        entityType: 'media',
        entityId: id,
        summary: `Menyimpan media "${asset.fileName}" ke ${asset.folderPath || asset.usage} (${asset.visibility}).`,
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMediaMetadataByAdmin(
  mediaId: string,
  updates: Partial<
    Pick<
      MediaAsset,
      | 'fileId'
      | 'fileName'
      | 'mimeType'
      | 'sizeBytes'
      | 'visibility'
      | 'usage'
      | 'altText'
      | 'folderId'
      | 'folderPath'
      | 'entityType'
      | 'entityId'
      | 'entityName'
      | 'isPublished'
    >
  >,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `media/${mediaId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.fileId === 'string' && updates.fileId.trim()) {
      payload.fileId = updates.fileId.trim().slice(0, 200);
    }
    if (typeof updates.fileName === 'string' && updates.fileName.trim()) {
      payload.fileName = updates.fileName.trim().slice(0, 200);
    }
    if (typeof updates.mimeType === 'string' && updates.mimeType.trim()) {
      payload.mimeType = updates.mimeType.trim().slice(0, 100);
    }
    if (typeof updates.sizeBytes === 'number' && Number.isFinite(updates.sizeBytes)) {
      payload.sizeBytes = Math.max(0, Math.round(updates.sizeBytes));
    }
    if (updates.visibility) {
      payload.visibility = updates.visibility;
      payload.isPublished = updates.isPublished ?? updates.visibility === 'public';
    } else if (typeof updates.isPublished === 'boolean') {
      payload.isPublished = updates.isPublished;
    }
    if (updates.usage) {
      payload.usage = updates.usage;
    }
    if (typeof updates.altText === 'string') {
      payload.altText = updates.altText.trim().slice(0, 240);
    }
    if (typeof updates.folderId === 'string') {
      payload.folderId = updates.folderId.trim().slice(0, 200);
    }
    if (typeof updates.folderPath === 'string') {
      payload.folderPath = updates.folderPath.trim().slice(0, 260);
    }
    if (updates.entityType) {
      payload.entityType = updates.entityType;
    }
    if (typeof updates.entityId === 'string') {
      payload.entityId = updates.entityId.trim().slice(0, 128);
    }
    if (typeof updates.entityName === 'string') {
      payload.entityName = updates.entityName.trim().slice(0, 140);
    }

    await updateDoc(doc(db, 'media', mediaId), payload);
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_MEDIA',
      entityType: 'media',
      entityId: mediaId,
      summary: `Memperbarui metadata media "${updates.fileName || mediaId}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMediaByAdmin(
  mediaId: string,
  fileName: string,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `media/${mediaId}`;
  try {
    await deleteDoc(doc(db, 'media', mediaId));
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_MEDIA',
      entityType: 'media',
      entityId: mediaId,
      summary: `Menghapus media "${fileName}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteMediaAndCleanupReferences(params: {
  mediaId: string;
  fileId: string;
  fileName: string;
  usages: MediaUsageReference[];
  products: DigitalProductItem[];
  services: ServiceItem[];
  portfolio: PortfolioItem[];
  siteSettings: SiteSettings | null;
  actor: { uid: string; email: string };
}): Promise<void> {
  const path = `media/${params.mediaId}`;
  try {
    const batch = writeBatch(db);
    const cleanedProductIds = new Set<string>();
    const cleanedServiceIds = new Set<string>();
    const cleanedPortfolioIds = new Set<string>();

    for (const ref of params.usages) {
      if (ref.entityType === 'product' && !cleanedProductIds.has(ref.entityId)) {
        cleanedProductIds.add(ref.entityId);
        const prod = params.products.find((p) => p.id === ref.entityId);
        if (prod) {
          const nextGallery = (prod.gallery || []).filter((g) => g.fileId !== params.fileId);
          const isPrimary =
            prod.driveFileId === params.fileId ||
            prod.imageUrl?.includes(`/api/media/${encodeURIComponent(params.fileId)}`);
          batch.update(doc(db, 'digital_products', prod.id), {
            driveFileId: isPrimary ? '' : prod.driveFileId || '',
            imageUrl: isPrimary ? PRODUCT_IMAGES.pptDeck : prod.imageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (ref.entityType === 'service' && !cleanedServiceIds.has(ref.entityId)) {
        cleanedServiceIds.add(ref.entityId);
        const srv = params.services.find((s) => s.id === ref.entityId);
        if (srv) {
          const nextGallery = (srv.gallery || []).filter((g) => g.fileId !== params.fileId);
          const isPrimary =
            srv.driveFileId === params.fileId ||
            srv.imageUrl?.includes(`/api/media/${encodeURIComponent(params.fileId)}`);
          batch.update(doc(db, 'services', srv.id), {
            driveFileId: isPrimary ? '' : srv.driveFileId || '',
            imageUrl: isPrimary ? INITIAL_SERVICES[0].imageUrl : srv.imageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (ref.entityType === 'portfolio' && !cleanedPortfolioIds.has(ref.entityId)) {
        cleanedPortfolioIds.add(ref.entityId);
        const work = params.portfolio.find((w) => w.id === ref.entityId);
        if (work) {
          const nextGallery = (work.gallery || []).filter((g) => g.fileId !== params.fileId);
          const isPrimary =
            work.driveFileId === params.fileId ||
            work.imageUrl?.includes(`/api/media/${encodeURIComponent(params.fileId)}`);
          batch.update(doc(db, 'portfolio', work.id), {
            driveFileId: isPrimary ? '' : work.driveFileId || '',
            imageUrl: isPrimary ? INITIAL_PORTFOLIO[0].imageUrl : work.imageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (ref.entityType === 'site_settings' && params.siteSettings) {
        batch.update(doc(db, 'site_settings', 'general'), {
          heroDriveFileId: '',
          heroImageUrl: '',
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.delete(doc(db, 'media', params.mediaId));
    await batch.commit();

    await logAdminActivity({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: 'DELETE_MEDIA',
      entityType: 'media',
      entityId: params.mediaId,
      summary: `Menghapus media "${params.fileName}" dari Google Drive & Firestore${
        params.usages.length > 0 ? ` serta membersihkan ${params.usages.length} referensi aktif.` : '.'
      }`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncReplacedMediaVersionAcrossReferences(params: {
  fileId: string;
  versionTs: number;
  usages: MediaUsageReference[];
  products: DigitalProductItem[];
  services: ServiceItem[];
  portfolio: PortfolioItem[];
  siteSettings: SiteSettings | null;
}): Promise<number> {
  if (!params.fileId || !params.usages || params.usages.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    const updatedProductIds = new Set<string>();
    const updatedServiceIds = new Set<string>();
    const updatedPortfolioIds = new Set<string>();
    let updatedSiteSettings = false;
    let updatedCount = 0;
    const proxyFragment = `/api/media/${encodeURIComponent(params.fileId)}`;

    for (const ref of params.usages) {
      if (ref.entityType === 'product' && !updatedProductIds.has(ref.entityId)) {
        updatedProductIds.add(ref.entityId);
        const prod = params.products.find((p) => p.id === ref.entityId);
        if (prod) {
          const isPrimary =
            prod.driveFileId === params.fileId || prod.imageUrl?.includes(proxyFragment);
          const nextImageUrl = isPrimary
            ? appendMediaCacheVersion(prod.imageUrl || proxyFragment, params.versionTs)
            : prod.imageUrl;
          const nextGallery = (prod.gallery || []).map((g) =>
            g.fileId === params.fileId
              ? { ...g, imageUrl: appendMediaCacheVersion(g.imageUrl || proxyFragment, params.versionTs) }
              : g
          );
          batch.update(doc(db, 'digital_products', prod.id), {
            imageUrl: nextImageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
          updatedCount += 1;
        }
      } else if (ref.entityType === 'service' && !updatedServiceIds.has(ref.entityId)) {
        updatedServiceIds.add(ref.entityId);
        const srv = params.services.find((s) => s.id === ref.entityId);
        if (srv) {
          const isPrimary =
            srv.driveFileId === params.fileId || srv.imageUrl?.includes(proxyFragment);
          const nextImageUrl = isPrimary
            ? appendMediaCacheVersion(srv.imageUrl || proxyFragment, params.versionTs)
            : srv.imageUrl;
          const nextGallery = (srv.gallery || []).map((g) =>
            g.fileId === params.fileId
              ? { ...g, imageUrl: appendMediaCacheVersion(g.imageUrl || proxyFragment, params.versionTs) }
              : g
          );
          batch.update(doc(db, 'services', srv.id), {
            imageUrl: nextImageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
          updatedCount += 1;
        }
      } else if (ref.entityType === 'portfolio' && !updatedPortfolioIds.has(ref.entityId)) {
        updatedPortfolioIds.add(ref.entityId);
        const work = params.portfolio.find((w) => w.id === ref.entityId);
        if (work) {
          const isPrimary =
            work.driveFileId === params.fileId || work.imageUrl?.includes(proxyFragment);
          const nextImageUrl = isPrimary
            ? appendMediaCacheVersion(work.imageUrl || proxyFragment, params.versionTs)
            : work.imageUrl;
          const nextGallery = (work.gallery || []).map((g) =>
            g.fileId === params.fileId
              ? { ...g, imageUrl: appendMediaCacheVersion(g.imageUrl || proxyFragment, params.versionTs) }
              : g
          );
          batch.update(doc(db, 'portfolio', work.id), {
            imageUrl: nextImageUrl,
            gallery: sanitizeGalleryItems(nextGallery),
            updatedAt: serverTimestamp(),
          });
          updatedCount += 1;
        }
      } else if (
        ref.entityType === 'site_settings' &&
        params.siteSettings &&
        !updatedSiteSettings
      ) {
        updatedSiteSettings = true;
        const nextHeroUrl = appendMediaCacheVersion(
          params.siteSettings.heroImageUrl || proxyFragment,
          params.versionTs
        );
        batch.update(doc(db, 'site_settings', 'general'), {
          heroImageUrl: nextHeroUrl,
          updatedAt: serverTimestamp(),
        });
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      await batch.commit();
    }
    return updatedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sync_media_version');
  }
}

export async function saveSiteSettingsByAdmin(
  settings: SiteSettings,
  actor: { uid: string; email: string }
): Promise<void> {
  const path = 'site_settings/general';
  try {
    const ref = doc(db, 'site_settings', 'general');
    const existing = await getDoc(ref);
    const payload: Record<string, unknown> = {
      studioName: settings.studioName.trim().slice(0, 100),
      slogan: settings.slogan.trim().slice(0, 160),
      heroHeadline: settings.heroHeadline.trim().slice(0, 200),
      heroSubheadline: settings.heroSubheadline.trim().slice(0, 500),
      heroImageUrl: sanitizeExternalUrl(settings.heroImageUrl).slice(0, 500),
      heroDriveFileId: (settings.heroDriveFileId || '').trim().slice(0, 200),
      aboutSummary: settings.aboutSummary.trim().slice(0, 1500),
      whatsappNumber: normalizeWhatsappNumber(settings.whatsappNumber).slice(0, 30),
      email: settings.email.trim().slice(0, 200),
      address: settings.address.trim().slice(0, 240),
      operatingHours: settings.operatingHours.trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    payload.aboutMission = (settings.aboutMission || '').trim().slice(0, 1200);
    payload.instagramUrl = settings.instagramUrl?.trim()
      ? sanitizeHttpUrl(settings.instagramUrl).slice(0, 300)
      : '';
    payload.tiktokUrl = settings.tiktokUrl?.trim()
      ? sanitizeHttpUrl(settings.tiktokUrl).slice(0, 300)
      : '';
    payload.youtubeUrl = settings.youtubeUrl?.trim()
      ? sanitizeHttpUrl(settings.youtubeUrl).slice(0, 300)
      : '';
    payload.linkedinUrl = settings.linkedinUrl?.trim()
      ? sanitizeHttpUrl(settings.linkedinUrl).slice(0, 300)
      : '';

    if (settings.visualTheme) {
      payload.visualTheme = normalizeVisualTheme(settings.visualTheme);
    }

    if (existing.exists()) {
      const existingData = existing.data() as Partial<SiteSettings>;
      if (typeof existingData.servicesMigrated === 'boolean') {
        payload.servicesMigrated = existingData.servicesMigrated;
      }
      if (typeof existingData.productsMigrated === 'boolean') {
        payload.productsMigrated = existingData.productsMigrated;
      }
      if (typeof existingData.portfolioMigrated === 'boolean') {
        payload.portfolioMigrated = existingData.portfolioMigrated;
      }
      if (typeof existingData.faqsMigrated === 'boolean') {
        payload.faqsMigrated = existingData.faqsMigrated;
      }
      if (!payload.visualTheme && existingData.visualTheme) {
        payload.visualTheme = normalizeVisualTheme(existingData.visualTheme);
      }
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }

    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_SETTINGS',
      entityType: 'site_settings',
      entityId: 'general',
      summary: 'Memperbarui konten utama, banner hero, kontak, dan tautan media sosial studio.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveVisualThemeByAdmin(
  theme: VisualThemeMode,
  actor: { uid: string; email: string }
): Promise<VisualThemeMode> {
  const path = 'site_settings/general';
  const validTheme = normalizeVisualTheme(theme);
  try {
    const ref = doc(db, 'site_settings', 'general');
    const existing = await getDoc(ref);

    if (existing.exists()) {
      await updateDoc(ref, {
        visualTheme: validTheme,
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ...initialFields } = INITIAL_SITE_SETTINGS;
      await setDoc(ref, {
        ...initialFields,
        visualTheme: validTheme,
        updatedAt: serverTimestamp(),
      });
    }

    const themeLabel = validTheme === 'clean_bento' ? 'Clean Bento Grid' : 'Neo Brutalist';
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_THEME',
      entityType: 'site_settings',
      entityId: 'general',
      summary: `Menerapkan tema visual global website ke mode "${themeLabel}" (${validTheme}).`,
    });

    return validTheme;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateContactMessageStatus(
  messageId: string,
  status: ContactMessage['status'],
  actor: { uid: string; email: string }
): Promise<void> {
  const path = `contact_messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'contact_messages', messageId), { status });
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_CONTACT',
      entityType: 'contact',
      entityId: messageId,
      summary: `Mengubah status pesan kontak menjadi "${status}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// -----------------------------------------------------------------------------
// Non-Destructive Idempotent Production Migration Helper
// -----------------------------------------------------------------------------

export async function seedInitialStudioData(actor: { uid: string; email: string }): Promise<{
  servicesSeeded: number;
  productsSeeded: number;
  portfolioSeeded: number;
  faqsSeeded: number;
  alreadyMigrated: boolean;
}> {
  try {
    const batch = writeBatch(db);
    let servicesSeeded = 0;
    let productsSeeded = 0;
    let portfolioSeeded = 0;
    let faqsSeeded = 0;

    const [srvSnap, prodSnap, pfSnap, faqSnap, settingsSnap] = await Promise.all([
      getDocs(collection(db, 'services')),
      getDocs(collection(db, 'digital_products')),
      getDocs(collection(db, 'portfolio')),
      getDocs(collection(db, 'faqs')),
      getDoc(doc(db, 'site_settings', 'general')),
    ]);

    const currentSettings = settingsSnap.exists()
      ? (settingsSnap.data() as Partial<SiteSettings>)
      : null;

    const servicesAlreadyMigrated = Boolean(currentSettings?.servicesMigrated);
    const productsAlreadyMigrated = Boolean(currentSettings?.productsMigrated);
    const portfolioAlreadyMigrated = Boolean(currentSettings?.portfolioMigrated);
    const faqsAlreadyMigrated = Boolean(currentSettings?.faqsMigrated);

    if (srvSnap.empty && !servicesAlreadyMigrated) {
      for (const srv of INITIAL_SERVICES) {
        const { id, ...rest } = srv;
        batch.set(doc(db, 'services', id), {
          ...rest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        servicesSeeded += 1;
      }
    }

    if (prodSnap.empty && !productsAlreadyMigrated) {
      for (const prod of INITIAL_DIGITAL_PRODUCTS) {
        const { id, ...rest } = prod;
        batch.set(doc(db, 'digital_products', id), {
          ...rest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        productsSeeded += 1;
      }
    }

    if (pfSnap.empty && !portfolioAlreadyMigrated) {
      for (const item of INITIAL_PORTFOLIO) {
        const { id, ...rest } = item;
        batch.set(doc(db, 'portfolio', id), {
          ...rest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        portfolioSeeded += 1;
      }
    }

    if (faqSnap.empty && !faqsAlreadyMigrated) {
      for (const faq of INITIAL_FAQS) {
        const { id, ...rest } = faq;
        batch.set(doc(db, 'faqs', id), {
          ...rest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        faqsSeeded += 1;
      }
    }

    const needsSettingsFlagUpdate =
      !settingsSnap.exists() ||
      !servicesAlreadyMigrated ||
      !productsAlreadyMigrated ||
      !portfolioAlreadyMigrated ||
      !faqsAlreadyMigrated;

    if (!settingsSnap.exists()) {
      const { id: _id, ...rest } = INITIAL_SITE_SETTINGS;
      batch.set(doc(db, 'site_settings', 'general'), {
        ...rest,
        servicesMigrated: true,
        productsMigrated: true,
        portfolioMigrated: true,
        faqsMigrated: true,
        updatedAt: serverTimestamp(),
      });
    } else if (needsSettingsFlagUpdate) {
      batch.update(doc(db, 'site_settings', 'general'), {
        servicesMigrated: true,
        productsMigrated: true,
        portfolioMigrated: true,
        faqsMigrated: true,
        updatedAt: serverTimestamp(),
      });
    }

    const didWrite =
      servicesSeeded > 0 ||
      productsSeeded > 0 ||
      portfolioSeeded > 0 ||
      faqsSeeded > 0 ||
      needsSettingsFlagUpdate;

    if (didWrite) {
      await batch.commit();
    }

    if (servicesSeeded > 0 || productsSeeded > 0 || portfolioSeeded > 0 || faqsSeeded > 0) {
      await logAdminActivity({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'MIGRATE_PRODUCTION_CATALOG',
        entityType: 'site_settings',
        entityId: 'general',
        summary: `Migrasi katalog produksi ke Firestore (${productsSeeded} produk digital, ${servicesSeeded} layanan, ${portfolioSeeded} portofolio, ${faqsSeeded} FAQ).`,
      });
    }

    return {
      servicesSeeded,
      productsSeeded,
      portfolioSeeded,
      faqsSeeded,
      alreadyMigrated: !didWrite,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seed_initial_data');
  }
}

// -----------------------------------------------------------------------------
// Global Website Design Studio (site_design: published / draft / previous)
// -----------------------------------------------------------------------------

export function subscribePublishedSiteDesign(
  onData: (config: SiteDesignConfig | null) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'site_design', 'published'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mergeSiteDesignConfig(snap.data(), 'published'));
    },
    (error) => {
      onError(error);
    }
  );
}

export async function fetchAdminSiteDesignDocs(): Promise<{
  published: SiteDesignConfig | null;
  draft: SiteDesignConfig | null;
  previous: SiteDesignConfig | null;
}> {
  const path = 'site_design';
  try {
    const [pubSnap, draftSnap, prevSnap] = await Promise.all([
      getDoc(doc(db, 'site_design', 'published')),
      getDoc(doc(db, 'site_design', 'draft')),
      getDoc(doc(db, 'site_design', 'previous')),
    ]);
    return {
      published: pubSnap.exists() ? mergeSiteDesignConfig(pubSnap.data(), 'published') : null,
      draft: draftSnap.exists() ? mergeSiteDesignConfig(draftSnap.data(), 'draft') : null,
      previous: prevSnap.exists() ? mergeSiteDesignConfig(prevSnap.data(), 'previous') : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveSiteDesignDraftByAdmin(
  config: SiteDesignConfig,
  actor: { uid: string; email: string }
): Promise<SiteDesignConfig> {
  const path = 'site_design/draft';
  try {
    const payload = sanitizeSiteDesignForFirestore(config, 'draft', actor.email || actor.uid);
    await setDoc(doc(db, 'site_design', 'draft'), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'SAVE_DESIGN_DRAFT',
      entityType: 'site_design',
      entityId: 'draft',
      summary: 'Menyimpan rancangan (draft) konfigurasi desain website tanpa mengubah tampilan publik.',
    });
    return mergeSiteDesignConfig(payload, 'draft');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function publishSiteDesignByAdmin(
  config: SiteDesignConfig,
  actor: { uid: string; email: string }
): Promise<{ published: SiteDesignConfig; hasPrevious: boolean }> {
  const path = 'site_design/published';
  try {
    const existingPubSnap = await getDoc(doc(db, 'site_design', 'published'));
    const batch = writeBatch(db);
    let hasPrevious = false;

    if (existingPubSnap.exists()) {
      const prevConfig = mergeSiteDesignConfig(existingPubSnap.data(), 'previous');
      const prevPayload = sanitizeSiteDesignForFirestore(
        prevConfig,
        'previous',
        actor.email || actor.uid
      );
      batch.set(doc(db, 'site_design', 'previous'), {
        ...prevPayload,
        updatedAt: serverTimestamp(),
      });
      hasPrevious = true;
    }

    const publishedPayload = sanitizeSiteDesignForFirestore(
      config,
      'published',
      actor.email || actor.uid
    );
    const draftPayload = sanitizeSiteDesignForFirestore(
      config,
      'draft',
      actor.email || actor.uid
    );

    batch.set(doc(db, 'site_design', 'published'), {
      ...publishedPayload,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'site_design', 'draft'), {
      ...draftPayload,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    // Synchronize visualTheme with site_settings/general so both systems stay unified
    const normalizedTheme = normalizeVisualTheme(config.global.visualTheme);
    try {
      const settingsRef = doc(db, 'site_settings', 'general');
      const settingsSnap = await getDoc(settingsRef);
      if (settingsSnap.exists()) {
        if (settingsSnap.data()?.visualTheme !== normalizedTheme) {
          await updateDoc(settingsRef, {
            visualTheme: normalizedTheme,
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        const { id: _id, ...defaults } = INITIAL_SITE_SETTINGS;
        await setDoc(settingsRef, {
          ...defaults,
          visualTheme: normalizedTheme,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-blocking if settings already synced
    }

    const themeLabel = normalizedTheme === 'clean_bento' ? 'Clean Bento Grid' : 'Neo Brutalist';
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'PUBLISH_SITE_DESIGN',
      entityType: 'site_design',
      entityId: 'published',
      summary: `Mempublikasikan konfigurasi desain website global (Tema: ${themeLabel}).`,
    });

    return {
      published: mergeSiteDesignConfig(publishedPayload, 'published'),
      hasPrevious,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Share Narrative Templates (share_templates: product / service isolated docs)
// -----------------------------------------------------------------------------

export function subscribePublicShareTemplates(
  onData: (templates: Record<ShareTemplateKind, string>) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'share_templates'),
    where('isPublished', '==', true),
    limit(5)
  );
  return onSnapshot(
    q,
    (snap) => {
      const result: Record<ShareTemplateKind, string> = {
        product: DEFAULT_PRODUCT_SHARE_TEMPLATE,
        service: DEFAULT_SERVICE_SHARE_TEMPLATE,
      };
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as Partial<ShareTemplateDoc>;
        const text = typeof data.template === 'string' ? data.template.trim() : '';
        if (!text) continue;
        if (docSnap.id === 'product' && (data.type === 'product' || !data.type)) {
          result.product = text;
        } else if (docSnap.id === 'service' && (data.type === 'service' || !data.type)) {
          result.service = text;
        }
      }
      onData(result);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'share_templates');
      } catch {
        // Fallback to default templates cleanly in StudioDataContext
      }
    }
  );
}

export async function fetchAdminShareTemplates(): Promise<
  Record<ShareTemplateKind, ShareTemplateDoc>
> {
  const path = 'share_templates';
  try {
    const [prodSnap, svcSnap] = await Promise.all([
      getDoc(doc(db, 'share_templates', 'product')),
      getDoc(doc(db, 'share_templates', 'service')),
    ]);

    const buildDoc = (
      kind: ShareTemplateKind,
      snap: Awaited<ReturnType<typeof getDoc>>
    ): ShareTemplateDoc => {
      if (!snap.exists()) {
        return {
          id: kind,
          type: kind,
          template: getDefaultShareTemplate(kind),
          isPublished: true,
        };
      }
      const data = snap.data() as Partial<ShareTemplateDoc>;
      return {
        id: kind,
        type: kind,
        template:
          typeof data.template === 'string' && data.template.trim().length > 0
            ? data.template
            : getDefaultShareTemplate(kind),
        isPublished: data.isPublished !== false,
        updatedBy: data.updatedBy,
        updatedAt: data.updatedAt,
      };
    };

    return {
      product: buildDoc('product', prodSnap),
      service: buildDoc('service', svcSnap),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveShareTemplateByAdmin(
  kind: ShareTemplateKind,
  template: string,
  actor: { uid: string; email: string }
): Promise<ShareTemplateDoc> {
  const path = `share_templates/${kind}`;
  const validation = validateShareTemplateInput(template);
  if (!validation.valid) {
    throw new Error(validation.errors.template || 'Template narasi bagikan tidak valid.');
  }

  const cleanTemplate = template.replace(/\r\n/g, '\n').trim().slice(0, 3000);
  const updatedBy = (actor.email || actor.uid || 'admin').trim().slice(0, 200);

  try {
    const ref = doc(db, 'share_templates', kind);
    const existing = await getDoc(ref);

    if (existing.exists()) {
      await updateDoc(ref, {
        template: cleanTemplate,
        isPublished: true,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        type: kind,
        template: cleanTemplate,
        isPublished: true,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    }

    const label = kind === 'service' ? 'Layanan' : 'Produk Digital';
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'UPDATE_SHARE_TEMPLATE',
      entityType: 'share_template',
      entityId: kind,
      summary: `Memperbarui template narasi bagikan untuk ${label}.`,
    });

    return {
      id: kind,
      type: kind,
      template: cleanTemplate,
      isPublished: true,
      updatedBy,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetShareTemplateByAdmin(
  kind: ShareTemplateKind,
  actor: { uid: string; email: string }
): Promise<ShareTemplateDoc> {
  const path = `share_templates/${kind}`;
  const defaultTemplate = getDefaultShareTemplate(kind);
  const updatedBy = (actor.email || actor.uid || 'admin').trim().slice(0, 200);

  try {
    const ref = doc(db, 'share_templates', kind);
    const existing = await getDoc(ref);

    if (existing.exists()) {
      await updateDoc(ref, {
        template: defaultTemplate,
        isPublished: true,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        type: kind,
        template: defaultTemplate,
        isPublished: true,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    }

    const label = kind === 'service' ? 'Layanan' : 'Produk Digital';
    await logAdminActivity({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'RESET_SHARE_TEMPLATE',
      entityType: 'share_template',
      entityId: kind,
      summary: `Mengembalikan template narasi bagikan ${label} ke bawaan default studio.`,
    });

    return {
      id: kind,
      type: kind,
      template: defaultTemplate,
      isPublished: true,
      updatedBy,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}


