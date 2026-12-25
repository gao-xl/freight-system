<template>
  <div class="page-card">
    <el-alert
      type="info"
      :closable="false"
      show-icon
      class="import-alert"
    >
      支持批量导入客户、供应商、订单、港口及码头/场站/关区数据。请先下载对应模板，按模板表头填写后上传
      Excel 文件（.xlsx，≤10MB）；单行错误不阻断其余数据写入，导入结果会逐条列出失败原因。
    </el-alert>

    <div
      v-permission="'system:company'"
      class="port-pack-strip"
    >
      <div class="port-pack-text">
        <strong>全国口岸开箱主数据包：</strong>
        支持按需引入上海、宁波、深圳、青岛、广州、天津、厦门、大连八大主力口岸的码头、场站堆场、海关关区代码、船司及
        FCL 本地港杂费模板。
      </div>
      <div class="port-pack-actions">
        <el-select
          v-model="selectedPackCode"
          size="small"
          style="width: 170px"
          placeholder="选择口岸数据包"
        >
          <el-option
            v-for="p in portPacks"
            :key="p.packCode"
            :label="`${p.portName} (${p.portCode})`"
            :value="p.packCode"
          />
        </el-select>
        <el-button
          size="small"
          :loading="exportingPack"
          @click="downloadSelectedPack"
        >
          <el-icon><Download /></el-icon>下载标准 Excel 包
        </el-button>
        <el-button
          size="small"
          type="primary"
          @click="packDlg = true"
        >
          一键引入数据包
        </el-button>
      </div>
    </div>

    <el-tabs v-model="activeBiz">
      <el-tab-pane
        v-for="t in tabs"
        :key="t.biz"
        :name="t.biz"
        lazy
      >
        <template #label>
          <span class="tab-label">
            <el-icon class="tab-icon"><component :is="t.icon" /></el-icon>{{ t.label }}
          </span>
        </template>
        <ImportPanel
          :biz="t.biz"
          :file-name="t.fileName"
          :tip="t.tip"
        />
      </el-tab-pane>
      <el-tab-pane
        name="depot_sync"
        lazy
      >
        <template #label>
          <span class="tab-label">
            <el-icon class="tab-icon"><Connection /></el-icon>场站动态引入
          </span>
        </template>
        <DepotSyncPanel />
      </el-tab-pane>
    </el-tabs>

    <PortPackImportDialog
      v-model="packDlg"
      :pack-code="selectedPackCode"
      :pack-name="selectedPackName"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import ImportPanel from './ImportPanel.vue';
import PortPackImportDialog from '@/components/PortPackImportDialog.vue';
import DepotSyncPanel from '@/components/depot/DepotSyncPanel.vue';
import { portPackAPI } from '@/api/portFacility';

const DEFAULT_PACKS = [
  { packCode: 'shanghai', portCode: 'CNSHA', portName: '上海港' },
  { packCode: 'ningbo', portCode: 'CNNGB', portName: '宁波舟山港' },
  { packCode: 'shenzhen', portCode: 'CNSZX', portName: '深圳港' },
  { packCode: 'qingdao', portCode: 'CNTAO', portName: '青岛港' },
  { packCode: 'guangzhou', portCode: 'CNCAN', portName: '广州南沙港' },
  { packCode: 'tianjin', portCode: 'CNTSN', portName: '天津港' },
  { packCode: 'xiamen', portCode: 'CNXMN', portName: '厦门港' },
  { packCode: 'dalian', portCode: 'CNDLC', portName: '大连港' },
];

const activeBiz = ref('customer');
const packDlg = ref(false);
const exportingPack = ref(false);
const portPacks = ref(DEFAULT_PACKS);
const selectedPackCode = ref('shanghai');

const selectedPackName = computed(
  () => portPacks.value.find((p) => p.packCode === selectedPackCode.value)?.portName || '口岸'
);

const tabs = [
  {
    biz: 'customer',
    label: '客户',
    icon: 'User',
    fileName: '客户',
    tip: '客户名称为必填且不可重复；客户编码留空将自动生成（CUS 前缀）。',
  },
  {
    biz: 'supplier',
    label: '供应商',
    icon: 'OfficeBuilding',
    fileName: '供应商',
    tip: '供应商名称为必填且不可重复；可选填编码（如船公司 SCAC）、类别（船公司/报关行/车队/仓储/场站）、主营航线/港口、地址与备注，编码留空自动生成（SUP 前缀）。',
  },
  {
    biz: 'order',
    label: '订单',
    icon: 'Document',
    fileName: '订单',
    tip: '订单号必填且不可重复；「客户名称」需与系统中已有客户完全一致，预计发运/到港日期格式为 YYYY-MM-DD。',
  },
  {
    biz: 'port',
    label: '港口主数据',
    icon: 'Location',
    fileName: '港口主数据',
    tip: '港口名称必填且不可重复；港口编码（UN/LOCODE，如 CNSHA / CNNGB / CNTAO）可选且不可重复，状态支持「启用 / 停用」。需具备公司设置权限。',
  },
  {
    biz: 'facility',
    label: '码头/场站/关区',
    icon: 'Ship',
    fileName: '码头场站关区',
    tip: '编码与名称必填且编码不可重复；类型支持「码头 / 场站 / 堆场 / 关区代码」，请填写所属港口编码（UN/LOCODE）。需具备公司设置权限。',
  },
];

async function loadPacks() {
  try {
    const list = await portPackAPI.list();
    if (Array.isArray(list) && list.length) {
      portPacks.value = list;
    }
  } catch {
    // 无权限或接口失败时保留内置八大口岸列表
  }
}

async function downloadSelectedPack() {
  exportingPack.value = true;
  try {
    const resp = await portPackAPI.exportWorkbook(selectedPackCode.value);
    const blob = new Blob([resp.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedPackName.value}主数据标准包.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    ElMessage.error('Excel 包下载失败');
  } finally {
    exportingPack.value = false;
  }
}

onMounted(loadPacks);
</script>

<style scoped>
.import-alert {
  margin-bottom: 10px;
}
.port-pack-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  margin-bottom: 12px;
  border-radius: 8px;
  border: 1px solid #99f6e4;
  background: #f0fdfa;
  font-size: 13px;
  color: #134e4a;
}
.port-pack-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}
.tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-icon {
  font-size: 15px;
}
</style>
