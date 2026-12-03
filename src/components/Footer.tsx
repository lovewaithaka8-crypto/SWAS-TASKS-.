import type { PlatformGlobalSettings, PublicRoute } from '../types/marketplace';

interface FooterProps {
  onNavigate: (route: PublicRoute) => void;
  onOpenPolicy?: (slug?: string) => void;
  platformSettings?: PlatformGlobalSettings;
}

export function Footer({ onNavigate, onOpenPolicy, platformSettings }: FooterProps) {
  const year = new Date().getFullYear();
  const siteName = (platformSettings?.siteName || 'SWAS TASKS').trim() || 'SWAS TASKS';
  const officialEmail = (platformSettings?.officialEmail || 'swastaskorg@gmail.com').trim() || 'swastaskorg@gmail.com';
  const tagline =
    (platformSettings?.tagline || '').trim() ||
    'A two-sided task marketplace connecting clients who need work done with workers ready to deliver.';

  const openDoc = (slug: string, fallback: PublicRoute) => {
    if (onOpenPolicy) {
      onOpenPolicy(slug);
    } else {
      onNavigate(fallback);
    }
  };

  return (
    <footer className="mt-20 swas-footer text-[#dce7f5]">
      <div className="max-w-[1160px] mx-auto px-5 py-12 grid grid-cols-1 md:grid-cols-4 gap-8">
        <div className="md:col-span-1">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="font-display text-[20px] font-bold tracking-tight text-white cursor-pointer"
          >
            {siteName}
          </button>
          <p className="mt-3 text-[12px] font-normal text-[#a9bcd3] leading-relaxed max-w-xs">
            {tagline}
          </p>
        </div>

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8faac9] mb-3">
            Explore
          </h3>
          <div className="flex flex-col items-start gap-2 text-[14px] font-medium text-[#dce7f5]">
            <button type="button" onClick={() => onNavigate('about')} className="hover:text-white transition-colors cursor-pointer">
              About Us
            </button>
            <button type="button" onClick={() => onNavigate('how')} className="hover:text-white transition-colors cursor-pointer">
              How It Works
            </button>
            <button type="button" onClick={() => onNavigate('tasks')} className="hover:text-white transition-colors cursor-pointer">
              Browse Tasks
            </button>
            <button type="button" onClick={() => openDoc('', 'policies')} className="hover:text-white transition-colors cursor-pointer">
              Policies & Legal Centre
            </button>
          </div>
        </div>

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8faac9] mb-3">
            Policies
          </h3>
          <div className="flex flex-col items-start gap-2 text-[14px] font-medium text-[#dce7f5]">
            <button type="button" onClick={() => openDoc('terms-and-conditions', 'terms')} className="hover:text-white transition-colors cursor-pointer">
              Terms & Conditions
            </button>
            <button type="button" onClick={() => openDoc('privacy', 'privacy')} className="hover:text-white transition-colors cursor-pointer">
              Privacy Policy
            </button>
            <button type="button" onClick={() => openDoc('user-conduct', 'policies')} className="hover:text-white transition-colors cursor-pointer">
              User Conduct Rules
            </button>
            <button type="button" onClick={() => openDoc('withdrawals', 'policies')} className="hover:text-white transition-colors cursor-pointer">
              Earnings & Withdrawals
            </button>
            <button type="button" onClick={() => openDoc('refund', 'refund')} className="hover:text-white transition-colors cursor-pointer">
              Refund Policy
            </button>
            <button type="button" onClick={() => openDoc('appeals', 'policies')} className="hover:text-white transition-colors cursor-pointer">
              Appeals & Enforcement
            </button>
          </div>
        </div>

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8faac9] mb-3">
            Account
          </h3>
          <div className="flex flex-col items-start gap-2 text-[14px] font-medium text-[#dce7f5]">
            <button type="button" onClick={() => onNavigate('login')} className="hover:text-white transition-colors cursor-pointer">
              Sign In
            </button>
            <button type="button" onClick={() => onNavigate('signup')} className="hover:text-white transition-colors cursor-pointer">
              Create Account
            </button>
            <button type="button" onClick={() => onNavigate('contact')} className="hover:text-white transition-colors cursor-pointer">
              Contact Support
            </button>
            <a
              href={`mailto:${officialEmail}`}
              className="text-[13px] text-[#a9bcd3] hover:text-white transition-colors"
            >
              {officialEmail}
            </a>
          </div>
        </div>
      </div>

      <div className="max-w-[1160px] mx-auto px-5 py-5 border-t border-white/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#a9bcd3]">
        <span>© {year} {siteName}. All marketplace records secured via verified accounts.</span>
        <span>
          Official Platform Email:{' '}
          <a href={`mailto:${officialEmail}`} className="text-white hover:underline">
            {officialEmail}
          </a>
        </span>
      </div>
    </footer>
  );
}
