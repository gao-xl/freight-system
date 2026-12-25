<template>
  <div class="mobile-shell">
    <header class="mobile-header">
      <span class="m-brand">货代移动工作台</span>
      <span
        v-if="auth.user?.name"
        class="m-user"
      >
        {{ auth.user.name }}
      </span>
    </header>

    <main
      v-if="exchanging"
      class="m-loading"
    >
      正在完成协同平台安全认证...
    </main>
    <main
      v-else-if="oauthError"
      class="m-error"
    >
      <p>{{ oauthError }}</p>
      <el-button
        type="primary"
        @click="$router.push('/login')"
      >
        返回登录页
      </el-button>
    </main>
    <main
      v-else
      class="mobile-body"
    >
      <router-view />
    </main>

    <nav class="mobile-tabbar">
      <router-link
        to="/m/approvals"
        class="tab-item"
        active-class="active"
      >
        <el-icon><Checked /></el-icon>
        <span>放单审批</span>
      </router-link>
      <router-link
        to="/m/reports"
        class="tab-item"
        active-class="active"
      >
        <el-icon><DataAnalysis /></el-icon>
        <span>经营快报</span>
      </router-link>
      <router-link
        to="/m/alerts"
        class="tab-item"
        active-class="active"
      >
        <el-icon><Bell /></el-icon>
        <span>截关预警</span>
      </router-link>
    </nav>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '@/stores/auth';
import { imAPI } from '@/api/im';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const exchanging = ref(false);
const oauthError = ref('');

onMounted(async () => {
  const { code, platform, state, bindToken } = route.query;
  if (code && platform) {
    exchanging.value = true;
    oauthError.value = '';
    try {
      const data = await imAPI.oauthExchange(String(platform), {
        code: String(code),
        state: state ? String(state) : undefined,
        bindToken: bindToken ? String(bindToken) : undefined,
      });
      if (data && data.bound) {
        ElMessage.success('协同平台账号绑定成功');
        router.replace('/m/approvals');
      } else if (data && data.token) {
        localStorage.setItem('token', data.token);
        if (data.user) {
          auth.user = data.user;
          auth.token = data.token;
          localStorage.setItem('user', JSON.stringify(data.user));
        }
        ElMessage.success('协同平台免登成功');
        router.replace('/m/approvals');
      }
    } catch (e) {
      oauthError.value = e?.message || '协同平台授权校验失败，请确认已绑定内部员工账号';
    } finally {
      exchanging.value = false;
    }
  }
});
</script>

<style scoped>
.mobile-shell {
  min-height: 100vh;
  background: var(--bg-canvas);
  display: flex;
  flex-direction: column;
  max-width: 640px;
  margin: 0 auto;
  box-shadow: var(--shadow-md);
}
.mobile-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--sidebar-navy);
  color: var(--sidebar-navy-fg-strong);
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.m-brand {
  font-size: 16px;
  font-weight: 600;
}
.m-user {
  font-size: 13px;
  color: var(--sidebar-navy-fg);
}
.mobile-body {
  flex: 1;
  padding: 12px 12px 76px;
}
.m-loading,
.m-error {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  color: var(--text-secondary);
  text-align: center;
  gap: 12px;
}
.mobile-tabbar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 640px;
  height: 58px;
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle);
  display: flex;
  z-index: 20;
}
.tab-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-size: 12px;
  color: var(--text-muted);
  text-decoration: none;
}
.tab-item.active {
  color: var(--accent);
  font-weight: 600;
}
</style>
