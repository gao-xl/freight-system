<template>
  <div class="tab-grid">
    <!-- 订舱、四截与免箱期 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">订舱、四截时间与目的港免箱期</h3>
          <span class="card-sub">填写实际到港 ATA + 免箱天数，保存后后端自动计算免箱到期日</span>
        </div>
        <el-button
          type="primary"
          :loading="savingSchedule"
          @click="saveSchedule"
        >
          保存船期与四截
        </el-button>
      </div>

      <el-form
        :model="scheduleForm"
        label-width="110px"
      >
        <el-row :gutter="14">
          <el-col :span="8">
            <el-form-item label="订舱号 S/O">
              <el-input v-model="scheduleForm.bookingNo" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="码头 Terminal">
              <FacilitySelect
                v-model="scheduleForm.terminal"
                facility-type="terminal"
                value-mode="code"
                placeholder="如 QQCT / QQCTN / QQCTU"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="提还箱/装箱场站">
              <FacilitySelect
                v-model="scheduleForm.depot"
                facility-type="depot"
                value-mode="shortName"
                placeholder="如 捷丰场站 / 港联捷场站"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="申报关区">
              <FacilitySelect
                v-model="scheduleForm.customsDistrict"
                facility-type="customs_district"
                value-mode="codeName"
                placeholder="如 4218 前湾港"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="截关时间">
              <el-date-picker
                v-model="scheduleForm.customsCutoff"
                type="datetime"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="SI 截单时间">
              <el-date-picker
                v-model="scheduleForm.siCutoff"
                type="datetime"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="VGM 截止">
              <el-date-picker
                v-model="scheduleForm.vgmCutoff"
                type="datetime"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="截港时间">
              <el-date-picker
                v-model="scheduleForm.portCutoff"
                type="datetime"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="免箱天数">
              <el-input-number
                v-model="scheduleForm.freeTimeDays"
                :min="0"
                :max="60"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="免箱到期日">
              <el-date-picker
                v-model="scheduleForm.freeTimeExpireAt"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="保存时可由 ATA+天数推导"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-divider content-position="left">装柜与拖车登记（轻量）</el-divider>
        <el-row :gutter="14">
          <el-col :span="8">
            <el-form-item label="装柜工厂/地址">
              <el-input v-model="scheduleForm.loadingFactory" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="预计装柜时间">
              <el-date-picker
                v-model="scheduleForm.loadingTime"
                type="datetime"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="拖车行">
              <el-input v-model="scheduleForm.truckCompany" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="车牌号">
              <el-input v-model="scheduleForm.truckPlate" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="司机电话">
              <el-input v-model="scheduleForm.driverPhone" />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
    </div>

    <!-- 集装箱与 VGM 明细 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">集装箱清单（一单多箱 · 自动核算 VGM 与汇总货重）</h3>
          <span class="card-sub">标准箱型 20GP / 40GP / 40HQ / 45HQ / 20RF / 40RF</span>
        </div>
        <div class="head-btns">
          <el-button
            type="success"
            plain
            @click="depotDrawerOpen = true"
          >
            从场站引入动态
          </el-button>
          <el-button @click="addContainerRow">+ 添加集装箱</el-button>
          <el-button
            type="primary"
            :loading="savingContainers"
            @click="saveContainers"
          >
            保存箱单（同步回写订单）
          </el-button>
        </div>
      </div>

      <el-table
        :data="rows"
        border
        size="small"
      >
        <el-table-column
          label="箱号 Container No."
          min-width="145"
        >
          <template #default="{ row }">
            <el-input
              v-model="row.containerNo"
              placeholder="如 MSCU1234567"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="封号 Seal No."
          min-width="115"
        >
          <template #default="{ row }">
            <el-input v-model="row.sealNo" />
          </template>
        </el-table-column>
        <el-table-column
          label="箱型"
          width="105"
        >
          <template #default="{ row }">
            <el-select
              v-model="row.sizeType"
              style="width: 100%"
            >
              <el-option
                v-for="t in ['20GP', '40GP', '40HQ', '45HQ', '20RF', '40RF']"
                :key="t"
                :label="t"
                :value="t"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column
          label="货重(t)"
          width="105"
        >
          <template #default="{ row }">
            <el-input-number
              v-model="row.weight"
              :min="0"
              :precision="2"
              :controls="false"
              style="width: 100%"
              @change="recalcVgm(row)"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="皮重(t)"
          width="105"
        >
          <template #default="{ row }">
            <el-input-number
              v-model="row.tareWeight"
              :min="0"
              :precision="2"
              :controls="false"
              style="width: 100%"
              @change="recalcVgm(row)"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="VGM(t)"
          width="105"
        >
          <template #default="{ row }">
            <el-input-number
              v-model="row.vgmWeight"
              :min="0"
              :precision="2"
              :controls="false"
              style="width: 100%"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="件数"
          width="90"
        >
          <template #default="{ row }">
            <el-input-number
              v-model="row.packageCount"
              :min="0"
              :controls="false"
              style="width: 100%"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="体积(m³)"
          width="95"
        >
          <template #default="{ row }">
            <el-input-number
              v-model="row.volume"
              :min="0"
              :precision="2"
              :controls="false"
              style="width: 100%"
            />
          </template>
        </el-table-column>
        <el-table-column
          label="场站 / 进港 / 关态"
          min-width="155"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <div class="depot-meta">
              <span v-if="row.depotName">{{ row.depotName }}</span>
              <el-tag
                v-if="row.customsStatus"
                size="small"
                :type="
                  row.customsStatus === 'released'
                    ? 'success'
                    : row.customsStatus === 'inspecting'
                      ? 'warning'
                      : 'info'
                "
              >
                {{
                  row.customsStatus === 'released'
                    ? '已放行'
                    : row.customsStatus === 'arrived'
                      ? '已运抵'
                      : row.customsStatus === 'inspecting'
                        ? '查验中'
                        : row.customsStatus
                }}
              </el-tag>
              <span
                v-if="row.gateInAt"
                class="depot-time"
              >
                {{ String(row.gateInAt).replace('T', ' ').slice(5, 16) }}
              </span>
              <span
                v-if="!row.depotName && !row.customsStatus && !row.gateInAt"
                class="depot-time"
                >-</span
              >
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          width="65"
          align="center"
        >
          <template #default="{ $index }">
            <el-button
              link
              type="danger"
              @click="rows.splice($index, 1)"
            >
              移除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <DepotPullDrawer
      v-model="depotDrawerOpen"
      :order="order"
      @applied="onDepotApplied"
    />
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { orderAPI, orderContainersAPI, saveOrderContainersAPI } from '@/api';
import FacilitySelect from '@/components/FacilitySelect.vue';
import DepotPullDrawer from '@/components/depot/DepotPullDrawer.vue';

