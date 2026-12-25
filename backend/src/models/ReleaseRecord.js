const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 放单控制记录（B8）
const ReleaseRecord = sequelize.define(
  'ReleaseRecord',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    releaseType: { type: DataTypes.ENUM('original', 'telex', 'seaway'), defaultValue: 'original' }, // 正本/电放/海运单
    releaseNo: { type: DataTypes.STRING(50) }, // 放单号
    operatorId: { type: DataTypes.INTEGER }, // 操作人
    operatorName: { type: DataTypes.STRING(50) },
    applyRemark: { type: DataTypes.TEXT }, // 申请备注（结构化存储）
    approvalStatus: {
      type: DataTypes.ENUM('pending', 'approved', 'rejected', 'revoked'),
      defaultValue: 'pending',
    },
    approverId: { type: DataTypes.INTEGER },
    approverName: { type: DataTypes.STRING(50) },
    approvedAt: { type: DataTypes.DATE },
    reviewedBy: { type: DataTypes.INTEGER },
    reviewedAt: { type: DataTypes.DATE },
    reviewRemark: { type: DataTypes.STRING(255) },
    revokedBy: { type: DataTypes.INTEGER },
    revokedAt: { type: DataTypes.DATE },
    revokeReason: { type: DataTypes.STRING(255) },
    deliveredBy: { type: DataTypes.INTEGER },
    deliveredAt: { type: DataTypes.DATE },
    deliveryMethod: { type: DataTypes.ENUM('original', 'telex', 'seaway') },
    deliveryRef: { type: DataTypes.STRING(100) },
    deliveryRemark: { type: DataTypes.STRING(255) },
    receivableBalance: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 }, // 放单时应收未收余额快照
    snapshotByCurrency: {
      type: DataTypes.JSONB,
      get() {
        const raw = this.getDataValue('snapshotByCurrency');
        if (raw == null) return raw;
        return typeof raw === 'string' ? raw : JSON.stringify(raw);
      },
      set(val) {
        if (typeof val === 'string') {
          try {
            this.setDataValue('snapshotByCurrency', JSON.parse(val));
          } catch {
            this.setDataValue('snapshotByCurrency', {});
          }
        } else {
          this.setDataValue('snapshotByCurrency', val);
        }
      },
    }, // 分币种未收快照 JSONB（向后兼容字符串读写）
    remark: { type: DataTypes.TEXT },
  },
  { timestamps: true, indexes: [{ fields: ['orderId'] }] }
);

module.exports = ReleaseRecord;
