import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  WifiOff,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import type {
  BouquetMaxResolution,
  BroadcasterDrmScheme,
  BroadcasterFeedLicense,
  BroadcasterIngestProtocol,
  ChannelWorkerAssignment,
  SubscriberAccount,
  SubscriptionBouquet,
  TranscodingEngineType,
  TranscodingWorkerNode,
} from '../types/broadcast';

export type CablePlatformSection = 'cas' | 'cluster' | 'ssai' | 'licensing';

interface CablePlatformSuiteProps {
  initialSection?: CablePlatformSection;
}

export const CablePlatformSuite: React.FC<CablePlatformSuiteProps> = ({
  initialSection = 'cas',
}) => {
  const {
    channels,
    adInventory,
    operatorPlatform,
    refreshOperatorPlatform,
    subscriberDeviceId,
  } = useBroadcast();

  const [section, setSection] = useState<CablePlatformSection>(initialSection);
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const flash = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  // =========================================================================
  // Loaded Operator Back-Office Datasets
  // =========================================================================
  const [subscribers, setSubscribers] = useState<SubscriberAccount[]>([]);
  const [nodes, setNodes] = useState<TranscodingWorkerNode[]>([]);
  const [assignments, setAssignments] = useState<ChannelWorkerAssignment[]>([]);
  const [licenses, setLicenses] = useState<BroadcasterFeedLicense[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  const loadAllOperatorData = useCallback(async () => {
    setIsLoadingData(true);
    try {
      const [subRes, cluRes, licRes] = await Promise.all([
        fetch('/api/cas/subscribers').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/cluster/nodes').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/licensing/feeds').then((r) => (r.ok ? r.json() : null)),
      ]);
      if (subRes?.subscribers) setSubscribers(subRes.subscribers);
      if (cluRes?.nodes) setNodes(cluRes.nodes);
      if (cluRes?.assignments) setAssignments(cluRes.assignments);
      if (licRes?.licenses) setLicenses(licRes.licenses);
      await refreshOperatorPlatform();
    } catch {
      flash('Failed to sync live operator backend data', 'err');
    } finally {
      setIsLoadingData(false);
    }
  }, [refreshOperatorPlatform, flash]);

  useEffect(() => {
    void loadAllOperatorData();
  }, [loadAllOperatorData]);

  // =========================================================================
  // 1. CAS & Bouquets State
  // =========================================================================
  const [bouquetDrafts, setBouquetDrafts] = useState<Record<string, SubscriptionBouquet>>({});
  useEffect(() => {
    const map: Record<string, SubscriptionBouquet> = {};
    for (const b of operatorPlatform.bouquets) {
      map[b.id] = b;
    }
    setBouquetDrafts(map);
  }, [operatorPlatform.bouquets]);

  const [newSubCode, setNewSubCode] = useState('');
  const [newSubName, setNewSubName] = useState('');
  const [newSubPhone, setNewSubPhone] = useState('');
  const [newSubPin, setNewSubPin] = useState('1234');
  const [newSubBouquetId, setNewSubBouquetId] = useState('bouquet-family-value');
  const [newSubDays, setNewSubDays] = useState(30);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const updateCasPolicy = async (patch: {
    enforceCasTokenAuth?: boolean;
    tokenTtlMinutes?: number;
    currencyPreference?: 'INR' | 'USD';
  }) => {
    try {
      const res = await fetch('/api/cas/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error('Policy update failed');
      await refreshOperatorPlatform();
      flash('CAS policy updated across edge packager');
    } catch {
      flash('Unable to update CAS configuration', 'err');
    }
  };

  const saveBouquet = async (b: SubscriptionBouquet) => {
    try {
      const res = await fetch('/api/cas/bouquets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error('Save failed');
      await refreshOperatorPlatform();
      flash(`Saved "${b.name}" bouquet pricing & device cap`);
    } catch {
      flash('Failed to save bouquet pricing', 'err');
    }
  };

  const createSubscriber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubName.trim()) {
      flash('Enter subscriber household or customer name', 'err');
      return;
    }
    try {
      const bq = operatorPlatform.bouquets.find((b) => b.id === newSubBouquetId);
      const res = await fetch('/api/cas/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriberCode: newSubCode.trim() || undefined,
          displayName: newSubName.trim(),
          phone: newSubPhone.trim(),
          pin: newSubPin.trim() || '1234',
          bouquetIds: [newSubBouquetId],
          maxDevices: bq?.maxDevices || 2,
          renewDays: newSubDays,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Create failed');
      setSubscribers(data.subscribers || []);
      setNewSubCode('');
      setNewSubName('');
      setNewSubPhone('');
      flash(`Provisioned subscriber ${data.subscriber?.subscriberCode}`);
    } catch (err: any) {
      flash(err?.message || 'Failed to add subscriber', 'err');
    }
  };

  const patchSubscriber = async (payload: Record<string, unknown>, msg: string) => {
    try {
      const res = await fetch('/api/cas/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      setSubscribers(data.subscribers || []);
      flash(msg);
    } catch (err: any) {
      flash(err?.message || 'Subscriber update failed', 'err');
    }
  };

  const kickDevices = async (subId: string) => {
    try {
      const res = await fetch(`/api/cas/subscribers/${encodeURIComponent(subId)}/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.subscribers) setSubscribers(data.subscribers);
      flash('Cleared active device locks for subscriber');
    } catch {
      flash('Failed to kick subscriber devices', 'err');
    }
  };

  const removeSubscriber = async (subId: string) => {
    try {
      const res = await fetch(`/api/cas/subscribers/${encodeURIComponent(subId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.subscribers) setSubscribers(data.subscribers);
      flash('Subscriber removed');
    } catch {
      flash('Failed to remove subscriber', 'err');
    }
  };

  const copyDemoPlaylistForSubscriber = async (sub: SubscriberAccount) => {
    try {
      const res = await fetch('/api/cas/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriberId: sub.id,
          deviceId: subscriberDeviceId,
          channelId: '*',
        }),
      });
      const data = await res.json();
      const token = data.token;
      if (!res.ok || !token) throw new Error(data.message || 'Account not active');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const playlistUrl = `${origin}/api/iptv/playlist.m3u?token=${encodeURIComponent(token)}`;
      await navigator.clipboard.writeText(playlistUrl);
      setCopiedId(sub.id);
      setTimeout(() => setCopiedId(null), 2500);
      flash(`Copied signed M3U URL (${operatorPlatform.tokenTtlMinutes}m TTL) for ${sub.subscriberCode}`);
    } catch (err: any) {
      flash(err?.message || 'Cannot mint stream token for expired/suspended subscriber', 'err');
    }
  };

  // =========================================================================
  // 2. Multi-Node 100-CH Transcoding Cluster State
  // =========================================================================
  const [clusterSearch, setClusterSearch] = useState('');
  const [clusterNodeFilter, setClusterNodeFilter] = useState('ALL');
  const [showAddNode, setShowAddNode] = useState(false);
  const [nodeName, setNodeName] = useState('');
  const [nodeRegion, setNodeRegion] = useState('Mumbai-IN-Edge');
  const [nodeHost, setNodeHost] = useState('https://worker-edge-05.headend.local:8443');
  const [nodeEngine, setNodeEngine] = useState<TranscodingEngineType>('ffmpeg_nvenc');
  const [nodeCap, setNodeCap] = useState(25);
  const [composePreview, setComposePreview] = useState<{ nodeId: string; yml: string } | null>(null);

  const rebalanceCluster = async () => {
    try {
      const res = await fetch('/api/cluster/rebalance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channels: channels.slice(0, 100).map((ch) => ({
            channelId: ch.channelId,
            channelNumber: ch.channelNumber,
            channelName: ch.channelName,
            streamUrl: ch.programs?.[0]?.streamUrl,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rebalance failed');
      setNodes(data.nodes || []);
      setAssignments(data.assignments || []);
      await refreshOperatorPlatform();
      flash(`Balanced ${data.assignments?.length || 0} channels across ${data.nodes?.length || 0} worker nodes`);
    } catch (err: any) {
      flash(err?.message || 'Cluster rebalance failed', 'err');
    }
  };

  const setNodeStatus = async (nodeId: string, status: TranscodingWorkerNode['status']) => {
    try {
      const res = await fetch(`/api/cluster/nodes/${encodeURIComponent(nodeId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Status change failed');
      setNodes(data.nodes || []);
      setAssignments(data.assignments || []);
      await refreshOperatorPlatform();
      flash(
        status === 'offline'
          ? `Node ${nodeId} offline — ${data.reassignedCount || 0} channels auto-failed over (${data.slateFallbackCount || 0} on slate)`
          : `Node ${nodeId} set to ${status.toUpperCase()}`
      );
    } catch (err: any) {
      flash(err?.message || 'Failed to update node status', 'err');
    }
  };

  const addWorkerNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeName.trim()) {
      flash('Enter a worker node name', 'err');
      return;
    }
    try {
      const res = await fetch('/api/cluster/nodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: `node-${Date.now().toString(36)}`,
          name: nodeName.trim(),
          region: nodeRegion.trim(),
          hostUrl: nodeHost.trim(),
          engine: nodeEngine,
          capacityChannels: Number(nodeCap) || 25,
          status: 'online',
          backupNodeId: nodes[0]?.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Node create failed');
      setNodes(data.nodes || []);
      setAssignments(data.assignments || []);
      setShowAddNode(false);
      setNodeName('');
      await refreshOperatorPlatform();
      flash(`Registered worker node "${data.node?.name}"`);
    } catch (err: any) {
      flash(err?.message || 'Could not add node', 'err');
    }
  };

  const loadWorkerCompose = async (nodeId: string) => {
    try {
      const res = await fetch(`/api/cluster/worker-compose/${encodeURIComponent(nodeId)}`);
      if (!res.ok) throw new Error('Failed');
      const yml = await res.text();
      setComposePreview({ nodeId, yml });
    } catch {
      flash('Failed to generate Docker Compose worker config', 'err');
    }
  };

  const downloadComposeFile = (nodeId: string, yml: string) => {
    const blob = new Blob([yml], { type: 'text/yaml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `docker-compose-${nodeId}.yml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredAssignments = useMemo(() => {
    const q = clusterSearch.trim().toLowerCase();
    return assignments.filter((a) => {
      if (clusterNodeFilter !== 'ALL' && a.nodeId !== clusterNodeFilter) return false;
      if (!q) return true;
      return (
        a.channelName.toLowerCase().includes(q) ||
        a.channelId.toLowerCase().includes(q) ||
        String(a.channelNumber).includes(q) ||
        a.nodeId.toLowerCase().includes(q) ||
        a.status.toLowerCase().includes(q)
      );
    });
  }, [assignments, clusterSearch, clusterNodeFilter]);

  // =========================================================================
  // 3. SSAI / SCTE-35 Packager State
  // =========================================================================
  const [ssaiTargetChannel, setSsaiTargetChannel] = useState('ALL');
  const [ssaiSelectedAdId, setSsaiSelectedAdId] = useState(adInventory[0]?.id || '');
  const [ssaiDuration, setSsaiDuration] = useState(15);
  const [ssaiInspectChannel, setSsaiInspectChannel] = useState('apex-101');
  const [stitchedManifestText, setStitchedManifestText] = useState<string>('');
  const [isFetchingManifest, setIsFetchingManifest] = useState(false);

  const inspectStitchedManifest = useCallback(async (chId: string) => {
    setIsFetchingManifest(true);
    try {
      const res = await fetch(`/api/ssai/${encodeURIComponent(chId)}/live.m3u8`);
      const text = await res.text();
      setStitchedManifestText(text);
    } catch {
      setStitchedManifestText('# Failed to fetch live SSAI manifest');
    } finally {
      setIsFetchingManifest(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'ssai' && !stitchedManifestText) {
      void inspectStitchedManifest(ssaiInspectChannel);
    }
  }, [section, stitchedManifestText, ssaiInspectChannel, inspectStitchedManifest]);

  const triggerSsaiBreak = async () => {
    const creative = adInventory.find((a) => a.id === ssaiSelectedAdId) || adInventory[0];
    try {
      const res = await fetch('/api/ssai/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: ssaiTargetChannel,
          adTitle: creative?.title || 'Cable Network Sponsor Break',
          advertiser: creative?.advertiser || 'Book Kaaro Ad Network',
          adCreativeUrl: creative?.videoUrl || '/ads/ad_google_cloud.mp4',
          durationSeconds: ssaiDuration,
        }),
      });
      if (!res.ok) throw new Error('SSAI trigger failed');
      await refreshOperatorPlatform();
      const targetInspect = ssaiTargetChannel === 'ALL' ? ssaiInspectChannel : ssaiTargetChannel;
      setSsaiInspectChannel(targetInspect);
      await inspectStitchedManifest(targetInspect);
      flash(`SCTE-35 CUE-OUT injected into HLS packager (${ssaiDuration}s)`);
    } catch {
      flash('Failed to trigger server-side SSAI break', 'err');
    }
  };

  const stopSsaiBreak = async (channelId?: string) => {
    try {
      const res = await fetch('/api/ssai/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: channelId || 'ALL' }),
      });
      if (!res.ok) throw new Error('Stop failed');
      await refreshOperatorPlatform();
      await inspectStitchedManifest(ssaiInspectChannel);
      flash('SCTE-35 CUE-IN sent — SSAI break ended cleanly');
    } catch {
      flash('Failed to stop SSAI break', 'err');
    }
  };

  // =========================================================================
  // 4. Broadcaster Licensing, IRD/SRT & DRM State
  // =========================================================================
  const [licChannelId, setLicChannelId] = useState(channels[0]?.channelId || 'apex-101');
  const [licBroadcaster, setLicBroadcaster] = useState('');
  const [licContract, setLicContract] = useState('');
  const [licProto, setLicProto] = useState<BroadcasterIngestProtocol>('SRT');
  const [licEndpoint, setLicEndpoint] = useState('srt://ird-ingest.broadcaster.net:9000?mode=caller');
  const [licPassphrase, setLicPassphrase] = useState('');
  const [licDrm, setLicDrm] = useState<BroadcasterDrmScheme>('widevine_fairplay');
  const [licRegions, setLicRegions] = useState('IN,NP,INTL');
  const [licEcmPid, setLicEcmPid] = useState(4100);

  const createLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licBroadcaster.trim()) {
      flash('Enter authorized broadcaster name', 'err');
      return;
    }
    const ch = channels.find((c) => c.channelId === licChannelId);
    try {
      const res = await fetch('/api/licensing/feeds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: licChannelId,
          channelName: ch?.channelName || licChannelId,
          broadcasterName: licBroadcaster.trim(),
          contractId: licContract.trim() || undefined,
          ingestProtocol: licProto,
          ingestEndpoint: licEndpoint.trim(),
          srtPassphrase: licPassphrase.trim() || undefined,
          drmScheme: licDrm,
          widevineLicenseUrl:
            licDrm === 'widevine_fairplay' ? 'https://drm.headend.local/widevine/license' : undefined,
          fairplayCertUrl:
            licDrm === 'widevine_fairplay' ? 'https://drm.headend.local/fairplay/cert.der' : undefined,
          ecmPid: Number(licEcmPid) || 4100,
          allowedRegions: licRegions
            .split(',')
            .map((r) => r.trim().toUpperCase())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save license failed');
      setLicenses(data.licenses || []);
      setLicBroadcaster('');
      setLicContract('');
      setLicPassphrase('');
      await refreshOperatorPlatform();
      flash(`Saved IRD/SRT feed contract for ${ch?.channelName || licChannelId}`);
    } catch (err: any) {
      flash(err?.message || 'Failed to register feed license', 'err');
    }
  };

  const rotateLicenseKey = async (id: string) => {
    try {
      const res = await fetch('/api/licensing/rotate-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error('Rotate failed');
      setLicenses(data.licenses || []);
      await refreshOperatorPlatform();
      flash(`Rotated CENC Key ID -> ${data.license?.cencKeyId}`);
    } catch {
      flash('Failed to rotate DRM key', 'err');
    }
  };

  const toggleLicenseBlackout = async (lic: BroadcasterFeedLicense) => {
    try {
      const res = await fetch('/api/licensing/feeds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...lic,
          blackoutActive: !lic.blackoutActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error('Blackout toggle failed');
      setLicenses(data.licenses || []);
      await refreshOperatorPlatform();
      flash(
        !lic.blackoutActive
          ? `Blackout slate activated on ${lic.channelName}`
          : `Blackout lifted on ${lic.channelName}`
      );
    } catch {
      flash('Failed to toggle channel blackout', 'err');
    }
  };

  const deleteLicense = async (id: string) => {
    try {
      const res = await fetch(`/api/licensing/feeds/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.licenses) setLicenses(data.licenses);
      await refreshOperatorPlatform();
      flash('License record deleted');
    } catch {
      flash('Failed to delete license record', 'err');
    }
  };

  const paidCheapestPrice = useMemo(() => {
    const paid = operatorPlatform.bouquets.filter((b) => !b.isDefaultFree);
    if (paid.length === 0) return '₹49 / $0.99';
    const minInr = Math.min(...paid.map((b) => b.monthlyPriceInr));
    const minUsd = Math.min(...paid.map((b) => b.monthlyPriceUsd));
    return operatorPlatform.currencyPreference === 'USD'
      ? `$${minUsd.toFixed(2)}/mo`
      : `₹${minInr}/mo`;
  }, [operatorPlatform.bouquets, operatorPlatform.currencyPreference]);

  return (
    <div className="space-y-5 text-slate-100">
      {/* Header & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <h3 className="text-base font-bold text-white tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
            Commercial 100-Channel Cable Operator Platform
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Subscriber CAS &amp; budget bouquets, multi-node transcoding cluster, SCTE-35 SSAI stitching, and IRD/SRT DRM licensing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAllOperatorData()}
          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isLoadingData ? 'animate-spin' : ''}`} />
          <span>Sync Telemetry</span>
        </button>
      </div>

      {/* Inline Status Notice */}
      {notice && (
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/60 border-red-700/60 text-red-200'
          }`}
        >
          {notice.type === 'ok' ? (
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
            <span>CAS Stream Lock</span>
            {operatorPlatform.enforceCasTokenAuth ? (
              <Lock className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Unlock className="w-3.5 h-3.5 text-emerald-400" />
            )}
          </div>
          <div className="mt-1.5 text-lg font-bold text-white tabular-nums">
            {operatorPlatform.enforceCasTokenAuth ? 'TOKEN ENFORCED' : 'OPEN PREVIEW'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {subscribers.length} subscribers · Starts {paidCheapestPrice}
          </div>
        </div>

        <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
            <span>Worker Cluster</span>
            <Server className="w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-white tabular-nums">
            {operatorPlatform.clusterSummary.onlineNodes}/{operatorPlatform.clusterSummary.totalNodes} Nodes
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {operatorPlatform.clusterSummary.assignedChannels}/{operatorPlatform.clusterSummary.totalCapacity} channels sharded
          </div>
        </div>

        <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
            <span>SSAI / SCTE-35 Packager</span>
            <Scissors className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-white tabular-nums">
            {operatorPlatform.activeSsaiBreaks.length} Active Breaks
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            HLS Manifest CUE-OUT + CUE-IN
          </div>
        </div>

        <div className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
            <span>Broadcaster DRM &amp; IRD</span>
            <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-white tabular-nums">
            {licenses.length} Contracts
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {licenses.filter((l) => l.blackoutActive).length} blackout · Widevine/DVB-CAS
          </div>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-slate-950 border border-slate-800 rounded-lg">
        {[
          { id: 'cas' as const, label: '1. CAS & Affordable Bouquets', icon: Users },
          { id: 'cluster' as const, label: '2. 100-CH Transcode Cluster', icon: Server },
          { id: 'ssai' as const, label: '3. SSAI / SCTE-35 Packager', icon: Scissors },
          { id: 'licensing' as const, label: '4. Broadcaster IRD/SRT & DRM', icon: KeyRound },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                active
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: SUBSCRIBER BILLING, AFFORDABLE BOUQUETS & CAS TOKEN AUTH      */}
      {/* ===================================================================== */}
      {section === 'cas' && (
        <div className="space-y-5">
          {/* Global CAS Enforcement Controls */}
          <div className="bg-[#090d16] border border-slate-800 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold text-white flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-cyan-400" />
                Signed Stream Token Paywall (?token= HMAC-SHA256)
              </div>
              <p className="text-xs text-slate-400">
                When enabled, paid bouquets require subscriber PIN sign-in and short-lived stream tokens on all .m3u8 / .m3u requests. Free FTA channels remain open.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                value={operatorPlatform.currencyPreference}
                onChange={(e) =>
                  void updateCasPolicy({ currencyPreference: e.target.value as 'INR' | 'USD' })
                }
                aria-label="Currency preference"
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="INR">₹ INR Pricing</option>
                <option value="USD">$ USD Pricing</option>
              </select>

              <select
                value={operatorPlatform.tokenTtlMinutes}
                onChange={(e) =>
                  void updateCasPolicy({ tokenTtlMinutes: Number(e.target.value) })
                }
                aria-label="Signed stream token TTL"
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums"
              >
                <option value={5}>Token TTL: 5 min</option>
                <option value={15}>Token TTL: 15 min</option>
                <option value={30}>Token TTL: 30 min</option>
                <option value={60}>Token TTL: 60 min</option>
              </select>

              <button
                type="button"
                onClick={() =>
                  void updateCasPolicy({ enforceCasTokenAuth: !operatorPlatform.enforceCasTokenAuth })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  operatorPlatform.enforceCasTokenAuth
                    ? 'bg-amber-600 hover:bg-amber-500 border-amber-500 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                {operatorPlatform.enforceCasTokenAuth ? 'CAS Lock Active (Click to Open)' : 'Enable CAS Paywall Lock'}
              </button>
            </div>
          </div>

          {/* 4 Affordable Subscription Bouquets */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Budget-Friendly Subscriber Bouquets
              </h4>
              <span className="text-[11px] text-slate-400">
                Built for mass cable adoption (₹0 FTA to ₹149 Full HD)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {operatorPlatform.bouquets.map((b) => {
                const draft = bouquetDrafts[b.id] || b;
                return (
                  <div
                    key={b.id}
                    className="bg-[#090d16] border border-slate-800 rounded-lg p-3.5 flex flex-col justify-between space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-white">{draft.name}</div>
                          <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                            {draft.tagline}
                          </div>
                        </div>
                        <span className="text-[10px] font-mono text-cyan-300 bg-slate-900 border border-slate-800 px-1.5 py-0.5 rounded tabular-nums shrink-0">
                          {draft.maxResolution}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <label className="block">
                          <span className="text-[10px] text-slate-400 block mb-0.5">INR / mo</span>
                          <input
                            type="number"
                            min={0}
                            value={draft.monthlyPriceInr}
                            onChange={(e) =>
                              setBouquetDrafts((prev) => ({
                                ...prev,
                                [b.id]: { ...draft, monthlyPriceInr: Number(e.target.value) },
                              }))
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-slate-400 block mb-0.5">USD / mo</span>
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={draft.monthlyPriceUsd}
                            onChange={(e) =>
                              setBouquetDrafts((prev) => ({
                                ...prev,
                                [b.id]: { ...draft, monthlyPriceUsd: Number(e.target.value) },
                              }))
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-slate-400 block mb-0.5">Max Screens</span>
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={draft.maxDevices}
                            onChange={(e) =>
                              setBouquetDrafts((prev) => ({
                                ...prev,
                                [b.id]: { ...draft, maxDevices: Number(e.target.value) },
                              }))
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-slate-400 block mb-0.5">Quality Cap</span>
                          <select
                            value={draft.maxResolution}
                            onChange={(e) =>
                              setBouquetDrafts((prev) => ({
                                ...prev,
                                [b.id]: {
                                  ...draft,
                                  maxResolution: e.target.value as BouquetMaxResolution,
                                },
                              }))
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-white"
                          >
                            <option value="480p">480p SD</option>
                            <option value="720p">720p HD</option>
                            <option value="1080p">1080p FHD</option>
                            <option value="4K">4K UHD</option>
                          </select>
                        </label>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void saveBouquet(draft)}
                      className="w-full py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 transition-colors"
                    >
                      Save Bouquet Plan
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add New Prepaid Subscriber */}
          <form
            onSubmit={createSubscriber}
            className="bg-[#090d16] border border-slate-800 rounded-lg p-4 space-y-3"
          >
            <div className="text-xs font-bold text-white flex items-center gap-2">
              <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
              Issue New Subscriber Smartcard &amp; PIN
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input
                type="text"
                placeholder="Household / Customer Name *"
                value={newSubName}
                onChange={(e) => setNewSubName(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <input
                type="text"
                placeholder="Subscriber ID (auto if blank)"
                value={newSubCode}
                onChange={(e) => setNewSubCode(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 uppercase"
              />
              <input
                type="text"
                placeholder="Phone (+91...)"
                value={newSubPhone}
                onChange={(e) => setNewSubPhone(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <input
                type="password"
                placeholder="4-digit PIN (1234)"
                value={newSubPin}
                onChange={(e) => setNewSubPin(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <select
                value={newSubBouquetId}
                onChange={(e) => setNewSubBouquetId(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {operatorPlatform.bouquets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (₹{b.monthlyPriceInr})
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <select
                  value={newSubDays}
                  onChange={(e) => setNewSubDays(Number(e.target.value))}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white w-24"
                >
                  <option value={30}>30 Days</option>
                  <option value={90}>90 Days</option>
                  <option value={365}>365 Days</option>
                </select>
                <button
                  type="submit"
                  className="flex-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white whitespace-nowrap"
                >
                  Create
                </button>
              </div>
            </div>
          </form>

          {/* Active Subscribers Table */}
          <div className="bg-[#090d16] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                Subscriber Ledger (Demo Accounts Pre-Loaded with PIN: 1234)
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {subscribers.length} total
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3 font-medium">Subscriber / Smartcard</th>
                    <th className="py-2 px-3 font-medium">Bouquet Pack</th>
                    <th className="py-2 px-3 font-medium">Status &amp; Expiry</th>
                    <th className="py-2 px-3 font-medium">Active Devices</th>
                    <th className="py-2 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {subscribers.map((sub) => {
                    const packNames = sub.bouquetIds
                      .map((id) => operatorPlatform.bouquets.find((b) => b.id === id)?.name || id)
                      .join(', ');
                    const expDate = new Date(sub.expiresAt).toLocaleDateString();
                    return (
                      <tr key={sub.id} className="hover:bg-slate-900/40">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-white">{sub.displayName}</div>
                          <div className="text-[11px] font-mono text-cyan-400">
                            {sub.subscriberCode} · {sub.smartcardId}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-300">{packNames}</td>
                        <td className="py-2.5 px-3 tabular-nums">
                          <span
                            className={`inline-block text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border mr-1.5 ${
                              sub.status === 'active'
                                ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                                : 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                            }`}
                          >
                            {sub.status}
                          </span>
                          <span className="text-[11px] text-slate-400">Exp {expDate}</span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-300 tabular-nums">
                          {sub.activeDevices.length}/{sub.maxDevices} screens
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                void patchSubscriber(
                                  { id: sub.id, renewDays: 30, status: 'active' },
                                  `Extended ${sub.subscriberCode} +30 days`
                                )
                              }
                              className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-emerald-300"
                            >
                              +30d
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void patchSubscriber(
                                  {
                                    id: sub.id,
                                    status: sub.status === 'suspended' ? 'active' : 'suspended',
                                  },
                                  `${sub.subscriberCode} ${
                                    sub.status === 'suspended' ? 'reactivated' : 'suspended'
                                  }`
                                )
                              }
                              className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-amber-300"
                            >
                              {sub.status === 'suspended' ? 'Activate' : 'Suspend'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void kickDevices(sub.id)}
                              className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-slate-300"
                              title="Reset active device sessions"
                            >
                              Kick
                            </button>
                            <button
                              type="button"
                              onClick={() => void copyDemoPlaylistForSubscriber(sub)}
                              className="px-2 py-1 rounded bg-cyan-950/60 hover:bg-cyan-900/70 border border-cyan-800 text-[11px] font-medium text-cyan-200 flex items-center gap-1"
                              title="Copy short-lived signed M3U playlist URL"
                            >
                              {copiedId === sub.id ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>M3U Token</span>
                            </button>
                            {!sub.id.startsWith('sub-demo-') && (
                              <button
                                type="button"
                                onClick={() => void removeSubscriber(sub.id)}
                                className="p-1 rounded bg-slate-900 hover:bg-red-950/60 border border-slate-700 text-red-400"
                                title="Delete subscriber"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DISTRIBUTED 100-CHANNEL TRANSCODING WORKER CLUSTER             */}
      {/* ===================================================================== */}
      {section === 'cluster' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#090d16] border border-slate-800 rounded-lg p-4">
            <div>
              <h4 className="text-xs font-bold text-white">
                Multi-Node Edge &amp; GPU Sharding (20-30 Channels / Worker + Slate Failover)
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Offload heavy transcoding from this control plane onto NVENC, QuickSync, and MediaMTX workers. Taking a node offline shifts channels automatically.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddNode((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-cyan-400" />
                <span>Add Worker Node</span>
              </button>
              <button
                type="button"
                onClick={() => void rebalanceCluster()}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white flex items-center gap-1.5"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Auto-Rebalance {Math.min(100, channels.length)} Channels</span>
              </button>
            </div>
          </div>

          {showAddNode && (
            <form
              onSubmit={addWorkerNode}
              className="bg-[#090d16] border border-slate-700 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5"
            >
              <input
                type="text"
                placeholder="Node Name *"
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Region"
                value={nodeRegion}
                onChange={(e) => setNodeRegion(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Worker URL"
                value={nodeHost}
                onChange={(e) => setNodeHost(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              />
              <select
                value={nodeEngine}
                onChange={(e) => setNodeEngine(e.target.value as TranscodingEngineType)}
                className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              >
                <option value="ffmpeg_nvenc">FFmpeg NVENC GPU</option>
                <option value="ffmpeg_qsv">FFmpeg Intel QSV</option>
                <option value="mediamtx">MediaMTX SRT Edge</option>
                <option value="nimble_edge">Nimble Streamer</option>
              </select>
              <input
                type="number"
                min={5}
                max={60}
                value={nodeCap}
                onChange={(e) => setNodeCap(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white tabular-nums"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
              >
                Register Node
              </button>
            </form>
          )}

          {/* Worker Nodes Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {nodes.map((node) => {
              const loadPct = Math.min(
                100,
                Math.round((node.assignedChannelIds.length / Math.max(1, node.capacityChannels)) * 100)
              );
              const isDown = node.status === 'offline' || node.status === 'draining';
              return (
                <div
                  key={node.id}
                  className={`bg-[#090d16] border rounded-lg p-4 space-y-3 ${
                    isDown ? 'border-amber-700/70' : 'border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        <span>{node.name}</span>
                        <span
                          className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            node.status === 'online'
                              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                              : node.status === 'draining'
                              ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                              : 'bg-red-950/60 border-red-700/60 text-red-300'
                          }`}
                        >
                          {node.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {node.region} · {node.engine} · {node.hostUrl}
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums">
                      <div className="font-bold text-cyan-300">
                        {node.assignedChannelIds.length} / {node.capacityChannels} ch
                      </div>
                      <div className="text-[10px] text-slate-400">
                        CPU {node.cpuPercent}% · GPU {node.gpuPercent}%
                      </div>
                    </div>
                  </div>

                  {/* Capacity Bar */}
                  <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        loadPct > 90 ? 'bg-amber-500' : 'bg-cyan-500'
                      }`}
                      style={{ width: `${loadPct}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-400">
                      Backup target: <span className="text-slate-200 font-mono">{node.backupNodeId || 'slate_fallback'}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {node.status === 'online' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void setNodeStatus(node.id, 'draining')}
                            className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-amber-300"
                          >
                            Drain
                          </button>
                          <button
                            type="button"
                            onClick={() => void setNodeStatus(node.id, 'offline')}
                            className="px-2.5 py-1 rounded bg-red-950/60 hover:bg-red-900/70 border border-red-800 text-[11px] font-semibold text-red-200 flex items-center gap-1"
                          >
                            <WifiOff className="w-3 h-3" />
                            <span>Failover Test</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void setNodeStatus(node.id, 'online')}
                          className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold text-white"
                        >
                          Bring Online
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void loadWorkerCompose(node.id)}
                        className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-cyan-300 flex items-center gap-1"
                      >
                        <FileCode className="w-3 h-3" />
                        <span>Compose</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {composePreview && (
            <div className="bg-slate-950 border border-cyan-800/60 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-cyan-300 font-mono">
                  docker-compose-{composePreview.nodeId}.yml
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadComposeFile(composePreview.nodeId, composePreview.yml)}
                    className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-bold text-white flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download .yml</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposePreview(null)}
                    className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-300"
                  >
                    Close
                  </button>
                </div>
              </div>
              <pre className="text-[11px] font-mono text-slate-300 bg-[#05080f] border border-slate-800 rounded p-3 overflow-x-auto max-h-60">
                {composePreview.yml}
              </pre>
            </div>
          )}

          {/* 100-Channel Worker Assignment Ledger */}
          <div className="bg-[#090d16] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-bold text-white tabular-nums">
                Channel Sharding Map ({filteredAssignments.length} / {assignments.length})
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Search channel, node, status..."
                  value={clusterSearch}
                  onChange={(e) => setClusterSearch(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs text-white placeholder-slate-500"
                />
                <select
                  value={clusterNodeFilter}
                  onChange={(e) => setClusterNodeFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                >
                  <option value="ALL">All Nodes</option>
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-3 font-medium">CH #</th>
                    <th className="py-2 px-3 font-medium">Channel</th>
                    <th className="py-2 px-3 font-medium">Assigned Worker</th>
                    <th className="py-2 px-3 font-medium">ABR Profile</th>
                    <th className="py-2 px-3 font-medium">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredAssignments.map((row) => (
                    <tr key={row.channelId} className="hover:bg-slate-900/40">
                      <td className="py-2 px-3 font-mono text-slate-400 tabular-nums">
                        {row.channelNumber}
                      </td>
                      <td className="py-2 px-3 font-semibold text-white">{row.channelName}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-cyan-300">
                        {row.nodeId}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400">
                        {row.abrLadder.join(' / ')}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            row.status === 'running'
                              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                              : row.status === 'failover'
                              ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                              : 'bg-red-950/60 border-red-700/60 text-red-300'
                          }`}
                        >
                          {row.status}
                        </span>
                        {row.lastFailoverReason && (
                          <div className="text-[10px] text-amber-300/90 mt-0.5">
                            {row.lastFailoverReason}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: SERVER-SIDE AD INSERTION (SSAI / SCTE-35 MANIFEST PACKAGER)    */}
      {/* ===================================================================== */}
      {section === 'ssai' && (
        <div className="space-y-5">
          <div className="bg-[#090d16] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-white flex items-center gap-2">
                  <Scissors className="w-3.5 h-3.5 text-amber-400" />
                  Server-Side SCTE-35 &amp; HLS Segment Stitching (Set-Top Box + QAM + PWA)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Client overlays (L-bar, lower-third) run in-app, while SSAI injects SCTE-35 #EXT-X-CUE-OUT tags and ad MPEG-TS segments directly into .m3u8 manifests.
                </p>
              </div>
              {operatorPlatform.activeSsaiBreaks.length > 0 && (
                <button
                  type="button"
                  onClick={() => void stopSsaiBreak('ALL')}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-bold text-white shrink-0"
                >
                  Send CUE-IN (Stop All)
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              <select
                value={ssaiTargetChannel}
                onChange={(e) => setSsaiTargetChannel(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                <option value="ALL">All Network Channels</option>
                {channels.slice(0, 40).map((ch) => (
                  <option key={ch.channelId} value={ch.channelId}>
                    CH {ch.channelNumber} · {ch.channelName}
                  </option>
                ))}
              </select>

              <select
                value={ssaiSelectedAdId}
                onChange={(e) => setSsaiSelectedAdId(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                {adInventory.map((ad) => (
                  <option key={ad.id} value={ad.id}>
                    {ad.title} ({ad.advertiser})
                  </option>
                ))}
              </select>

              <select
                value={ssaiDuration}
                onChange={(e) => setSsaiDuration(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white tabular-nums"
              >
                <option value={15}>Break Duration: 15s</option>
                <option value={30}>Break Duration: 30s</option>
                <option value={60}>Break Duration: 60s</option>
              </select>

              <button
                type="button"
                onClick={() => void triggerSsaiBreak()}
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white"
              >
                Stitch SCTE-35 Ad Break
              </button>
            </div>
          </div>

          {operatorPlatform.activeSsaiBreaks.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {operatorPlatform.activeSsaiBreaks.map((brk) => {
                const remSec = Math.max(0, Math.round((brk.endsAt - Date.now()) / 1000));
                return (
                  <div
                    key={brk.breakId}
                    className="bg-amber-950/20 border border-amber-700/60 rounded-lg p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-amber-200 truncate">
                        {brk.adTitle} · {brk.advertiser}
                      </div>
                      <div className="text-[11px] font-mono text-slate-300 mt-0.5 tabular-nums">
                        Target: {brk.channelId} · Event #{brk.scte35EventId} · {remSec}s left
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                        SCTE35-OUT: {brk.scte35Base64}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void stopSsaiBreak(brk.channelId)}
                      className="px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white shrink-0"
                    >
                      Cue-In
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Stitched Manifest Inspector */}
          <div className="bg-[#090d16] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-white flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                Live Stitched Packager Output (/api/ssai/:channelId/live.m3u8)
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={ssaiInspectChannel}
                  onChange={(e) => {
                    setSsaiInspectChannel(e.target.value);
                    void inspectStitchedManifest(e.target.value);
                  }}
                  className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs text-white"
                >
                  {channels.slice(0, 30).map((ch) => (
                    <option key={ch.channelId} value={ch.channelId}>
                      CH {ch.channelNumber} · {ch.channelName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void inspectStitchedManifest(ssaiInspectChannel)}
                  className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${isFetchingManifest ? 'animate-spin' : ''}`} />
                  <span>Inspect Manifest</span>
                </button>
              </div>
            </div>
            <pre className="bg-[#05080f] border border-slate-800 rounded p-3 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-64 leading-relaxed">
              {stitchedManifestText || '# Click Inspect Manifest to load live HLS output'}
            </pre>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: BROADCASTER LICENSING, IRD/SRT FEEDS & DRM / DVB-CAS           */}
      {/* ===================================================================== */}
      {section === 'licensing' && (
        <div className="space-y-5">
          <form
            onSubmit={createLicense}
            className="bg-[#090d16] border border-slate-800 rounded-lg p-4 space-y-3"
          >
            <div className="text-xs font-bold text-white flex items-center gap-2">
              <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
              Register Authorized Broadcaster Feed (IRD Satellite / SRT / Widevine CENC / DVB SimulCrypt)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <select
                value={licChannelId}
                onChange={(e) => setLicChannelId(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {channels.slice(0, 50).map((ch) => (
                  <option key={ch.channelId} value={ch.channelId}>
                    CH {ch.channelNumber} · {ch.channelName}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Authorized Broadcaster Name *"
                value={licBroadcaster}
                onChange={(e) => setLicBroadcaster(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <input
                type="text"
                placeholder="Contract / IRD License ID"
                value={licContract}
                onChange={(e) => setLicContract(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <select
                value={licProto}
                onChange={(e) => setLicProto(e.target.value as BroadcasterIngestProtocol)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="SRT">Encrypted SRT Contribution</option>
                <option value="IRD_UDP">IRD Satellite UDP Multicast</option>
                <option value="RTMP">Dedicated RTMP Lease</option>
                <option value="HLS">Authorized Partner HLS</option>
              </select>

              <input
                type="text"
                placeholder="Ingest Endpoint (srt:// or udp://)"
                value={licEndpoint}
                onChange={(e) => setLicEndpoint(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 lg:col-span-2"
              />
              <input
                type="password"
                placeholder="SRT Passphrase (hashed server-side)"
                value={licPassphrase}
                onChange={(e) => setLicPassphrase(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
              />
              <select
                value={licDrm}
                onChange={(e) => setLicDrm(e.target.value as BroadcasterDrmScheme)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="widevine_fairplay">Widevine + FairPlay CENC</option>
                <option value="dvb_simulcrypt">DVB SimulCrypt Cable CAS</option>
                <option value="cas_token">Signed CAS Token Only</option>
                <option value="none">FTA Unencrypted</option>
              </select>

              <input
                type="text"
                placeholder="Allowed Regions (IN,NP,INTL)"
                value={licRegions}
                onChange={(e) => setLicRegions(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                placeholder="DVB ECM PID (4100)"
                value={licEcmPid}
                onChange={(e) => setLicEcmPid(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white tabular-nums"
              />
              <button
                type="submit"
                className="lg:col-span-2 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
              >
                Register Commercial License &amp; DRM Keys
              </button>
            </div>
          </form>

          {/* Contracts Ledger */}
          <div className="bg-[#090d16] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                Licensed IRD / SRT &amp; DRM Feed Registry
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {licenses.length} feeds
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-3 font-medium">Channel &amp; Broadcaster</th>
                    <th className="py-2 px-3 font-medium">Ingest &amp; Regions</th>
                    <th className="py-2 px-3 font-medium">DRM / CENC Key ID</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {licenses.map((lic) => (
                    <tr key={lic.id} className="hover:bg-slate-900/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-white">{lic.channelName}</div>
                        <div className="text-[11px] text-slate-400">
                          {lic.broadcasterName} · <span className="font-mono text-slate-300">{lic.contractId}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-[11px] text-cyan-300">
                          {lic.ingestProtocol} {lic.srtPassphraseConfigured ? '· AES Passphrase' : ''}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[220px]">
                          {lic.ingestEndpoint} ({lic.allowedRegions.join(', ')})
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div className="text-emerald-300">{lic.drmScheme}</div>
                        <div className="text-slate-400">
                          {lic.cencKeyId || 'N/A'} · ECM {lic.ecmPid || 4100}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            lic.blackoutActive
                              ? 'bg-red-950/70 border-red-700 text-red-200'
                              : lic.status === 'active'
                              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                              : 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                          }`}
                        >
                          {lic.blackoutActive ? 'BLACKOUT SLATE' : lic.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void rotateLicenseKey(lic.id)}
                            className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-cyan-300 flex items-center gap-1"
                            title="Rotate CENC encryption key ID"
                          >
                            <RotateCw className="w-3 h-3" />
                            <span>Rotate Key</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleLicenseBlackout(lic)}
                            className={`px-2 py-1 rounded border text-[11px] font-medium flex items-center gap-1 ${
                              lic.blackoutActive
                                ? 'bg-emerald-700 hover:bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-red-950/60 hover:bg-red-900/70 border-red-800 text-red-200'
                            }`}
                          >
                            <ShieldAlert className="w-3 h-3" />
                            <span>{lic.blackoutActive ? 'Lift Blackout' : 'Blackout'}</span>
                          </button>
                          {!lic.id.startsWith('lic-default-') && (
                            <button
                              type="button"
                              onClick={() => void deleteLicense(lic.id)}
                              className="p-1 rounded bg-slate-900 hover:bg-red-950/60 border border-slate-700 text-red-400"
                              title="Remove contract"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
