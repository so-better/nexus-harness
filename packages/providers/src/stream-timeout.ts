/**
 * 流式请求超时控制：连接、首字节与流空闲三个阶段共用一个 AbortController，
 * 任一阶段超时或调用方取消都会中止底层 fetch 与流读取。
 */

import type { ProviderStreamEvent } from './types';

/** 流式请求三阶段超时（毫秒） */
export interface StreamTimeouts {
  /** 等待响应头的连接超时 */
  connectMs: number;
  /** 等待首个流式分片的超时；推理模型可能思考较久，应留足 */
  firstByteMs: number;
  /** 相邻流式分片之间的最大空闲间隔 */
  idleMs: number;
}

/** 默认超时：连接 30s、首字节 5min、流空闲 2min */
export const DEFAULT_STREAM_TIMEOUTS: StreamTimeouts = {
  connectMs: 30_000,
  firstByteMs: 300_000,
  idleMs: 120_000
};

/** 超时发生的阶段 */
export type StreamTimeoutPhase = 'connect' | 'first-byte' | 'idle';

/**
 * 流式读取看门狗：统一管理超时与外部取消。
 * 收到数据后调用 arm 进入下一阶段；dispose 释放定时器与外部监听。
 */
export class StreamWatchdog {
  readonly controller = new AbortController();
  private readonly external: AbortSignal | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private phase: StreamTimeoutPhase | undefined;

  constructor(external?: AbortSignal) {
    this.external = external;
    if (external) {
      if (external.aborted) this.controller.abort();
      else external.addEventListener('abort', this.onExternalAbort, { once: true });
    }
  }

  private readonly onExternalAbort = (): void => {
    this.controller.abort();
  };

  /** 因超时中止时的阶段；调用方取消时为 undefined */
  get timedOut(): StreamTimeoutPhase | undefined {
    return this.phase;
  }

  /** 是否由调用方取消（用于区分取消与超时） */
  get aborted(): boolean {
    return this.external?.aborted === true;
  }

  /** 设定当前阶段超时；调用会重置上一阶段的定时器 */
  arm(ms: number, phase: StreamTimeoutPhase): void {
    this.clear();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.phase = phase;
      this.controller.abort();
    }, ms);
  }

  /** 清除当前阶段定时器 */
  clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** 释放定时器与外部取消监听 */
  dispose(): void {
    this.clear();
    this.external?.removeEventListener('abort', this.onExternalAbort);
  }
}

/** 超时阶段对应的用户可见文案 */
export const timeoutErrorMessage = (phase: StreamTimeoutPhase): string => {
  switch (phase) {
    case 'connect':
      return 'Timed out connecting to the model service';
    case 'first-byte':
      return 'Timed out waiting for the model response';
    default:
      return 'Model stream went idle for too long';
  }
};

/** 把超时阶段归一化为统一的流式错误事件 */
export const providerTimeoutEvent = (phase: StreamTimeoutPhase): ProviderStreamEvent => ({
  type: 'error',
  code: 'PROVIDER_TIMEOUT',
  message: timeoutErrorMessage(phase)
});
