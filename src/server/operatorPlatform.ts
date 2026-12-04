import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type {
  BroadcasterFeedLicense,
  ChannelWorkerAssignment,
  OperatorPlatformPublicState,
  SaasOperatorTenant,
  SaasPlanTier,
  SaasTenantStatus,
  SsaiBreakWindow,
  SubscriberAccount,
  SubscriberAccountStatus,
  SubscriptionBouquet,
  TranscodingWorkerNode,
  WorkerNodeStatus,
} from '../types/broadcast';
import { FREE_DIGITAL_CHANNELS } from '../data/freeChannelsCatalog';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';

const execFileAsync = promisify(execFile);

const STREAM_TOKEN_SECRET =
  (process.env.STREAM_TOKEN_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

export interface InternalSubscriberRecord extends SubscriberAccount {
  pinHash: string;
  pinSalt: string;
}

export interface InternalLicenseRecord extends BroadcasterFeedLicense {
  srtPassphraseEncrypted?: string;
}

export interface OperatorPlatformStore {
  enforceCasTokenAuth: boolean;
  tokenTtlMinutes: number;
  currencyPreference: 'INR' | 'USD';
  activeTenantId: string;
  saasTenants: SaasOperatorTenant[];
  bouquets: SubscriptionBouquet[];
  subscribers: InternalSubscriberRecord[];
  nodes: TranscodingWorkerNode[];
  channelWorkers: Record<string, ChannelWorkerAssignment>;
  ssaiBreaks: SsaiBreakWindow[];
  licenses: InternalLicenseRecord[];
  updatedAt: number;
}

export interface VerifiedStreamToken {
  valid: boolean;
  reason?: string;
  subId?: string;
  deviceId?: string;
  channelId?: string;
  maxHeight?: number;
  exp?: number;
}

function hashPin(pin: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(pin || ''), actualSalt, 32).toString('hex');
  return { hash: derived, salt: actualSalt };
}

