<template>
  <div class="page-card">
    <div class="topbar">
      <h3>佣金规则</h3>
      <div class="actions">
        <el-button @click="router.push('/finance/commissions')">返回佣金列表</el-button>
        <el-button
          v-permission="'commission:update'"
          type="primary"
          @click="openCreate"
          ><el-icon><Plus /></el-icon>新建规则</el-button
        >
      </div>
    </div>

    <div class="tip">
      同一方向按优先级由高到低匹配；应收返佣按供应商独立匹配，不同供应商可同时生效，同供应商命中最高优先级规则；应付佣金与销售提成各取最高优先级规则。规则被佣金记录引用时不能删除，只能停用。
    </div>

    <el-table
      v-loading="loading"
      :data="list"
      stripe
    >
      <el-table-column
        prop="name"
        label="规则名称"
        min-width="160"
      />
      <el-table-column
        label="方向"
        width="110"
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
        label="对方 / 业务员"
        min-width="150"
      >
        <template #default="{ row }">
          <template v-if="row.direction === 'bonus'">
            {{
              row.salesUser?.name ||
              row.salesUser?.username ||
              (row.salesUserId ? `业务员 #${row.salesUserId}` : '订单业务员')
            }}
          </template>
          <template v-else>
            {{
              row.supplier?.name || (row.supplierId ? `供应商 #${row.supplierId}` : '全部供应商')
            }}
          </template>
        </template>
      </el-table-column>
      <el-table-column
        label="计算基数"
        width="160"
      >
        <template #default="{ row }"
          >{{ BASE_TYPES[row.baseType] || row.baseType
          }}{{
            row.baseCategory ? `（${FIN_CATEGORY[row.baseCategory] || row.baseCategory}）` : ''
          }}</template
        >
      </el-table-column>
      <el-table-column
        label="计算方式"
        width="150"
      >
        <template #default="{ row }">
          {{
            row.calcType === 'fixed'
              ? `固定 ${money(row.fixedAmount, row.currency)}`
              : `${row.rate}%`
          }}
        </template>
      </el-table-column>
      <el-table-column
        label="有效期"
        min-width="180"
      >
        <template #default="{ row }"
          >{{ row.effectiveFrom || '不限' }} ~ {{ row.effectiveTo || '不限' }}</template
        >
      </el-table-column>
      <el-table-column
        prop="priority"
        label="优先级"
        width="90"
        align="center"
      />
      <el-table-column
        label="状态"
        width="90"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="row.status === 'active' ? 'success' : 'info'"
            >{{ row.status === 'active' ? '启用' : '停用' }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="150"
        fixed="right"
      >
        <template #default="{ row }">
          <el-button
            v-permission="'commission:update'"
            link
            type="primary"
            size="small"
            @click="openEdit(row)"
            >编辑</el-button
          >
          <el-button
            v-permission="'commission:update'"
            link
            type="danger"
            size="small"
            @click="doRemove(row)"
            >删除</el-button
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
      :page-sizes="[20, 50, 100, 200]"
      @change="load()"
    />

    <el-dialog
      v-model="dialog.visible"
      :title="dialog.id ? '编辑佣金规则' : '新建佣金规则'"
      width="620px"
    >
      <el-form
        ref="formRef"
        :model="form"
        :rules="formRules"
        label-width="120px"
      >
        <el-form-item
          label="规则名称"
          prop="name"
        >
          <el-input
            v-model="form.name"
            maxlength="100"
          />
        </el-form-item>
        <el-form-item
          label="方向"
          prop="direction"
        >
          <el-select
            v-model="form.direction"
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
          v-if="form.direction !== 'bonus'"
          :label="form.direction === 'rebate' ? '返佣供应商' : '受佣供应商'"
          prop="supplierId"
        >
          <el-select
            v-model="form.supplierId"
            filterable
            clearable
            :placeholder="form.direction === 'rebate' ? '留空表示适用于所有供应商' : '选择供应商'"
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
          label="指定业务员"
          prop="salesUserId"
        >
          <el-select
            v-model="form.salesUserId"
            filterable
            clearable
            placeholder="留空表示适用于订单归属业务员"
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
          v-if="form.direction !== 'rebate'"
          label="计算基数"
          prop="baseType"
        >
          <el-select
            v-model="form.baseType"
            style="width: 100%"
          >
            <el-option
              v-for="(label, value) in BASE_TYPES"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="限定费用类别">
          <el-select
            v-model="form.baseCategory"
            clearable
            placeholder="全部费用类别"
            style="width: 100%"
          >
            <el-option
              v-for="(label, value) in FIN_CATEGORY"
              :key="value"
              :label="label"
              :value="value"
              :disabled="value === 'commission'"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="计算方式"
          prop="calcType"
        >
          <el-radio-group v-model="form.calcType">
            <el-radio value="percent">按基数比例</el-radio>
            <el-radio value="fixed">固定金额</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item
          v-if="form.calcType === 'percent'"
          label="比例(%)"
          prop="rate"
        >
          <el-input-number
            v-model="form.rate"
            :min="0.0001"
            :max="100"
            :precision="4"
            :controls="false"
            style="width: 100%"
          />
        </el-form-item>
        <template v-else>
          <el-form-item
            label="固定金额"
            prop="fixedAmount"
          >
            <el-input-number
              v-model="form.fixedAmount"
              :min="0.01"
              :precision="2"
              :controls="false"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item
            label="币种"
            prop="currency"
          >
            <el-select
              v-model="form.currency"
              filterable
              allow-create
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
        </template>
        <el-form-item
          label="生效日期"
          prop="effectiveTo"
        >
          <el-date-picker
            v-model="form.effectiveFrom"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 46%"
          />
          <span style="padding: 0 8px">至</span>
          <el-date-picker
            v-model="form.effectiveTo"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 46%"
          />
        </el-form-item>
        <el-form-item
          label="优先级"
          prop="priority"
        >
          <el-input-number
            v-model="form.priority"
            :min="0"
            :max="9999"
          />
        </el-form-item>
        <el-form-item label="状态">
          <el-switch
            v-model="form.status"
            active-value="active"
            inactive-value="inactive"
            active-text="启用"
            inactive-text="停用"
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
import { commissionAPI, commissionRuleAPI } from '@/api/commission';
import { supplierAPI } from '@/api/supplier';
import { money, FIN_CATEGORY, CURRENCIES } from '@/utils/dicts';

const router = useRouter();
const DIRECTIONS = [
  { value: 'rebate', label: '应收返佣' },
  { value: 'payable', label: '应付佣金' },
  { value: 'bonus', label: '销售提成' },
];
const DIRECTION_TYPE = { rebate: 'success', payable: 'warning', bonus: '' };
const BASE_TYPES = { cost: '应付成本', revenue: '应收金额', profit: '订单毛利' };

const loading = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const query = reactive({ page: 1, pageSize: 20 });
const supplierOptions = ref([]);
const salesUserOptions = ref([]);
const dialog = reactive({ visible: false, id: null });
const formRef = ref();
const form = reactive({
  name: '',
  direction: 'rebate',
  supplierId: null,
  salesUserId: null,
  baseType: 'cost',
  baseCategory: null,
  calcType: 'percent',
  rate: 5,
  fixedAmount: null,
  currency: 'USD',
  effectiveFrom: null,
  effectiveTo: null,
  priority: 0,
  status: 'active',
  remark: '',
});

const formRules = computed(() => ({
  name: [{ required: true, message: '请输入规则名称', trigger: 'blur' }],
  direction: [{ required: true, message: '请选择方向', trigger: 'change' }],
  supplierId: [
    {
      required: form.direction === 'payable',
      message: '应付佣金必须指定受佣供应商',
      trigger: 'change',
    },
  ],
  baseType: [
    { required: form.direction !== 'rebate', message: '请选择计算基数', trigger: 'change' },
  ],
  rate:
    form.calcType === 'percent'
      ? [
          { required: true, message: '请输入比例', trigger: 'blur' },
          {
            validator: (_r, val, cb) => {
              if (!(Number(val) > 0)) cb(new Error('比例必须大于 0'));
              else cb();
            },
            trigger: 'blur',
          },
        ]
      : [],
  fixedAmount:
    form.calcType === 'fixed'
      ? [
          { required: true, message: '请输入固定金额', trigger: 'blur' },
          {
            validator: (_r, val, cb) => {
              if (!(Number(val) > 0)) cb(new Error('固定金额必须大于 0'));
              else cb();
            },
            trigger: 'blur',
          },
        ]
      : [],
  currency:
    form.calcType === 'fixed'
      ? [{ required: true, message: '请选择固定金额币种', trigger: 'change' }]
      : [],
  effectiveTo: [
    {
      validator: (_r, val, cb) => {
        if (form.effectiveFrom && val && String(form.effectiveFrom) > String(val)) {
          cb(new Error('生效日期不能晚于失效日期'));
        } else {
          cb();
        }
      },
      trigger: 'change',
    },
  ],
}));

async function load(page = query.page) {
  loading.value = true;
  try {
    const d = await commissionRuleAPI.list({ page, pageSize: query.pageSize });
    list.value = d.list || [];
    total.value = d.total || 0;
  } catch {
    /* 拦截器 */
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  Object.assign(form, {
    name: '',
    direction: 'rebate',
    supplierId: null,
    salesUserId: null,
    baseType: 'cost',
    baseCategory: null,
    calcType: 'percent',
    rate: 5,
    fixedAmount: null,
    currency: 'USD',
    effectiveFrom: null,
    effectiveTo: null,
    priority: 0,
    status: 'active',
    remark: '',
  });
}

function onDirectionChange() {
  if (form.direction === 'rebate') {
    form.baseType = 'cost';
    form.salesUserId = null;
  } else if (form.direction === 'bonus') {
    form.supplierId = null;
    if (form.baseType === 'cost') form.baseType = 'revenue';
  } else {
    form.salesUserId = null;
    if (form.baseType === 'cost') form.baseType = 'revenue';
  }
}

function openCreate() {
  resetForm();
  dialog.id = null;
  dialog.visible = true;
}

function openEdit(row) {
  resetForm();
  Object.assign(form, {
    name: row.name,
    direction: row.direction,
    supplierId: row.supplierId,
    salesUserId: row.salesUserId || null,
    baseType: row.baseType,
    baseCategory: row.baseCategory,
    calcType: row.calcType,
    rate: row.rate == null ? null : Number(row.rate),
    fixedAmount: row.fixedAmount == null ? null : Number(row.fixedAmount),
    currency: row.currency || 'USD',
    effectiveFrom: row.effectiveFrom || null,
    effectiveTo: row.effectiveTo || null,
    priority: Number(row.priority || 0),
    status: row.status || 'active',
    remark: row.remark || '',
  });
  dialog.id = row.id;
  dialog.visible = true;
}

async function submitForm() {
  await formRef.value.validate();
  saving.value = true;
  try {
    const payload = {
      ...form,
      supplierId: form.direction === 'bonus' ? null : form.supplierId,
      salesUserId: form.direction === 'bonus' ? form.salesUserId : null,
    };
    if (form.calcType === 'fixed') {
      payload.rate = null;
    } else {
      payload.fixedAmount = null;
      payload.currency = null;
    }
    if (dialog.id) await commissionRuleAPI.update(dialog.id, payload);
    else await commissionRuleAPI.create(payload);
    ElMessage.success('已保存');
    dialog.visible = false;
    load();
  } catch {
    /* 拦截器 */
  } finally {
    saving.value = false;
  }
}

async function doRemove(row) {
  try {
    await ElMessageBox.confirm(
      `确认删除规则「${row.name}」？已被佣金记录引用的规则不能删除。`,
      '删除规则',
      { type: 'warning' }
    );
  } catch {
    return;
  }
  await commissionRuleAPI.remove(row.id);
  ElMessage.success('已删除');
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
.pager {
  margin-top: 12px;
  justify-content: flex-end;
}
</style>
