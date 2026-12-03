import type { FinancialCategory } from '../types/marketplace';

export type LogoAspectRatio = 'square' | 'wide';

export interface InstitutionLogoRegistryEntry {
  assetPath: string;
  alt: string;
  aspect: LogoAspectRatio;
  sourceNote: string;
}

/**
 * Central mapping of institution IDs to verified official logo assets in /public/institutions/.
 * Lookup is strictly keyed by institution ID (never display name) so renaming an institution
 * in Firestore or Admin Finance Control will never break its logo path.
 */
export const INSTITUTION_LOGO_REGISTRY: Record<string, InstitutionLogoRegistryEntry> = {
  // Mobile Money
  ke_mpesa: {
    assetPath: '/institutions/mpesa.svg',
    alt: 'M-Pesa Safaricom official logo',
    aspect: 'wide',
    sourceNote: 'Official M-Pesa vector asset (Wikimedia Commons)',
  },
  tz_mpesa: {
    assetPath: '/institutions/mpesa.svg',
    alt: 'M-Pesa official logo',
    aspect: 'wide',
    sourceNote: 'Official M-Pesa vector asset (Wikimedia Commons)',
  },
  ke_airtel: {
    assetPath: '/institutions/airtel-money.svg',
    alt: 'Airtel Money Kenya official logo',
    aspect: 'square',
    sourceNote: 'Official Airtel Africa vector asset (Wikimedia Commons)',
  },
  ug_airtel: {
    assetPath: '/institutions/airtel-money.svg',
    alt: 'Airtel Money Uganda official logo',
    aspect: 'square',
    sourceNote: 'Official Airtel Africa vector asset (Wikimedia Commons)',
  },
  tz_airtel: {
    assetPath: '/institutions/airtel-money.svg',
    alt: 'Airtel Money Tanzania official logo',
    aspect: 'square',
    sourceNote: 'Official Airtel Africa vector asset (Wikimedia Commons)',
  },
  rw_airtel: {
    assetPath: '/institutions/airtel-money.svg',
    alt: 'Airtel Money Rwanda official logo',
    aspect: 'square',
    sourceNote: 'Official Airtel Africa vector asset (Wikimedia Commons)',
  },

  // Kenyan & Regional Banks
  ke_equity: {
    assetPath: '/institutions/equity-bank.png',
    alt: 'Equity Bank Kenya official logo',
    aspect: 'square',
    sourceNote: 'Official Equity Group logo (Wikimedia Commons)',
  },
  ug_equity: {
    assetPath: '/institutions/equity-bank.png',
    alt: 'Equity Bank Uganda official logo',
    aspect: 'square',
    sourceNote: 'Official Equity Group logo (Wikimedia Commons)',
  },
  rw_equity: {
    assetPath: '/institutions/equity-bank.png',
    alt: 'Equity Bank Rwanda official logo',
    aspect: 'square',
    sourceNote: 'Official Equity Group logo (Wikimedia Commons)',
  },
  ke_kcb: {
    assetPath: '/institutions/kcb.svg',
    alt: 'KCB Bank Kenya official logo',
    aspect: 'wide',
    sourceNote: 'Official KCB Group corporate vector asset',
  },
  ke_coop: {
    assetPath: '/institutions/cooperative-bank.png',
    alt: 'Co-operative Bank of Kenya official logo',
    aspect: 'wide',
    sourceNote: 'Official Co-operative Bank of Kenya brand asset (co-opbank.co.ke)',
  },
  ke_ncba: {
    assetPath: '/institutions/ncba.svg',
    alt: 'NCBA Bank Kenya official logo',
    aspect: 'wide',
    sourceNote: 'Official NCBA Group vector asset (ncbagroup.com)',
  },
  ke_absa: {
    assetPath: '/institutions/absa.svg',
    alt: 'Absa Bank Kenya official logo',
    aspect: 'square',
    sourceNote: 'Official Absa vector asset (Wikimedia Commons)',
  },
  ug_absa: {
    assetPath: '/institutions/absa.svg',
    alt: 'Absa Bank Uganda official logo',
    aspect: 'square',
    sourceNote: 'Official Absa vector asset (Wikimedia Commons)',
  },
  ke_scb: {
    assetPath: '/institutions/standard-chartered.svg',
    alt: 'Standard Chartered Kenya official logo',
    aspect: 'wide',
    sourceNote: 'Official Standard Chartered 2021 vector asset (Wikimedia Commons)',
  },
  ke_dtb: {
    assetPath: '/institutions/dtb.png',
    alt: 'Diamond Trust Bank (DTB) official logo',
    aspect: 'wide',
    sourceNote: 'Official Diamond Trust Bank logo (dtbafrica.com)',
  },
  ke_family: {
    assetPath: '/institutions/family-bank.png',
    alt: 'Family Bank Kenya official logo',
    aspect: 'square',
    sourceNote: 'Official Family Bank Kenya brand icon (familybank.co.ke)',
  },

  // Payment Gateways
  gw_paystack: {
    assetPath: '/institutions/paystack.svg',
    alt: 'Paystack official logo',
    aspect: 'wide',
    sourceNote: 'Official Paystack vector asset (Wikimedia Commons)',
  },
  gw_flutterwave: {
    assetPath: '/institutions/flutterwave.png',
    alt: 'Flutterwave official logo',
    aspect: 'square',
    sourceNote: 'Official Flutterwave brand icon (flutterwave.com)',
  },
  gw_stripe: {
    assetPath: '/institutions/stripe.svg',
    alt: 'Stripe Connect official logo',
    aspect: 'wide',
    sourceNote: 'Official Stripe vector asset (Wikimedia Commons)',
  },

  // Cryptocurrency
  crypto_binance: {
    assetPath: '/institutions/binance-pay.svg',
    alt: 'Binance Pay official logo',
    aspect: 'square',
    sourceNote: 'Official Binance vector mark (Wikimedia Commons)',
  },
  crypto_usdt: {
    assetPath: '/institutions/tether-usdt.svg',
    alt: 'Tether (USDT) official logo',
    aspect: 'square',
    sourceNote: 'Official Tether USDT vector emblem',
  },

  // International Transfers
  intl_swift: {
    assetPath: '/institutions/swift.svg',
    alt: 'SWIFT International Bank Wire official logo',
    aspect: 'wide',
    sourceNote: 'Official SWIFT 2023 vector asset (Wikimedia Commons)',
  },
};

