<template>
  <div
    v-if="detail"
    class="customer-detail-page"
  >
    <!-- 企业级顶栏 -->
    <div class="page-card detail-header-card">
      <div class="head-left">
        <el-button
          class="back-btn"
          circle
          @click="$router.back()"
        >
          <el-icon><ArrowLeft /></el-icon>
        </el-button>
        <div class="head-title-wrap">
          <div class="title-row">
            <span class="cust-code font-mono">{{ detail.code }}</span>
            <h2 class="hd-title">{{ detail.name }}</h2>
            <span :class="['level-badge', 'level-' + (detail.level || 'C').toLowerCase()]">
              {{ detail.level }} 级客商
            </span>
            <span
              :class="[
                'status-pill',
                detail.status === 'active' ? 'status-active' : 'status-inactive',
              ]"
            >
              <span class="dot"></span>
              {{ detail.status === 'active' ? '正常合作' : '已停用' }}
            </span>
          </div>
          <div class="sub-meta-row">
            <span class="meta-tag">{{ dictText(CUSTOMER_TYPE, detail.type) }}</span>
            <span class="meta-divider">/</span>
            <span class="meta-contact">
              <el-icon><User /></el-icon>
              {{ detail.contact || '暂无主联系人' }}
            </span>
            <span
              v-if="detail.phone"
              class="meta-phone font-mono"
            >
              <el-icon><Phone /></el-icon>
              {{ detail.phone }}
            </span>
            <span
              v-if="detail.email"
              class="meta-email"
            >
              <el-icon><Message /></el-icon>
              {{ detail.email }}
            </span>
          </div>
        </div>
      </div>
      <div class="head-right">
        <el-button
          type="primary"
          class="primary-action-btn"
          @click="openFollowDialog()"
        >
          <el-icon><Plus /></el-icon>新增跟进记录
        </el-button>
      </div>
    </div>

    <!-- 客户360° 经营态势与资信概览 -->
    <div
      class="page-card ov-card"
      v-if="ov"
    >
      <div class="ov-header">
        <div class="ov-title-box">
          <span class="pulse-indicator"></span>
          <span class="ov-main-title">360° 客户经营资信概览</span>
          <span class="ov-sub-desc">实时聚合订单、款项未收流水与信用敞口状态</span>
        </div>
        <div class="ov-updated font-mono">
          <el-button
            link
            size="small"
            @click="loadOverview"
          >
            <el-icon><Refresh /></el-icon> 刷新实时态势
          </el-button>
        </div>
      </div>

      <div class="stat-grid">
        <!-- 订单态势 -->
        <div class="stat-box">
          <div class="stat-top">
            <span class="stat-lbl">订单履约总量</span>
            <span class="stat-badge blue">ORDERS</span>
          </div>
          <div class="stat-num font-mono">{{ ov.orderStats.total }}</div>
          <div class="stat-foot">
            <span
              >在途执行 <b class="font-mono text-primary">{{ ov.orderStats.inProgress }}</b></span
            >
            <span class="dot-sep">·</span>
            <span
              >已圆满交付 <b class="font-mono text-success">{{ ov.orderStats.completed }}</b></span
            >
          </div>
        </div>

        <!-- 财务应收 -->
        <div
          class="stat-box"
          :class="{ 'warning-box': ov.finance.receivableBalance > 0 }"
        >
          <div class="stat-top">
            <span class="stat-lbl">未清应收账款 (敞口)</span>
            <span class="stat-badge orange">RECEIVABLE</span>
          </div>
          <div class="stat-num font-mono text-danger">
            {{ ov.finance.creditCurrency || 'CNY' }} {{ money(ov.finance.receivableBalance) }}
          </div>
          <div class="stat-foot">
            <span v-if="ov.finance.byCurrency && Object.keys(ov.finance.byCurrency).length">
              分币种：{{
                Object.entries(ov.finance.byCurrency)
                  .map(([c, v]) => `${c} ${money(v)}`)
                  .join(' / ')
              }}
            </span>
            <span v-else>当前无未清应收</span>
          </div>
        </div>

        <!-- 授信额度监控条 -->
        <div
          class="stat-box credit-box"
          :class="{ 'danger-box': ov.credit.overLimit }"
        >
          <div class="stat-top">
            <span class="stat-lbl">授信敞口占用率 ({{ ov.credit.creditCurrency || 'CNY' }})</span>
            <span :class="['stat-badge', ov.credit.overLimit ? 'red' : 'green']">
              {{ ov.credit.overLimit ? '已超限' : '安全授信' }}
            </span>
          </div>
          <div
            class="stat-num font-mono"
            :class="ov.credit.overLimit ? 'text-danger' : 'text-primary'"
          >
            {{ money(ov.credit.used) }}
            <span class="stat-limit">/ {{ money(ov.credit.limit) }}</span>
          </div>
          <div class="credit-progress-wrap">
            <el-progress
              :percentage="
                Math.min(100, Math.round((ov.credit.used / (ov.credit.limit || 1)) * 100))
              "
              :status="
                ov.credit.overLimit
                  ? 'exception'
                  : ov.credit.used / (ov.credit.limit || 1) > 0.8
                    ? 'warning'
                    : 'success'
              "
              :stroke-width="6"
              :show-text="false"
            />
          </div>
          <div class="stat-foot">
            <span
              v-if="ov.credit.warningMessage"
              class="text-danger font-semibold"
            >
              {{ ov.credit.warningMessage }}
            </span>
            <span
              v-else
              class="text-muted"
            >
              剩余可用额度 <b class="font-mono text-success">{{ money(ov.credit.remaining) }}</b>
            </span>
          </div>
        </div>

        <!-- 商务与客情活跃度 -->
        <div class="stat-box">
          <div class="stat-top">
            <span class="stat-lbl">商务跟进与交互</span>
            <span class="stat-badge purple">ACTIVITY</span>
          </div>
          <div class="stat-num font-mono">
            {{ ov.followCount }} <span class="unit-text">次</span>
          </div>
          <div class="stat-foot">
            <span
              >历史报价 <b class="font-mono">{{ ov.quotes?.length || 0 }}</b> 份</span
            >
            <span class="dot-sep">·</span>
            <span
              >开票记录 <b class="font-mono">{{ ov.invoices?.length || 0 }}</b> 笔</span
            >
          </div>
        </div>
      </div>

      <!-- 双栏业务流预览 -->
      <el-row
        :gutter="16"
        class="ov-sub-tables"
      >
        <el-col :span="12">
          <div class="sub-table-card">
            <div class="sub-table-head">
              <span class="st-title">最近往来发票</span>
              <span class="st-count font-mono">{{ ov.invoices?.length || 0 }} 笔</span>
            </div>
            <el-table
              :data="ov.invoices"
              size="small"
              max-height="190"
              class="dense-table"
            >
              <el-table-column
                prop="invoiceNo"
                label="发票号"
                min-width="130"
              >
                <template #default="{ row }">
                  <span class="font-mono table-code">{{ row.invoiceNo }}</span>
                </template>
              </el-table-column>
              <el-table-column
                label="价税总额"
                width="130"
                align="right"
              >
                <template #default="{ row }">
                  <span class="font-mono font-semibold"
                    >{{ row.currency }} {{ money(row.totalAmount) }}</span
                  >
                </template>
              </el-table-column>
              <el-table-column
                label="核销状态"
                width="95"
                align="center"
              >
                <template #default="{ row }">
                  <el-tag
                    size="small"
                    :type="INV_STATUS[row.status]?.type || 'info'"
                    effect="light"
                    round
                  >
                    {{ INV_STATUS[row.status]?.text || row.status }}
                  </el-tag>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </el-col>
        <el-col :span="12">
          <div class="sub-table-card">
            <div class="sub-table-head">
              <span class="st-title">最新航线报价单</span>
              <span class="st-count font-mono">{{ ov.quotes?.length || 0 }} 份</span>
            </div>
            <el-table
              :data="ov.quotes"
              size="small"
              max-height="190"
              class="dense-table"
            >
              <el-table-column
                prop="quoteNo"
                label="报价单号"
                min-width="130"
              >
                <template #default="{ row }">
                  <span class="font-mono table-code">{{ row.quoteNo }}</span>
                </template>
              </el-table-column>
              <el-table-column
                label="报价总额"
                width="130"
                align="right"
              >
                <template #default="{ row }">
                  <span class="font-mono font-semibold"
                    >{{ row.currency }} {{ money(row.totalAmount) }}</span
                  >
                </template>
              </el-table-column>
              <el-table-column
                label="报价状态"
                width="95"
                align="center"
              >
                <template #default="{ row }">
                  <el-tag
                    size="small"
                    type="primary"
                    effect="plain"
                    round
                  >
                    {{ dictText(QUOTATION_STATUS, row.status) }}
                  </el-tag>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </el-col>
      </el-row>
    </div>

    <!-- 选项卡聚合详情 -->
    <div class="page-card detail-tabs-card">
      <el-tabs
        v-model="tab"
        class="enterprise-detail-tabs"
      >
        <el-tab-pane
          label="客户全息档案"
          name="info"
        >
          <div class="section-title-wrap">
            <span class="sec-title">基本资信与结算条款</span>
          </div>
          <el-descriptions
            :column="cols"
            border
            class="enterprise-descriptions"
          >
            <el-descriptions-item label="客户编码">
              <span class="font-mono text-primary font-bold">{{ detail.code }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="官方全称">
              <span class="font-bold">{{ detail.name }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="商户简称">
              {{ detail.shortName || '-' }}
            </el-descriptions-item>
            <el-descriptions-item label="企业客商类型">
              <span class="info-pill">{{ dictText(CUSTOMER_TYPE, detail.type) }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="信用等级评定">
              <span :class="['level-chip', 'level-' + (detail.level || 'C').toLowerCase()]">
                {{ detail.level }} 级资信
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="核定授信额度">
              <span class="font-mono text-primary font-bold"
                >¥ {{ money(detail.creditLimit || 0) }}</span
              >
            </el-descriptions-item>
            <el-descriptions-item label="账期约定">
              <span class="font-mono font-semibold">{{
                detail.paymentTermDays ?? detail.paymentTerms ?? 30
              }}</span>
              天账期
            </el-descriptions-item>
            <el-descriptions-item label="结算方式">
              {{
                { cash: '现结', monthly: '月结', credit: '授信账期', prepaid: '预付' }[
                  detail.settlementType
                ] ||
                detail.settlementType ||
                '月结'
              }}
            </el-descriptions-item>
            <el-descriptions-item label="信控策略">
              <el-tag
                size="small"
                :type="
                  ['block_over_limit', 'blacklist'].includes(detail.creditControlMode)
                    ? 'danger'
                    : detail.creditControlMode === 'warn' ||
                        detail.creditControlMode === 'warn_only'
                      ? 'warning'
                      : 'info'
                "
              >
                {{
                  {
                    none: '不拦截',
                    warn: '仅提醒',
                    warn_only: '仅提醒',
                    block_over_limit: '超限/超期30天硬拦截',
                    blacklist: '失信黑名单',
                  }[detail.creditControlMode] || '仅提醒'
                }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="客商互抵净额">
              <span
                v-if="nettingData?.linkedSupplier"
                class="font-mono"
              >
                关联供应商 {{ nettingData.linkedSupplier.name }} · 净额
                {{ nettingData.baseCurrency }} {{ money(nettingData.netInBase) }}
              </span>
              <span
                v-else
                class="text-muted"
                >未关联同主体供应商</span
              >
            </el-descriptions-item>
            <el-descriptions-item label="默认对接人">
              {{ detail.contact || '-' }}
            </el-descriptions-item>
            <el-descriptions-item label="联系电话">
              <span class="font-mono">{{ detail.phone || '-' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="电子邮箱">
              <span class="font-mono">{{ detail.email || '-' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="统一社会信用代码 / 税号">
              <span class="font-mono text-muted">{{ detail.taxNo || '-' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="默认数电票种">
              {{ detail.defaultVatType === 'vat_normal' ? '数电普票' : '数电专票' }}
            </el-descriptions-item>
            <el-descriptions-item label="开票银行 / 账号">
              {{ [detail.bankName, detail.bankAccount].filter(Boolean).join(' ') || '-' }}
            </el-descriptions-item>
            <el-descriptions-item label="收票邮箱 / 开票电话">
              {{ [detail.invoiceEmail, detail.invoicePhone].filter(Boolean).join(' · ') || '-' }}
            </el-descriptions-item>
            <el-descriptions-item label="最近一次跟进">
              <span class="font-mono">{{
                detail.lastFollowAt ? formatDate(detail.lastFollowAt) : '-'
              }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="计划下次跟进">
              <span :class="{ 'overdue-alert': isOverdue(detail.nextFollowAt), 'font-mono': true }">
                {{ detail.nextFollowAt ? formatDate(detail.nextFollowAt) : '-' }}
              </span>
            </el-descriptions-item>
            <el-descriptions-item
              label="主营航线与业务范围"
              :span="cols"
            >
              {{ detail.businessScope || '未登记主营业务范围' }}
            </el-descriptions-item>
            <el-descriptions-item
              label="经营与收单地址"
              :span="cols"
            >
              {{ detail.address || '未登记联系地址' }}
            </el-descriptions-item>
            <el-descriptions-item
              label="内部管控备注"
              :span="cols"
            >
              <span class="text-muted">{{ detail.remark || '无特殊管控说明' }}</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>

        <el-tab-pane
          :label="`提单常用收发通 (${blParties.length})`"
          name="blParty"
        >
          <div class="table-topbar">
            <div class="topbar-left">
              <el-button
                type="primary"
                size="small"
                @click="openBlPartyDialog()"
              >
                <el-icon><Plus /></el-icon>新增常用收发通抬头
              </el-button>
            </div>
          </div>
          <el-table
            :data="blParties"
            size="small"
            stripe
          >
            <el-table-column
              label="类型"
              width="105"
            >
              <template #default="{ row }">
                <el-tag size="small">{{
                  { shipper: 'Shipper', consignee: 'Consignee', notify: 'Notify' }[row.partyType] ||
                  row.partyType
                }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column
              prop="label"
              label="简称"
              width="150"
            />
            <el-table-column
              prop="companyNameEn"
              label="英文抬头"
              min-width="200"
            />
            <el-table-column
              prop="taxIdOrEori"
              label="税号 / EORI"
              width="140"
            />
            <el-table-column
              prop="destPort"
              label="目的港"
              width="110"
            />
            <el-table-column
              label="操作"
              width="120"
              fixed="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="openBlPartyDialog(row)"
                  >编辑</el-button
                >
                <el-button
                  link
                  type="danger"
                  size="small"
                  @click="removeBlParty(row)"
                  >删除</el-button
                >
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane
          :label="`联系人通讯录 (${contacts.length})`"
          name="contact"
        >
          <div class="table-topbar">
            <div class="topbar-left">
              <el-button
                type="primary"
                size="small"
                @click="openContactDialog()"
              >
                <el-icon><Plus /></el-icon>新增对接联系人
              </el-button>
            </div>
            <div class="topbar-right">
              <el-button
                size="small"
                @click="loadContacts"
              >
                <el-icon><Refresh /></el-icon>刷新
              </el-button>
            </div>
          </div>
          <el-table
            :data="contacts"
            size="small"
            class="enterprise-data-table"
          >
            <el-table-column
              label="主联"
              width="60"
              align="center"
            >
              <template #default="{ row }">
                <span
                  v-if="row.isPrimary"
                  class="primary-contact-badge"
                  >PRIMARY</span
                >
                <span
                  v-else
                  class="text-muted"
                  >-</span
                >
              </template>
            </el-table-column>
            <el-table-column
              prop="name"
              label="姓名"
              min-width="110"
            >
              <template #default="{ row }">
                <span class="font-semibold text-primary-dark">{{ row.name }}</span>
              </template>
            </el-table-column>
            <el-table-column
              prop="position"
              label="职务"
              width="120"
              show-overflow-tooltip
            />
            <el-table-column
              prop="department"
              label="部门"
              width="120"
              show-overflow-tooltip
            />
            <el-table-column
              prop="phone"
              label="办公电话"
              width="130"
            >
              <template #default="{ row }"
                ><span class="font-mono">{{ row.phone || '-' }}</span></template
              >
            </el-table-column>
            <el-table-column
              prop="mobile"
              label="移动手机"
              width="130"
            >
              <template #default="{ row }"
                ><span class="font-mono text-primary">{{ row.mobile || '-' }}</span></template
              >
            </el-table-column>
            <el-table-column
              prop="email"
              label="商务电子邮箱"
              min-width="170"
            >
              <template #default="{ row }"
                ><span class="font-mono text-muted">{{ row.email || '-' }}</span></template
              >
            </el-table-column>
            <el-table-column
              label="沟通语种"
              width="90"
              align="center"
            >
              <template #default="{ row }">
                <span class="lang-tag">{{ row.language === 'en' ? 'EN 英语' : 'CN 中文' }}</span>
              </template>
            </el-table-column>
            <el-table-column
              prop="remark"
              label="联系备注"
              min-width="140"
              show-overflow-tooltip
            />
            <el-table-column
              label="管理操作"
              width="130"
              fixed="right"
              align="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="openContactDialog(row)"
                  >编辑</el-button
                >
                <el-button
                  link
                  type="danger"
                  size="small"
                  @click="removeContact(row)"
                  >删除</el-button
                >
              </template>
            </el-table-column>
          </el-table>
          <el-empty
            v-if="!contacts.length"
            description="暂无联系人，请点击左上方添加"
            :image-size="70"
          />
        </el-tab-pane>

        <el-tab-pane
          :label="`资质合同附件 (${attachments.length})`"
          name="attachment"
        >
          <div class="table-topbar">
            <div class="topbar-left">
              <el-upload
                :show-file-list="false"
                :http-request="uploadAttachment"
                :before-upload="precheckAttachment"
                :accept="'.pdf,.png,.jpg,.jpeg,.gif,.doc,.docx,.xls,.xlsx,.txt,.csv'"
                :disabled="uploading"
              >
                <el-button
                  type="primary"
                  size="small"
                  :loading="uploading"
                >
                  <el-icon><Upload /></el-icon>上传客商附件材料
                </el-button>
              </el-upload>
              <el-select
                v-model="attCategory"
                placeholder="筛选材料分类"
                size="small"
                clearable
                style="width: 150px"
                @change="loadAttachments"
              >
                <el-option
                  v-for="(t, k) in ATT_CATEGORY"
                  :key="k"
                  :label="t"
                  :value="k"
                />
              </el-select>
            </div>
            <div class="topbar-right">
              <el-button
                size="small"
                @click="loadAttachments"
              >
                <el-icon><Refresh /></el-icon>刷新
              </el-button>
            </div>
          </div>
          <el-table
            :data="filteredAttachments"
            size="small"
            class="enterprise-data-table"
          >
            <el-table-column
              label="材料类型"
              width="110"
            >
              <template #default="{ row }">
                <span class="info-pill">{{ dictText(ATT_CATEGORY, row.category) }}</span>
              </template>
            </el-table-column>
            <el-table-column
              prop="title"
              label="材料标题"
              min-width="160"
              show-overflow-tooltip
            >
              <template #default="{ row }">
                <span class="font-semibold">{{ row.title || row.originalName }}</span>
              </template>
            </el-table-column>
            <el-table-column
              prop="originalName"
              label="原始文件名"
              min-width="180"
              show-overflow-tooltip
            >
              <template #default="{ row }">
                <span class="font-mono text-muted">{{ row.originalName }}</span>
              </template>
            </el-table-column>
            <el-table-column
              label="体积大小"
              width="100"
              align="right"
            >
              <template #default="{ row }"
                ><span class="font-mono">{{ fileSize(row.size) }}</span></template
              >
            </el-table-column>
            <el-table-column
              label="上传归档时间"
              width="150"
            >
              <template #default="{ row }"
                ><span class="font-mono text-muted">{{ formatDate(row.createdAt) }}</span></template
              >
            </el-table-column>
            <el-table-column
              prop="remark"
              label="批注备注"
              min-width="120"
              show-overflow-tooltip
            />
            <el-table-column
              label="操作"
              width="130"
              fixed="right"
              align="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="downloadAttachment(row)"
                  >下载文件</el-button
                >
                <el-button
                  link
                  type="danger"
                  size="small"
                  @click="removeAttachment(row)"
                  >删除</el-button
                >
              </template>
            </el-table-column>
          </el-table>
          <el-empty
            v-if="!filteredAttachments.length"
            description="暂无符合条件的资质或合同附件"
            :image-size="70"
          />
        </el-tab-pane>

        <el-tab-pane
          :label="`商务跟进动态 (${follows.length})`"
          name="follow"
        >
          <div class="table-topbar">
            <div class="topbar-left">
              <el-button
                type="primary"
                size="small"
                @click="openFollowDialog()"
              >
                <el-icon><Plus /></el-icon>记录最新沟通进展
              </el-button>
            </div>
            <div class="topbar-right">
              <el-button
                size="small"
                @click="loadFollows"
              >
                <el-icon><Refresh /></el-icon>刷新动态
              </el-button>
            </div>
          </div>
          <div class="timeline-container">
            <el-timeline>
              <el-timeline-item
                v-for="f in follows"
                :key="f.id"
                :timestamp="
                  formatDate(f.createdAt) + (f.operator ? ' · 经办人：' + f.operator.name : '')
                "
                placement="top"
                :type="followType(f.type)"
              >
                <div class="timeline-card">
                  <div class="timeline-head">
                    <div class="head-left-tags">
                      <span
                        class="follow-channel-badge"
                        :class="'ch-' + f.type"
                      >
                        {{ dictText(FOLLOW_TYPE, f.type) }}
                      </span>
                      <span
                        :class="[
                          'follow-status-badge',
                          f.status === 'open' ? 'status-open' : 'status-done',
                        ]"
                      >
                        {{ f.status === 'open' ? '待继续跟进' : '已闭环归档' }}
                      </span>
                      <span
                        v-if="f.nextFollowAt"
                        class="next-reminder"
                      >
                        约定下次跟进：
                        <span
                          :class="{ 'overdue-alert': isOverdue(f.nextFollowAt), 'font-mono': true }"
                        >
                          {{ formatDate(f.nextFollowAt) }}
                        </span>
                      </span>
                    </div>
                    <div class="head-right-ops">
                      <el-button
                        link
                        type="primary"
                        size="small"
                        @click="openFollowDialog(f)"
                        >编辑</el-button
                      >
                      <el-button
                        link
                        type="danger"
                        size="small"
                        @click="removeFollow(f)"
                        >删除</el-button
                      >
                    </div>
                  </div>
                  <div class="timeline-body">
                    {{ f.content }}
                  </div>
                </div>
              </el-timeline-item>
            </el-timeline>
            <el-empty
              v-if="!follows.length"
              description="尚无商务跟进历史"
              :image-size="70"
            />
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 新增/编辑联系人弹窗 -->
    <el-dialog
      v-model="contactDialogVisible"
      :title="contactForm.id ? '编辑联系人档案' : '新增业务对接人'"
      width="560px"
      destroy-on-close
    >
      <el-form
        :model="contactForm"
        label-width="90px"
      >
        <el-form-item
          label="联系人姓名"
          required
          ><el-input
            v-model="contactForm.name"
            placeholder="请输入姓名"
        /></el-form-item>
        <el-form-item label="主联系人">
          <el-switch
            v-model="contactForm.isPrimary"
            active-text="设为该客户法定或首要联络人"
          />
        </el-form-item>
        <el-row :gutter="12">
          <el-col :span="12"
            ><el-form-item label="担任职务"
              ><el-input
                v-model="contactForm.position"
                placeholder="如：物流总监 / 采购经理" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="所属部门"
              ><el-input
                v-model="contactForm.department"
                placeholder="如：供应链管理部" /></el-form-item
          ></el-col>
        </el-row>
        <el-row :gutter="12">
          <el-col :span="12"
            ><el-form-item label="办公座机"
              ><el-input
                v-model="contactForm.phone"
                placeholder="区号-座机分机" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="移动手机"
              ><el-input
                v-model="contactForm.mobile"
                placeholder="常用手机号码" /></el-form-item
          ></el-col>
        </el-row>
        <el-row :gutter="12">
          <el-col :span="14"
            ><el-form-item label="电子邮箱"
              ><el-input
                v-model="contactForm.email"
                placeholder="工作电子邮箱" /></el-form-item
          ></el-col>
          <el-col :span="10">
            <el-form-item label="沟通语言">
              <el-select
                v-model="contactForm.language"
                style="width: 100%"
              >
                <el-option
                  label="中文 (CN)"
                  value="cn"
                />
                <el-option
                  label="英语 (EN)"
                  value="en"
                />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="业务职能角色">
          <el-select
            v-model="contactForm.contactRoles"
            multiple
            placeholder="可多选职能（订舱/对账/放单/报关）"
            style="width: 100%"
          >
            <el-option
              label="订舱对接 (booking)"
              value="booking"
            />
            <el-option
              label="财务对账 (billing)"
              value="billing"
            />
            <el-option
              label="单证/放单 (release)"
              value="release"
            />
            <el-option
              label="报关清关 (customs)"
              value="customs"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="档案备注"
          ><el-input
            v-model="contactForm.remark"
            type="textarea"
            :rows="2"
            placeholder="工作作息、偏好沟通方式等"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="contactDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveContact"
          >保存归档</el-button
        >
      </template>
    </el-dialog>

    <!-- 新增/编辑跟进弹窗 -->
    <el-dialog
      v-model="followDialogVisible"
      :title="followForm.id ? '修改商务跟进纪要' : '记录最新商务跟进'"
      width="580px"
      destroy-on-close
    >
      <el-form
        :model="followForm"
        label-width="90px"
      >
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="触达方式">
              <el-select
                v-model="followForm.type"
                style="width: 100%"
              >
                <el-option
                  v-for="(t, k) in FOLLOW_TYPE"
                  :key="k"
                  :label="t"
                  :value="k"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="当前闭环">
              <el-radio-group v-model="followForm.status">
                <el-radio value="done">已闭环</el-radio>
                <el-radio value="open">需持续跟进</el-radio>
              </el-radio-group>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item
          label="纪要内容"
          required
        >
          <el-input
            v-model="followForm.content"
            type="textarea"
            :rows="4"
            placeholder="详细记录本次交流内容、客户航运诉求、运价反馈与下一步推进要点..."
          />
        </el-form-item>
        <el-form-item label="约定下次跟进">
          <el-date-picker
            v-model="followForm.nextFollowAt"
            type="datetime"
            placeholder="选择预定的跟进提醒时间"
            style="width: 100%"
            value-format="YYYY-MM-DD HH:mm:ss"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="followDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveFollow"
          >提交纪要</el-button
        >
      </template>
    </el-dialog>

    <!-- 提单常用收发通抬头弹窗 -->
    <el-dialog
      v-model="blPartyDlg"
      :title="blPartyForm.id ? '编辑提单抬头' : '新增提单常用收发通'"
      width="560px"
    >
      <el-form
        :model="blPartyForm"
        label-width="110px"
      >
        <el-form-item label="抬头类型">
          <el-radio-group v-model="blPartyForm.partyType">
            <el-radio value="shipper">Shipper</el-radio>
            <el-radio value="consignee">Consignee</el-radio>
            <el-radio value="notify">Notify</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item
          label="识别简称"
          required
        >
          <el-input
            v-model="blPartyForm.label"
            placeholder="如：美西主收货人"
          />
        </el-form-item>
        <el-form-item
          label="英文公司全称"
          required
        >
          <el-input v-model="blPartyForm.companyNameEn" />
        </el-form-item>
        <el-form-item label="英文地址">
          <el-input
            v-model="blPartyForm.addressLines"
            type="textarea"
            :rows="2"
          />
        </el-form-item>
        <el-form-item label="税号 / EORI">
          <el-input v-model="blPartyForm.taxIdOrEori" />
        </el-form-item>
        <el-form-item label="目的港">
          <el-input v-model="blPartyForm.destPort" />
        </el-form-item>
        <el-form-item label="默认抬头">
          <el-switch v-model="blPartyForm.isDefault" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="blPartyDlg = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveBlParty"
          >保存</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  customerAPI,
  customerOverviewAPI,
  customerFollowsAPI,
  createCustomerFollowAPI,
  updateCustomerFollowAPI,
  deleteCustomerFollowAPI,
  customerContactsAPI,
  createCustomerContactAPI,
  updateCustomerContactAPI,
  deleteCustomerContactAPI,
  customerAttachmentsAPI,
  createCustomerAttachmentAPI,
  customerAttachmentDownloadAPI,
  deleteCustomerAttachmentAPI,
  customerBlPartiesAPI,
  createCustomerBlPartyAPI,
  updateCustomerBlPartyAPI,
  deleteCustomerBlPartyAPI,
  customerNettingAPI,
} from '@/api';
import { CUSTOMER_TYPE, QUOTATION_STATUS, dictText, money } from '@/utils/dicts';
import { useResponsiveColumns } from '@/composables/useResponsive';

// N4 客户360° 经营概览
const ov = ref(null);
const INV_STATUS = {
  draft: { text: '草稿', type: 'info' },
  issued: { text: '已开票', type: 'success' },
  paid: { text: '已核销', type: 'primary' },
  cancelled: { text: '已作废', type: 'danger' },
};
async function loadOverview() {
  try {
    ov.value = await customerOverviewAPI(route.params.id);
  } catch {
    ov.value = null;
  }
}

const cols = useResponsiveColumns(3, 1);

const FOLLOW_TYPE = {
  call: '电话沟通',
  visit: '现场拜访',
  email: '邮件往来',
  wechat: '企业微信',
  quotation: '运价报价',
  order: '订单推进',
  meeting: '商务会谈',
  other: '其他协同',
};

const route = useRoute();
const detail = ref(null);
const follows = ref([]);
const contacts = ref([]);
const blParties = ref([]);
const blPartyDlg = ref(false);
const blPartyForm = ref({ partyType: 'consignee', label: '', companyNameEn: '', isDefault: false });
const nettingData = ref(null);
const attachments = ref([]);
const tab = ref('info');
const saving = ref(false);
const followDialogVisible = ref(false);
const followForm = ref({});
const contactDialogVisible = ref(false);
const contactForm = ref({});
const uploading = ref(false);
const attCategory = ref('');
const ATT_CATEGORY = {
  license: '营业执照',
  contract: '货运代理合同',
  authorization: '报关/订舱授权书',
  other: '其他资质材料',
};
const filteredAttachments = computed(() => {
  if (!attCategory.value) return attachments.value;
  return attachments.value.filter((a) => a.category === attCategory.value);
});

const followType = (t) =>
  ({
    call: 'primary',
    visit: 'success',
    email: 'info',
    wechat: 'warning',
    quotation: 'danger',
    order: 'danger',
    meeting: 'primary',
    other: 'info',
  })[t] || 'info';

const formatDate = (d) => (d ? String(d).replace('T', ' ').slice(0, 16) : '-');
const isOverdue = (d) => d && new Date(d).getTime() < Date.now();

async function load() {
  detail.value = await customerAPI.get(route.params.id);
  await loadFollows();
  await loadContacts();
  await loadAttachments();
}
async function loadFollows() {
  follows.value = await customerFollowsAPI(route.params.id);
}
async function loadContacts() {
  contacts.value = await customerContactsAPI(route.params.id);
}
function openContactDialog(row) {
  contactForm.value = row
    ? { ...row, isPrimary: !!row.isPrimary }
    : { language: 'cn', isPrimary: false };
  contactDialogVisible.value = true;
}
async function saveContact() {
  if (!contactForm.value.name) return ElMessage.warning('请填写联系人姓名');
  saving.value = true;
  try {
    if (contactForm.value.id)
      await updateCustomerContactAPI(contactForm.value.id, contactForm.value);
    else await createCustomerContactAPI(route.params.id, contactForm.value);
    ElMessage.success('联系人信息保存成功');
    contactDialogVisible.value = false;
    await loadContacts();
  } finally {
    saving.value = false;
  }
}
async function removeContact(row) {
  await ElMessageBox.confirm('确认删除该业务联系人？', '提示', { type: 'warning' });
  await deleteCustomerContactAPI(row.id);
  ElMessage.success('已删除');
  await loadContacts();
}
function openFollowDialog(row) {
  followForm.value = row
    ? {
        ...row,
        nextFollowAt: row.nextFollowAt
          ? String(row.nextFollowAt).replace('T', ' ').slice(0, 19)
          : null,
      }
    : { type: 'call', status: 'done', nextFollowAt: null, content: '' };
  followDialogVisible.value = true;
}
async function saveFollow() {
  if (!followForm.value.content) return ElMessage.warning('请填写跟进内容');
  saving.value = true;
  try {
    if (followForm.value.id) await updateCustomerFollowAPI(followForm.value.id, followForm.value);
    else await createCustomerFollowAPI(route.params.id, followForm.value);
    ElMessage.success('跟进纪要提交成功');
    followDialogVisible.value = false;
    await load();
  } finally {
    saving.value = false;
  }
}
async function removeFollow(row) {
  await ElMessageBox.confirm('确认删除该条跟进记录？', '提示', { type: 'warning' });
  await deleteCustomerFollowAPI(row.id);
  ElMessage.success('已删除');
  await load();
}

// 客户附件管理
async function loadAttachments() {
  attachments.value = await customerAttachmentsAPI(route.params.id);
}
const fileSize = (b) => {
  if (!b && b !== 0) return '-';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(2)} MB`;
};
async function uploadAttachment(opt) {
  const file = opt.file;
  uploading.value = true;
  try {
    const fd = new FormData();
    fd.append('file', file);
    await createCustomerAttachmentAPI(route.params.id, fd);
    ElMessage.success('附件上传成功');
    await loadAttachments();
  } catch {
    /* request 拦截器已统一提示 */
  } finally {
    uploading.value = false;
  }
}
const MAX_ATTACH_SIZE = 20 * 1024 * 1024;
const ALLOWED_ATTACH_EXT = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.txt',
  '.csv',
];
function precheckAttachment(file) {
  const name = file.name || '';
  const ext = name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_ATTACH_EXT.includes(ext)) {
    ElMessage.error(`不支持的文件类型，仅允许 ${ALLOWED_ATTACH_EXT.join(', ')}`);
    return false;
  }
  if (file.size > MAX_ATTACH_SIZE) {
    ElMessage.error(`文件大小不能超过 ${fileSize(MAX_ATTACH_SIZE)}`);
    return false;
  }
  return true;
}
async function downloadAttachment(row) {
  const resp = await customerAttachmentDownloadAPI(row.id);
  if (!resp?.data) return;
  const blob = new Blob([resp.data]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = row.originalName || `attachment-${row.id}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
async function removeAttachment(row) {
  await ElMessageBox.confirm('确认删除该附件？删除后文件将一并移除，不可恢复。', '提示', {
    type: 'warning',
  });
  await deleteCustomerAttachmentAPI(row.id);
  ElMessage.success('附件已删除');
  await loadAttachments();
}

onMounted(() => {
  load();
  loadOverview();
  loadBlParties();
  loadNetting();
});

async function loadBlParties() {
  try {
    blParties.value = (await customerBlPartiesAPI(route.params.id)) || [];
  } catch {
    blParties.value = [];
  }
}
async function loadNetting() {
  try {
    nettingData.value = await customerNettingAPI(route.params.id);
  } catch {
    nettingData.value = null;
  }
}
function openBlPartyDialog(row) {
  blPartyForm.value = row
    ? { ...row, isDefault: !!row.isDefault }
    : {
        partyType: 'consignee',
        label: '',
        companyNameEn: '',
        addressLines: '',
        taxIdOrEori: '',
        destPort: '',
        isDefault: false,
      };
  blPartyDlg.value = true;
}
async function saveBlParty() {
  if (!blPartyForm.value.label || !blPartyForm.value.companyNameEn) {
    return ElMessage.warning('简称与英文抬头必填');
  }
  if (blPartyForm.value.id) {
    await updateCustomerBlPartyAPI(blPartyForm.value.id, blPartyForm.value);
  } else {
    await createCustomerBlPartyAPI(route.params.id, blPartyForm.value);
  }
  ElMessage.success('提单抬头已保存');
  blPartyDlg.value = false;
  await loadBlParties();
}
async function removeBlParty(row) {
  await ElMessageBox.confirm('确认删除该常用提单抬头？', '提示', { type: 'warning' });
  await deleteCustomerBlPartyAPI(row.id);
  ElMessage.success('已删除');
  await loadBlParties();
}
</script>

<style scoped>
.customer-detail-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 企业级顶栏 */
.detail-header-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
}
.head-left {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}
.back-btn {
  background: var(--fill-quaternary);
  border-color: var(--border-subtle);
  color: var(--text-secondary);
}
.back-btn:hover {
  background: var(--fill-tertiary);
  color: var(--primary);
}
.head-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.cust-code {
  font-size: 13px;
  font-weight: 700;
  padding: 2px 8px;
  background: var(--fill-tertiary);
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  color: var(--primary);
  letter-spacing: 0.5px;
}
.hd-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.2px;
}
.level-badge {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 20px;
  border: 1px solid transparent;
}
.level-badge.level-a {
  background: rgba(224, 49, 49, 0.08);
  color: #c92a2a;
  border-color: rgba(224, 49, 49, 0.25);
}
.level-badge.level-b {
  background: rgba(245, 159, 0, 0.08);
  color: #d97706;
  border-color: rgba(245, 159, 0, 0.25);
}
.level-badge.level-c {
  background: rgba(30, 90, 242, 0.08);
  color: #1e5af2;
  border-color: rgba(30, 90, 242, 0.25);
}
.level-badge.level-d {
  background: rgba(140, 150, 165, 0.1);
  color: #64748b;
  border-color: rgba(140, 150, 165, 0.25);
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 12px;
  font-weight: 500;
}
.status-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.status-active {
  background: rgba(18, 184, 134, 0.08);
  color: #0ca678;
}
.status-active .dot {
  background: #0ca678;
  box-shadow: 0 0 0 2px rgba(12, 166, 120, 0.2);
}
.status-inactive {
  background: rgba(140, 150, 165, 0.1);
  color: #868e96;
}
.status-inactive .dot {
  background: #868e96;
}

.sub-meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  flex-wrap: wrap;
}
.meta-tag {
  background: var(--fill-quaternary);
  padding: 1px 6px;
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 12px;
}
.meta-divider {
  color: var(--border-subtle);
}
.meta-contact,
.meta-phone,
.meta-email {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* 360° 态势卡片 */
.ov-card {
  padding: 16px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
}
.ov-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
}
.ov-title-box {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pulse-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary);
  box-shadow: 0 0 0 3px rgba(30, 90, 242, 0.2);
  animation: pulse-ring 2s infinite ease-in-out;
}
@keyframes pulse-ring {
  0% {
    transform: scale(0.95);
    opacity: 0.8;
  }
  50% {
    transform: scale(1.15);
    opacity: 1;
  }
  100% {
    transform: scale(0.95);
    opacity: 0.8;
  }
}
.ov-main-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
}
.ov-sub-desc {
  font-size: 12px;
  color: var(--text-muted);
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 14px;
}
.stat-box {
  background: var(--fill-quaternary);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: all var(--duration-fast);
}
.stat-box:hover {
  border-color: var(--border-focus);
  background: var(--bg-surface);
  box-shadow: var(--shadow-sm);
}
.stat-box.warning-box {
  border-left: 3px solid #f59f00;
}
.stat-box.danger-box {
  border-left: 3px solid #e03131;
  background: rgba(224, 49, 49, 0.02);
}
.stat-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.stat-lbl {
  font-size: 12px;
  color: var(--text-secondary);
  font-weight: 500;
}
.stat-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  letter-spacing: 0.5px;
}
.stat-badge.blue {
  background: rgba(30, 90, 242, 0.1);
  color: var(--primary);
}
.stat-badge.orange {
  background: rgba(245, 159, 0, 0.1);
  color: #d97706;
}
.stat-badge.green {
  background: rgba(18, 184, 134, 0.1);
  color: #0ca678;
}
.stat-badge.red {
  background: rgba(224, 49, 49, 0.1);
  color: #e03131;
}
.stat-badge.purple {
  background: rgba(132, 94, 247, 0.1);
  color: #7950f2;
}

.stat-num {
  font-size: 20px;
  font-weight: 700;
  line-height: 1.2;
}
.stat-limit {
  font-size: 13px;
  font-weight: 400;
  color: var(--text-muted);
}
.unit-text {
  font-size: 13px;
  font-weight: 400;
  color: var(--text-secondary);
}
.credit-progress-wrap {
  margin: 4px 0;
}
.stat-foot {
  font-size: 12px;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 6px;
}
.dot-sep {
  color: var(--border-subtle);
}

.sub-table-card {
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--bg-surface);
  padding: 10px 12px;
}
.sub-table-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-subtle);
}
.st-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.st-count {
  font-size: 12px;
  color: var(--text-muted);
}
.table-code {
  color: var(--primary);
  font-weight: 600;
}

/* 详情 Tabs 样式 */
.detail-tabs-card {
  padding: 8px 20px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
}
.enterprise-detail-tabs :deep(.el-tabs__nav-wrap::after) {
  height: 1px;
  background-color: var(--border-subtle);
}
.section-title-wrap {
  margin: 12px 0 10px;
}
.sec-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.info-pill {
  padding: 2px 8px;
  background: var(--fill-tertiary);
  border-radius: 4px;
  font-size: 12px;
  color: var(--text-primary);
}
.level-chip {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 700;
  border-radius: 4px;
}
.level-chip.level-a {
  background: rgba(224, 49, 49, 0.1);
  color: #c92a2a;
}
.level-chip.level-b {
  background: rgba(245, 159, 0, 0.1);
  color: #d97706;
}
.level-chip.level-c {
  background: rgba(30, 90, 242, 0.1);
  color: #1e5af2;
}
.level-chip.level-d {
  background: rgba(140, 150, 165, 0.1);
  color: #64748b;
}

.overdue-alert {
  color: #e03131;
  font-weight: 700;
  background: rgba(224, 49, 49, 0.08);
  padding: 2px 6px;
  border-radius: 4px;
}
.primary-contact-badge {
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.5px;
  padding: 1px 4px;
  border-radius: 3px;
  background: #e03131;
  color: #fff;
}
.lang-tag {
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--fill-quaternary);
  padding: 2px 6px;
  border-radius: 4px;
}

/* 时间轴美化 */
.timeline-container {
  padding: 12px 6px;
}
.timeline-card {
  background: var(--fill-quaternary);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 12px 14px;
}
.timeline-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.head-left-tags {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.follow-channel-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 4px;
  background: rgba(30, 90, 242, 0.08);
  color: var(--primary);
}
.follow-status-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
}
.status-open {
  background: rgba(245, 159, 0, 0.1);
  color: #d97706;
}
.status-done {
  background: rgba(18, 184, 134, 0.1);
  color: #0ca678;
}
.next-reminder {
  font-size: 12px;
  color: var(--text-secondary);
}
.timeline-body {
  font-size: 13px;
  color: var(--text-primary);
  line-height: 1.6;
  white-space: pre-wrap;
}

.table-topbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 10px 0 12px;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

@media (max-width: 900px) {
  .stat-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 640px) {
  .detail-header-card {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .stat-grid {
    grid-template-columns: 1fr;
  }
  .ov-sub-tables .el-col {
    width: 100%;
    margin-bottom: 12px;
  }
}
</style>
