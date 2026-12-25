<template>
  <div class="portal-shell">
    <header class="portal-header">
      <div class="portal-brand">
        <span class="portal-title">客户自助门户</span>
        <span class="portal-sub">Freight System · Customer Portal</span>
      </div>
      <div class="portal-user">
        <span class="portal-name">{{ auth.user?.name || auth.user?.username || '客户账号' }}</span>
        <el-button
          size="small"
          plain
          @click="handleLogout"
          >退出登录</el-button
        >
      </div>
    </header>

    <main class="portal-main">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="当前为客户自助门户基础只读视图（仅展示您名下可见订单）"
        class="portal-alert"
      />

      <section class="portal-card">
        <div class="portal-card-head">
          <h2>我的订单</h2>
          <el-button
            size="small"
            :loading="loading"
            @click="loadOrders"
            >刷新</el-button
          >
        </div>

        <el-table
          v-loading="loading"
          :data="orders"
          stripe
          empty-text="暂无可查询订单"
        >
          <el-table-column
            prop="orderNo"
            label="订单号"
            min-width="150"
          />
          <el-table-column
            prop="originPort"
            label="起运港"
            min-width="120"
          />
          <el-table-column
            prop="destPort"
            label="目的港"
            min-width="120"
          />
          <el-table-column
            prop="mblNo"
            label="主单号"
            min-width="150"
          />
          <el-table-column
            prop="etd"
            label="ETD"
            width="120"
          />
          <el-table-column
            prop="eta"
            label="ETA"
            width="120"
          />
          <el-table-column
            prop="status"
            label="状态"
            width="110"
          />
        </el-table>

        <p
          v-if="errorMsg"
          class="portal-error"
        >
          {{ errorMsg }}
        </p>
      </section>
    </main>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import request from '@/api/request';

const router = useRouter();
const auth = useAuthStore();

const orders = ref([]);
const loading = ref(false);
const errorMsg = ref('');

async function loadOrders() {
  loading.value = true;
  errorMsg.value = '';
  try {
    const res = await request.get('/orders', { params: { page: 1, pageSize: 20 } });
    const data = res?.data ?? res;
    orders.value = Array.isArray(data?.list) ? data.list : Array.isArray(data) ? data : [];
  } catch (e) {
    orders.value = [];
    errorMsg.value = e?.message || '当前账号暂未开通订单查询权限，请联系您的业务对接人。';
  } finally {
    loading.value = false;
  }
}

async function handleLogout() {
  if (typeof auth.logout === 'function') {
    await auth.logout();
  } else {
    localStorage.removeItem('token');
  }
  router.replace('/login');
}

onMounted(loadOrders);
</script>

<style scoped>
.portal-shell {
  min-height: 100vh;
  background: var(--bg-canvas);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
}
.portal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 24px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
}
.portal-brand {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.portal-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.portal-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.portal-user {
  display: flex;
  align-items: center;
  gap: 12px;
}
.portal-name {
  font-size: 13px;
  color: var(--text-secondary);
}
.portal-main {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 20px 24px 40px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.portal-alert {
  border-radius: var(--radius-md);
}
.portal-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  box-shadow: var(--shadow-sm);
}
.portal-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}
.portal-card-head h2 {
  margin: 0;
  font-size: 16px;
  color: var(--text-primary);
}
.portal-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