export interface ResolvedInstitutionLogo {
  institutionId: string;
  src: string | null;
  alt: string;
  aspect: LogoAspectRatio;
  isFallback: boolean;
  fallbackCategory: FinancialCategory;
}

export function inferCategoryFromInstitutionId(
  institutionId?: string,
  explicitCategory?: FinancialCategory
): FinancialCategory {
  if (explicitCategory) return explicitCategory;
  const id = (institutionId || '').toLowerCase();
  if (id.includes('mpesa') || id.includes('airtel') || id.includes('mtn') || id.includes('mixx')) {
    return 'mobile_money';
  }
  if (id.startsWith('gw_') || id.includes('paystack') || id.includes('flutterwave') || id.includes('stripe')) {
    return 'payment_gateways';
  }
  if (id.startsWith('crypto_') || id.includes('binance') || id.includes('usdt')) {
    return 'cryptocurrency';
  }
  if (id.startsWith('intl_') || id.includes('swift')) {
    return 'international_transfers';
  }
  if (id.startsWith('dw_') || id.includes('apple_pay')) {
    return 'digital_wallets';
  }
  return 'banks';
}

export function resolveInstitutionLogo(
  institutionId?: string,
  institutionName?: string,
  category?: FinancialCategory
): ResolvedInstitutionLogo {
  const normalizedId = (institutionId || '').trim();
  const entry = normalizedId ? INSTITUTION_LOGO_REGISTRY[normalizedId] : undefined;
  const fallbackCategory = inferCategoryFromInstitutionId(normalizedId, category);

  if (entry) {
    return {
      institutionId: normalizedId,
      src: entry.assetPath,
      alt: institutionName ? `${institutionName} logo` : entry.alt,
      aspect: entry.aspect,
      isFallback: false,
      fallbackCategory,
    };
  }

  return {
    institutionId: normalizedId || 'unknown',
    src: null,
    alt: institutionName ? `${institutionName} institution icon` : 'Financial institution icon',
    aspect: 'square',
    isFallback: true,
    fallbackCategory,
  };
}