function verifyPin(pin: string, hash: string, salt: string): boolean {
  if (!pin || !hash || !salt) return false;
  try {
    const derived = crypto.scryptSync(String(pin), salt, 32);
    const stored = Buffer.from(hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function createDefaultBouquets(): SubscriptionBouquet[] {
  return [
    {
      id: 'bouquet-fta-basic',
      name: 'FTA Basic Free',
      tagline: 'Zero-cost essential news, education & local public TV',
      monthlyPriceInr: 0,
      monthlyPriceUsd: 0,
      maxDevices: 1,
      maxResolution: '480p',
      includedCategories: ['News', 'India', 'Tech & AI', 'Knowledge', 'Music'],
      includedChannelIds: ['apex-101', 'apex-102', 'apex-103'],
      isDefaultFree: true,
      isAllAccess: false,
      accentColor: 'slate',
    },
    {
      id: 'bouquet-family-value',
      name: 'Value Family Saver',
      tagline: 'Budget everyday pack: Movies, Entertainment, Kids & News',
      monthlyPriceInr: 49,
      monthlyPriceUsd: 0.99,
      maxDevices: 2,
      maxResolution: '720p',
      includedCategories: [
        'News',
        'India',
        'Entertainment',
        'Movies',
        'Music',
        'Kids',
        'Knowledge',
        'Tech & AI',
        'Lifestyle',
      ],
      includedChannelIds: [
        'apex-101',
        'apex-102',
        'apex-103',
        'apex-104',
        'apex-105',
        'apex-106',
        'apex-107',
        'apex-108',
      ],
      isDefaultFree: false,
      isAllAccess: false,
      accentColor: 'cyan',
    },
    {
      id: 'bouquet-sports-cricket',
      name: 'Cricket & Sports Pass',
      tagline: 'Live cricket, football, Star/Ten/Willow relays + HD news',
      monthlyPriceInr: 99,
      monthlyPriceUsd: 1.49,
      maxDevices: 2,
      maxResolution: '1080p',
      includedCategories: ['Sports', 'News', 'India', 'Entertainment'],
      includedChannelIds: ['apex-101', 'apex-102', 'apex-103', 'apex-104', 'apex-109', 'apex-110'],
      isDefaultFree: false,
      isAllAccess: false,
      accentColor: 'emerald',
    },
    {
      id: 'bouquet-all-hd',
      name: 'Super 100+ HD Pack',
      tagline: 'All 100+ international & Indian channels in 1080p/4K',
      monthlyPriceInr: 149,
      monthlyPriceUsd: 2.49,
      maxDevices: 4,
      maxResolution: '4K',
      includedCategories: ['ALL'],
      includedChannelIds: [],
      isDefaultFree: false,
      isAllAccess: true,
      accentColor: 'amber',
    },
  ];
}

function buildInitialNodes(): TranscodingWorkerNode[] {
  const now = Date.now();
  return [
    {
      id: 'node-gpu-west-1',
      name: 'West GPU Transcoder 01',
      region: 'Mumbai-IN-West',
      hostUrl: 'https://worker-west-01.headend.local:8443',
      engine: 'ffmpeg_nvenc',
      capacityChannels: 30,
      assignedChannelIds: [],
      status: 'online',
      backupNodeId: 'node-qsv-backup-4',
      cpuPercent: 34,
      gpuPercent: 48,
      memoryPercent: 41,
      uptimeSeconds: 432810,
      lastHeartbeatAt: now,
    },
    {
      id: 'node-gpu-south-2',
      name: 'South GPU Transcoder 02',
      region: 'Bengaluru-IN-South',
      hostUrl: 'https://worker-south-02.headend.local:8443',
      engine: 'ffmpeg_nvenc',
      capacityChannels: 30,
      assignedChannelIds: [],
      status: 'online',
      backupNodeId: 'node-qsv-backup-4',
      cpuPercent: 29,
      gpuPercent: 44,
      memoryPercent: 38,
      uptimeSeconds: 389120,
      lastHeartbeatAt: now,
    },
    {
      id: 'node-mediamtx-edge-3',
      name: 'MediaMTX SRT/HLS Edge 03',
      region: 'Singapore-APAC',
      hostUrl: 'https://edge-sg-03.headend.local:8888',
      engine: 'mediamtx',
      capacityChannels: 30,
      assignedChannelIds: [],
      status: 'online',
      backupNodeId: 'node-gpu-west-1',
      cpuPercent: 22,
      gpuPercent: 18,
      memoryPercent: 35,
      uptimeSeconds: 512040,
      lastHeartbeatAt: now,
    },
    {
      id: 'node-qsv-backup-4',
      name: 'Failover QuickSync Node 04',
      region: 'Delhi-NCR-North',
      hostUrl: 'https://worker-north-04.headend.local:8443',
      engine: 'ffmpeg_qsv',
      capacityChannels: 25,
      assignedChannelIds: [],
      status: 'online',
      backupNodeId: 'node-gpu-south-2',
      cpuPercent: 16,
      gpuPercent: 14,
      memoryPercent: 27,
      uptimeSeconds: 618900,
      lastHeartbeatAt: now,
    },
  ];
}

function buildInitialSubscribers(): InternalSubscriberRecord[] {
  const now = Date.now();
  const demoPin = hashPin('1234');
  return [
    {
      id: 'sub-demo-hd-1001',
      subscriberCode: 'DEMO-HD-1001',
      displayName: 'Aarav Cable Household',
      phone: '+91-98200-10011',
      email: 'household1001@subscriber.local',
      smartcardId: 'VC-4091-8821-001',
      bouquetIds: ['bouquet-all-hd'],
      status: 'active',
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      maxDevices: 4,
      activeDevices: [],
      pinConfigured: true,
      pinHash: demoPin.hash,
      pinSalt: demoPin.salt,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sub-demo-sports-2002',
      subscriberCode: 'DEMO-SPORTS-2002',
      displayName: 'Meera Mobile Cricket Pass',
      phone: '+91-98200-20022',
      email: 'cricket2002@subscriber.local',
      smartcardId: 'VC-4091-8821-002',
      bouquetIds: ['bouquet-sports-cricket'],
      status: 'active',
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      maxDevices: 2,
      activeDevices: [],
      pinConfigured: true,
      pinHash: demoPin.hash,
      pinSalt: demoPin.salt,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sub-demo-family-3003',
      subscriberCode: 'DEMO-FAMILY-3003',
      displayName: 'Sharma Family Saver',
      phone: '+91-98200-30033',
      email: 'family3003@subscriber.local',
      smartcardId: 'VC-4091-8821-003',
      bouquetIds: ['bouquet-family-value'],
      status: 'active',
      expiresAt: now + 15 * 24 * 60 * 60 * 1000,
      maxDevices: 2,
      activeDevices: [],
      pinConfigured: true,
      pinHash: demoPin.hash,
      pinSalt: demoPin.salt,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function buildInitialLicenses(): InternalLicenseRecord[] {
  const now = Date.now();
  return [
    {
      id: 'lic-apex-101',
      channelId: 'apex-101',
      channelName: 'Apex Sports Network 1',
      broadcasterName: 'Book Kaaro Sports Rights Desk',
      contractId: 'BKTV-SPRT-2026-101',
      ingestProtocol: 'SRT',
      ingestEndpoint: 'srt://ingest.bookkaaro.tv:10000?mode=caller&latency=2000',
      srtLatencyMs: 2000,
      srtPassphraseConfigured: true,
      drmScheme: 'widevine_fairplay',
      widevineLicenseUrl: 'https://drm.bookkaaro.tv/widevine/license',
      fairplayCertUrl: 'https://drm.bookkaaro.tv/fairplay/cert.der',
      cencKeyId: 'cenc-kid-74a1c802-101',
      keyRotationMinutes: 60,
      lastKeyRotatedAt: now,
      dvbCasOperatorId: '0x4B4B',
      ecmPid: 4101,
      allowedRegions: ['IN', 'US', 'GB', 'INTL'],
      blackoutActive: false,
      expiresAt: now + 365 * 24 * 60 * 60 * 1000,
      status: 'active',
      updatedAt: now,
    },
    {
      id: 'lic-star-sports-1',
      channelId: 'star-sports-1-hd',
      channelName: 'Star Sports 1 HD',
      broadcasterName: 'Star India / JioStar Authorized IRD',
      contractId: 'MSO-JIOSTAR-2026-441',
      ingestProtocol: 'IRD_UDP',
      ingestEndpoint: 'udp://239.10.1.11:5000?overrun_nonfatal=1',
      irdMulticastGroup: '239.10.1.11:5000',
      drmScheme: 'dvb_simulcrypt',
      dvbCasOperatorId: '0x0B00',
      ecmPid: 4504,
      cencKeyId: 'cenc-kid-star-1504',
      keyRotationMinutes: 30,
      lastKeyRotatedAt: now,
      allowedRegions: ['IN'],
      blackoutActive: false,
      expiresAt: now + 180 * 24 * 60 * 60 * 1000,
      status: 'active',
      updatedAt: now,
    },
    {
      id: 'lic-willow-cricket',
      channelId: 'willow-cricket-hd',
      channelName: 'Willow Cricket HD',
      broadcasterName: 'Willow TV International Feed',
      contractId: 'MSO-WILLOW-2026-209',
      ingestProtocol: 'SRT',
      ingestEndpoint: 'srt://srt.willow-feed.example.net:9001?mode=caller&latency=1500',
      srtLatencyMs: 1500,
      srtPassphraseConfigured: true,
      drmScheme: 'cas_token',
      cencKeyId: 'cenc-kid-willow-901',
      keyRotationMinutes: 120,
      lastKeyRotatedAt: now,
      allowedRegions: ['US', 'CA', 'IN', 'INTL'],
      blackoutActive: false,
      expiresAt: now + 240 * 24 * 60 * 60 * 1000,
      status: 'active',
      updatedAt: now,
    },
  ];
}

function buildInitialSaasTenants(): SaasOperatorTenant[] {
  const now = Date.now();
  return [
    {
      id: 'tenant-bookkaaro',
      operatorName: 'Book Kaaro Cable & IPTV',
      networkName: 'Book Kaaro TV Network',
      brandTagline: 'Learn • Entertain • Enjoy',
      appShortName: 'BookKaaroTV',
      contactEmail: 'bookkaaro24@gmail.com',
      cityRegion: 'Mumbai & Pan-India',
      planTier: 'Enterprise 100-CH ₹4,999/mo',
      channelLimit: 100,
      subscriberLimit: 5000,
      activeSubscribers: 3,
      status: 'active',
      accentTheme: 'cyan',
      customDomain: '',
      portalSlug: 'book-kaaro',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tenant-metrofiber',
      operatorName: 'Metro Fiber Networks',
      networkName: 'Metro Fiber Television',
      brandTagline: 'Hyper-Local Gigabit Cable & Sports',
      appShortName: 'MetroTV',
      contactEmail: 'ops@metrofiber.local',
      cityRegion: 'Delhi NCR & North',
      planTier: 'Growth MSO ₹2,499/mo',
      channelLimit: 60,
      subscriberLimit: 1500,
      activeSubscribers: 420,
      status: 'active',
      accentTheme: 'emerald',
      customDomain: '',
      portalSlug: 'metro-fiber',
      createdAt: now - 7 * 24 * 60 * 60 * 1000,
      updatedAt: now,
    },
    {
      id: 'tenant-citylink',
      operatorName: 'CityLink Digital Cable',
      networkName: 'CityLink Home TV',
      brandTagline: 'Local Cable, Movies & Live News',
      appShortName: 'CityLinkTV',
      contactEmail: 'hello@citylinkcable.local',
      cityRegion: 'Pune & West',
      planTier: 'Starter Cable ₹999/mo',
      channelLimit: 25,
      subscriberLimit: 500,
      activeSubscribers: 145,
      status: 'trial',
      accentTheme: 'amber',
      customDomain: '',
      portalSlug: 'citylink-cable',
      createdAt: now - 2 * 24 * 60 * 60 * 1000,
      updatedAt: now,
    },
  ];
}

function getAllKnownChannelsList(): Array<{
  channelId: string;
  channelNumber: number;
  channelName: string;
  category: string;
  streamUrl: string;
}> {
  const own = OWN_CHANNELS_CATALOG.map((c) => ({
    channelId: c.channelId,
    channelNumber: c.channelNumber,
    channelName: c.channelName,
    category: c.category,
    streamUrl: c.streamUrl,
  }));
  const free = FREE_DIGITAL_CHANNELS.map((c) => ({
    channelId: c.id,
    channelNumber: c.channelNumber,
    channelName: c.name,
    category: c.category,
    streamUrl: c.streamUrl,
  }));
  return [...own, ...free].slice(0, 100);
}

export class OperatorPlatformManager {
  private readonly storePath: string;
  private readonly uploadsDir: string;
  private readonly fallbackDir: string;
  private readonly ssaiCacheDir: string;
  private store: OperatorPlatformStore;
  private onBroadcastUpdate?: () => void;

  constructor(opts: {
    uploadsDir: string;
    fallbackDir: string;
    onBroadcastUpdate?: () => void;
  }) {
    this.uploadsDir = opts.uploadsDir;
    this.fallbackDir = opts.fallbackDir;
    this.ssaiCacheDir = path.resolve(opts.uploadsDir, 'ssai_cache');
    this.storePath = path.resolve(opts.uploadsDir, 'cable_operator_platform.json');
    this.onBroadcastUpdate = opts.onBroadcastUpdate;

    if (!fs.existsSync(this.ssaiCacheDir)) {
      fs.mkdirSync(this.ssaiCacheDir, { recursive: true });
    }

    this.store = this.loadStore();
    if (Object.keys(this.store.channelWorkers).length === 0) {
      this.rebalanceCluster();
    }
  }

  private createFreshStore(): OperatorPlatformStore {
    return {
      enforceCasTokenAuth: false,
      tokenTtlMinutes: 15,
      currencyPreference: 'INR',
      activeTenantId: 'tenant-bookkaaro',
      saasTenants: buildInitialSaasTenants(),
      bouquets: createDefaultBouquets(),
      subscribers: buildInitialSubscribers(),
      nodes: buildInitialNodes(),
      channelWorkers: {},
      ssaiBreaks: [],
      licenses: buildInitialLicenses(),
      updatedAt: Date.now(),
    };
  }

  private loadStore(): OperatorPlatformStore {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          const fresh = this.createFreshStore();
          const loadedTenants =
            Array.isArray(parsed.saasTenants) && parsed.saasTenants.length > 0
              ? parsed.saasTenants
              : fresh.saasTenants;
          const activeId =
            typeof parsed.activeTenantId === 'string' &&
            loadedTenants.some((t: any) => t?.id === parsed.activeTenantId)
              ? parsed.activeTenantId
              : loadedTenants[0]?.id || 'tenant-bookkaaro';
          return {
            enforceCasTokenAuth: Boolean(parsed.enforceCasTokenAuth),
            tokenTtlMinutes: Math.max(2, Math.min(240, Number(parsed.tokenTtlMinutes) || 15)),
            currencyPreference: parsed.currencyPreference === 'USD' ? 'USD' : 'INR',
            activeTenantId: activeId,
            saasTenants: loadedTenants,
            bouquets: Array.isArray(parsed.bouquets) && parsed.bouquets.length > 0 ? parsed.bouquets : fresh.bouquets,
            subscribers: Array.isArray(parsed.subscribers) && parsed.subscribers.length > 0 ? parsed.subscribers : fresh.subscribers,
            nodes: Array.isArray(parsed.nodes) && parsed.nodes.length > 0 ? parsed.nodes : fresh.nodes,
            channelWorkers:
              parsed.channelWorkers && typeof parsed.channelWorkers === 'object' ? parsed.channelWorkers : {},
            ssaiBreaks: Array.isArray(parsed.ssaiBreaks)
              ? parsed.ssaiBreaks.filter((b: any) => b && typeof b.endsAt === 'number' && b.endsAt > Date.now())
              : [],
            licenses: Array.isArray(parsed.licenses) && parsed.licenses.length > 0 ? parsed.licenses : fresh.licenses,
            updatedAt: Number(parsed.updatedAt) || Date.now(),
          };
        }
      }
    } catch {}
    const initial = this.createFreshStore();
    this.saveStore(initial);
    return initial;
  }

  private saveStore(target?: OperatorPlatformStore): void {
    const data = target || this.store;
    data.updatedAt = Date.now();
    try {
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmp, this.storePath);
    } catch (err) {
      console.error('[OperatorPlatform] Persist error:', err);
    }
  }

  private notifyUpdate(): void {
    this.saveStore();
    try {
      this.onBroadcastUpdate?.();
    } catch {}
  }

  private pruneExpiredBreaks(): void {
    const now = Date.now();
    const before = this.store.ssaiBreaks.length;
    this.store.ssaiBreaks = this.store.ssaiBreaks.filter((b) => b.endsAt > now);
    if (this.store.ssaiBreaks.length !== before) {
      this.saveStore();
    }
  }

  // =========================================================================
  // Public State (Zero Secrets, Zero PII)
  // =========================================================================
  public getPublicState(): OperatorPlatformPublicState {
    this.pruneExpiredBreaks();
    const nodes = this.store.nodes;
    const onlineNodes = nodes.filter((n) => n.status === 'online' || n.status === 'degraded').length;
    const totalCapacity = nodes.reduce((sum, n) => sum + (Number(n.capacityChannels) || 0), 0);
    const workers = Object.values(this.store.channelWorkers);
    const failoverActiveCount = workers.filter(
      (w) => w.status === 'failover' || w.status === 'slate_fallback'
    ).length;

    const channelDrmMap: OperatorPlatformPublicState['channelDrmMap'] = {};
    for (const lic of this.store.licenses) {
      channelDrmMap[lic.channelId] = {
        drmScheme: lic.drmScheme,
        blackoutActive: Boolean(lic.blackoutActive),
        broadcasterName: lic.broadcasterName,
        allowedRegions: lic.allowedRegions || [],
      };
    }

    const activeTenant =
      this.store.saasTenants.find((t) => t.id === this.store.activeTenantId) ||
      this.store.saasTenants[0];

    return {
      enforceCasTokenAuth: this.store.enforceCasTokenAuth,
      tokenTtlMinutes: this.store.tokenTtlMinutes,
      currencyPreference: this.store.currencyPreference,
      activeTenantId: activeTenant?.id,
      activeTenantName: activeTenant?.operatorName,
      bouquets: this.store.bouquets,
      activeSsaiBreaks: this.store.ssaiBreaks,
      channelDrmMap,
      clusterSummary: {
        totalNodes: nodes.length,
        onlineNodes,
        totalCapacity,
        assignedChannels: workers.length,
        failoverActiveCount,
      },
      updatedAt: this.store.updatedAt,
    };
  }

  public isCasEnforcementActive(): boolean {
    return this.store.enforceCasTokenAuth;
  }

  public setCasConfig(opts: {
    enforceCasTokenAuth?: boolean;
    tokenTtlMinutes?: number;
    currencyPreference?: 'INR' | 'USD';
  }): OperatorPlatformPublicState {
    if (typeof opts.enforceCasTokenAuth === 'boolean') {
      this.store.enforceCasTokenAuth = opts.enforceCasTokenAuth;
    }
    if (typeof opts.tokenTtlMinutes === 'number' && Number.isFinite(opts.tokenTtlMinutes)) {
      this.store.tokenTtlMinutes = Math.max(2, Math.min(240, Math.round(opts.tokenTtlMinutes)));
    }
    if (opts.currencyPreference === 'INR' || opts.currencyPreference === 'USD') {
      this.store.currencyPreference = opts.currencyPreference;
    }
    this.notifyUpdate();
    return this.getPublicState();
  }

  // =========================================================================
  // Bouquets & Channel Entitlements
  // =========================================================================
  public getBouquets(): SubscriptionBouquet[] {
    return this.store.bouquets;
  }

  public upsertBouquet(input: Partial<SubscriptionBouquet> & { id: string }): SubscriptionBouquet {
    const cleanId = String(input.id).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!cleanId) throw new Error('Invalid bouquet ID');
    const idx = this.store.bouquets.findIndex((b) => b.id === cleanId);
    const existing = idx >= 0 ? this.store.bouquets[idx] : undefined;
    const validRes = ['480p', '720p', '1080p', '4K'].includes(String(input.maxResolution))
      ? (input.maxResolution as SubscriptionBouquet['maxResolution'])
      : existing?.maxResolution || '720p';
    const validColor = ['slate', 'cyan', 'emerald', 'amber'].includes(String(input.accentColor))
      ? (input.accentColor as SubscriptionBouquet['accentColor'])
      : existing?.accentColor || 'cyan';

    const next: SubscriptionBouquet = {
      id: cleanId,
      name: String(input.name ?? existing?.name ?? 'Custom Bouquet').trim().slice(0, 120),
      tagline: String(input.tagline ?? existing?.tagline ?? '').trim().slice(0, 200),
      monthlyPriceInr: Math.max(0, Math.min(10000, Number(input.monthlyPriceInr ?? existing?.monthlyPriceInr ?? 49))),
      monthlyPriceUsd: Math.max(0, Math.min(500, Number(input.monthlyPriceUsd ?? existing?.monthlyPriceUsd ?? 0.99))),
      maxDevices: Math.max(1, Math.min(10, Math.round(Number(input.maxDevices ?? existing?.maxDevices ?? 2)))),
      maxResolution: validRes,
      includedCategories: Array.isArray(input.includedCategories)
        ? input.includedCategories.map((c) => String(c).trim()).filter(Boolean).slice(0, 40)
        : existing?.includedCategories || [],
      includedChannelIds: Array.isArray(input.includedChannelIds)
        ? input.includedChannelIds.map((c) => String(c).trim()).filter(Boolean).slice(0, 120)
        : existing?.includedChannelIds || [],
      isDefaultFree: typeof input.isDefaultFree === 'boolean' ? input.isDefaultFree : existing?.isDefaultFree,
      isAllAccess: typeof input.isAllAccess === 'boolean' ? input.isAllAccess : existing?.isAllAccess,
      accentColor: validColor,
    };

    if (idx >= 0) this.store.bouquets[idx] = next;
    else this.store.bouquets.push(next);

    this.notifyUpdate();
    return next;
  }

  public isChannelInBouquet(channelId: string, channelCategory: string | undefined, bouquet: SubscriptionBouquet): boolean {
    if (bouquet.isAllAccess) return true;
    if (bouquet.includedCategories.some((c) => c.toUpperCase() === 'ALL')) return true;
    if (bouquet.includedChannelIds.includes(channelId)) return true;
    if (channelCategory) {
      const catLower = channelCategory.trim().toLowerCase();
      if (bouquet.includedCategories.some((c) => c.trim().toLowerCase() === catLower)) {
        return true;
      }
    }
    return false;
  }

  public isChannelFreeFta(channelId: string, channelCategory?: string): boolean {
    const fta = this.store.bouquets.find((b) => b.isDefaultFree);
    if (!fta) return true;
    return this.isChannelInBouquet(channelId, channelCategory, fta);
  }

  public getResolutionHeightCap(maxResolution: SubscriptionBouquet['maxResolution']): number {
    switch (maxResolution) {
      case '480p':
        return 480;
      case '720p':
        return 720;
      case '1080p':
        return 1080;
      case '4K':
      default:
        return 2160;
    }
  }

  // =========================================================================
  // Subscriber CAS Management & Signed Stream Tokens
  // =========================================================================
  private sanitizeSubscriber(sub: InternalSubscriberRecord): SubscriberAccount {
    const { pinHash: _h, pinSalt: _s, ...pub } = sub;
    const now = Date.now();
    const computedStatus: SubscriberAccountStatus =
      sub.status === 'suspended' ? 'suspended' : sub.expiresAt <= now ? 'expired' : 'active';
    return {
      ...pub,
      status: computedStatus,
      activeDevices: (sub.activeDevices || []).filter((d) => now - d.lastSeenAt < 15 * 60 * 1000),
    };
  }

  public listSubscribers(): SubscriberAccount[] {
    return this.store.subscribers.map((s) => this.sanitizeSubscriber(s));
  }

  public upsertSubscriber(
    input: Partial<SubscriberAccount> & { pin?: string; renewDays?: number }
  ): SubscriberAccount {
    const now = Date.now();
    const rawId = String(input.id || `sub-${Date.now()}`)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const idx = this.store.subscribers.findIndex((s) => s.id === rawId);
    const existing = idx >= 0 ? this.store.subscribers[idx] : undefined;

    const pinMaterial = input.pin && input.pin.trim().length >= 4
      ? hashPin(input.pin.trim())
      : existing
      ? { hash: existing.pinHash, salt: existing.pinSalt }
      : hashPin('1234');

    const renewMs = typeof input.renewDays === 'number' && input.renewDays > 0
      ? input.renewDays * 24 * 60 * 60 * 1000
      : 0;
    const baseExpiry = existing
      ? Math.max(now, existing.expiresAt)
      : now + 30 * 24 * 60 * 60 * 1000;
    const nextExpiry = typeof input.expiresAt === 'number' && input.expiresAt > 0
      ? input.expiresAt
      : renewMs > 0
      ? baseExpiry + renewMs
      : baseExpiry;

    const bouquetIds = Array.isArray(input.bouquetIds) && input.bouquetIds.length > 0
      ? input.bouquetIds.slice(0, 20)
      : existing?.bouquetIds || ['bouquet-family-value'];

    const maxBouquetDevices = bouquetIds.reduce((max, bid) => {
      const b = this.store.bouquets.find((q) => q.id === bid);
      return b ? Math.max(max, b.maxDevices) : max;
    }, 1);

    const record: InternalSubscriberRecord = {
      id: rawId,
      subscriberCode: String(
        input.subscriberCode ?? existing?.subscriberCode ?? `SUB-${Math.floor(10000 + Math.random() * 90000)}`
      )
        .trim()
        .toUpperCase()
        .slice(0, 64),
      displayName: String(input.displayName ?? existing?.displayName ?? 'Cable Subscriber').trim().slice(0, 120),
      phone: String(input.phone ?? existing?.phone ?? '').trim().slice(0, 40),
      email: String(input.email ?? existing?.email ?? '').trim().slice(0, 200),
      smartcardId: String(
        input.smartcardId ?? existing?.smartcardId ?? `VC-${Math.floor(1000 + Math.random() * 8999)}-${Date.now().toString().slice(-4)}`
      )
        .trim()
        .toUpperCase()
        .slice(0, 64),
      bouquetIds,
      status:
        input.status === 'suspended'
          ? 'suspended'
          : nextExpiry <= now
          ? 'expired'
          : 'active',
      expiresAt: nextExpiry,
      maxDevices: Math.max(1, Math.min(10, Number(input.maxDevices ?? existing?.maxDevices ?? maxBouquetDevices))),
      activeDevices: existing?.activeDevices || [],
      pinConfigured: true,
      pinHash: pinMaterial.hash,
      pinSalt: pinMaterial.salt,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (idx >= 0) this.store.subscribers[idx] = record;
    else this.store.subscribers.push(record);

    this.notifyUpdate();
    return this.sanitizeSubscriber(record);
  }

  public deleteSubscriber(id: string): boolean {
    const before = this.store.subscribers.length;
    this.store.subscribers = this.store.subscribers.filter((s) => s.id !== id);
    if (this.store.subscribers.length !== before) {
      this.notifyUpdate();
      return true;
    }
    return false;
  }

  public kickSubscriberDevices(subscriberId: string, deviceId?: string): SubscriberAccount | null {
    const sub = this.store.subscribers.find((s) => s.id === subscriberId);
    if (!sub) return null;
    if (deviceId) {
      sub.activeDevices = sub.activeDevices.filter((d) => d.deviceId !== deviceId);
    } else {
      sub.activeDevices = [];
    }
    sub.updatedAt = Date.now();
    this.notifyUpdate();
    return this.sanitizeSubscriber(sub);
  }

  public signStreamToken(payload: {
    subId: string;
    deviceId: string;
    channelId: string;
    maxHeight: number;
    ttlSeconds?: number;
  }): string {
    const exp = Date.now() + (payload.ttlSeconds || this.store.tokenTtlMinutes * 60) * 1000;
    const body = Buffer.from(
      JSON.stringify({
        subId: payload.subId,
        deviceId: payload.deviceId,
        channelId: payload.channelId,
        maxHeight: payload.maxHeight,
        exp,
      }),
      'utf-8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', STREAM_TOKEN_SECRET)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  public verifyStreamToken(token: string, requestedChannelId?: string): VerifiedStreamToken {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      return { valid: false, reason: 'Missing or malformed stream token' };
    }
    const [body, sig] = token.split('.');
    if (!body || !sig) {
      return { valid: false, reason: 'Invalid token format' };
    }
    try {
      const expected = crypto
        .createHmac('sha256', STREAM_TOKEN_SECRET)
        .update(body)
        .digest('base64url');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return { valid: false, reason: 'Invalid token signature' };
      }
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8'));
      if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
        return { valid: false, reason: 'Stream token expired — refresh session' };
      }
      if (
        requestedChannelId &&
        parsed.channelId !== '*' &&
        parsed.channelId !== requestedChannelId
      ) {
        return { valid: false, reason: 'Token not scoped for this channel' };
      }
      const sub = this.store.subscribers.find((s) => s.id === parsed.subId);
      if (!sub) {
        return { valid: false, reason: 'Subscriber account not found' };
      }
      if (sub.status === 'suspended' || sub.expiresAt <= Date.now()) {
        return { valid: false, reason: 'Subscription expired or suspended' };
      }
      return {
        valid: true,
        subId: parsed.subId,
        deviceId: parsed.deviceId,
        channelId: parsed.channelId,
        maxHeight: Number(parsed.maxHeight) || 1080,
        exp: parsed.exp,
      };
    } catch {
      return { valid: false, reason: 'Token decode error' };
    }
  }

  public authenticateSubscriber(opts: {
    identifier: string; // subscriberCode OR smartcardId OR phone
    pin: string;
    deviceId: string;
    deviceName?: string;
    channelId?: string;
  }):
    | {
        ok: true;
        subscriber: SubscriberAccount;
        token: string;
        expiresAt: number;
        maxHeight: number;
      }
    | { ok: false; code: 'NOT_FOUND' | 'INVALID_PIN' | 'EXPIRED' | 'SUSPENDED' | 'DEVICE_LIMIT'; message: string; activeDevices?: SubscriberAccount['activeDevices'] } {
    const cleanIdent = String(opts.identifier || '').trim().toUpperCase();
    const sub = this.store.subscribers.find(
      (s) =>
        s.subscriberCode.toUpperCase() === cleanIdent ||
        s.smartcardId.toUpperCase() === cleanIdent ||
        s.phone.replace(/\s+/g, '') === cleanIdent.replace(/\s+/g, '')
    );
    if (!sub) {
      return { ok: false, code: 'NOT_FOUND', message: 'Subscriber ID or Smartcard number not found.' };
    }
    if (!verifyPin(opts.pin, sub.pinHash, sub.pinSalt)) {
      return { ok: false, code: 'INVALID_PIN', message: 'Incorrect subscriber PIN.' };
    }
    const now = Date.now();
    if (sub.status === 'suspended') {
      return { ok: false, code: 'SUSPENDED', message: 'Account suspended by cable operator.' };
    }
    if (sub.expiresAt <= now) {
      return { ok: false, code: 'EXPIRED', message: 'Prepaid subscription has expired. Please renew.' };
    }

    const cleanDeviceId = String(opts.deviceId || 'web-device').trim().slice(0, 80);
    const activeWindowMs = 15 * 60 * 1000;
    sub.activeDevices = (sub.activeDevices || []).filter((d) => now - d.lastSeenAt < activeWindowMs);
    const existingDevice = sub.activeDevices.find((d) => d.deviceId === cleanDeviceId);
    if (!existingDevice) {
      if (sub.activeDevices.length >= sub.maxDevices) {
        return {
          ok: false,
          code: 'DEVICE_LIMIT',
          message: `Device limit reached (${sub.maxDevices} simultaneous streams). Disconnect an active screen or upgrade pack.`,
          activeDevices: sub.activeDevices,
        };
      }
      sub.activeDevices.push({
        deviceId: cleanDeviceId,
        deviceName: String(opts.deviceName || 'Web / Mobile Player').trim().slice(0, 60),
        lastSeenAt: now,
      });
    } else {
      existingDevice.lastSeenAt = now;
    }

    sub.updatedAt = now;
    this.saveStore();

    const maxHeight = sub.bouquetIds.reduce((maxH, bid) => {
      const b = this.store.bouquets.find((q) => q.id === bid);
      return b ? Math.max(maxH, this.getResolutionHeightCap(b.maxResolution)) : maxH;
    }, 480);

    const token = this.signStreamToken({
      subId: sub.id,
      deviceId: cleanDeviceId,
      channelId: opts.channelId || '*',
      maxHeight,
    });

    return {
      ok: true,
      subscriber: this.sanitizeSubscriber(sub),
      token,
      expiresAt: Date.now() + this.store.tokenTtlMinutes * 60 * 1000,
      maxHeight,
    };
  }

  public refreshSubscriberToken(opts: {
    subscriberId: string;
    deviceId: string;
    channelId?: string;
  }): { ok: boolean; token?: string; maxHeight?: number; expiresAt?: number; error?: string } {
    const sub = this.store.subscribers.find((s) => s.id === opts.subscriberId);
    if (!sub) return { ok: false, error: 'Subscriber not found' };
    const now = Date.now();
    if (sub.status === 'suspended' || sub.expiresAt <= now) {
      return { ok: false, error: 'Subscription expired or suspended' };
    }
    const cleanDeviceId = String(opts.deviceId || 'web-device').trim().slice(0, 80);
    const activeWindowMs = 15 * 60 * 1000;
    sub.activeDevices = (sub.activeDevices || []).filter((d) => now - d.lastSeenAt < activeWindowMs);
    const dev = sub.activeDevices.find((d) => d.deviceId === cleanDeviceId);
    if (!dev) {
      if (sub.activeDevices.length >= sub.maxDevices) {
        return { ok: false, error: `Device limit (${sub.maxDevices}) exceeded` };
      }
      sub.activeDevices.push({
        deviceId: cleanDeviceId,
        deviceName: 'Active Viewer',
        lastSeenAt: now,
      });
    } else {
      dev.lastSeenAt = now;
    }
    this.saveStore();

    const maxHeight = sub.bouquetIds.reduce((maxH, bid) => {
      const b = this.store.bouquets.find((q) => q.id === bid);
      return b ? Math.max(maxH, this.getResolutionHeightCap(b.maxResolution)) : maxH;
    }, 480);

    return {
      ok: true,
      token: this.signStreamToken({
        subId: sub.id,
        deviceId: cleanDeviceId,
        channelId: opts.channelId || '*',
        maxHeight,
      }),
      maxHeight,
      expiresAt: Date.now() + this.store.tokenTtlMinutes * 60 * 1000,
    };
  }

  public isSubscriberEntitledToChannel(subscriberId: string, channelId: string, category?: string): boolean {
    if (this.isChannelFreeFta(channelId, category)) return true;
    const sub = this.store.subscribers.find((s) => s.id === subscriberId);
    if (!sub || sub.status === 'suspended' || sub.expiresAt <= Date.now()) return false;
    return sub.bouquetIds.some((bid) => {
      const b = this.store.bouquets.find((q) => q.id === bid);
      return b ? this.isChannelInBouquet(channelId, category, b) : false;
    });
  }

  // =========================================================================
  // Distributed Multi-Node Transcoding Cluster (100 Channels)
  // =========================================================================
  public getClusterState(): {
    nodes: TranscodingWorkerNode[];
    channelWorkers: ChannelWorkerAssignment[];
  } {
    return {
      nodes: this.store.nodes,
      channelWorkers: Object.values(this.store.channelWorkers).sort(
        (a, b) => a.channelNumber - b.channelNumber
      ),
    };
  }

  public upsertNode(input: Partial<TranscodingWorkerNode> & { id: string }): TranscodingWorkerNode {
    const cleanId = String(input.id).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const idx = this.store.nodes.findIndex((n) => n.id === cleanId);
    const existing = idx >= 0 ? this.store.nodes[idx] : undefined;
    const validEngine = ['ffmpeg_nvenc', 'ffmpeg_qsv', 'mediamtx', 'nimble_edge'].includes(String(input.engine))
      ? (input.engine as TranscodingWorkerNode['engine'])
      : existing?.engine || 'ffmpeg_nvenc';
    const validStatus = ['online', 'degraded', 'draining', 'offline'].includes(String(input.status))
      ? (input.status as WorkerNodeStatus)
      : existing?.status || 'online';

    const node: TranscodingWorkerNode = {
      id: cleanId,
      name: String(input.name ?? existing?.name ?? `Worker ${cleanId}`).trim().slice(0, 120),
      region: String(input.region ?? existing?.region ?? 'Edge-Zone').trim().slice(0, 64),
      hostUrl: String(input.hostUrl ?? existing?.hostUrl ?? 'https://worker.headend.local:8443').trim().slice(0, 500),
      engine: validEngine,
      capacityChannels: Math.max(5, Math.min(100, Number(input.capacityChannels ?? existing?.capacityChannels ?? 25))),
      assignedChannelIds: existing?.assignedChannelIds || [],
      status: validStatus,
      backupNodeId: input.backupNodeId ?? existing?.backupNodeId,
      cpuPercent: Number(input.cpuPercent ?? existing?.cpuPercent ?? 25),
      gpuPercent: Number(input.gpuPercent ?? existing?.gpuPercent ?? 30),
      memoryPercent: Number(input.memoryPercent ?? existing?.memoryPercent ?? 32),
      uptimeSeconds: Number(input.uptimeSeconds ?? existing?.uptimeSeconds ?? 3600),
      lastHeartbeatAt: Date.now(),
    };

    if (idx >= 0) this.store.nodes[idx] = node;
    else this.store.nodes.push(node);

    this.notifyUpdate();
    return node;
  }

  public setNodeStatus(nodeId: string, status: WorkerNodeStatus): {
    node: TranscodingWorkerNode | null;
    reassignedCount: number;
    slateFallbackCount: number;
  } {
    const node = this.store.nodes.find((n) => n.id === nodeId);
    if (!node) return { node: null, reassignedCount: 0, slateFallbackCount: 0 };

    node.status = status;
    node.lastHeartbeatAt = Date.now();
    let reassignedCount = 0;
    let slateFallbackCount = 0;

    if (status === 'offline' || status === 'draining') {
      const impactedIds = [...node.assignedChannelIds];
      const healthyPeers = this.store.nodes.filter(
        (n) => n.id !== nodeId && (n.status === 'online' || n.status === 'degraded')
      );
      const preferredBackup = healthyPeers.find((n) => n.id === node.backupNodeId);
      const targetOrder = preferredBackup
        ? [preferredBackup, ...healthyPeers.filter((n) => n.id !== preferredBackup.id)]
        : healthyPeers;

      node.assignedChannelIds = [];
      for (const chId of impactedIds) {
        const cw = this.store.channelWorkers[chId];
        if (!cw) continue;
        const candidate = targetOrder.find((p) => p.assignedChannelIds.length < p.capacityChannels);
        if (candidate) {
          candidate.assignedChannelIds.push(chId);
          cw.nodeId = candidate.id;
          cw.status = 'failover';
          cw.lastFailoverReason = `Auto-migrated from ${node.name} (${status})`;
          cw.updatedAt = Date.now();
          reassignedCount += 1;
        } else {
          cw.status = 'slate_fallback';
          cw.lastFailoverReason = `No spare GPU capacity after ${node.name} ${status}; emergency slate active`;
          cw.updatedAt = Date.now();
          slateFallbackCount += 1;
        }
      }
      node.cpuPercent = status === 'offline' ? 0 : 8;
      node.gpuPercent = status === 'offline' ? 0 : 5;
    } else if (status === 'online') {
      node.cpuPercent = Math.max(15, Math.min(85, 18 + node.assignedChannelIds.length * 2));
      node.gpuPercent = Math.max(12, Math.min(90, 20 + node.assignedChannelIds.length * 2));
    }

    this.notifyUpdate();
    return { node, reassignedCount, slateFallbackCount };
  }

  public rebalanceCluster(extraChannels?: Array<{
    channelId: string;
    channelNumber: number;
    channelName: string;
    streamUrl: string;
  }>): { assigned: number; slateFallback: number } {
    const baseChannels = getAllKnownChannelsList();
    const combined = new Map<string, { channelId: string; channelNumber: number; channelName: string; streamUrl: string }>();
    for (const c of baseChannels) {
      combined.set(c.channelId, c);
    }
    if (Array.isArray(extraChannels)) {
      for (const c of extraChannels) {
        if (c?.channelId && !combined.has(c.channelId)) {
          combined.set(c.channelId, c);
        }
      }
    }
    const targets = Array.from(combined.values()).slice(0, 100);
    for (const node of this.store.nodes) {
      node.assignedChannelIds = [];
    }

    const activeNodes = this.store.nodes.filter((n) => n.status === 'online' || n.status === 'degraded');
    let assigned = 0;
    let slateFallback = 0;
    let cursor = 0;

    for (const ch of targets) {
      let chosen: TranscodingWorkerNode | undefined;
      for (let attempt = 0; attempt < activeNodes.length; attempt++) {
        const candidate = activeNodes[(cursor + attempt) % activeNodes.length];
        if (candidate.assignedChannelIds.length < candidate.capacityChannels) {
          chosen = candidate;
          cursor = (cursor + attempt + 1) % Math.max(1, activeNodes.length);
          break;
        }
      }

      const lic = this.store.licenses.find((l) => l.channelId === ch.channelId);
      const ingestType: ChannelWorkerAssignment['ingestType'] =
        lic?.ingestProtocol === 'SRT'
          ? 'srt'
          : lic?.ingestProtocol === 'IRD_UDP'
          ? 'ird_udp'
          : lic?.ingestProtocol === 'RTMP'
          ? 'rtmp'
          : 'hls';

      if (chosen) {
        chosen.assignedChannelIds.push(ch.channelId);
        this.store.channelWorkers[ch.channelId] = {
          channelId: ch.channelId,
          channelNumber: ch.channelNumber,
          channelName: ch.channelName,
          nodeId: chosen.id,
          ingestType,
          primaryUrl: lic?.ingestEndpoint || ch.streamUrl,
          backupSlateUrl: '/api/hls-fallback/live.m3u8',
          status: lic?.blackoutActive ? 'slate_fallback' : 'running',
          abrLadder: ['1080p@4500k', '720p@2400k', '480p@1100k', '360p@550k'],
          lastFailoverReason: lic?.blackoutActive ? 'Regional blackout slate active' : undefined,
          updatedAt: Date.now(),
        };
        assigned += 1;
      } else {
        this.store.channelWorkers[ch.channelId] = {
          channelId: ch.channelId,
          channelNumber: ch.channelNumber,
          channelName: ch.channelName,
          nodeId: 'unassigned',
          ingestType,
          primaryUrl: ch.streamUrl,
          backupSlateUrl: '/api/hls-fallback/live.m3u8',
          status: 'slate_fallback',
          abrLadder: ['480p@900k'],
          lastFailoverReason: 'Cluster capacity saturated; holding on slate fallback',
          updatedAt: Date.now(),
        };
        slateFallback += 1;
      }
    }

    for (const node of this.store.nodes) {
      if (node.status === 'online' || node.status === 'degraded') {
        node.cpuPercent = Math.min(89, 14 + node.assignedChannelIds.length * 2);
        node.gpuPercent = Math.min(92, 16 + node.assignedChannelIds.length * 2);
        node.memoryPercent = Math.min(86, 20 + Math.round(node.assignedChannelIds.length * 1.5));
        node.lastHeartbeatAt = Date.now();
      }
    }

    this.notifyUpdate();
    return { assigned, slateFallback };
  }

  public buildWorkerDockerCompose(nodeId: string, controlBaseUrl: string): string {
    const node = this.store.nodes.find((n) => n.id === nodeId) || this.store.nodes[0];
    const chList = node.assignedChannelIds.slice(0, 25);
    const accelFlag =
      node.engine === 'ffmpeg_nvenc'
        ? '--gpus all'
        : node.engine === 'ffmpeg_qsv'
        ? '--device /dev/dri:/dev/dri'
        : '';

    const ffmpegSnippet = chList
      .slice(0, 4)
      .map((chId) => {
        const cw = this.store.channelWorkers[chId];
        return `      # CH ${cw?.channelNumber || ''} ${cw?.channelName || chId}
      ffmpeg -re -reconnect 1 -reconnect_streamed 1 -i "${cw?.primaryUrl || `${controlBaseUrl}/api/channels/${chId}/live.m3u8`}" \\
        -c:v ${node.engine === 'ffmpeg_nvenc' ? 'h264_nvenc -preset p3' : 'libx264 -preset veryfast'} -g 60 -keyint_min 60 \\
        -c:a aac -ar 48000 -b:a 128k -f hls -hls_time 4 -hls_list_size 8 -hls_flags delete_segments \\
        "/var/hls/${chId}/live.m3u8" &`;
      })
      .join('\n');

    return `# Book Kaaro Cable Worker Node Deployment (${node.name})
# Engine: ${node.engine} | Region: ${node.region} | Assigned Channels: ${chList.length}/${node.capacityChannels}
version: "3.9"
services:
  ${node.id}:
    image: ${node.engine === 'mediamtx' ? 'bluenviron/mediamtx:latest' : 'jrottenberg/ffmpeg:6.1-nvidia'}
    container_name: ${node.id}
    restart: unless-stopped
    network_mode: host
    ${accelFlag ? `# hardware flags: ${accelFlag}` : ''}
    environment:
      - WORKER_NODE_ID=${node.id}
      - CONTROL_PLANE_URL=${controlBaseUrl}
      - ASSIGNED_CHANNELS=${chList.join(',')}
    volumes:
      - ./hls_out:/var/hls
    command: >
      sh -c '
      mkdir -p ${chList.map((id) => `/var/hls/${id}`).join(' ')};
${ffmpegSnippet || '      echo "No channels assigned yet";'}
      wait
      '
`;
  }

  // =========================================================================
  // Server-Side Ad Insertion (SSAI / SCTE-35 Packager)
  // =========================================================================
  public triggerSsaiBreak(opts: {
    channelId: string;
    adTitle: string;
    advertiser: string;
    adCreativeUrl: string;
    durationSeconds: number;
    scte35EventId?: number;
  }): SsaiBreakWindow {
    this.pruneExpiredBreaks();
    const now = Date.now();
    const duration = Math.max(5, Math.min(180, Math.round(Number(opts.durationSeconds) || 15)));
    const eventId = opts.scte35EventId || Math.floor(100000 + Math.random() * 899999);
    const scte35Hex = `/DAlAAAAAAAAAP/wFAUAAA${eventId.toString(16).slice(-4).toUpperCase()}f+/+AAAA`;
    const targetCh = String(opts.channelId || 'ALL').trim() || 'ALL';

    // Replace existing active break for same scope
    this.store.ssaiBreaks = this.store.ssaiBreaks.filter((b) => b.channelId !== targetCh);

    const win: SsaiBreakWindow = {
      breakId: `ssai-${eventId}-${now}`,
      channelId: targetCh,
      scte35EventId: eventId,
      scte35Base64: scte35Hex,
      adTitle: String(opts.adTitle || 'Sponsor Break').slice(0, 160),
      advertiser: String(opts.advertiser || 'Cable Network Sponsor').slice(0, 120),
      adCreativeUrl: String(opts.adCreativeUrl || '/ads/ad_google_cloud.mp4').slice(0, 1000),
      durationSeconds: duration,
      startedAt: now,
      endsAt: now + duration * 1000,
      segmentsInjected: Math.max(1, Math.ceil(duration / 4)),
    };

    this.store.ssaiBreaks.push(win);
    this.notifyUpdate();
    void this.ensureSsaiAdSegmentsPrepared(win);
    return win;
  }

  public stopSsaiBreak(channelId?: string): number {
    const before = this.store.ssaiBreaks.length;
    if (!channelId || channelId === 'ALL') {
      this.store.ssaiBreaks = [];
    } else {
      this.store.ssaiBreaks = this.store.ssaiBreaks.filter((b) => b.channelId !== channelId);
    }
    const removed = before - this.store.ssaiBreaks.length;
    if (removed > 0) this.notifyUpdate();
    return removed;
  }

  public getActiveSsaiBreak(channelId: string): SsaiBreakWindow | null {
    this.pruneExpiredBreaks();
    return (
      this.store.ssaiBreaks.find((b) => b.channelId === channelId) ||
      this.store.ssaiBreaks.find((b) => b.channelId === 'ALL') ||
      null
    );
  }

  private async ensureSsaiAdSegmentsPrepared(win: SsaiBreakWindow): Promise<void> {
    try {
      const cleanPath = win.adCreativeUrl.split('?')[0];
      let sourceFile: string | null = null;
      if (cleanPath.startsWith('/ads/')) {
        const candidate = path.resolve(__dirname, '..', '..', 'public', cleanPath.slice(1));
        if (fs.existsSync(candidate)) sourceFile = candidate;
      } else if (cleanPath.startsWith('/uploads/') || cleanPath.startsWith('/api/stream/')) {
        const candidate = path.resolve(this.uploadsDir, path.basename(cleanPath));
        if (fs.existsSync(candidate)) sourceFile = candidate;
      }
      if (!sourceFile) return;

      const safeBreakDir = path.resolve(this.ssaiCacheDir, win.breakId.replace(/[^a-zA-Z0-9_-]/g, ''));
      if (!safeBreakDir.startsWith(this.ssaiCacheDir + path.sep)) return;
      if (fs.existsSync(path.join(safeBreakDir, 'ad.m3u8'))) return;

      fs.mkdirSync(safeBreakDir, { recursive: true });
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          sourceFile,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-c:a',
          'aac',
          '-ar',
          '48000',
          '-f',
          'hls',
          '-hls_time',
          '4',
          '-hls_playlist_type',
          'vod',
          '-hls_segment_filename',
          path.join(safeBreakDir, 'seg_%03d.ts'),
          path.join(safeBreakDir, 'ad.m3u8'),
        ],
        { timeout: 25000 }
      );
    } catch {}
  }

  public resolveSsaiSegmentPath(breakId: string, filename: string): string | null {
    const cleanBreak = String(breakId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanFile = path.basename(String(filename || '').trim());
    if (!cleanBreak || !cleanFile) return null;
    const candidate = path.resolve(this.ssaiCacheDir, cleanBreak, cleanFile);
    if (!candidate.startsWith(this.ssaiCacheDir + path.sep)) return null;
    if (fs.existsSync(candidate)) return candidate;

    // Fallback cleanly to local generated MPEG-TS fallback segment so decoders never 404
    const fallbackFile = path.resolve(this.fallbackDir, 'seg_000.ts');
    if (fs.existsSync(fallbackFile)) return fallbackFile;
    return null;
  }

  public stitchSsaiIntoManifest(
    manifestText: string,
    channelId: string,
    baseUrl: string,
    token?: string
  ): string {
    const activeBreak = this.getActiveSsaiBreak(channelId);
    if (!activeBreak) return manifestText;
    // Do not inject segment cues into a Master multivariant playlist (#EXT-X-STREAM-INF)
    if (manifestText.includes('#EXT-X-STREAM-INF')) return manifestText;

    const lines = manifestText.split(/\r?\n/);
    const tokenSuffix = token ? `?token=${encodeURIComponent(token)}` : '';

    // Gather prepared ad segments if ready, else stitch fallback valid MPEG-TS segments
    const safeBreakDir = path.resolve(this.ssaiCacheDir, activeBreak.breakId.replace(/[^a-zA-Z0-9_-]/g, ''));
    let adSegmentLines: string[] = [];
    if (fs.existsSync(path.join(safeBreakDir, 'ad.m3u8'))) {
      const adM3u = fs.readFileSync(path.join(safeBreakDir, 'ad.m3u8'), 'utf-8');
      const adLines = adM3u.split(/\r?\n/);
      for (let i = 0; i < adLines.length; i++) {
        if (adLines[i].startsWith('#EXTINF:') && adLines[i + 1] && !adLines[i + 1].startsWith('#')) {
          adSegmentLines.push(adLines[i]);
          adSegmentLines.push(
            `${baseUrl}/api/ssai/segment/${encodeURIComponent(activeBreak.breakId)}/${path.basename(adLines[i + 1].trim())}${tokenSuffix}`
          );
        }
      }
    }

    if (adSegmentLines.length === 0) {
      const segCount = Math.max(1, Math.min(8, Math.ceil(activeBreak.durationSeconds / 4)));
      for (let s = 0; s < segCount; s++) {
        adSegmentLines.push('#EXTINF:4.000,');
        adSegmentLines.push(`${baseUrl}/api/hls-fallback/seg_${String(s % 3).padStart(3, '0')}.ts`);
      }
    }

    const startIso = new Date(activeBreak.startedAt).toISOString();
    const cueBlock = [
      `#EXT-X-DATERANGE:ID="${activeBreak.breakId}",START-DATE="${startIso}",PLANNED-DURATION=${activeBreak.durationSeconds.toFixed(2)},SCTE35-OUT="${activeBreak.scte35Base64}"`,
      `#EXT-X-CUE-OUT:DURATION=${activeBreak.durationSeconds.toFixed(2)}`,
      '#EXT-X-DISCONTINUITY',
      ...adSegmentLines,
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-CUE-IN',
    ];

    // Insert the SCTE-35 ad break right before the first media segment or right after header tags
    const firstExtinfIdx = lines.findIndex((l) => l.startsWith('#EXTINF:'));
    if (firstExtinfIdx >= 0) {
      const stitched = [
        ...lines.slice(0, firstExtinfIdx),
        ...cueBlock,
        ...lines.slice(firstExtinfIdx),
      ];
      return stitched.join('\n');
    }
    return [...lines, ...cueBlock].join('\n');
  }

  // =========================================================================
  // Broadcaster Licensing, IRD/SRT Ingest & DRM / DVB-CAS
  // =========================================================================
  public listLicenses(): BroadcasterFeedLicense[] {
    const now = Date.now();
    return this.store.licenses.map((lic) => {
      const { srtPassphraseEncrypted: _p, ...clean } = lic;
      const status: BroadcasterFeedLicense['status'] = lic.blackoutActive
        ? 'blackout'
        : lic.expiresAt <= now
        ? 'expired'
        : lic.expiresAt - now < 14 * 24 * 60 * 60 * 1000
        ? 'expiring_soon'
        : 'active';
      return { ...clean, status };
    });
  }

  public upsertLicense(
    input: Partial<BroadcasterFeedLicense> & { srtPassphrase?: string }
  ): BroadcasterFeedLicense {
    const now = Date.now();
    const cleanId = String(input.id || `lic-${input.channelId || Date.now()}`)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const idx = this.store.licenses.findIndex((l) => l.id === cleanId);
    const existing = idx >= 0 ? this.store.licenses[idx] : undefined;

    const validProto = ['SRT', 'IRD_UDP', 'RTMP', 'HLS'].includes(String(input.ingestProtocol))
      ? (input.ingestProtocol as BroadcasterFeedLicense['ingestProtocol'])
      : existing?.ingestProtocol || 'SRT';
    const validDrm = ['none', 'cas_token', 'widevine_fairplay', 'dvb_simulcrypt'].includes(String(input.drmScheme))
      ? (input.drmScheme as BroadcasterFeedLicense['drmScheme'])
      : existing?.drmScheme || 'cas_token';

    const expiresAt = Number(input.expiresAt ?? existing?.expiresAt ?? now + 180 * 24 * 60 * 60 * 1000);
    const blackoutActive = Boolean(input.blackoutActive ?? existing?.blackoutActive ?? false);

    const record: InternalLicenseRecord = {
      id: cleanId,
      channelId: String(input.channelId ?? existing?.channelId ?? 'apex-101').trim().slice(0, 64),
      channelName: String(input.channelName ?? existing?.channelName ?? 'Licensed Channel').trim().slice(0, 120),
      broadcasterName: String(input.broadcasterName ?? existing?.broadcasterName ?? 'Authorized Broadcaster').trim().slice(0, 160),
      contractId: String(input.contractId ?? existing?.contractId ?? `CTR-${Date.now().toString().slice(-6)}`).trim().slice(0, 120),
      ingestProtocol: validProto,
      ingestEndpoint: String(input.ingestEndpoint ?? existing?.ingestEndpoint ?? 'srt://ingest.broadcaster.example:9000').trim().slice(0, 1000),
      irdMulticastGroup: input.irdMulticastGroup ?? existing?.irdMulticastGroup,
      srtLatencyMs: Number(input.srtLatencyMs ?? existing?.srtLatencyMs ?? 1500),
      srtPassphraseConfigured: Boolean(input.srtPassphrase || existing?.srtPassphraseConfigured),
      srtPassphraseEncrypted: input.srtPassphrase
        ? crypto.createHash('sha256').update(input.srtPassphrase).digest('hex')
        : existing?.srtPassphraseEncrypted,
      drmScheme: validDrm,
      widevineLicenseUrl: input.widevineLicenseUrl ?? existing?.widevineLicenseUrl,
      fairplayCertUrl: input.fairplayCertUrl ?? existing?.fairplayCertUrl,
      cencKeyId: String(input.cencKeyId ?? existing?.cencKeyId ?? `cenc-kid-${crypto.randomBytes(4).toString('hex')}`).trim().slice(0, 128),
      keyRotationMinutes: Math.max(5, Math.min(1440, Number(input.keyRotationMinutes ?? existing?.keyRotationMinutes ?? 60))),
      lastKeyRotatedAt: existing?.lastKeyRotatedAt || now,
      dvbCasOperatorId: input.dvbCasOperatorId ?? existing?.dvbCasOperatorId ?? '0x4B4B',
      ecmPid: Number(input.ecmPid ?? existing?.ecmPid ?? 4100),
      allowedRegions: Array.isArray(input.allowedRegions)
        ? input.allowedRegions.map((r) => String(r).trim().toUpperCase()).filter(Boolean).slice(0, 50)
        : existing?.allowedRegions || ['INTL'],
      blackoutActive,
      expiresAt,
      status: blackoutActive ? 'blackout' : expiresAt <= now ? 'expired' : 'active',
      updatedAt: now,
    };

    if (idx >= 0) this.store.licenses[idx] = record;
    else this.store.licenses.push(record);

    this.notifyUpdate();
    const { srtPassphraseEncrypted: _p, ...clean } = record;
    return clean;
  }

  public rotateLicenseKey(id: string): BroadcasterFeedLicense | null {
    const lic = this.store.licenses.find((l) => l.id === id);
    if (!lic) return null;
    lic.cencKeyId = `cenc-kid-${crypto.randomBytes(6).toString('hex')}`;
    lic.lastKeyRotatedAt = Date.now();
    lic.updatedAt = Date.now();
    this.notifyUpdate();
    const { srtPassphraseEncrypted: _p, ...clean } = lic;
    return clean;
  }

  public deleteLicense(id: string): boolean {
    const before = this.store.licenses.length;
    this.store.licenses = this.store.licenses.filter((l) => l.id !== id);
    if (this.store.licenses.length !== before) {
      this.notifyUpdate();
      return true;
    }
    return false;
  }

  // =========================================================================
  // SaaS Multi-Tenant Cable Operator Directory
  // =========================================================================
  public listSaasTenants(): {
    tenants: SaasOperatorTenant[];
    activeTenantId: string;
  } {
    const liveSubCount = this.store.subscribers.length;
    const tenants = this.store.saasTenants.map((t) =>
      t.id === this.store.activeTenantId
        ? { ...t, activeSubscribers: Math.max(t.activeSubscribers, liveSubCount) }
        : t
    );
    return {
      tenants,
      activeTenantId: this.store.activeTenantId,
    };
  }

  public upsertSaasTenant(input: Partial<SaasOperatorTenant>): SaasOperatorTenant {
    const now = Date.now();
    const rawSlug = String(input.portalSlug || input.operatorName || `op-${now}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const cleanId = String(input.id || `tenant-${rawSlug || now}`)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);

    const idx = this.store.saasTenants.findIndex((t) => t.id === cleanId);
    const existing = idx >= 0 ? this.store.saasTenants[idx] : undefined;

    const validPlans: SaasPlanTier[] = [
      'Starter Cable ₹999/mo',
      'Growth MSO ₹2,499/mo',
      'Enterprise 100-CH ₹4,999/mo',
    ];
    const planTier: SaasPlanTier = validPlans.includes(input.planTier as SaasPlanTier)
      ? (input.planTier as SaasPlanTier)
      : existing?.planTier || 'Growth MSO ₹2,499/mo';

    const defaultLimits =
      planTier.startsWith('Starter')
        ? { ch: 25, sub: 500 }
        : planTier.startsWith('Enterprise')
        ? { ch: 100, sub: 5000 }
        : { ch: 60, sub: 1500 };

    const validThemes: SaasOperatorTenant['accentTheme'][] = [
      'cyan',
      'emerald',
      'amber',
      'rose',
      'violet',
      'indigo',
    ];
    const accentTheme = validThemes.includes(input.accentTheme as any)
      ? (input.accentTheme as SaasOperatorTenant['accentTheme'])
      : existing?.accentTheme || 'cyan';

    const validStatuses: SaasTenantStatus[] = ['active', 'trial', 'suspended'];
    const status = validStatuses.includes(input.status as any)
      ? (input.status as SaasTenantStatus)
      : existing?.status || 'active';

    const opName = String(input.operatorName ?? existing?.operatorName ?? 'New Cable Operator')
      .trim()
      .slice(0, 100);
    const netName = String(input.networkName ?? existing?.networkName ?? `${opName} TV`)
      .trim()
      .slice(0, 120);
    const appShort = String(
      input.appShortName ?? existing?.appShortName ?? (opName.replace(/\s+/g, '').slice(0, 12) || 'CableTV')
    )
      .trim()
      .slice(0, 12);

    const record: SaasOperatorTenant = {
      id: cleanId,
      operatorName: opName || 'New Cable Operator',
      networkName: netName || 'Cable TV Network',
      brandTagline: String(
        input.brandTagline ?? existing?.brandTagline ?? 'Live Cable, Sports & Local Entertainment'
      )
        .trim()
        .slice(0, 160),
      appShortName: appShort || 'CableTV',
      contactEmail: String(input.contactEmail ?? existing?.contactEmail ?? '').trim().slice(0, 160),
      cityRegion: String(input.cityRegion ?? existing?.cityRegion ?? 'India').trim().slice(0, 80),
      planTier,
      channelLimit: Math.max(
        10,
        Math.min(100, Math.round(Number(input.channelLimit ?? existing?.channelLimit ?? defaultLimits.ch)))
      ),
      subscriberLimit: Math.max(
        50,
        Math.min(50000, Math.round(Number(input.subscriberLimit ?? existing?.subscriberLimit ?? defaultLimits.sub)))
      ),
      activeSubscribers: Math.max(0, Math.round(Number(input.activeSubscribers ?? existing?.activeSubscribers ?? 0))),
      status,
      accentTheme,
      customDomain: String(input.customDomain ?? existing?.customDomain ?? '').trim().slice(0, 120),
      portalSlug: rawSlug || cleanId,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (idx >= 0) this.store.saasTenants[idx] = record;
    else this.store.saasTenants.push(record);

    this.notifyUpdate();
    return record;
  }

  public setSaasTenantStatus(id: string, status: SaasTenantStatus): SaasOperatorTenant | null {
    const t = this.store.saasTenants.find((x) => x.id === id);
    if (!t) return null;
    if (['active', 'trial', 'suspended'].includes(status)) {
      t.status = status;
      t.updatedAt = Date.now();
      this.notifyUpdate();
    }
    return t;
  }

  public activateSaasTenant(id: string): SaasOperatorTenant | null {
    const t = this.store.saasTenants.find((x) => x.id === id);
    if (!t) return null;
    this.store.activeTenantId = t.id;
    t.updatedAt = Date.now();
    this.notifyUpdate();
    return t;
  }

  public deleteSaasTenant(id: string): boolean {
    if (this.store.saasTenants.length <= 1) return false;
    const before = this.store.saasTenants.length;
    this.store.saasTenants = this.store.saasTenants.filter((t) => t.id !== id);
    if (this.store.saasTenants.length !== before) {
      if (this.store.activeTenantId === id && this.store.saasTenants[0]) {
        this.store.activeTenantId = this.store.saasTenants[0].id;
      }
      this.notifyUpdate();
      return true;
    }
    return false;
  }
}
