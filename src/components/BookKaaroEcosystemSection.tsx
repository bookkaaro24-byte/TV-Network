import React from 'react';
import {
  Building2,
  ExternalLink,
  Gift,
  Home,
  MapPin,
  ShieldCheck,
  Store,
  Wrench,
} from 'lucide-react';
import iksaMartLogo from '../assets/images/iksa_mart_logo_1795606161048.jpg';

const BOOKKAARO_FEATURES = [
  {
    icon: Home,
    title: 'Holiday Homes & Stays',
    description:
      'Book verified vacation rentals, serviced apartments, guest houses, farmhouses, and villas in Murree, Hunza, Islamabad, Lahore & Jhelum.',
    accentClass: 'text-emerald-400',
  },
  {
    icon: Wrench,
    title: 'Home & Lifestyle Services',
    description:
      'Trusted on-demand AC repair, electricians, plumbers, deep cleaning, salons & spas, catering, and personal drivers.',
    accentClass: 'text-cyan-400',
  },
  {
    icon: Store,
    title: 'BookKaaro Marketplace',
    description:
      'Search, compare transparent pricing, and book verified local services, tours, events, and everyday utilities seamlessly.',
    accentClass: 'text-emerald-400',
  },
  {
    icon: Building2,
    title: 'Vendor & Property Tools',
    description:
      'Built-in CRM, direct lead generation, booking management, and property co-hosting tools—free for 90 days for local pros and businesses.',
    accentClass: 'text-indigo-400',
  },
];

const IKSA_CATEGORIES = [
  'Electronics & Tech',
  'Vehicles & Auto',
  'Property & Stays',
  'Home & Furniture',
  'Fashion & Beauty',
  'Sports & Digital Goods',
];

export const BookKaaroEcosystemSection: React.FC = () => {
  return (
    <section
      id="ecosystem-marketplace"
      aria-label="BookKaaro Marketplace and IKSA Mart Ecosystem"
      className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-950 via-[#08101c] to-[#0a131f] p-4 sm:p-6 lg:p-7 shadow-2xl space-y-5"
    >
      {/* Top Ecosystem Meta Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold tracking-wider uppercase text-emerald-400">
            BookKaaro Digital Ecosystem
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-medium text-cyan-300">
            Both Apps Are Free to Use
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Serving Islamabad, Lahore, Murree, Hunza, Karachi &amp; across Pakistan</span>
        </div>
      </div>

      {/* Main 2-Column Ecosystem Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT CARD: BOOKKAARO MARKETPLACE */}
        <article className="lg:col-span-7 flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-6 space-y-5">
          <div className="space-y-4">
            {/* Brand Header */}
            <div className="flex items-start gap-3.5">
              <div className="w-16 h-16 sm:w-18 sm:h-18 rounded-xl bg-white border border-slate-700/60 p-1.5 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                <img
                  src="/assets/branding/bookkaaro-icon.png"
                  alt="BookKaaro Marketplace logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                    BookKaaro Marketplace
                  </h2>
                  <span className="text-xs font-mono text-cyan-400">bookkaaro.com</span>
                  <span className="text-xs text-slate-600" aria-hidden="true">·</span>
                  <span className="text-xs font-semibold text-emerald-400">Free App</span>
                </div>

                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  All-in-one digital marketplace connecting customers with verified local service
                  professionals, curated holiday homes, stays, and travel experiences. Operated by{' '}
                  <strong className="text-white font-semibold">
                    Global Glory by Sehrash Holiday Homes SMC Pvt Ltd.
                  </strong>
                </p>
              </div>
            </div>

            {/* 90 Days Free Highlight Banner */}
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-3 flex items-start gap-3">
              <Gift className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs sm:text-[13px] text-emerald-100 leading-relaxed">
                <strong className="text-emerald-300 font-bold">
                  Free for 90 Days for All Businesses &amp; Service Providers:
                </strong>{' '}
                BookKaaro is completely free for users, and BookKaaro Marketplace offers{' '}
                <strong className="text-white font-semibold">90 days free access</strong> for all
                businesses, property hosts, and service providers to list services and grow bookings.
              </p>
            </div>

            {/* 2x2 Feature Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {BOOKKAARO_FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.title}
                    className="rounded-xl border border-slate-800/90 bg-slate-950/65 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className={`w-4 h-4 shrink-0 ${feat.accentClass}`} />
                      <h3 className="text-xs sm:text-sm font-bold text-white">{feat.title}</h3>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">{feat.description}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Card Footer CTA */}
          <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              Discover services, stays &amp; bookings at{' '}
              <a
                href="https://bookkaaro.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 hover:text-cyan-300 font-medium hover:underline"
              >
                https://bookkaaro.com
              </a>
            </p>
            <a
              href="https://bookkaaro.com"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 shadow-lg shadow-emerald-950/40"
            >
              <span>Visit BookKaaro Marketplace</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </article>

        {/* RIGHT CARD: IKSA MART */}
        <article className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-6 space-y-5">
          <div className="space-y-4">
            {/* Brand Header */}
            <div className="flex items-start gap-3.5">
              <div className="w-16 h-16 sm:w-18 sm:h-18 rounded-xl bg-white border border-slate-700/60 p-1.5 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                <img
                  src={iksaMartLogo}
                  alt="IKSA Mart logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                    IKSA Mart
                  </h2>
                  <span className="text-xs font-mono text-cyan-400">iksamart.com</span>
                  <span className="text-xs text-slate-600" aria-hidden="true">·</span>
                  <span className="text-xs font-semibold text-emerald-400">Free App</span>
                </div>

                <p className="text-xs font-semibold text-emerald-400 leading-snug">
                  Deal Banao, Aor Bech Do · Buy with Confidence. Sell with Trust.
                </p>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              IKSA Mart is a <strong className="text-white font-semibold">free</strong>{' '}
              peer-to-peer and multi-vendor online marketplace for buying and selling new and
              pre-owned products across Pakistan—built around fair pricing, verified sellers, and
              safe trading.
            </p>

            {/* Safety & Verification Box */}
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/65 p-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-xs sm:text-sm font-bold text-white">
                  Free to Browse, List &amp; Trade Safely
                </h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Features seller trust metrics, verified vendor badges, SafeMeet guidelines for
                secure meetups, and smart filters by city, price range, brand, and condition.
              </p>
            </div>

            {/* Popular Marketplace Categories */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-400">
                Popular Marketplace Categories
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {IKSA_CATEGORIES.map((category) => (
                  <a
                    key={category}
                    href="https://iksamart.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-2 rounded-lg border border-slate-800 bg-slate-950/60 hover:bg-slate-800/80 hover:border-emerald-500/40 text-xs font-medium text-slate-200 hover:text-white transition-colors truncate text-center"
                    title={`Browse ${category} on IKSA Mart`}
                  >
                    {category}
                  </a>
                ))}
              </div>
            </div>
          </div>

          {/* Card Footer CTA */}
          <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <a
              href="https://iksamart.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium hover:underline truncate"
            >
              https://iksamart.com
            </a>
            <a
              href="https://iksamart.com"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 shadow-lg shadow-emerald-950/40"
            >
              <span>Visit IKSA Mart</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </article>
      </div>
    </section>
  );
};
