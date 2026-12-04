import React from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  FileText,
  Scale,
  Info,
  Mail,
  Tv,
  Globe,
  ExternalLink,
} from 'lucide-react';

export type LegalPageSlug = 'about' | 'privacy' | 'terms' | 'dmca';

interface LegalAndInfoPagesProps {
  activePage: LegalPageSlug;
  onSelectPage: (page: LegalPageSlug) => void;
  onBackToNetwork: () => void;
  networkName?: string;
  tagline?: string;
  contactEmail?: string;
}

const PAGE_TABS: Array<{ id: LegalPageSlug; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'about', label: 'About Network', icon: Info },
  { id: 'privacy', label: 'Privacy Policy', icon: ShieldCheck },
  { id: 'terms', label: 'Terms of Service', icon: FileText },
  { id: 'dmca', label: 'DMCA & Copyright', icon: Scale },
];

export const LegalAndInfoPages: React.FC<LegalAndInfoPagesProps> = ({
  activePage,
  onSelectPage,
  onBackToNetwork,
  networkName = 'Book Kaaro TV Network',
  tagline = 'Learn • Entertain • Enjoy',
  contactEmail = 'bookkaaro24@gmail.com',
}) => {
  const siteHost = typeof window !== 'undefined' ? window.location.hostname : 'bookkaaro.tv';
  const siteOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://bookkaaro.tv';
  const lastUpdated = 'April 2026';

  return (
    <div className="min-h-screen bg-[#04060c] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#070a12]/95 backdrop-blur-md border-b border-slate-800 px-4 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToNetwork}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Live TV</span>
            </button>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-red-600 flex items-center justify-center">
                <Tv className="w-4 h-4 text-white" />
              </div>
              <span className="font-extrabold text-sm tracking-wide uppercase text-white">
                {networkName}
              </span>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5" aria-label="Network Information Pages">
            {PAGE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activePage === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectPage(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    isActive
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-8 py-10">
        {activePage === 'about' && (
          <article className="space-y-8">
            <header className="border-b border-slate-800 pb-6 space-y-2">
              <div className="text-xs font-mono uppercase tracking-widest text-red-400">
                Network Overview
              </div>
              <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
                About {networkName}
              </h1>
              <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
                {tagline}. A cloud-native digital television network delivering 24/7 linear channels,
                regional news &amp; cultural programming, free-to-air global sports streams, and curated on-demand programming.
              </p>
            </header>

            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-2.5">
                <h2 className="text-base font-bold text-white">Our Original Flagship Channels</h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  We operate four original flagship linear broadcast channels built around entrepreneurship
                  (BIZ KAARO), technology and culture (ENT KAARO), live sporting analysis (SPORTS KAARO),
                  and curated cinema &amp; documentary showcases (MOVIES KAARO).
                </p>
              </div>
              <div className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-2.5">
                <h2 className="text-base font-bold text-white">Adaptive Streaming &amp; Free-to-Air Access</h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Our player uses HTTP Live Streaming (HLS) Adaptive Bitrate technology alongside manual quality
                  selection so viewers on fiber, 4G, or low-bandwidth mobile connections can watch smoothly
                  without buffering interruptions.
                </p>
              </div>
            </section>

            <section className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-white">Editorial &amp; Public Broadcast Standards</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Alongside our original channels and user-ingested studio feeds, our Free Digital TV directory
                indexes publicly available, official Free-Ad-Supported Streaming TV (FAST) and free-to-air
                broadcast streams across Pakistan, India, and international sports, news, and documentary
                broadcasters. Every listed stream links back to the broadcaster&apos;s official public HLS
                manifest and includes station attribution.
              </p>
            </section>

            <section className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-white">Contact &amp; Network Operations</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                For partnership inquiries, broadcaster feed submissions, viewer support, advertising sponsorship,
                or legal and compliance notices, contact our operations team directly:
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1 text-sm">
                <a
                  href={`mailto:${contactEmail}`}
                  className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 font-semibold"
                >
                  <Mail className="w-4 h-4" />
                  <span>{contactEmail}</span>
                </a>
                <span className="inline-flex items-center gap-2 text-slate-400">
                  <Globe className="w-4 h-4" />
                  <span>{siteHost}</span>
                </span>
              </div>
            </section>
          </article>
        )}

        {activePage === 'privacy' && (
          <article className="space-y-7 text-sm text-slate-300 leading-relaxed">
            <header className="border-b border-slate-800 pb-6 space-y-2">
              <div className="text-xs font-mono uppercase tracking-widest text-emerald-400">
                Last Updated: {lastUpdated}
              </div>
              <h1 className="text-3xl font-black text-white tracking-tight">Privacy Policy</h1>
              <p className="text-slate-400">
                Applies to {networkName} ({siteOrigin}) and all public channel views and broadcast tools.
              </p>
            </header>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-white">1. Information We Collect</h2>
              <p>
                When you browse or watch channels on {networkName}, our servers automatically receive standard
                technical request logs such as browser type, device viewport, IP address (used for rate limiting
                and abuse prevention), requested channel URL, and stream playback diagnostics stored locally in
                your browser (localStorage / IndexedDB) to remember your preferred channel, quality setting,
                volume, and playback preferences.
              </p>
              <p>
                If you optionally sign in with an account or Google Drive integration, we process only the
                authentication identifier, display name, and email address required to store your custom channels,
                favorites, and uploaded broadcasts securely via Firebase Authentication and Cloud Firestore.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-white">2. Google AdSense &amp; Advertising Cookies</h2>
              <p>
                {networkName} may display advertisements served by Google AdSense and accredited third-party
                advertising networks on our web pages.
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
                <li>
                  Third-party vendors, including Google, use cookies (including the Google DoubleClick DART cookie)
                  to serve ads based on a user&apos;s prior visits to {siteHost} or other websites on the Internet.
                </li>
                <li>
                  Google&apos;s use of advertising cookies enables it and its partners to serve ads to users based on
                  their visit to this site and/or other sites on the Internet.
                </li>
                <li>
                  Users may opt out of personalized advertising at any time by visiting{' '}
                  <a
                    href="https://adssettings.google.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                  >
                    <span>Google Ads Settings</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  or by visiting{' '}
                  <a
                    href="https://www.aboutads.info/choices/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                  >
                    <span>www.aboutads.info</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  .
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-white">3. Third-Party Streams &amp; External Media</h2>
              <p>
                Live public television streams listed in our directory are delivered through our SSRF-hardened
                streaming relay or directly from the publisher&apos;s CDN. Upstream CDN providers may observe standard
                HTTP request headers necessary to deliver video segments. We do not sell, rent, or trade viewer
                personal information to data brokers.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-white">4. Your Privacy Rights (GDPR / CCPA)</h2>
              <p>
                Depending on your jurisdiction, you have the right to request access to, correction of, or deletion
                of any personal account data associated with your sign-in, and the right to opt out of personalized
                cookies through your browser settings or Google Ads Settings. To submit a data request, email{' '}
                <a href={`mailto:${contactEmail}`} className="text-cyan-400 hover:underline">
                  {contactEmail}
                </a>
                .
              </p>
            </section>
          </article>
        )}

        {activePage === 'terms' && (
          <article className="space-y-7 text-sm text-slate-300 leading-relaxed">
            <header className="border-b border-slate-800 pb-6 space-y-2">
              <div className="text-xs font-mono uppercase tracking-widest text-blue-400">
                Effective Date: {lastUpdated}
              </div>
              <h1 className="text-3xl font-black text-white tracking-tight">Terms of Service</h1>
              <p className="text-slate-400">
                Governing access to and use of {networkName} ({siteHost}).
              </p>
            </header>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-white">1. Acceptance of Terms</h2>
              <p>
                By accessing or streaming content on {networkName}, you agree to be bound by these Terms of Service
                and all applicable copyright, telecommunications, and digital media laws.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-white">2. Permitted Use &amp; Broadcast Restrictions</h2>
              <p>
                Original programming and platform interfaces on {networkName} are provided for lawful personal and
                authorized studio evaluation use. Users who upload media files or enter custom RTMP/HLS/YouTube stream
                URLs represent and warrant that they hold all necessary broadcast, synchronization, and public
                performance rights for that media.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-white">3. Public Free-to-Air &amp; FAST Streams</h2>
              <p>
                Third-party channels indexed in the directory remain the exclusive property and editorial responsibility
                of their respective broadcasters. Availability, geographic reach, and schedule accuracy depend on each
                broadcaster&apos;s public upstream feed and may change without prior notice.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-white">4. Disclaimer &amp; Limitation of Liability</h2>
              <p>
                {networkName} is provided on an &ldquo;as-is&rdquo; and &ldquo;as-available&rdquo; basis. While we
                engineer automated failover and adaptive streaming safeguards, we do not guarantee uninterrupted
                availability of third-party upstream feeds and shall not be liable for indirect or consequential damages
                arising from stream outages or third-party content.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold text-white">5. Contact</h2>
              <p>
                Questions regarding these Terms may be directed to{' '}
                <a href={`mailto:${contactEmail}`} className="text-cyan-400 hover:underline">
                  {contactEmail}
                </a>
                .
              </p>
            </section>
          </article>
        )}

        {activePage === 'dmca' && (
          <article className="space-y-7 text-sm text-slate-300 leading-relaxed">
            <header className="border-b border-slate-800 pb-6 space-y-2">
              <div className="text-xs font-mono uppercase tracking-widest text-amber-400">
                17 U.S.C. § 512 Compliance Notice
              </div>
              <h1 className="text-3xl font-black text-white tracking-tight">DMCA &amp; Copyright Policy</h1>
              <p className="text-slate-400">
                Intellectual property protection and expedited takedown procedures for {networkName}.
              </p>
            </header>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-white">Copyright Respect &amp; Stream Indexing</h2>
              <p>
                {networkName} respects the intellectual property rights of broadcasters, content creators, leagues, and
                publishers worldwide. Publicly accessible Free-to-Air and FAST television channels listed on this site
                reference publicly distributed upstream manifests owned by their respective networks. If you are a rights
                holder and believe any stream, uploaded video, image, or artwork hosted or indexed on {siteHost}{' '}
                infringes your copyright or exceeds licensed distribution territory, we will promptly remove or restrict it.
              </p>
            </section>

            <section className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-3">
              <h2 className="text-base font-bold text-white">How to Submit a DMCA Takedown Notice</h2>
              <p>Please send a written notification containing all of the following elements under 17 U.S.C. § 512(c)(3):</p>
              <ol className="list-decimal pl-5 space-y-1.5 text-slate-300">
                <li>Identification of the copyrighted work claimed to have been infringed.</li>
                <li>Identification of the channel number, stream URL, or specific page URL requested for removal.</li>
                <li>Your full legal name, organization, physical address, telephone number, and email address.</li>
                <li>
                  A statement that you have a good-faith belief that use of the material is not authorized by the
                  copyright owner, its agent, or the law.
                </li>
                <li>
                  A statement under penalty of perjury that the information in your notice is accurate and that you are
                  the copyright owner or authorized to act on the owner&apos;s behalf, signed physically or electronically.
                </li>
              </ol>
            </section>

            <section className="bg-[#090d16] border border-slate-800 rounded-xl p-6 space-y-2">
              <h2 className="text-base font-bold text-white">Designated Copyright Agent</h2>
              <p className="text-slate-300">
                Copyright Compliance Officer · {networkName}
              </p>
              <p>
                Email:{' '}
                <a href={`mailto:${contactEmail}?subject=DMCA%20Notice%20-%20${encodeURIComponent(siteHost)}`} className="text-cyan-400 hover:underline font-semibold">
                  {contactEmail}
                </a>
              </p>
              <p className="text-xs text-slate-400 pt-1">
                Verified takedown requests are reviewed and acted upon within 24–48 hours.
              </p>
            </section>
          </article>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-800 bg-[#070a12] px-4 sm:px-8 py-6 text-xs text-slate-400">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <span>© 2026 {networkName}. All rights reserved.</span>
          <div className="flex flex-wrap items-center gap-4">
            {PAGE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectPage(t.id)}
                className={`hover:text-white transition-colors ${activePage === t.id ? 'text-white font-semibold' : ''}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
};
