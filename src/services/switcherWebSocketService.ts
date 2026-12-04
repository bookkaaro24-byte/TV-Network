/**
 * Studio Vision Switcher WebSocket Service (Remote Vision Mixer Integration)
 * Connects directly to external studio switcher WebSocket interface (v5 protocol on port 4455)
 * AND bridges bidirectionally with BroadcastContext's unified switcher bus so all UI switchers
 * (ObsSceneSwitcherPanel, MultiViewMonitorPanel, StudioWebSocketPanel, TVPlayer, Header) stay synced.
 */

import { BroadcastLogger } from './broadcastLogger';

export interface SwitcherScene {
  sceneName: string;
  sceneIndex: number;
}

export interface SwitcherStatus {
  connected: boolean;
  connecting: boolean;
  authenticated: boolean;
  serverUrl: string;
  version?: string;
  streaming: boolean;
  recording: boolean;
  virtualCam: boolean;
  currentProgramScene: string;
  currentPreviewScene: string;
  transitionName: string;
  transitionDurationMs: number;
  scenes: SwitcherScene[];
  lastError: string | null;
}

export interface SwitcherBridgeHandlers {
  onSetProgramScene?: (sceneName: string) => void;
  onSetPreviewScene?: (sceneName: string) => void;
  onCutTransition?: () => void;
  onAutoTransition?: (durationMs?: number) => void;
  onToggleStreaming?: (forced?: boolean) => void;
  onSetTransition?: (transitionName: string, durationMs?: number) => void;
}

type SwitcherListener = (status: SwitcherStatus) => void;

class SwitcherWebSocketService {
  private ws: WebSocket | null = null;
  private listeners: Set<SwitcherListener> = new Set();
  private messageIdCounter = 1;
  private pendingRequests: Map<string, { resolve: (val: any) => void; reject: (err: any) => void }> = new Map();
  private reconnectTimeout: any = null;
  private bridgeHandlers: SwitcherBridgeHandlers = {};

  private status: SwitcherStatus = {
    connected: false,
    connecting: false,
    authenticated: false,
    serverUrl: 'ws://localhost:4455',
    streaming: false,
    recording: false,
    virtualCam: false,
    currentProgramScene: 'Main PGM Bus (Camera 1)',
    currentPreviewScene: 'Tactical High-Cam (Camera 2)',
    transitionName: 'Fade',
    transitionDurationMs: 300,
    scenes: [
      { sceneName: 'Main PGM Bus (Camera 1)', sceneIndex: 0 },
      { sceneName: 'Tactical High-Cam (Camera 2)', sceneIndex: 1 },
      { sceneName: 'Sports Stadium Live', sceneIndex: 2 },
      { sceneName: '2-Up Host & Guest Split', sceneIndex: 3 },
    ],
    lastError: null,
  };

  public getStatus(): SwitcherStatus {
    return { ...this.status, scenes: [...this.status.scenes] };
  }

  public setSwitcherBridge(handlers: SwitcherBridgeHandlers) {
    this.bridgeHandlers = handlers;
  }

  /**
   * Called by BroadcastContext whenever scene/program/preview changes in the unified switcher bus
   * so StudioWebSocketPanel & connected WebSocket mixers reflect live state without triggering echoes.
   */
  public syncExternalState(patch: {
    scenes?: Array<{ name: string }>;
    currentProgramScene?: string;
    currentPreviewScene?: string;
    transitionName?: string;
    transitionDurationMs?: number;
    streaming?: boolean;
    recording?: boolean;
    virtualCam?: boolean;
  }) {
    let changed = false;

    if (patch.scenes && patch.scenes.length > 0) {
      const nextScenes = patch.scenes.map((s, idx) => ({ sceneName: s.name, sceneIndex: idx }));
      if (JSON.stringify(nextScenes) !== JSON.stringify(this.status.scenes)) {
        this.status.scenes = nextScenes;
        changed = true;
      }
    }
    if (patch.currentProgramScene && patch.currentProgramScene !== this.status.currentProgramScene) {
      this.status.currentProgramScene = patch.currentProgramScene;
      changed = true;
    }
    if (patch.currentPreviewScene && patch.currentPreviewScene !== this.status.currentPreviewScene) {
      this.status.currentPreviewScene = patch.currentPreviewScene;
      changed = true;
    }
    if (patch.transitionName && patch.transitionName !== this.status.transitionName) {
      this.status.transitionName = patch.transitionName;
      changed = true;
    }
    if (
      typeof patch.transitionDurationMs === 'number' &&
      patch.transitionDurationMs !== this.status.transitionDurationMs
    ) {
      this.status.transitionDurationMs = patch.transitionDurationMs;
      changed = true;
    }
    if (typeof patch.streaming === 'boolean' && patch.streaming !== this.status.streaming) {
      this.status.streaming = patch.streaming;
      changed = true;
    }
    if (typeof patch.recording === 'boolean' && patch.recording !== this.status.recording) {
      this.status.recording = patch.recording;
      changed = true;
    }
    if (typeof patch.virtualCam === 'boolean' && patch.virtualCam !== this.status.virtualCam) {
      this.status.virtualCam = patch.virtualCam;
      changed = true;
    }

    if (changed) {
      this.notify();
    }
  }