const props = defineProps({
  order: { type: Object, required: true },
});

const emit = defineEmits(['refresh']);
const savingSchedule = ref(false);
const savingContainers = ref(false);
const depotDrawerOpen = ref(false);
const scheduleForm = ref({});
const rows = ref([]);

const TARE_DEFAULTS = {
  '20GP': 2.2,
  '40GP': 3.7,
  '40HQ': 3.9,
  '45HQ': 4.7,
  '20RF': 3.1,
  '40RF': 4.4,
};

function toLocalIso(val) {
  if (!val) return '';
  return String(val).slice(0, 19);
}

async function loadContainers() {
  if (!props.order?.id) return;
  const res = await orderContainersAPI(props.order.id);
  const list = Array.isArray(res) ? res : res?.list || [];
  rows.value = list.map((c) => ({
    ...c,
    weight: c.weight != null ? Number(c.weight) : undefined,
    tareWeight: c.tareWeight != null ? Number(c.tareWeight) : (TARE_DEFAULTS[c.sizeType] ?? 3.9),
    vgmWeight: c.vgmWeight != null ? Number(c.vgmWeight) : undefined,
    volume: c.volume != null ? Number(c.volume) : undefined,
    packageCount: c.packageCount != null ? Number(c.packageCount) : undefined,
  }));
}

watch(
  () => props.order,
  (o) => {
    if (!o) return;
    scheduleForm.value = {
      bookingNo: o.bookingNo || '',
      terminal: o.terminal || '',
      depot: o.depot || '',
      customsDistrict: o.customsDistrict || '',
      siCutoff: toLocalIso(o.siCutoff),
      vgmCutoff: toLocalIso(o.vgmCutoff),
      customsCutoff: toLocalIso(o.customsCutoff),
      portCutoff: toLocalIso(o.portCutoff),
      freeTimeDays: o.freeTimeDays ?? 7,
      freeTimeExpireAt: o.freeTimeExpireAt ? String(o.freeTimeExpireAt).slice(0, 10) : '',
      loadingFactory: o.loadingFactory || '',
      loadingTime: toLocalIso(o.loadingTime),
      truckCompany: o.truckCompany || '',
      truckPlate: o.truckPlate || '',
      driverPhone: o.driverPhone || '',
      version: o.version,
    };
    loadContainers();
  },
  { immediate: true, deep: true }
);

function addContainerRow() {
  rows.value.push({
    containerNo: '',
    sealNo: '',
    sizeType: '40HQ',
    weight: 0,
    tareWeight: 3.9,
    vgmWeight: 3.9,
    packageCount: 0,
    volume: 0,
  });
}

function recalcVgm(row) {
  const w = Number(row.weight || 0);
  const t = Number(row.tareWeight || 0);
  row.vgmWeight = Number((w + t).toFixed(2));
}

async function saveSchedule() {
  savingSchedule.value = true;
  try {
    await orderAPI.update(props.order.id, {
      ...scheduleForm.value,
      siCutoff: scheduleForm.value.siCutoff || null,
      vgmCutoff: scheduleForm.value.vgmCutoff || null,
      customsCutoff: scheduleForm.value.customsCutoff || null,
      portCutoff: scheduleForm.value.portCutoff || null,
      freeTimeExpireAt: scheduleForm.value.freeTimeExpireAt || null,
      loadingTime: scheduleForm.value.loadingTime || null,
    });
    ElMessage.success('订舱、四截与拖车信息已保存');
    emit('refresh');
  } finally {
    savingSchedule.value = false;
  }
}

async function saveContainers() {
  const validItems = rows.value.filter((r) => String(r.containerNo || '').trim());
  savingContainers.value = true;
  try {
    await saveOrderContainersAPI(props.order.id, { items: validItems });
    ElMessage.success('箱单已保存并回写订单汇总');
    await loadContainers();
    emit('refresh');
  } finally {
    savingContainers.value = false;
  }
}

async function onDepotApplied() {
  await loadContainers();
  emit('refresh');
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
  gap: 12px;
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
.head-btns {
  display: flex;
  gap: 8px;
}
.depot-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}
.depot-time {
  color: var(--text-muted);
  font-size: 11px;
}
</style>
