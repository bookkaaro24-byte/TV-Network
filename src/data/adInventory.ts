/**
 * Ad Creative Inventory for SSAI (Server-Side Ad Insertion) & SCTE-35 Ingest
 * Uses locally-served, animated branded commercial MP4 spots (/ads/*.mp4) and
 * poster images (/ads/*.png) with zero CORS or 403 failures.
 */

export interface AdCreative {
  id: string;
  title: string;
  advertiser: string;
  category: 'tech' | 'sports' | 'automotive' | 'luxury' | 'business';
  durationSeconds: number;
  videoUrl: string;
  thumbnailUrl: string;
  callToActionUrl: string;
  callToActionText: string;
  description: string;
  isCustom?: boolean;
}

export const DEFAULT_AD_VIDEO_URL = '/ads/ad_google_cloud.mp4';
export const DEFAULT_AD_THUMBNAIL_URL = '/ads/ad_google_cloud.png';

export const VERIFIED_AD_INVENTORY: AdCreative[] = [
  {
    id: 'ad-google-cloud',
    title: 'Google Cloud AI: Build Next-Gen Multimodal Applications',
    advertiser: 'Google Cloud AI',
    category: 'tech',
    durationSeconds: 15,
    videoUrl: '/ads/ad_google_cloud.mp4',
    thumbnailUrl: '/ads/ad_google_cloud.png',
    callToActionUrl: 'https://cloud.google.com/ai',
    callToActionText: 'Explore Cloud AI',
    description: 'Scalable GPU clusters and fast enterprise reasoning infrastructure.',
  },
  {
    id: 'ad-apex-motors',
    title: 'Kaaro Motors EV: All-Electric Performance Sedan',
    advertiser: 'Kaaro Motors EV',
    category: 'automotive',
    durationSeconds: 15,
    videoUrl: '/ads/ad_apex_motors.mp4',
    thumbnailUrl: '/ads/ad_apex_motors.png',
    callToActionUrl: 'https://bookkaaro.tv/#motors-ev',
    callToActionText: 'Explore EV Lineup',
    description: 'Dual-motor all-wheel drive and 600 km fast-charge range.',
  },
  {
    id: 'ad-chronos-swiss',
    title: 'Chronos Geneve: Official Broadcast Timekeeper',
    advertiser: 'Chronos Engineering',
    category: 'luxury',
    durationSeconds: 15,
    videoUrl: '/ads/ad_chronos_swiss.mp4',
    thumbnailUrl: '/ads/ad_chronos_swiss.png',
    callToActionUrl: 'https://bookkaaro.tv/#chronos',
    callToActionText: 'View Collection',
    description: 'Precision titanium chronographs engineered for championship timing.',
  },
  {
    id: 'ad-nike-sports',
    title: 'Pro Performance Lab: Built for Match Day Speed',
    advertiser: 'Sports Kaaro Labs',
    category: 'sports',
    durationSeconds: 15,
    videoUrl: '/ads/ad_nike_sports.mp4',
    thumbnailUrl: '/ads/ad_nike_sports.png',
    callToActionUrl: 'https://bookkaaro.tv/#sports-pro',
    callToActionText: 'Shop Pro Series',
    description: 'Lightweight carbon-plate training gear built for peak endurance.',
  },
  {
    id: 'ad-starlight-quantum',
    title: 'Starlight Cloud: Real-Time Infrastructure Scaling',
    advertiser: 'Starlight Computing',
    category: 'business',
    durationSeconds: 15,
    videoUrl: '/ads/ad_starlight_quantum.mp4',
    thumbnailUrl: '/ads/ad_starlight_quantum.png',
    callToActionUrl: 'https://bookkaaro.tv/#starlight',
    callToActionText: 'Start Free Trial',
    description: 'Automated workload routing and global low-latency edge delivery.',
  },
];

const AD_INVENTORY_STORAGE_KEY = 'apex_ad_creative_inventory_v1';
const DELETED_AD_IDS_STORAGE_KEY = 'apex_deleted_ad_ids_v1';

const DEFAULT_AD_BY_ID = new Map(VERIFIED_AD_INVENTORY.map((a) => [a.id, a]));

export function isInvalidOrSlateAdUrl(url?: string): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  return (
    !trimmed ||
    trimmed === '/master_broadcast_feed.mp4' ||
    trimmed.endsWith('/master_broadcast_feed.mp4') ||
    trimmed.includes('commondatastorage.googleapis.com/gtv-videos-bucket/sample')
  );
}

function sanitizeAdCreative(item: AdCreative): AdCreative {
  const def = DEFAULT_AD_BY_ID.get(item.id);
  const needsVideoUpgrade = isInvalidOrSlateAdUrl(item.videoUrl);
  const needsThumbUpgrade =
    !item.thumbnailUrl || item.thumbnailUrl.includes('images.unsplash.com');
  return {
    ...item,
    videoUrl: needsVideoUpgrade ? def?.videoUrl || DEFAULT_AD_VIDEO_URL : item.videoUrl,
    thumbnailUrl: needsThumbUpgrade ? def?.thumbnailUrl || DEFAULT_AD_THUMBNAIL_URL : item.thumbnailUrl,
  };
}

export function getDeletedAdIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DELETED_AD_IDS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === 'string');
      }
    }
  } catch (err) {
    console.warn('Could not read deleted ad IDs:', err);
  }
  return [];
}

export function saveDeletedAdIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DELETED_AD_IDS_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch (err) {
    console.warn('Could not save deleted ad IDs:', err);
  }
}

export function markAdIdDeleted(id: string): void {
  const current = getDeletedAdIds();
  if (!current.includes(id)) {
    saveDeletedAdIds([...current, id]);
  }
}

export function clearDeletedAdIds(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(DELETED_AD_IDS_STORAGE_KEY);
  } catch {}
}

export function getStoredAdInventory(): AdCreative[] {
  if (typeof window === 'undefined') return VERIFIED_AD_INVENTORY;
  try {
    const deletedSet = new Set(getDeletedAdIds());
    const raw = localStorage.getItem(AD_INVENTORY_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const unique = new Map<string, AdCreative>();
        for (const item of parsed) {
          if (item?.id && !deletedSet.has(item.id)) {
            unique.set(item.id, sanitizeAdCreative(item));
          }
        }
        // Only merge default spots that have not been explicitly deleted
        for (const def of VERIFIED_AD_INVENTORY) {
          if (!unique.has(def.id) && !deletedSet.has(def.id)) {
            unique.set(def.id, def);
          }
        }
        return Array.from(unique.values());
      }
    }
    return VERIFIED_AD_INVENTORY.filter((def) => !deletedSet.has(def.id));
  } catch (err) {
    console.warn('Could not read stored ad inventory:', err);
  }
  return VERIFIED_AD_INVENTORY;
}

export function saveAdInventoryToStorage(inventory: AdCreative[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AD_INVENTORY_STORAGE_KEY, JSON.stringify(inventory));
  } catch (err) {
    console.warn('Could not save ad inventory to localStorage:', err);
  }
}
