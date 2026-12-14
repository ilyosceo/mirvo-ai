import {
  MIRVO_PROTOCOL_VERSION,
  type HighlightStyle,
  type InteractionMode,
  type LabelMap,
  type ParamMap,
  type VisualAckEvent,
  type VisualCommand,
  type VisualCommandPayload,
  type VisualEvent,
  type VisualRuntimeState,
} from './protocol';

export interface CommandTraceEntry {
  id: string;
  timestamp: number;
  direction: 'cmd' | 'ack' | 'evt';
  summary: string;
  ok?: boolean;
  latencyMs?: number;
  payload: unknown;
}

type PendingAck = {
  sentAt: number;
  timer: number;
  resolve: (ack: VisualAckEvent) => void;
};

/**
 * Host-side `MessageChannel` controller for Layer-1 Visual Core iframes.
 * Sends versioned commands with unique `cmdId`s and resolves structured `VisualAckEvent`s.
 */
export class VisualHostController {
  private port: MessagePort | null = null;
  private cmdSeq = 0;
  private pendingAcks = new Map<string, PendingAck>();
  private eventListeners = new Set<(ev: VisualEvent) => void>();
  private traceListeners = new Set<(entry: CommandTraceEntry) => void>();
  private latestState: VisualRuntimeState | null = null;
  private readyResolve: ((state: VisualRuntimeState) => void) | null = null;

  connectToIframe(iframe: HTMLIFrameElement): Promise<VisualRuntimeState> {
    this.disposePortOnly();

    const win = iframe.contentWindow;
    if (!win) {
      return Promise.reject(new Error('Iframe contentWindow is unavailable'));
    }

    const channel = new MessageChannel();
    this.port = channel.port1;

    return new Promise<VisualRuntimeState>((resolve) => {
      this.readyResolve = resolve;

      channel.port1.onmessage = (ev: MessageEvent<VisualEvent>) => {
        const msg = ev.data;
        if (!msg || typeof msg !== 'object' || msg.v !== MIRVO_PROTOCOL_VERSION) return;

        if (msg.type === 'ready') {
          this.latestState = msg.state;
          this.emitTrace({
            id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: Date.now(),
            direction: 'evt',
            summary: `ready (${msg.bundleId}) → step=${msg.state.stepId}`,
            ok: true,
            payload: msg,
          });
          this.notifyEvent(msg);
          if (this.readyResolve) {
            const r = this.readyResolve;
            this.readyResolve = null;
            r(msg.state);
          }
          return;
        }

        if (msg.type === 'ack') {
          this.latestState = msg.state;
          const pending = this.pendingAcks.get(msg.cmdId);
          const latencyMs = pending ? Math.round(performance.now() - pending.sentAt) : undefined;
          if (pending) {
            window.clearTimeout(pending.timer);
            this.pendingAcks.delete(msg.cmdId);
            pending.resolve(msg);
          }
          this.emitTrace({
            id: `ack-${msg.cmdId}`,
            timestamp: Date.now(),
            direction: 'ack',
            summary: msg.ok
              ? `ack ${msg.cmdId} OK (${latencyMs ?? 0}ms) · step=${msg.state.stepId} · derived=${JSON.stringify(msg.state.derived)}`
              : `ack ${msg.cmdId} ERR [${msg.error}]: ${msg.detail}`,
            ok: msg.ok,
            latencyMs,
            payload: msg,
          });
          this.notifyEvent(msg);
          return;
        }

        if (msg.type === 'stepEntered') {
          this.latestState = msg.state;
        } else if (msg.type === 'paramChanged') {
          this.latestState = {
            stepId: this.latestState?.stepId || '',
            params: { ...msg.params },
            derived: { ...msg.derived },
            labels: this.latestState?.labels || {},
            mode: this.latestState?.mode || 'interact',
          };
        }

        this.emitTrace({
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: Date.now(),
          direction: 'evt',
          summary:
            msg.type === 'paramChanged'
              ? `paramChanged (${msg.by}) · params=${JSON.stringify(msg.params)} → derived=${JSON.stringify(msg.derived)}`
              : msg.type === 'stepEntered'
                ? `stepEntered → ${msg.stepId}`
                : `error → ${msg.message}`,
          ok: msg.type !== 'error',
          payload: msg,
        });
        this.notifyEvent(msg);
      };

      channel.port1.start();
      win.postMessage({ type: 'MIRVO_PORT_INIT', v: MIRVO_PROTOCOL_VERSION }, '*', [channel.port2]);
    });
  }

