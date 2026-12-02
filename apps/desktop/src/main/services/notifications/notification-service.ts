/**
 * 后台任务通知：窗口不在前台时提醒完成、失败、审批与提问。
 */

import { app, BrowserWindow, Notification } from 'electron';
import type { NexusEvent } from '@shared/events';
import { isRecoverableFailure } from '@shared/agent-errors';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import type { NotificationBadgeStyle } from '@shared/ipc/contracts';
import { mt } from '../../i18n';

let badgeStyle: NotificationBadgeStyle = 'dot';
const activeNotifications = new Set<Notification>();
let unreadNotificationCount = 0;

/**
 * 设置 Dock 角标样式。
 */
export const setNotificationBadgeStyle = (style: NotificationBadgeStyle): void => {
  badgeStyle = style;
  if (unreadNotificationCount > 0) {
    setBadge(
      badgeStyle === 'dot'
        ? '•'
        : unreadNotificationCount > 99
          ? '99+'
          : String(unreadNotificationCount)
    );
  }
};

const setBadge = (value: string): void => {
  try {
    if (app?.dock) {
      app.dock.setBadge(value);
      return;
    }
    const count = value ? Number.parseInt(value, 10) || 1 : 0;
    app?.setBadgeCount?.(count);
  } catch {
    // 平台不支持系统角标时忽略
  }
};

/**
 * 窗口重新获得焦点时清理待处理提醒。
 */
export const clearNotificationBadge = (): void => {
  unreadNotificationCount = 0;
  setBadge('');
};

let pendingSessionId: string | undefined;

export const consumePendingSession = (): string | null => {
  const sessionId = pendingSessionId ?? null;
  pendingSessionId = undefined;
  return sessionId;
};

const focusSession = (sessionId: string): void => {
  const window = BrowserWindow?.getFocusedWindow?.() ?? BrowserWindow?.getAllWindows?.()[0];
  if (!window) {
    pendingSessionId = sessionId;
    app?.emit?.('activate');
    clearNotificationBadge();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  if (!window.webContents.isDestroyed()) {
    window.webContents.send(IPC_CHANNELS.sessionActivate, sessionId);
  }
  clearNotificationBadge();
};

const notificationText = (
  event: NexusEvent,
  sessionTitle: string
): { title: string; body: string } | undefined => {
  const body = (key: string): string => `${sessionTitle} · ${mt(key)}`;
  switch (event.type) {
    case 'run.completed':
      return { title: mt('notify.completed'), body: body('notify.completedBody') };
    case 'run.failed': {
      // 可续跑失败不算硬失败，提示“等待继续”而不是“失败”
      const code = (event.payload as { error?: { code?: string } }).error?.code;
      if (isRecoverableFailure(code)) {
        return { title: mt('notify.paused'), body: body('notify.pausedBody') };
      }
      return { title: mt('notify.failed'), body: body('notify.failedBody') };
    }
    case 'approval.requested':
      return { title: mt('notify.approval'), body: body('notify.approvalBody') };
    case 'ask_user.requested':
      return { title: mt('notify.question'), body: body('notify.questionBody') };
    default:
      return undefined;
  }
};

/**
 * 按事件发送系统通知；窗口在前台时不打扰。
 */
export const notifyAgentEvent = (event: NexusEvent, sessionTitle: string): void => {
  try {
    if (BrowserWindow?.getFocusedWindow?.()) return;
    if (!Notification?.isSupported?.()) return;
    const text = notificationText(event, sessionTitle);
    if (!text) return;

    const notification = new Notification(text);
    activeNotifications.add(notification);
    notification.on('close', () => activeNotifications.delete(notification));
    notification.on('click', () => focusSession(event.sessionId));
    notification.show();
    unreadNotificationCount += 1;
    setBadge(
      badgeStyle === 'dot'
        ? '•'
        : unreadNotificationCount > 99
          ? '99+'
          : String(unreadNotificationCount)
    );
  } catch {
    // 通知失败不能影响 Agent 事件流
  }
};
