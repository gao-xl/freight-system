'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 免登录微信外部协同短链（提单草件在线核对 / 客户对账单在线确认）
const ExternalShareLink = sequelize.define(
  'ExternalShareLink',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    token: { type: DataTypes.STRING(96), allowNull: false, unique: true },
    shareType: { type: DataTypes.STRING(30), allowNull: false }, // bl_draft / statement / debit_note
    targetId: { type: DataTypes.INTEGER, allowNull: true },
    customerId: { type: DataTypes.INTEGER, allowNull: true },
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true },
    accessCodeHash: { type: DataTypes.STRING(128), allowNull: true },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
    revokedAt: { type: DataTypes.DATE, allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' },
    snapshotJson: { type: DataTypes.JSONB, allowNull: true },
    snapshotSha256: { type: DataTypes.STRING(64), allowNull: true },
    confirmedAt: { type: DataTypes.DATE, allowNull: true },
    confirmedByName: { type: DataTypes.STRING(80), allowNull: true },
    confirmedByContact: { type: DataTypes.STRING(80), allowNull: true },
    confirmedIp: { type: DataTypes.STRING(64), allowNull: true },
    confirmRemark: { type: DataTypes.STRING(500), allowNull: true },
    viewCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['token'] }, { fields: ['shareType', 'targetId'] }, { fields: ['status'] }],
  }
);

module.exports = ExternalShareLink;
