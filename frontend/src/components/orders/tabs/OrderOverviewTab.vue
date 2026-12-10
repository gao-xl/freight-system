<template>
  <div class="tab-grid">
    <!-- 节点推进卡片 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">履约节点推进（海运{{ ORDER_TYPE[order.type] || 'FCL' }}）</h3>
          <span class="card-sub">
            已完成 {{ flow?.reachedCount || 0 }} / {{ flow?.total || 0 }} 个核心节点
          </span>
        </div>
        <el-button
          v-if="nextNode"
          type="primary"
          size="small"
          :loading="advancing"
          @click="advance(nextNode.key)"
        >
          推进至：{{ nextNode.label }}
        </el-button>
      </div>

      <div class="stepper-row">
        <div
          v-for="n in flow?.nodes || []"
          :key="n.key"
          class="step-item"
          :class="{ reached: n.reached, current: n.current }"
        >
          <div class="step-dot">{{ n.reached ? '✓' : n.index + 1 }}</div>
          <div class="step-label">{{ n.label }}</div>
          <el-button
            v-if="!n.reached"
            link
            size="small"
            type="primary"
            :disabled="advancing"
            @click="advance(n.key)"
          >
            标记完成
          </el-button>
        </div>
      </div>
    </div>

    <!-- Notion 式属性分组编辑器 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">订单基础要素（FCL Single Source of Truth）</h3>
          <span class="card-sub">航线、船期、贸易条款与品名信息统一在此维护</span>
        </div>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveOrder"
        >
          保存基础信息
        </el-button>
      </div>

      <el-form
        :model="form"
        label-width="105px"
      >
        <el-row :gutter="16">
          <el-col :span="8">
            <el-form-item label="起运港 POL">
              <PortSelect v-model="form.originPort" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="目的港 POD">
              <PortSelect v-model="form.destPort" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="贸易条款">
              <el-select
                v-model="form.incoterms"
                clearable
                style="width: 100%"
              >
                <el-option
                  v-for="t in ['FOB', 'CIF', 'CFR', 'EXW', 'DDP', 'DAP']"
                  :key="t"
                  :label="t"
                  :value="t"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="船公司 Carrier">
              <el-input v-model="form.carrier" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="船名 Vessel">
              <el-input v-model="form.vessel" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="航次 Voyage">
              <el-input v-model="form.voyage" />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="预计开船 ETD">
              <el-date-picker
                v-model="form.etd"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="实际开船 ATD">
              <el-date-picker
                v-model="form.atd"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="预计到港 ETA">
              <el-date-picker
                v-model="form.eta"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="实际到港 ATA">
              <el-date-picker
                v-model="form.ata"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="主提单 MBL">
              <el-input v-model="form.mblNo" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="收货地">
              <el-input v-model="form.originPlace" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="交货地">
              <el-input v-model="form.destPlace" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="品名描述">
              <el-input v-model="form.cargoDesc" />
            </el-form-item>
          </el-col>
          <el-col :span="4">
            <el-form-item label="件数">
              <el-input-number
                v-model="form.packageCount"
                :min="0"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="4">
            <el-form-item label="毛重(t)">
              <el-input-number
                v-model="form.cargoWeight"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="4">
            <el-form-item label="体积(m³)">
              <el-input-number
                v-model="form.cargoVolume"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="操作备注">
              <el-input
                v-model="form.remark"
                type="textarea"
                :rows="2"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { orderAPI, orderAdvanceAPI } from '@/api';
import { ORDER_TYPE } from '@/utils/dicts';
import PortSelect from '@/components/PortSelect.vue';

const props = defineProps({
  order: { type: Object, required: true },
  flow: { type: Object, default: null },
});

const emit = defineEmits(['refresh']);
const saving = ref(false);
const advancing = ref(false);
const form = ref({});

watch(
  () => props.order,
  (o) => {
    if (!o) return;
    form.value = {
      originPort: o.originPort || '',
      destPort: o.destPort || '',
      originPlace: o.originPlace || '',
      destPlace: o.destPlace || '',
      incoterms: o.incoterms || '',
      carrier: o.carrier || '',
      vessel: o.vessel || '',
      voyage: o.voyage || '',
      etd: o.etd ? String(o.etd).slice(0, 10) : '',
      eta: o.eta ? String(o.eta).slice(0, 10) : '',
      atd: o.atd ? String(o.atd).slice(0, 10) : '',
      ata: o.ata ? String(o.ata).slice(0, 10) : '',
      mblNo: o.mblNo || '',
      cargoDesc: o.cargoDesc || '',
      packageCount: o.packageCount ?? 0,
      cargoWeight: Number(o.cargoWeight || 0),
      cargoVolume: Number(o.cargoVolume || 0),
      remark: o.remark || '',
      version: o.version,
    };
  },
  { immediate: true, deep: true }
);

const nextNode = computed(() => (props.flow?.nodes || []).find((n) => !n.reached) || null);

async function saveOrder() {
  saving.value = true;
  try {
    await orderAPI.update(props.order.id, {
      ...form.value,
      etd: form.value.etd || null,
      eta: form.value.eta || null,
      atd: form.value.atd || null,
      ata: form.value.ata || null,
    });
    ElMessage.success('订单基础要素已保存');
    emit('refresh');
  } finally {
    saving.value = false;
  }
}

async function advance(node) {
  advancing.value = true;
  try {
    await orderAdvanceAPI(props.order.id, node);
    ElMessage.success('节点已推进');
    emit('refresh');
  } finally {
    advancing.value = false;
  }
}
</script>

<style scoped>
.tab-grid {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.section-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}
.card-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.card-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.stepper-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 10px;
}
.step-item {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.step-item.reached {
  background: var(--brand-soft);
  border-color: transparent;
}
.step-item.current {
  border-color: var(--brand-primary);
}
.step-dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
}
.step-item.reached .step-dot {
  background: var(--brand-primary);
  color: #fff;
  border-color: transparent;
}
.step-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
</style>
