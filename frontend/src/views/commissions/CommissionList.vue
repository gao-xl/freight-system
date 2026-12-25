<template>
  <div class="page-card">
    <div class="topbar">
      <h3>佣金返佣</h3>
      <div class="actions">
        <el-button @click="router.push('/finance/commission-rules')"
          ><el-icon><Setting /></el-icon>佣金规则</el-button
        >
        <el-button
          v-permission="'commission:create'"
          type="primary"
          @click="openManual"
          ><el-icon><Plus /></el-icon>手工登记</el-button
        >
      </div>
    </div>

    <div class="tip">
      佣金可按规则自动计算（在「佣金规则」中配置），也可手工登记。应收返佣与应付佣金经财务确认后进入财务总账，沿用核销与账期锁账；销售提成仅确认记账，不生成财务费用。
    </div>

    <!-- 方向汇总 -->
    <el-row
      :gutter="12"
      class="stat-bar"
    >
      <el-col
        v-for="d in DIRECTIONS"
        :key="d.value"
        :span="8"
      >
        <el-card
          shadow="never"
          class="stat-card"
        >
          <div class="stat-title">{{ d.label }}</div>
          <div class="stat-line">
            <span>待确认</span><b>{{ moneyText(d.value, 'pending') }}</b>
          </div>
          <div class="stat-line">
            <span>已确认</span><b>{{ moneyText(d.value, 'confirmed') }}</b>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- 筛选 -->
    <el-form
      inline
      class="filter-bar"
    >
      <el-form-item label="方向">
        <el-select
          v-model="query.direction"
          clearable
          placeholder="全部"
          style="width: 140px"
          @change="search"
        >
          <el-option
            v-for="d in DIRECTIONS"
            :key="d.value"
            :label="d.label"
            :value="d.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="状态">
        <el-select
          v-model="query.status"
          clearable
          placeholder="全部"
          style="width: 120px"
          @change="search"
        >
          <el-option
            v-for="(label, value) in STATUS"
            :key="value"
            :label="label"
            :value="value"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="按订单生成">
        <el-select
          v-model="generateOrderId"
          filterable
          remote
          :remote-method="searchOrders"
          :loading="orderSearching"
          placeholder="输入订单号搜索"
          style="width: 240px"
        >
          <el-option
            v-for="o in orderOptions"
            :key="o.id"
            :label="o.orderNo"
            :value="o.id"
          />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-button
          v-permission="'commission:create'"
          type="primary"
          plain
          :disabled="!generateOrderId"
          :loading="generating"
          @click="doGenerate"
          >生成佣金</el-button
        >
      </el-form-item>
      <el-form-item>
        <el-button @click="load(query.page)"
          ><el-icon><Refresh /></el-icon>刷新</el-button
        >
      </el-form-item>
    </el-form>

    <el-table
      v-loading="loading"
      :data="list"
      stripe
    >
      <el-table-column
        prop="commissionNo"
        label="编号"
        width="170"
      />
      <el-table-column
        label="方向"
        width="100"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="DIRECTION_TYPE[row.direction]"
            >{{ DIRECTIONS.find((d) => d.value === row.direction)?.label || row.direction }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="订单"
        min-width="150"
      >
        <template #default="{ row }">{{ row.order?.orderNo || `#${row.orderId}` }}</template>
      </el-table-column>
      <el-table-column
        label="对方 / 业务员"
        min-width="150"
      >
        <template #default="{ row }">
          {{
            row.counterparty?.name ||
            row.salesUser?.name ||
            row.salesUser?.username ||
            (row.direction === 'bonus' ? '未指定业务员' : '-')
          }}
        </template>
      </el-table-column>
      <el-table-column
        label="来源"
        width="90"
      >
        <template #default="{ row }">{{ row.source === 'rule' ? '规则生成' : '手工' }}</template>
      </el-table-column>
      <el-table-column
        label="计算基数"
        width="160"
        align="right"
      >
        <template #default="{ row }">
          <span v-if="row._profitMasked">***</span>
          <span v-else-if="row.calcType === 'percent' && row.rate != null"
            >{{ money(row.baseAmount, row.currency) }} × {{ row.rate }}%</span
          >
          <span v-else>固定金额</span>
        </template>
      </el-table-column>
      <el-table-column
        label="佣金金额"
        width="150"
        align="right"
      >
        <template #default="{ row }">
          <b v-if="row._profitMasked">***</b>
          <b v-else>{{ money(row.amount, row.currency) }}</b>
        </template>
      </el-table-column>
      <el-table-column
        label="状态"
        width="100"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="STATUS_TYPE[row.status]"
            >{{ STATUS[row.status] || row.status }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="财务费用"
        width="110"
      >
        <template #default="{ row }">
          <span v-if="!row.financeRecordId">{{
            row.direction === 'bonus' && row.status === 'confirmed' ? '不进总账' : '-'
          }}</span>
          <el-tag
            v-else
            size="small"
            :type="financeTagType(row.financeRecord?.status)"
            >{{ financeStatusText(row.financeRecord?.status) }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="230"
        fixed="right"
      >
        <template #default="{ row }">
          <template v-if="row.status === 'pending'">
            <el-button
              v-if="!row._profitMasked"
              v-permission="'commission:update'"
              link
              type="primary"
              size="small"
              @click="openAdjust(row)"
              >调整</el-button
            >
            <el-button
              v-permission="'commission:approve'"
              link
              type="success"
              size="small"
              @click="doConfirm(row)"
              >确认</el-button
            >
            <el-button
              v-permission="'commission:delete'"
              link
              type="danger"
              size="small"
              @click="doCancel(row)"
              >作废</el-button
            >
          </template>
          <el-button
            v-else-if="
              row.direction === 'rebate' &&
              row.financeRecordId &&
              row.financeRecord?.status !== 'paid' &&
              row.financeRecord?.status !== 'waived'
            "
            v-permission="'commission:approve'"
            link
            type="primary"
            size="small"
            @click="doReceive(row)"
            >登记到账</el-button
          >
        </template>
      </el-table-column>
    </el-table>

    <el-pagination
      class="pager"
      layout="total, sizes, prev, pager, next"
      :total="total"
      v-model:current-page="query.page"
      v-model:page-size="query.pageSize"
      :page-sizes="[10, 20, 50, 100]"
      @change="load()"
    />

    <!-- 手工登记 / 调整 -->
    <el-dialog
      v-model="dialog.visible"
      :title="dialog.mode === 'adjust' ? '调整佣金' : '手工登记佣金'"
      width="560px"
    >
      <el-form
        ref="formRef"
        :model="form"
        :rules="formRules"
        label-width="110px"
      >
        <el-form-item
          label="方向"
          prop="direction"
        >
          <el-select
            v-model="form.direction"
            :disabled="dialog.mode === 'adjust'"
            style="width: 100%"
            @change="onDirectionChange"
          >
            <el-option
              v-for="d in DIRECTIONS"
              :key="d.value"
              :label="d.label"
              :value="d.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          v-if="dialog.mode !== 'adjust'"
          label="订单"
          prop="orderId"
        >
          <el-select
            v-model="form.orderId"
            filterable
            remote
            :remote-method="searchOrders"
            placeholder="输入订单号搜索"
            style="width: 100%"
          >
            <el-option
              v-for="o in orderOptions"
              :key="o.id"
              :label="o.orderNo"
              :value="o.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          v-if="form.direction !== 'bonus'"
          :label="form.direction === 'rebate' ? '返佣供应商' : '受佣供应商'"
          prop="counterpartyId"
        >
          <el-select
            v-model="form.counterpartyId"
            filterable
            clearable
            placeholder="选择供应商"
            style="width: 100%"
          >
            <el-option
              v-for="s in supplierOptions"
              :key="s.id"
              :label="`${s.name} (${s.code || s.id})`"
              :value="s.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          v-else
          label="归属业务员"
          prop="salesUserId"
        >
          <el-select
            v-model="form.salesUserId"
            filterable
            clearable
            placeholder="留空默认取订单业务员"
            style="width: 100%"
          >
            <el-option
              v-for="u in salesUserOptions"
              :key="u.id"
              :label="`${u.name} (${u.username})`"
              :value="u.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          v-if="dialog.mode !== 'adjust'"
          label="计算方式"
          prop="calcType"
        >
          <el-radio-group v-model="form.calcType">
            <el-radio value="percent">按比例</el-radio>
            <el-radio value="fixed">固定金额</el-radio>
          </el-radio-group>
        </el-form-item>
        <template v-if="form.calcType === 'percent'">
          <el-form-item
            label="计算基数"
            prop="baseAmount"
          >
            <el-input-number
              v-model="form.baseAmount"
              :min="0"
              :precision="2"
              :controls="false"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item
            label="比例(%)"
            prop="rate"
          >
            <el-input-number
              v-model="form.rate"
              :min="0"
              :max="100"
              :precision="4"
              :controls="false"
              style="width: 100%"
            />
          </el-form-item>
        </template>
        <el-form-item
          label="币种"
          prop="currency"
        >
          <el-select
            v-model="form.currency"
            filterable
            allow-create
            placeholder="选择或输入币种"
            style="width: 100%"
          >
            <el-option
              v-for="c in CURRENCIES"
              :key="c.value"
              :label="c.label"
              :value="c.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="佣金金额"
          prop="amount"
        >
          <el-input-number
            v-model="form.amount"
            :min="0.01"
            :precision="2"
            :controls="false"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item
          v-if="dialog.mode === 'adjust'"
          label="调整原因"
          prop="adjustedReason"
        >
          <el-input
            v-model="form.adjustedReason"
            maxlength="255"
            placeholder="规则生成的佣金改动金额、币种或比例时必填"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input
            v-model="form.remark"
            maxlength="255"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog.visible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="submitForm"
          >保存</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { commissionAPI } from '@/api/commission';
import { orderAPI } from '@/api/order';
import { supplierAPI } from '@/api/supplier';
import { money, CURRENCIES } from '@/utils/dicts';

const router = useRouter();

const DIRECTIONS = [
  { value: 'rebate', label: '应收返佣' },
  { value: 'payable', label: '应付佣金' },
  { value: 'bonus', label: '销售提成' },
];
const DIRECTION_TYPE = { rebate: 'success', payable: 'warning', bonus: '' };
const STATUS = { pending: '待确认', confirmed: '已确认', cancelled: '已作废' };
const STATUS_TYPE = { pending: 'warning', confirmed: 'success', cancelled: 'info' };

const loading = ref(false);
const generating = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const summary = ref({});
const query = reactive({ page: 1, pageSize: 20, direction: '', status: '' });

const generateOrderId = ref(null);
const orderOptions = ref([]);
const orderSearching = ref(false);
const supplierOptions = ref([]);
const salesUserOptions = ref([]);

const dialog = reactive({ visible: false, mode: 'create', id: null, version: 0 });
const formRef = ref();
const form = reactive({
  direction: 'rebate',
  orderId: null,
  counterpartyId: null,
  salesUserId: null,
  calcType: 'fixed',
  baseAmount: 0,
  rate: null,
  currency: 'USD',
  amount: null,
  adjustedReason: '',
  remark: '',
});
const formRules = computed(() => ({
  orderId: [{ required: dialog.mode !== 'adjust', message: '请选择订单', trigger: 'change' }],
  counterpartyId: [
    { required: form.direction !== 'bonus', message: '请选择供应商', trigger: 'change' },
  ],
  currency: [{ required: true, message: '请选择币种', trigger: 'change' }],
  amount: [
    { required: true, message: '请输入佣金金额', trigger: 'blur' },
    {
      validator: (_rule, val, cb) => {
        if (!(Number(val) > 0)) cb(new Error('佣金金额必须大于 0'));
        else cb();
      },
      trigger: 'blur',
    },
  ],
}));

function financeTagType(status) {
  if (status === 'paid') return 'success';
  if (status === 'waived') return 'info';
  return 'warning';
}

function financeStatusText(status) {
  if (status === 'paid') return '已结清';
  if (status === 'waived') return '已豁免';
  return '未结清';
}

function moneyText(direction, status) {
  const parts = Object.entries(summary.value)
    .filter(([key]) => key.startsWith(`${direction}|${status}|`))
    .map(([key, value]) => (value === null ? '***' : money(value, key.split('|')[2])));
  return parts.length ? parts.join('，') : '-';
}

function onDirectionChange() {
  if (form.direction === 'bonus') {
    form.counterpartyId = null;
  } else {
    form.salesUserId = null;
  }
}

async function load(page = query.page) {
  loading.value = true;
  try {
    const params = { page, pageSize: query.pageSize };
    if (query.direction) params.direction = query.direction;
    if (query.status) params.status = query.status;
    const d = await commissionAPI.list(params);
    list.value = d.list || [];
    total.value = d.total || 0;
    summary.value = d.summary || {};
  } catch {
    /* 拦截器统一提示 */
  } finally {
    loading.value = false;
  }
}

function search() {
  query.page = 1;
  load(1);
}

async function searchOrders(keyword) {
  if (!keyword) return;
  orderSearching.value = true;
  try {
    const d = await orderAPI.list({ keyword, pageSize: 20 });
    orderOptions.value = d.list || [];
  } catch {
    orderOptions.value = [];
  } finally {
    orderSearching.value = false;
  }
}

async function doGenerate() {
  generating.value = true;
  try {
    const d = await commissionAPI.generate(generateOrderId.value);
    const created = Number(d?.created || 0);
    if (created > 0) {
      ElMessage.success(`已生成 ${created} 条佣金记录`);
    } else {
      ElMessage.info('没有新的佣金可生成');
    }
    load();
  } catch {
    /* 拦截器 */
  } finally {
    generating.value = false;
  }
}

function openManual() {
  dialog.mode = 'create';
  dialog.id = null;
  dialog.version = 0;
  Object.assign(form, {
    direction: 'rebate',
    orderId: null,
    counterpartyId: null,
    salesUserId: null,
    calcType: 'fixed',
    baseAmount: 0,
    rate: null,
    currency: 'USD',
    amount: null,
    adjustedReason: '',
    remark: '',
  });
  dialog.visible = true;
}

function openAdjust(row) {
  dialog.mode = 'adjust';
  dialog.id = row.id;
  dialog.version = Number(row.version || 0);
  Object.assign(form, {
    direction: row.direction,
    orderId: row.orderId,
    counterpartyId: row.counterpartyId,
    salesUserId: row.salesUserId || null,
    calcType: row.calcType || 'fixed',
    baseAmount: Number(row.baseAmount),
    rate: row.rate == null ? null : Number(row.rate),
    currency: row.currency,
    amount: Number(row.amount),
    adjustedReason: '',
    remark: row.remark || '',
  });
  dialog.visible = true;
}

async function submitForm() {
  await formRef.value.validate();
  saving.value = true;
  try {
    const payload = {
      counterpartyId: form.direction === 'bonus' ? null : form.counterpartyId || null,
      salesUserId: form.direction === 'bonus' ? form.salesUserId || null : null,
      baseAmount: form.calcType === 'percent' ? form.baseAmount : 0,
      currency: form.currency,
      amount: form.amount,
      remark: form.remark,
    };
    if (form.calcType === 'percent') {
      payload.rate = form.rate;
    }
    if (dialog.mode === 'adjust') {
      payload.version = dialog.version;
      if (form.adjustedReason) payload.adjustedReason = form.adjustedReason;
      await commissionAPI.update(dialog.id, payload);
      ElMessage.success('已调整');
    } else {
      await commissionAPI.create({
        ...payload,
        direction: form.direction,
        orderId: form.orderId,
        calcType: form.calcType,
        rate: form.calcType === 'percent' ? form.rate : null,
      });
      ElMessage.success('已登记');
    }
    dialog.visible = false;
    load();
  } catch {
    /* 拦截器 */
  } finally {
    saving.value = false;
  }
}

async function doConfirm(row) {
  const label = DIRECTIONS.find((d) => d.value === row.direction)?.label || '佣金';
  const amountText = row._profitMasked ? '***' : money(row.amount, row.currency);
  const tip =
    row.direction === 'bonus'
      ? `确认后该笔销售提成确定为最终金额，不再生成财务费用。`
      : `确认后将在财务总账生成一条${row.direction === 'rebate' ? '应收' : '应付'}费用（${amountText}）。`;
  try {
    await ElMessageBox.confirm(`${tip}是否确认${label} ${row.commissionNo}？`, '确认佣金', {
      type: 'warning',
    });
  } catch {
    return;
  }
  await commissionAPI.confirm(row.id);
  ElMessage.success('已确认');
  load();
}

async function doReceive(row) {
  try {
    await ElMessageBox.confirm(
      `确认已收到 ${row.counterparty?.name || '供应商'} 的返佣 ${money(row.amount, row.currency)}？`,
      '登记返佣到账',
      {
        type: 'warning',
      }
    );
  } catch {
    return;
  }
  await commissionAPI.receive(row.id);
  ElMessage.success('返佣已登记到账');
  load();
}

async function doCancel(row) {
  let reason = '';
  try {
    const r = await ElMessageBox.prompt('请填写作废原因', `作废 ${row.commissionNo}`, {
      inputPattern: /\S+/,
      inputErrorMessage: '作废原因不能为空',
    });
    reason = r.value;
  } catch {
    return;
  }
  await commissionAPI.cancel(row.id, reason);
  ElMessage.success('已作废');
  load();
}

onMounted(async () => {
  load();
  const [supRes, userRes] = await Promise.allSettled([
    supplierAPI.list({ pageSize: 200 }),
    commissionAPI.salesUsers(),
  ]);
  supplierOptions.value = supRes.status === 'fulfilled' ? supRes.value?.list || [] : [];
  salesUserOptions.value = userRes.status === 'fulfilled' ? userRes.value || [] : [];
});
</script>

<style scoped>
.tip {
  padding: 8px 12px;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  border-radius: 4px;
}
.stat-bar {
  margin-bottom: 12px;
}
.stat-card :deep(.el-card__body) {
  padding: 12px 16px;
}
.stat-title {
  margin-bottom: 6px;
  font-weight: 600;
}
.stat-line {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.pager {
  margin-top: 12px;
  justify-content: flex-end;
}
</style>
