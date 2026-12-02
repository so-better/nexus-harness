<template>
  <div class="nh-memory-page">
    <div class="nh-memory-page__inner">
      <MemorySettings />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 记忆管理整页：包装 MemorySettings，复用与知识库/扩展一致的主区整页布局。
 */

import MemorySettings from '../components/MemorySettings.vue';
</script>

<style scoped lang="less">
@import url('@/styles/page-shell.less');

.nh-memory-page {
  .nh-page-shell();
}

// 内容区限宽居中，内部列表自行滚动
.nh-memory-page__inner {
  .nh-page-shell__inner();
}
</style>
