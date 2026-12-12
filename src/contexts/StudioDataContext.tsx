import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import {
  INITIAL_FAQS,
  INITIAL_PORTFOLIO,
  INITIAL_SERVICES,
  INITIAL_SITE_SETTINGS,
} from '../data/initialCatalog';
import { INITIAL_DIGITAL_PRODUCTS } from '../data/digitalProducts';
import {
  subscribePublicDigitalProducts,
  subscribePublicFaqs,
  subscribePublicPortfolio,
  subscribePublicServices,
  subscribePublicShareTemplates,
  subscribeSiteSettings,
} from '../services/firestoreService';
import {
  DEFAULT_PRODUCT_SHARE_TEMPLATE,
  DEFAULT_SERVICE_SHARE_TEMPLATE,
  normalizeBrandDisplayText,
} from '../utils/studioLogic';
import type {
  DigitalProductItem,
  FaqItem,
  PortfolioItem,
  ServiceItem,
  ShareTemplateKind,
  SiteSettings,
  ToastNotice,
} from '../types/studio';

interface StudioDataContextValue {
  services: ServiceItem[];
  products: DigitalProductItem[];
  portfolio: PortfolioItem[];
  faqs: FaqItem[];
  siteSettings: SiteSettings;
  shareTemplates: Record<ShareTemplateKind, string>;
  loadingServices: boolean;
  loadingProducts: boolean;
  loadingPortfolio: boolean;
  loadingFaqs: boolean;
  loadingSettings: boolean;
  isCatalogSyncedToFirestore: boolean;
  isProductsSyncedToFirestore: boolean;
  dataError: string | null;
  toasts: ToastNotice[];
  pushToast: (toast: Omit<ToastNotice, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const StudioDataContext = createContext<StudioDataContextValue | null>(null);

export function StudioDataProvider({ children }: { children: React.ReactNode }) {
  const [liveServices, setLiveServices] = useState<ServiceItem[] | null>(null);
  const [liveProducts, setLiveProducts] = useState<DigitalProductItem[] | null>(null);
  const [livePortfolio, setLivePortfolio] = useState<PortfolioItem[] | null>(null);
  const [liveFaqs, setLiveFaqs] = useState<FaqItem[] | null>(null);
  const [liveSettings, setLiveSettings] = useState<SiteSettings | null>(null);
  const [liveShareTemplates, setLiveShareTemplates] = useState<Record<ShareTemplateKind, string>>({
    product: DEFAULT_PRODUCT_SHARE_TEMPLATE,
    service: DEFAULT_SERVICE_SHARE_TEMPLATE,
  });

  const [loadingServices, setLoadingServices] = useState(true);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [loadingPortfolio, setLoadingPortfolio] = useState(true);
  const [loadingFaqs, setLoadingFaqs] = useState(true);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  useEffect(() => {
    let settingsSettled = false;
    const settleSettings = () => {
      if (!settingsSettled) {
        settingsSettled = true;
        setLoadingSettings(false);
      }
    };
    // Resilience fallback so visitors are never blocked if Firestore is unreachable/offline
    const settingsTimeout = window.setTimeout(settleSettings, 3500);

    const unsubServices = subscribePublicServices(
      (items) => {
        setLiveServices(items);
        setLoadingServices(false);
      },
      () => {
        setLoadingServices(false);
        setDataError('Sebagian data katalog sedang menggunakan mode pratinjau katalog awal.');
      }
    );

    const unsubProducts = subscribePublicDigitalProducts(
      (items) => {
        setLiveProducts(items);
        setLoadingProducts(false);
      },
      () => {
        setLoadingProducts(false);
      }
    );

    const unsubPortfolio = subscribePublicPortfolio(
      (items) => {
        setLivePortfolio(items);
        setLoadingPortfolio(false);
      },
      () => {
        setLoadingPortfolio(false);
      }
    );

    const unsubFaqs = subscribePublicFaqs(
      (items) => {
        setLiveFaqs(items);
        setLoadingFaqs(false);
      },
      () => {
        setLoadingFaqs(false);
      }
    );

    const unsubSettings = subscribeSiteSettings(
      (settings) => {
        setLiveSettings(settings);
        settleSettings();
      },
      () => {
        // Fallback to initial settings silently
        settleSettings();
      }
    );

    const unsubShareTemplates = subscribePublicShareTemplates(
      (templates) => {
        setLiveShareTemplates(templates);
      },
      () => {
        // Silently keep default templates when offline or unconfigured
      }
    );

    return () => {
      window.clearTimeout(settingsTimeout);
      unsubServices();
      unsubProducts();
      unsubPortfolio();
      unsubFaqs();
      unsubSettings();
      unsubShareTemplates();
    };
  }, []);

  const pushToast = useCallback((toast: Omit<ToastNotice, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Once migrated to Firestore (or once Firestore documents exist), read strictly from Firestore
  // so drafting or deleting items in Admin is reflected immediately without static fallback.
  const isServicesLive =
    Boolean(liveSettings?.servicesMigrated) || (liveServices !== null && liveServices.length > 0);
  const isProductsLive =
    Boolean(liveSettings?.productsMigrated) || (liveProducts !== null && liveProducts.length > 0);
  const isPortfolioLive =
    Boolean(liveSettings?.portfolioMigrated) || (livePortfolio !== null && livePortfolio.length > 0);
  const isFaqsLive =
    Boolean(liveSettings?.faqsMigrated) || (liveFaqs !== null && liveFaqs.length > 0);

  const services = isServicesLive ? liveServices ?? [] : INITIAL_SERVICES;
  const products = isProductsLive ? liveProducts ?? [] : INITIAL_DIGITAL_PRODUCTS;
  const portfolio = isPortfolioLive ? livePortfolio ?? [] : INITIAL_PORTFOLIO;

  const rawFaqs = isFaqsLive ? liveFaqs ?? [] : INITIAL_FAQS;
  const faqs = useMemo(
    () =>
      rawFaqs.map((item) => ({
        ...item,
        question: normalizeBrandDisplayText(item.question),
        answer: normalizeBrandDisplayText(item.answer),
      })),
    [rawFaqs]
  );

  const rawSettings = liveSettings ?? INITIAL_SITE_SETTINGS;
  const siteSettings = useMemo<SiteSettings>(
    () => ({
      ...rawSettings,
      studioName: normalizeBrandDisplayText(rawSettings.studioName),
      heroHeadline: normalizeBrandDisplayText(rawSettings.heroHeadline),
      heroSubheadline: normalizeBrandDisplayText(rawSettings.heroSubheadline),
      aboutSummary: normalizeBrandDisplayText(rawSettings.aboutSummary),
      aboutMission: rawSettings.aboutMission
        ? normalizeBrandDisplayText(rawSettings.aboutMission)
        : rawSettings.aboutMission,
    }),
    [rawSettings]
  );

  return (
    <StudioDataContext.Provider
      value={{
        services,
        products,
        portfolio,
        faqs,
        siteSettings,
        shareTemplates: liveShareTemplates,
        loadingServices,
        loadingProducts,
        loadingPortfolio,
        loadingFaqs,
        loadingSettings,
        isCatalogSyncedToFirestore: isServicesLive,
        isProductsSyncedToFirestore: isProductsLive,
        dataError,
        toasts,
        pushToast,
        dismissToast,
      }}
    >
      {children}
    </StudioDataContext.Provider>
  );
}

export function useStudioData(): StudioDataContextValue {
  const ctx = useContext(StudioDataContext);
  if (!ctx) {
    throw new Error('useStudioData must be used inside StudioDataProvider');
  }
  return ctx;
}
