/**
 * 统一的二次确认弹窗：封装 Naive UI useDialog，返回 Promise 便于在异步流程中等待用户决定。
 */
import { reactive } from 'vue';
import { useDialog } from 'naive-ui';
import { t } from '@/app/i18n';

/** 二次确认弹窗类型，决定图标与强调色。 */
export type ConfirmType = 'info' | 'success' | 'warning' | 'error';

/** useConfirm 入参。 */
export interface ConfirmOptions {
  /** 弹窗标题，必填。 */
  title: string;
  /** 正文说明，可选。 */
  content?: string;
  /** 确认按钮文案，默认「确认」。 */
  positiveText?: string;
  /** 取消按钮文案，默认「取消」。 */
  negativeText?: string;
  /** 弹窗类型，默认 info。 */
  type?: ConfirmType;
  /**
   * 确认时的动作；返回 Promise 时弹窗保持打开直到其结束，便于在框内展示加载态。
   * 抛错时弹窗不关闭，交由用户取消或重试。
   */
  onConfirm?: () => void | Promise<void>;
}

/** useConfirm 返回的确认接口。 */
export interface ConfirmApi {
  /** 打开确认弹窗；点确认返回 true，点取消、关闭或遮罩返回 false。 */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

/**
 * 提供 Promise 化的二次确认；调用方需在组件 setup 中调用以复用宿主注入的 dialog。
 */
export function useConfirm(): ConfirmApi {
  const dialog = useDialog();

  const confirm = (options: ConfirmOptions): Promise<boolean> =>
    new Promise((resolve) => {
      // 确认、取消与关闭可能连续触发，用 settled 保证 Promise 只结算一次
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      // 确认按钮 loading/disabled 随 onConfirm 生命周期变化，用响应式对象驱动重渲染
      const positiveButtonProps = reactive({
        type: 'primary' as const,
        size: 'medium' as const,
        loading: false,
        disabled: false
      });

      dialog[options.type ?? 'info']({
        title: options.title,
        positiveText: options.positiveText ?? t('common.confirm'),
        negativeText: options.negativeText ?? t('common.cancel'),
        // Naive 默认让确定按钮继承 dialog 类型色（warning 时呈橙色），这里固定为 primary
        positiveButtonProps,
        negativeButtonProps: { type: 'default', size: 'medium', ghost: false, secondary: true },
        autoFocus: false,
        // 传入 onConfirm 时返回其 Promise，Naive 会等待 Promise 结束再关闭弹窗
        onPositiveClick: () => {
          if (!options.onConfirm) {
            finish(true);
            return;
          }
          // 执行期间按钮进入 loading 并禁用，避免重复触发 onConfirm
          positiveButtonProps.loading = true;
          positiveButtonProps.disabled = true;
          return Promise.resolve(options.onConfirm()).then(
            () => finish(true),
            (error) => {
              // 失败时恢复按钮，保持弹窗打开供用户重试或取消
              positiveButtonProps.loading = false;
              positiveButtonProps.disabled = false;
              throw error;
            }
          );
        },
        onNegativeClick: () => finish(false),
        onClose: () => finish(false),
        // content 为可选，避免在 exactOptionalPropertyTypes 下显式传 undefined
        ...(options.content !== undefined ? { content: options.content } : {})
      });
    });

  return { confirm };
}
