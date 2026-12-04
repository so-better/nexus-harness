<template>
  <div class="nh-account">
    <NDropdown
      v-if="state.user"
      trigger="click"
      placement="top-start"
      :options="menuOptions"
      :menu-props="dropdownMenuProps"
      @select="onSelect"
    >
      <NButton text size="tiny" :title="state.user.email">
        <template #icon>
          <img
            v-if="state.user.avatar"
            class="nh-account__avatar"
            :src="state.user.avatar"
            alt=""
          />
          <AppIcon v-else name="user" :size="14" />
        </template>
        <span class="nh-account__name">{{ state.user.nickname || state.user.email }}</span>
      </NButton>
    </NDropdown>

    <NButton v-else text size="tiny" :title="t('settings.accountHint')" @click="login">
      <template #icon><AppIcon name="user" :size="14" /></template>
      {{ t('settings.accountLogin') }}
    </NButton>
  </div>
</template>

<script setup lang="ts">
/**
 * 状态栏账户入口：未登录显示登录按钮，登录后显示头像与昵称（点击可退出登录）。
 */

import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue';
import { NButton, NDropdown, useMessage, type DropdownOption } from 'naive-ui';
import type { AuthState } from '@shared/ipc/contracts';
import { t } from '@/app/i18n';
import { getAuthState, loginWithSso, logoutSso, onAuthChanged } from '@/app/auth.api';
import { dropdownMenuProps } from '@/app/menu-props';
import { useConfirm } from '@/composables/use-confirm';
import AppIcon from '@/components/AppIcon.vue';

const message = useMessage();
const { confirm } = useConfirm();
const busy = ref(false);
const state = ref<AuthState>({ user: null, expireTime: null, error: null });

const menuOptions = computed<DropdownOption[]>(() => [
  {
    key: 'logout',
    // 图标放在文字右侧；下拉会 teleport，样式用内联避免 scoped 失效
    label: () =>
      h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } }, [
        t('settings.accountLogout'),
        h(AppIcon, { name: 'power', size: 14 })
      ])
  }
]);

/** 登录态错误码映射为本地化文案。 */
const errorTextFor = (error: AuthState['error']): string => {
  switch (error) {
    case 'denied':
      return t('settings.accountErrorDenied');
    case 'state_mismatch':
      return t('settings.accountErrorState');
    case 'failed':
      return t('settings.accountErrorFailed');
    default:
      return '';
  }
};

/** 发起登录；错误提示统一走 toast。 */
const login = async (): Promise<void> => {
  busy.value = true;
  try {
    await loginWithSso();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('settings.accountErrorFailed'));
  } finally {
    busy.value = false;
  }
};

/** 退出登录。 */
const logout = async (): Promise<void> => {
  busy.value = true;
  try {
    state.value = await logoutSso();
    message.success(t('settings.accountLoggedOut'));
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('settings.accountErrorFailed'));
  } finally {
    busy.value = false;
  }
};

const onSelect = (key: string | number): void => {
  if (key === 'logout') requestLogout().catch(() => undefined);
};

/** 二次确认后再退出登录。 */
const requestLogout = async (): Promise<void> => {
  const approved = await confirm({
    title: t('settings.accountLogoutConfirmTitle'),
    content: t('settings.accountLogoutConfirm'),
    positiveText: t('settings.accountLogout')
  });
  if (approved) await logout();
};

let unsubscribe: (() => void) | undefined;

onMounted(async () => {
  try {
    state.value = await getAuthState();
  } catch {
    // 读取失败时保持默认未登录态
  }
  unsubscribe = onAuthChanged((next) => {
    const previousError = state.value.error;
    state.value = next;
    // 回调失败（拒绝/校验失败/兑换失败）时用 toast 提示，状态栏不常驻错误
    if (next.error && next.error !== previousError) message.error(errorTextFor(next.error));
  });
});

onBeforeUnmount(() => {
  unsubscribe?.();
});
</script>

<style scoped lang="less">
.nh-account {
  display: inline-flex;
  align-items: center;
  min-width: 0;
}

.nh-account__avatar {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  object-fit: cover;
}

.nh-account__name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
