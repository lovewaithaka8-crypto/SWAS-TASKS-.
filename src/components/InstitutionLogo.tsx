import React, { useEffect, useState } from 'react';
import {
  Coins,
  CreditCard,
  Globe,
  Landmark,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { resolveInstitutionLogo } from '../lib/institutionLogos';
import type { FinancialCategory } from '../types/marketplace';

export type InstitutionLogoSize = 'xs' | 'sm' | 'md' | 'lg';

interface InstitutionLogoProps {
  institutionId?: string;
  institutionName?: string;
  category?: FinancialCategory;
  size?: InstitutionLogoSize;
  className?: string;
}

const SIZE_CLASSES: Record<
  InstitutionLogoSize,
  { square: string; wide: string; icon: string; paddingSquare: string; paddingWide: string }
> = {
  xs: {
    square: 'w-8 h-8 rounded-[10px]',
    wide: 'w-11 h-8 rounded-[10px]',
    icon: 'w-4 h-4',
    paddingSquare: 'p-1',
    paddingWide: 'px-1.5 py-1',
  },
  sm: {
    square: 'w-9 h-9 rounded-[12px]',
    wide: 'w-12 h-9 rounded-[12px]',
    icon: 'w-[18px] h-[18px]',
    paddingSquare: 'p-1.5',
    paddingWide: 'px-2 py-1.5',
  },
  md: {
    square: 'w-[44px] h-[44px] sm:w-[50px] sm:h-[50px] rounded-[12px] sm:rounded-[14px]',
    wide: 'w-[58px] h-[44px] sm:w-[70px] sm:h-[50px] rounded-[12px] sm:rounded-[14px]',
    icon: 'w-5 h-5 sm:w-6 sm:h-6',
    paddingSquare: 'p-1.5',
    paddingWide: 'px-2 py-1.5',
  },
  lg: {
    square: 'w-[48px] h-[48px] sm:w-[56px] sm:h-[56px] rounded-[14px] sm:rounded-[15px]',
    wide: 'w-[64px] h-[48px] sm:w-[78px] sm:h-[56px] rounded-[14px] sm:rounded-[15px]',
    icon: 'w-6 h-6',
    paddingSquare: 'p-2',
    paddingWide: 'px-2.5 py-2',
  },
};

function renderFallbackCategoryIcon(category: FinancialCategory, className: string) {
  switch (category) {
    case 'mobile_money':
      return <Smartphone className={className} aria-hidden="true" />;
    case 'payment_gateways':
      return <CreditCard className={className} aria-hidden="true" />;
    case 'cryptocurrency':
      return <Coins className={className} aria-hidden="true" />;
    case 'international_transfers':
      return <Globe className={className} aria-hidden="true" />;
    case 'digital_wallets':
      return <Wallet className={className} aria-hidden="true" />;
    case 'banks':
    default:
      return <Landmark className={className} aria-hidden="true" />;
  }
}

export function InstitutionLogo({
  institutionId,
  institutionName,
  category,
  size = 'md',
  className = '',
}: InstitutionLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const meta = resolveInstitutionLogo(institutionId, institutionName, category);

  useEffect(() => {
    setFailedSrc(null);
  }, [meta.src]);

  const showFallback = !meta.src || failedSrc === meta.src;
  const spec = SIZE_CLASSES[size];

  if (showFallback) {
    return (
      <div
        data-institution-id={meta.institutionId}
        data-logo-fallback="true"
        role="img"
        aria-label={meta.alt}
        title={institutionName || meta.alt}
        className={`${spec.square} ${spec.paddingSquare} bg-[#f3f6fa] border border-[#dce5f0] text-[#42556f] flex items-center justify-center shrink-0 ${className}`}
      >
        {renderFallbackCategoryIcon(meta.fallbackCategory, spec.icon)}
      </div>
    );
  }

  const boxClass = meta.aspect === 'wide' ? `${spec.wide} ${spec.paddingWide}` : `${spec.square} ${spec.paddingSquare}`;

  return (
    <div
      data-institution-id={meta.institutionId}
      data-logo-fallback="false"
      className={`${boxClass} bg-white border border-[#dce5f0] shadow-[0_2px_8px_rgba(16,43,80,0.06)] flex items-center justify-center shrink-0 overflow-hidden ${className}`}
    >
      <img
        src={meta.src!}
        alt={meta.alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailedSrc(meta.src)}
        className="w-full h-full object-contain select-none"
      />
    </div>
  );
}
