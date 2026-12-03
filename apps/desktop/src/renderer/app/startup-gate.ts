/**
 * 启动门控：启动动画结束（含“无动画”的情况）后置位，供启动后的自动任务
 * （如更新检查）等待，避免与启动动画叠层。
 */

import { ref } from 'vue';

/** 启动动画是否已结束；无动画时在挂载后立即置位。 */
export const startupSettled = ref(false);

/** 标记启动动画已结束；幂等，可重复调用。 */
export const settleStartup = (): void => {
  startupSettled.value = true;
};
