/**
 * 输入历史 API：跨会话的已发送提示词记录，组件不直接访问 nexus。
 */

import { nexus } from '@/app/nexus-bridge';
import { unwrap } from '@/app/ipc';
import type { InputHistory } from '@shared/ipc/contracts';

/** 读取跨会话输入历史（按时间升序）。 */
export const loadInputHistory = async (): Promise<InputHistory> =>
  unwrap(await nexus.settings.getInputHistory());

/** 覆盖保存输入历史。 */
export const saveInputHistory = async (items: InputHistory): Promise<InputHistory> =>
  unwrap(await nexus.settings.setInputHistory(items));