  public subscribe(listener: SwitcherListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const s = this.getStatus();
    this.listeners.forEach((fn) => fn(s));
  }

  public connect(url = 'ws://localhost:4455', _password = '') {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      this.disconnect();
    }

    this.status.serverUrl = url;
    this.status.connecting = true;
    this.status.lastError = null;
    this.notify();

    BroadcastLogger.log({
      category: 'STATE',
      level: 'info',
      event: 'SWITCHER_WS_CONNECTING',
      message: `Connecting to Studio Switcher WebSocket at ${url}`,
      details: { url },
    });

    try {
      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        this.status.connected = true;
        this.status.connecting = false;
        this.status.authenticated = true;
        this.status.lastError = null;
        this.notify();

        BroadcastLogger.log({
          category: 'STATE',
          level: 'info',
          event: 'SWITCHER_WS_CONNECTED',
          message: `Successfully connected to Studio Vision Mixer WebSocket at ${url}`,
          details: { url },
        });

        this.request('GetSceneList').catch(() => {});
        this.request('GetStreamStatus').catch(() => {});
        this.request('GetRecordStatus').catch(() => {});
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.handleIncomingMessage(data);
        } catch {}
      };

      this.ws.onerror = () => {
        this.status.connecting = false;
        this.status.lastError = 'External mixer unreachable; operating in integrated Studio Switcher Bus sync mode.';
        this.notify();
      };

      this.ws.onclose = () => {
        const wasConnected = this.status.connected;
        this.status.connected = false;
        this.status.connecting = false;
        this.status.authenticated = false;
        if (wasConnected) {
          this.status.lastError = 'Disconnected from external Studio Switcher WebSocket.';
        }
        this.notify();
      };
    } catch (err: any) {
      this.status.connecting = false;
      this.status.lastError = err?.message || 'WebSocket connection error';
      this.notify();
    }
  }

  public disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.status.connected = false;
    this.status.connecting = false;
    this.notify();
  }

  private handleIncomingMessage(msg: any) {
    if (msg.op === 7 && msg.d?.requestId) {
      const pending = this.pendingRequests.get(msg.d.requestId);
      if (pending) {
        if (msg.d.requestStatus?.result) {
          pending.resolve(msg.d.responseData);
        } else {
          pending.reject(new Error(msg.d.requestStatus?.comment || 'Request failed'));
        }
        this.pendingRequests.delete(msg.d.requestId);
      }
    } else if (msg.op === 5 && msg.d?.eventType) {
      const ev = msg.d.eventType;
      const d = msg.d.eventData;

      if (ev === 'CurrentProgramSceneChanged' && d?.sceneName) {
        this.status.currentProgramScene = d.sceneName;
        this.bridgeHandlers.onSetProgramScene?.(d.sceneName);
        this.notify();
      } else if (ev === 'CurrentPreviewSceneChanged' && d?.sceneName) {
        this.status.currentPreviewScene = d.sceneName;
        this.bridgeHandlers.onSetPreviewScene?.(d.sceneName);
        this.notify();
      } else if (ev === 'StreamStateChanged') {
        this.status.streaming = Boolean(d?.outputActive);
        this.bridgeHandlers.onToggleStreaming?.(this.status.streaming);
        this.notify();
      } else if (ev === 'RecordStateChanged') {
        this.status.recording = Boolean(d?.outputActive);
        this.notify();
      }
    }
  }

  public async request(requestType: string, requestData?: any): Promise<any> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return this.handleUnifiedBusRequest(requestType, requestData);
    }

    const requestId = `req-${this.messageIdCounter++}`;
    const payload = {
      op: 6,
      d: {
        requestType,
        requestId,
        requestData: requestData || {},
      },
    };

    // Forward into unified BroadcastContext switcher bus immediately for full UI/TV sync
    this.forwardToBridge(requestType, requestData);

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject });
      this.ws!.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          resolve(this.handleUnifiedBusRequest(requestType, requestData));
        }
      }, 3000);
    });
  }

  private forwardToBridge(requestType: string, requestData?: any) {
    switch (requestType) {
      case 'SetCurrentProgramScene':
        if (requestData?.sceneName) {
          this.bridgeHandlers.onSetProgramScene?.(requestData.sceneName);
        }
        break;
      case 'SetCurrentPreviewScene':
        if (requestData?.sceneName) {
          this.bridgeHandlers.onSetPreviewScene?.(requestData.sceneName);
        }
        break;
      case 'TriggerStudioModeTransition':
        this.bridgeHandlers.onCutTransition?.();
        break;
      case 'TriggerAutoTransition':
        this.bridgeHandlers.onAutoTransition?.(requestData?.durationMs);
        break;
      case 'ToggleStream':
        this.bridgeHandlers.onToggleStreaming?.();
        break;
      case 'SetCurrentSceneTransition':
        if (requestData?.transitionName) {
          this.bridgeHandlers.onSetTransition?.(requestData.transitionName, requestData?.durationMs);
        }
        break;
      default:
        break;
    }
  }

  private handleUnifiedBusRequest(requestType: string, requestData?: any): any {
    switch (requestType) {
      case 'SetCurrentProgramScene':
        if (requestData?.sceneName) {
          this.status.currentProgramScene = requestData.sceneName;
          this.bridgeHandlers.onSetProgramScene?.(requestData.sceneName);
          this.notify();
        }
        return { success: true };
      case 'SetCurrentPreviewScene':
        if (requestData?.sceneName) {
          this.status.currentPreviewScene = requestData.sceneName;
          this.bridgeHandlers.onSetPreviewScene?.(requestData.sceneName);
          this.notify();
        }
        return { success: true };
      case 'TriggerStudioModeTransition': {
        const prevProg = this.status.currentProgramScene;
        this.status.currentProgramScene = this.status.currentPreviewScene;
        this.status.currentPreviewScene = prevProg;
        this.bridgeHandlers.onCutTransition?.();
        this.notify();
        return { success: true };
      }
      case 'TriggerAutoTransition': {
        const prevProg = this.status.currentProgramScene;
        this.status.currentProgramScene = this.status.currentPreviewScene;
        this.status.currentPreviewScene = prevProg;
        this.bridgeHandlers.onAutoTransition?.(requestData?.durationMs);
        this.notify();
        return { success: true };
      }
      case 'ToggleStream':
        this.status.streaming = !this.status.streaming;
        this.bridgeHandlers.onToggleStreaming?.(this.status.streaming);
        this.notify();
        return { outputActive: this.status.streaming };
      case 'ToggleRecord':
        this.status.recording = !this.status.recording;
        this.notify();
        return { outputActive: this.status.recording };
      case 'ToggleVirtualCam':
        this.status.virtualCam = !this.status.virtualCam;
        this.notify();
        return { outputActive: this.status.virtualCam };
      default:
        return { success: true };
    }
  }

  public setProgramScene(sceneName: string) {
    return this.request('SetCurrentProgramScene', { sceneName });
  }

  public setPreviewScene(sceneName: string) {
    return this.request('SetCurrentPreviewScene', { sceneName });
  }

  public cutTransition() {
    return this.request('TriggerStudioModeTransition');
  }

  public autoTransition(durationMs?: number) {
    return this.request('TriggerAutoTransition', { durationMs });
  }

  public toggleStreaming() {
    return this.request('ToggleStream');
  }

  public toggleRecording() {
    return this.request('ToggleRecord');
  }

  public toggleVirtualCamera() {
    return this.request('ToggleVirtualCam');
  }
}

export const switcherWebSocket = new SwitcherWebSocketService();