  getLatestState(): VisualRuntimeState | null {
    return this.latestState;
  }

  onEvent(listener: (ev: VisualEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onTrace(listener: (entry: CommandTraceEntry) => void): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  private notifyEvent(ev: VisualEvent) {
    for (const cb of this.eventListeners) {
      cb(ev);
    }
  }

  private emitTrace(entry: CommandTraceEntry) {
    for (const cb of this.traceListeners) {
      cb(entry);
    }
  }

  sendCommand(payload: VisualCommandPayload, timeoutMs = 3200): Promise<VisualAckEvent> {
    this.cmdSeq += 1;
    const cmdId = `c${this.cmdSeq}`;
    const fullCmd = {
      v: MIRVO_PROTOCOL_VERSION,
      cmdId,
      ...payload,
    } as VisualCommand;

    this.emitTrace({
      id: `cmd-${cmdId}`,
      timestamp: Date.now(),
      direction: 'cmd',
      summary: `${cmdId} → ${this.describeCommand(payload)}`,
      payload: fullCmd,
    });

    if (!this.port) {
      const fallbackState: VisualRuntimeState = this.latestState || {
        stepId: '',
        params: {},
        derived: {},
        labels: {},
        mode: 'view',
      };
      return Promise.resolve({
        v: 1,
        type: 'ack',
        cmdId,
        ok: false,
        error: 'runtime_error',
        detail: 'MessageChannel port is not connected yet.',
        state: fallbackState,
      });
    }

    return new Promise<VisualAckEvent>((resolve) => {
      const sentAt = performance.now();
      const timer = window.setTimeout(() => {
        this.pendingAcks.delete(cmdId);
        const fallbackState: VisualRuntimeState = this.latestState || {
          stepId: '',
          params: {},
          derived: {},
          labels: {},
          mode: 'view',
        };
        resolve({
          v: 1,
          type: 'ack',
          cmdId,
          ok: false,
          error: 'timeout',
          detail: `Command ${cmdId} (${payload.type}) timed out after ${timeoutMs}ms`,
          state: fallbackState,
        });
      }, timeoutMs);

      this.pendingAcks.set(cmdId, { sentAt, timer, resolve });
      this.port!.postMessage(fullCmd);
    });
  }

  private describeCommand(p: VisualCommandPayload): string {
    switch (p.type) {
      case 'goto':
        return `goto("${p.stepId}", ${p.transition || 'animate'})`;
      case 'highlight':
        return `highlight([${p.ids.join(', ')}], ${p.style || 'pulse'})`;
      case 'setLabels':
        return `setLabels(${Object.keys(p.labels).join(', ')})`;
      case 'setParams':
        return `setParams(${JSON.stringify(p.params)})`;
      case 'setMode':
        return `setMode("${p.mode}")`;
      default:
        return p.type;
    }
  }

  goto(stepId: string, opts?: { transition?: 'animate' | 'snap'; params?: ParamMap }) {
    return this.sendCommand({
      type: 'goto',
      stepId,
      transition: opts?.transition ?? 'animate',
      params: opts?.params,
    });
  }

  highlight(ids: string[], opts?: { style?: HighlightStyle; ttlMs?: number }) {
    return this.sendCommand({
      type: 'highlight',
      ids,
      style: opts?.style ?? 'pulse',
      ttlMs: opts?.ttlMs ?? 3600,
    });
  }

  clearHighlight() {
    return this.sendCommand({ type: 'clearHighlight' });
  }

  setLabels(labels: LabelMap) {
    return this.sendCommand({ type: 'setLabels', labels });
  }

  resetLabels() {
    return this.sendCommand({ type: 'resetLabels' });
  }

  setParams(params: ParamMap, transition: 'animate' | 'snap' = 'animate') {
    return this.sendCommand({ type: 'setParams', params, transition });
  }

  setMode(mode: InteractionMode) {
    return this.sendCommand({ type: 'setMode', mode });
  }

  reset() {
    return this.sendCommand({ type: 'reset' });
  }

  getState() {
    return this.sendCommand({ type: 'getState' });
  }

  private disposePortOnly() {
    for (const [, p] of this.pendingAcks) {
      window.clearTimeout(p.timer);
    }
    this.pendingAcks.clear();
    if (this.port) {
      try {
        this.port.onmessage = null;
        this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }
  }

  destroy() {
    this.disposePortOnly();
    this.eventListeners.clear();
    this.traceListeners.clear();
  }
}
