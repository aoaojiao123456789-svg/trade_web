<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
</script>

<template>
  <div class="layout">
    <nav class="nav">
      <span class="brand">Trade</span>
      <RouterLink to="/kline">日K线</RouterLink>
      <RouterLink to="/backtest">策略回测</RouterLink>
      <RouterLink to="/positions">我的持仓</RouterLink>
    </nav>
    <main class="main">
      <RouterView />
    </main>
  </div>
</template>

<style>
:root {
  --bg: #f5f6f8;
  --surface: #ffffff;
  --border: #e3e6eb;
  --hover: #f2f4f7;
  --text: #1c2230;
  --text-muted: #6b7385;
  --accent: #3b6ef5;
  --up: #16a374;
  --down: #e0353f;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f131a;
    --surface: #171c25;
    --border: #262d3a;
    --hover: #1e2430;
    --text: #e6e9ef;
    --text-muted: #8a93a6;
    --accent: #4b7bff;
    --up: #16c784;
    --down: #ea3943;
  }
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family:
    system-ui,
    -apple-system,
    'Segoe UI',
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
  font-size: 14px;
}
</style>

<style scoped>
.nav {
  display: flex;
  align-items: center;
  gap: 24px;
  height: 52px;
  padding: 0 24px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.brand {
  font-weight: 700;
  font-size: 16px;
}
.nav a {
  color: var(--text-muted);
  text-decoration: none;
}
.nav a.router-link-active {
  color: var(--accent);
  font-weight: 600;
}
.main {
  max-width: 1280px;
  margin: 0 auto;
  padding: 20px 24px 40px;
}
@media (max-width: 640px) {
  .nav,
  .main {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>
