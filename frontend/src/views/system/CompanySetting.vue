<template>
  <div class="page-card">
    <el-tabs v-model="tab">
      <!-- 公司信息 -->
      <el-tab-pane
        label="公司信息"
        name="profile"
      >
        <el-form
          :model="profile"
          label-width="120px"
          style="max-width: 720px"
        >
          <el-row :gutter="20">
            <el-col :span="12"
              ><el-form-item label="公司全称"
                ><el-input v-model="profile.companyName" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="公司简称"><el-input v-model="profile.shortName" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="英文名称"><el-input v-model="profile.enName" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="法定代表人"
                ><el-input v-model="profile.legalPerson" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="统一信用代码"><el-input v-model="profile.taxNo" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="联系电话"><el-input v-model="profile.phone" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="传真"><el-input v-model="profile.fax" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="邮箱"><el-input v-model="profile.email" /></el-form-item
            ></el-col>
            <el-col :span="12"
              ><el-form-item label="官网"><el-input v-model="profile.website" /></el-form-item
            ></el-col>
            <el-col :span="24"
              ><el-form-item label="注册地址"><el-input v-model="profile.address" /></el-form-item
            ></el-col>
            <el-col :span="24"
              ><el-form-item label="公司简介"
                ><el-input
                  v-model="profile.description"
                  type="textarea"
                  :rows="3" /></el-form-item
            ></el-col>
          </el-row>
          <el-form-item>
            <el-button
              type="primary"
              :loading="savingProfile"
              @click="saveProfile"
              >保存公司信息</el-button
            >
            <el-button
              v-permission="'system:*'"
              plain
              @click="reopenWizard"
              >重新运行初始化向导</el-button
            >
          </el-form-item>
        </el-form>
      </el-tab-pane>

      <!-- 部门 -->
      <el-tab-pane
        label="部门管理"
        name="department"
      >
        <div class="section-head">
          <el-button
            v-permission="'system:company'"
            type="primary"
            @click="openDepartment()"
            ><el-icon><Plus /></el-icon>新增部门</el-button
          >
        </div>
        <el-table
          :data="departments"
          v-loading="loadingDept"
          stripe
        >
          <el-table-column
            prop="name"
            label="部门名称"
            min-width="140"
          />
          <el-table-column
            prop="code"
            label="编码"
            width="120"
          />
          <el-table-column
            label="上级部门"
            width="140"
          >
            <template #default="{ row }">{{ parentName(row.parentId) }}</template>
          </el-table-column>
          <el-table-column
            prop="leaderName"
            label="负责人"
            width="120"
          >
            <template #default="{ row }">{{ row.leaderName || '-' }}</template>
          </el-table-column>
          <el-table-column
            prop="sort"
            label="排序"
            width="80"
          />
          <el-table-column
            label="状态"
            width="90"
          >
            <template #default="{ row }"
              ><el-tag
                :type="row.status === 'active' ? 'success' : 'danger'"
                size="small"
                >{{ row.status === 'active' ? '启用' : '停用' }}</el-tag
              ></template
            >
          </el-table-column>
          <el-table-column
            label="操作"
            width="150"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openDepartment(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removeDepartment(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 银行账号 -->
      <el-tab-pane
        label="银行账号"
        name="account"
      >
        <div class="section-head">
          <el-button
            v-permission="'system:company'"
            type="primary"
            @click="openAccount()"
            ><el-icon><Plus /></el-icon>新增账号</el-button
          >
        </div>
        <el-table
          :data="accounts"
          v-loading="loadingAccount"
          stripe
        >
          <el-table-column
            prop="accountName"
            label="户名"
            min-width="150"
          />
          <el-table-column
            prop="accountNo"
            label="账号"
            min-width="160"
          />
          <el-table-column
            prop="bankName"
            label="银行"
            min-width="140"
          />
          <el-table-column
            prop="bankBranch"
            label="开户支行"
            min-width="160"
          />
          <el-table-column
            label="币种"
            width="80"
            ><template #default="{ row }">{{ row.currency }}</template></el-table-column
          >
          <el-table-column
            label="类型"
            width="90"
          >
            <template #default="{ row }">{{
              { receive: '收款', pay: '付款', both: '收付' }[row.accountType]
            }}</template>
          </el-table-column>
          <el-table-column
            label="默认"
            width="80"
            ><template #default="{ row }"
              ><el-tag
                v-if="row.isDefault"
                size="small"
                type="success"
                >默认</el-tag
              ></template
            ></el-table-column
          >
          <el-table-column
            label="状态"
            width="90"
          >
            <template #default="{ row }"
              ><el-tag
                :type="row.status === 'active' ? 'success' : 'danger'"
                size="small"
                >{{ row.status === 'active' ? '启用' : '停用' }}</el-tag
              ></template
            >
          </el-table-column>
          <el-table-column
            label="操作"
            width="150"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openAccount(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removeAccount(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 开票抬头 -->
      <el-tab-pane
        label="开票抬头"
        name="title"
      >
        <div class="section-head">
          <el-button
            v-permission="'system:company'"
            type="primary"
            @click="openTitle()"
            ><el-icon><Plus /></el-icon>新增抬头</el-button
          >
        </div>
        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="抬头用于发票与单证套打的抬头信息，可配置多个（如不同主体/分公司），默认抬头将优先用于开票与单证打印。"
          style="margin-bottom: 14px"
        />
        <el-table
          :data="titles"
          v-loading="loadingTitle"
          stripe
        >
          <el-table-column
            prop="titleName"
            label="抬头名称"
            min-width="180"
          />
          <el-table-column
            prop="taxNo"
            label="税号"
            min-width="150"
          />
          <el-table-column
            prop="bankName"
            label="开户行"
            min-width="140"
          />
          <el-table-column
            prop="accountNo"
            label="银行账号"
            min-width="150"
          />
          <el-table-column
            prop="address"
            label="地址"
            min-width="180"
          />
          <el-table-column
            label="默认"
            width="80"
            ><template #default="{ row }"
              ><el-tag
                v-if="row.isDefault"
                size="small"
                type="success"
                >默认</el-tag
              ></template
            ></el-table-column
          >
          <el-table-column
            label="状态"
            width="90"
          >
            <template #default="{ row }"
              ><el-tag
                :type="row.status === 'active' ? 'success' : 'danger'"
                size="small"
                >{{ row.status === 'active' ? '启用' : '停用' }}</el-tag
              ></template
            >
          </el-table-column>
          <el-table-column
            label="操作"
            width="150"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openTitle(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removeTitle(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 港口主数据 -->
      <el-tab-pane
        label="港口管理"
        name="port"
      >
        <div class="section-head section-head-flex">
          <div class="head-left">
            <el-button
              v-permission="'system:company'"
              type="primary"
              @click="openPort()"
              ><el-icon><Plus /></el-icon>新增港口</el-button
            >
            <el-input
              v-model="portKeyword"
              placeholder="搜索港口名称/编码/国家"
              clearable
              style="width: 220px"
              @keyup.enter="loadPorts"
              @clear="loadPorts"
            />
          </div>
          <div
            v-permission="'system:company'"
            class="head-right"
          >
            <el-button
              :loading="exportingQingdao"
              @click="downloadQingdaoPack"
            >
              <el-icon><Download /></el-icon>下载青岛港 Excel 总包
            </el-button>
            <el-button
              type="success"
              plain
              @click="qingdaoDlg = true"
            >
              一键引入青岛港数据包
            </el-button>
          </div>
        </div>
        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="启用的港口会出现在订单、报价和报价模板的起运港/目的港下拉列表中；停用后不会再用于新建单据，历史单据保持不变。"
          style="margin-bottom: 14px"
        />
        <el-table
          :data="ports"
          v-loading="loadingPort"
          stripe
        >
          <el-table-column
            prop="name"
            label="港口名称"
            min-width="180"
          />
          <el-table-column
            prop="code"
            label="港口编码"
            width="140"
            ><template #default="{ row }">{{ row.code || '-' }}</template></el-table-column
          >
          <el-table-column
            prop="country"
            label="国家/地区"
            min-width="130"
            ><template #default="{ row }">{{ row.country || '-' }}</template></el-table-column
          >
          <el-table-column
            prop="sort"
            label="排序"
            width="80"
          />
          <el-table-column
            label="状态"
            width="90"
          >
            <template #default="{ row }"
              ><el-tag
                :type="row.enabled ? 'success' : 'info'"
                size="small"
                >{{ row.enabled ? '启用' : '停用' }}</el-tag
              ></template
            >
          </el-table-column>
          <el-table-column
            prop="remark"
            label="备注"
            min-width="160"
            show-overflow-tooltip
          />
          <el-table-column
            label="操作"
            width="150"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openPort(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removePort(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 码头 / 场站 / 关区主数据 -->
      <el-tab-pane
        label="码头/场站/关区"
        name="facility"
      >
        <div class="section-head section-head-flex">
          <div class="head-left">
            <el-button
              v-permission="'system:company'"
              type="primary"
              @click="openFacility()"
              ><el-icon><Plus /></el-icon>新增设施/关区</el-button
            >
            <el-radio-group
              v-model="facilityTypeFilter"
              @change="loadFacilities"
            >
              <el-radio-button value="">全部</el-radio-button>
              <el-radio-button value="terminal">集装箱码头</el-radio-button>
              <el-radio-button value="depot">常用场站堆场</el-radio-button>
              <el-radio-button value="customs_district">海关关区代码</el-radio-button>
            </el-radio-group>
            <el-input
              v-model="facilityKeyword"
              placeholder="搜索编码/名称/简称/船司"
              clearable
              style="width: 220px"
              @keyup.enter="loadFacilities"
              @clear="loadFacilities"
            />
          </div>
          <div
            v-permission="'system:company'"
            class="head-right"
          >
            <el-button
              type="success"
              plain
              @click="qingdaoDlg = true"
            >
              一键引入青岛港数据包
            </el-button>
          </div>
        </div>
        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="启用的码头、场站与关区代码会出现在订单、订舱与报关的下拉列表中（兼容自由输入与历史单据回显）。"
          style="margin-bottom: 14px"
        />
        <el-table
          :data="facilities"
          v-loading="loadingFacility"
          stripe
        >
          <el-table-column
            prop="code"
            label="编码"
            width="145"
          />
          <el-table-column
            label="名称 / 简称"
            min-width="210"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              <div>{{ row.name }}</div>
              <div
                v-if="row.shortName"
                style="font-size: 12px; color: var(--text-muted)"
              >
                {{ row.shortName }}
              </div>
            </template>
          </el-table-column>
          <el-table-column
            label="类型"
            width="105"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="FACILITY_TYPE_TAG[row.facilityType] || 'info'"
              >
                {{ FACILITY_TYPE_TEXT[row.facilityType] || row.facilityType }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            prop="portCode"
            label="所属港"
            width="90"
            ><template #default="{ row }">{{ row.portCode || '-' }}</template></el-table-column
          >
          <el-table-column
            prop="platform"
            label="对接平台"
            width="95"
            ><template #default="{ row }">{{ row.platform || '-' }}</template></el-table-column
          >
          <el-table-column
            prop="area"
            label="区域 / 关区"
            min-width="135"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              {{ row.area || '-' }}
              <span
                v-if="row.customsCode"
                style="color: var(--text-muted); font-size: 12px"
              >
                ({{ row.customsCode }})
              </span>
            </template>
          </el-table-column>
          <el-table-column
            prop="serviceScope"
            label="服务范围 / 常用船司"
            min-width="180"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              {{ [row.serviceScope, row.carriers].filter(Boolean).join(' · ') || '-' }}
            </template>
          </el-table-column>
          <el-table-column
            label="状态"
            width="80"
          >
            <template #default="{ row }"
              ><el-tag
                :type="row.enabled ? 'success' : 'info'"
                size="small"
                >{{ row.enabled ? '启用' : '停用' }}</el-tag
              ></template
            >
          </el-table-column>
          <el-table-column
            label="操作"
            width="130"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openFacility(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removeFacility(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 场站动态对接配置 -->
      <el-tab-pane
        label="场站对接配置"
        name="depot_connector"
        lazy
      >
        <DepotConnectorManager />
      </el-tab-pane>
    </el-tabs>

    <!-- 部门表单 -->
    <el-dialog
      v-model="deptDlg"
      :title="deptForm.id ? '编辑部门' : '新增部门'"
      width="460px"
    >
      <el-form
        :model="deptForm"
        label-width="90px"
      >
        <el-form-item label="部门名称"><el-input v-model="deptForm.name" /></el-form-item>
        <el-form-item label="部门编码"><el-input v-model="deptForm.code" /></el-form-item>
        <el-form-item label="上级部门">
          <el-select
            v-model="deptForm.parentId"
            clearable
            style="width: 100%"
            placeholder="无（顶层）"
          >
            <el-option
              v-for="d in departments"
              :key="d.id"
              :label="d.name"
              :value="d.id"
              :disabled="d.id === deptForm.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="负责人">
          <el-select
            v-model="deptForm.leaderId"
            clearable
            filterable
            style="width: 100%"
            placeholder="选择负责人"
          >
            <el-option
              v-for="u in users"
              :key="u.id"
              :label="`${u.name}（${u.username}）`"
              :value="u.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="排序"
          ><el-input-number
            v-model="deptForm.sort"
            :min="0"
        /></el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="deptForm.status"
            ><el-radio value="active">启用</el-radio
            ><el-radio value="disabled">停用</el-radio></el-radio-group
          >
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="deptDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveDepartment"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 账号表单 -->
    <el-dialog
      v-model="accountDlg"
      :title="accountForm.id ? '编辑账号' : '新增账号'"
      width="520px"
    >
      <el-form
        :model="accountForm"
        label-width="90px"
      >
        <el-form-item label="户名"><el-input v-model="accountForm.accountName" /></el-form-item>
        <el-form-item label="账号"><el-input v-model="accountForm.accountNo" /></el-form-item>
        <el-form-item label="银行名称"><el-input v-model="accountForm.bankName" /></el-form-item>
        <el-form-item label="开户支行"><el-input v-model="accountForm.bankBranch" /></el-form-item>
        <el-form-item label="归属抬头">
          <el-select
            v-model="accountForm.titleId"
            clearable
            placeholder="可选绑定境内外我方抬头"
            style="width: 100%"
          >
            <el-option
              v-for="t in titles"
              :key="t.id"
              :label="t.titleName"
              :value="t.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="SWIFT Code"
          ><el-input
            v-model="accountForm.swiftCode"
            placeholder="离岸美金电汇填写，如 HSBCHKHHHKH"
        /></el-form-item>
        <el-form-item label="英文银行名"
          ><el-input
            v-model="accountForm.bankEnName"
            placeholder="英文银行全称（Debit Note 展示）"
        /></el-form-item>
        <el-form-item label="中转行信息"
          ><el-input
            v-model="accountForm.intermediaryBank"
            placeholder="选填"
        /></el-form-item>
        <el-form-item label="币种">
          <el-select
            v-model="accountForm.currency"
            style="width: 100%"
          >
            <el-option
              v-for="c in ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'OTHER']"
              :key="c"
              :label="c"
              :value="c"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="类型">
          <el-radio-group v-model="accountForm.accountType">
            <el-radio value="receive">收款</el-radio><el-radio value="pay">付款</el-radio
            ><el-radio value="both">收付</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="默认账号"><el-switch v-model="accountForm.isDefault" /></el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="accountForm.status"
            ><el-radio value="active">启用</el-radio
            ><el-radio value="disabled">停用</el-radio></el-radio-group
          >
        </el-form-item>
        <el-form-item label="备注"><el-input v-model="accountForm.remark" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="accountDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveAccount"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 抬头表单 -->
    <el-dialog
      v-model="titleDlg"
      :title="titleForm.id ? '编辑抬头' : '新增抬头'"
      width="520px"
    >
      <el-form
        :model="titleForm"
        label-width="90px"
      >
        <el-form-item label="抬头名称"><el-input v-model="titleForm.titleName" /></el-form-item>
        <el-form-item label="英文抬头"
          ><el-input
            v-model="titleForm.enName"
            placeholder="香港/离岸美金抬头英文全称"
        /></el-form-item>
        <el-form-item label="主体类型">
          <el-radio-group v-model="titleForm.regionType">
            <el-radio value="mainland">境内人民币主体</el-radio>
            <el-radio value="offshore">香港/离岸外币主体</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="默认币种">
          <el-select
            v-model="titleForm.defaultCurrency"
            style="width: 100%"
          >
            <el-option
              v-for="c in ['CNY', 'USD', 'EUR', 'HKD']"
              :key="c"
              :label="c"
              :value="c"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="税号"><el-input v-model="titleForm.taxNo" /></el-form-item>
        <el-form-item label="地址"><el-input v-model="titleForm.address" /></el-form-item>
        <el-form-item label="电话"><el-input v-model="titleForm.phone" /></el-form-item>
        <el-form-item label="开户行"><el-input v-model="titleForm.bankName" /></el-form-item>
        <el-form-item label="银行账号"><el-input v-model="titleForm.accountNo" /></el-form-item>
        <el-form-item label="默认抬头"><el-switch v-model="titleForm.isDefault" /></el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="titleForm.status"
            ><el-radio value="active">启用</el-radio
            ><el-radio value="disabled">停用</el-radio></el-radio-group
          >
        </el-form-item>
        <el-form-item label="备注"><el-input v-model="titleForm.remark" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="titleDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveTitle"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 港口表单 -->
    <el-dialog
      v-model="portDlg"
      :title="portForm.id ? '编辑港口' : '新增港口'"
      width="500px"
    >
      <el-form
        :model="portForm"
        label-width="90px"
      >
        <el-form-item
          label="港口名称"
          required
          ><el-input
            v-model="portForm.name"
            placeholder="如 上海港"
        /></el-form-item>
        <el-form-item label="港口编码"
          ><el-input
            v-model="portForm.code"
            placeholder="如 CNSHA（可选）"
        /></el-form-item>
        <el-form-item label="国家/地区"
          ><el-input
            v-model="portForm.country"
            placeholder="如 中国"
        /></el-form-item>
        <el-form-item label="排序"
          ><el-input-number
            v-model="portForm.sort"
            :min="0"
            :max="999999"
            style="width: 100%"
        /></el-form-item>
        <el-form-item label="状态"
          ><el-switch
            v-model="portForm.enabled"
            active-text="启用"
            inactive-text="停用"
        /></el-form-item>
        <el-form-item label="备注"
          ><el-input
            v-model="portForm.remark"
            type="textarea"
            :rows="2"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="portDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="savePort"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 码头/场站/关区表单 -->
    <el-dialog
      v-model="facilityDlg"
      :title="facilityForm.id ? '编辑设施/关区' : '新增设施/关区'"
      width="580px"
    >
      <el-form
        :model="facilityForm"
        label-width="95px"
      >
        <el-row :gutter="14">
          <el-col :span="12">
            <el-form-item
              label="编码"
              required
              ><el-input
                v-model="facilityForm.code"
                placeholder="如 QQCTN / QD-JIEFENG / 4218"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item
              label="类型"
              required
            >
              <el-select
                v-model="facilityForm.facilityType"
                style="width: 100%"
              >
                <el-option
                  label="集装箱码头"
                  value="terminal"
                />
                <el-option
                  label="常用场站/堆场"
                  value="depot"
                />
                <el-option
                  label="海关关区代码"
                  value="customs_district"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item
              label="名称"
              required
              ><el-input
                v-model="facilityForm.name"
                placeholder="正式全称"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="简称"
              ><el-input
                v-model="facilityForm.shortName"
                placeholder="如 捷丰场站 / 前湾港 4218"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="所属港口码"
              ><el-input
                v-model="facilityForm.portCode"
                placeholder="如 CNTAO / CNDJK"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="对接平台"
              ><el-input
                v-model="facilityForm.platform"
                placeholder="云港通 / 陆海通 / 场站系统 / 单一窗口"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="区域"
              ><el-input
                v-model="facilityForm.area"
                placeholder="如 前湾港区南岸"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="关区代码"
              ><el-input
                v-model="facilityForm.customsCode"
                placeholder="如 4218 / 4227"
            /></el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="服务范围"
              ><el-input
                v-model="facilityForm.serviceScope"
                placeholder="如 提空还重 / 拼箱 / 冷箱PTI"
            /></el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="常用船公司"
              ><el-input
                v-model="facilityForm.carriers"
                placeholder="如 COSU / MAEU / MSCU"
            /></el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="地址"><el-input v-model="facilityForm.address" /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="排序"
              ><el-input-number
                v-model="facilityForm.sort"
                :min="0"
                :max="999999"
                style="width: 100%"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="状态"
              ><el-switch
                v-model="facilityForm.enabled"
                active-text="启用"
                inactive-text="停用"
            /></el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="备注"
              ><el-input
                v-model="facilityForm.remark"
                type="textarea"
                :rows="2"
            /></el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="facilityDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="saveFacility"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <QingdaoPresetImportDialog
      v-model="qingdaoDlg"
      @imported="onQingdaoImported"
    />
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { companyAPI, userAPI, portMasterAPI, portFacilityAPI, qingdaoPresetAPI } from '@/api';
import QingdaoPresetImportDialog from '@/components/QingdaoPresetImportDialog.vue';
import DepotConnectorManager from '@/components/depot/DepotConnectorManager.vue';

const router = useRouter();
const tab = ref('profile');
const saving = ref(false);
const savingProfile = ref(false);
const reopenWizard = () => router.push({ path: '/onboarding', query: { mode: 'reconfigure' } });

// ===== 公司信息 =====
const profile = ref({});
async function loadProfile() {
  profile.value = await companyAPI.profile();
}
async function saveProfile() {
  savingProfile.value = true;
  try {
    await companyAPI.saveProfile(profile.value);
    ElMessage.success('保存成功');
  } finally {
    savingProfile.value = false;
  }
}

// ===== 部门 =====
const departments = ref([]);
const loadingDept = ref(false);
const deptDlg = ref(false);
const deptForm = ref({});
const users = ref([]);
const parentName = (id) => departments.value.find((d) => d.id === id)?.name || (id ? '未知' : '-');

function openDepartment(row) {
  deptForm.value = row ? { ...row } : { parentId: 0, sort: 0, status: 'active' };
  deptDlg.value = true;
}
async function saveDepartment() {
  if (!deptForm.value.name) return ElMessage.warning('请填写部门名称');
  saving.value = true;
  try {
    if (deptForm.value.id) await companyAPI.updateDepartment(deptForm.value.id, deptForm.value);
    else await companyAPI.createDepartment(deptForm.value);
    ElMessage.success('保存成功');
    deptDlg.value = false;
    loadDepartments();
  } finally {
    saving.value = false;
  }
}
async function removeDepartment(row) {
  await ElMessageBox.confirm(`确认删除部门「${row.name}」？`, '提示', { type: 'warning' });
  await companyAPI.removeDepartment(row.id);
  ElMessage.success('已删除');
  loadDepartments();
}
async function loadDepartments() {
  loadingDept.value = true;
  try {
    departments.value = await companyAPI.departments();
  } finally {
    loadingDept.value = false;
  }
}

// ===== 银行账号 =====
const accounts = ref([]);
const loadingAccount = ref(false);
const accountDlg = ref(false);
const accountForm = ref({});
function openAccount(row) {
  accountForm.value = row
    ? { ...row }
    : { currency: 'CNY', accountType: 'receive', status: 'active', isDefault: false };
  accountDlg.value = true;
}
async function saveAccount() {
  if (!accountForm.value.accountName || !accountForm.value.accountNo)
    return ElMessage.warning('请填写户名与账号');
  saving.value = true;
  try {
    if (accountForm.value.id)
      await companyAPI.updateAccount(accountForm.value.id, accountForm.value);
    else await companyAPI.createAccount(accountForm.value);
    ElMessage.success('保存成功');
    accountDlg.value = false;
    loadAccounts();
  } finally {
    saving.value = false;
  }
}
async function removeAccount(row) {
  await ElMessageBox.confirm(`确认删除账号「${row.accountNo}」？`, '提示', { type: 'warning' });
  await companyAPI.removeAccount(row.id);
  ElMessage.success('已删除');
  loadAccounts();
}
async function loadAccounts() {
  loadingAccount.value = true;
  try {
    accounts.value = await companyAPI.accounts();
  } finally {
    loadingAccount.value = false;
  }
}

// ===== 开票抬头 =====
const titles = ref([]);
const loadingTitle = ref(false);
const titleDlg = ref(false);
const titleForm = ref({});
function openTitle(row) {
  titleForm.value = row
    ? { regionType: 'mainland', defaultCurrency: 'CNY', ...row }
    : { status: 'active', isDefault: false, regionType: 'mainland', defaultCurrency: 'CNY' };
  titleDlg.value = true;
}
async function saveTitle() {
  if (!titleForm.value.titleName) return ElMessage.warning('请填写抬头名称');
  saving.value = true;
  try {
    if (titleForm.value.id) await companyAPI.updateTitle(titleForm.value.id, titleForm.value);
    else await companyAPI.createTitle(titleForm.value);
    ElMessage.success('保存成功');
    titleDlg.value = false;
    loadTitles();
  } finally {
    saving.value = false;
  }
}
async function removeTitle(row) {
  await ElMessageBox.confirm(`确认删除抬头「${row.titleName}」？`, '提示', { type: 'warning' });
  await companyAPI.removeTitle(row.id);
  ElMessage.success('已删除');
  loadTitles();
}
async function loadTitles() {
  loadingTitle.value = true;
  try {
    titles.value = await companyAPI.titles();
  } finally {
    loadingTitle.value = false;
  }
}

// ===== 港口主数据 =====
const ports = ref([]);
const loadingPort = ref(false);
const portDlg = ref(false);
const portForm = ref({});
const portKeyword = ref('');
const qingdaoDlg = ref(false);
const exportingQingdao = ref(false);
function openPort(row) {
  portForm.value = row
    ? { ...row }
    : { name: '', code: '', country: '', sort: 0, enabled: true, remark: '' };
  portDlg.value = true;
}
async function savePort() {
  if (!portForm.value.name?.trim()) return ElMessage.warning('请填写港口名称');
  saving.value = true;
  try {
    if (portForm.value.id) await portMasterAPI.update(portForm.value.id, portForm.value);
    else await portMasterAPI.create(portForm.value);
    ElMessage.success('保存成功');
    portDlg.value = false;
    loadPorts();
  } finally {
    saving.value = false;
  }
}
async function removePort(row) {
  await ElMessageBox.confirm(`确认删除港口「${row.name}」？历史单据不会受影响。`, '提示', {
    type: 'warning',
  });
  await portMasterAPI.remove(row.id);
  ElMessage.success('已删除');
  loadPorts();
}
async function loadPorts() {
  loadingPort.value = true;
  try {
    const params = { page: 1, pageSize: 500 };
    if (portKeyword.value.trim()) params.keyword = portKeyword.value.trim();
    const data = await portMasterAPI.list(params);
    ports.value = data.list || [];
  } finally {
    loadingPort.value = false;
  }
}

// ===== 码头 / 场站 / 关区主数据 =====
const FACILITY_TYPE_TEXT = {
  terminal: '码头',
  depot: '场站/堆场',
  customs_district: '关区代码',
};
const FACILITY_TYPE_TAG = {
  terminal: 'primary',
  depot: 'success',
  customs_district: 'warning',
};
const facilities = ref([]);
const loadingFacility = ref(false);
const facilityDlg = ref(false);
const facilityForm = ref({});
const facilityTypeFilter = ref('');
const facilityKeyword = ref('');

function openFacility(row) {
  facilityForm.value = row
    ? { ...row }
    : {
        code: '',
        name: '',
        shortName: '',
        facilityType: facilityTypeFilter.value || 'depot',
        portCode: 'CNTAO',
        platform: '',
        serviceScope: '',
        carriers: '',
        area: '',
        address: '',
        customsCode: '',
        sort: 0,
        enabled: true,
        remark: '',
      };
  facilityDlg.value = true;
}
async function saveFacility() {
  if (!facilityForm.value.code?.trim() || !facilityForm.value.name?.trim()) {
    return ElMessage.warning('请填写编码与名称');
  }
  saving.value = true;
  try {
    if (facilityForm.value.id)
      await portFacilityAPI.update(facilityForm.value.id, facilityForm.value);
    else await portFacilityAPI.create(facilityForm.value);
    ElMessage.success('保存成功');
    facilityDlg.value = false;
    loadFacilities();
  } finally {
    saving.value = false;
  }
}
async function removeFacility(row) {
  await ElMessageBox.confirm(
    `确认删除「${row.shortName || row.name}」？历史单据不受影响。`,
    '提示',
    {
      type: 'warning',
    }
  );
  await portFacilityAPI.remove(row.id);
  ElMessage.success('已删除');
  loadFacilities();
}
async function loadFacilities() {
  loadingFacility.value = true;
  try {
    const params = { page: 1, pageSize: 500 };
    if (facilityTypeFilter.value) params.facilityType = facilityTypeFilter.value;
    if (facilityKeyword.value.trim()) params.keyword = facilityKeyword.value.trim();
    const data = await portFacilityAPI.list(params);
    facilities.value = data.list || [];
  } finally {
    loadingFacility.value = false;
  }
}
async function downloadQingdaoPack() {
  exportingQingdao.value = true;
  try {
    const resp = await qingdaoPresetAPI.exportWorkbook();
    const blob = new Blob([resp.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '青岛港主数据标准包.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    ElMessage.error('Excel 总包下载失败');
  } finally {
    exportingQingdao.value = false;
  }
}
function onQingdaoImported() {
  loadPorts();
  loadFacilities();
}

onMounted(async () => {
  loadProfile();
  loadDepartments();
  loadAccounts();
  loadTitles();
  loadPorts();
  loadFacilities();
  users.value = await userAPI.list();
});
</script>

<style scoped>
.section-head {
  margin-bottom: 14px;
}
.section-head-flex {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.head-left,
.head-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* 窄屏：收窄表单标签宽度，避免输入框被挤压 */
@media (max-width: 768px) {
  .el-form {
    --el-form-label-width: 88px !important;
  }
}
</style>
