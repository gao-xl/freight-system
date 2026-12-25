'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 内部员工与协同平台身份一对一安全绑定表（严禁陌生外部账号扫码自动创号）
const UserImBinding = sequelize.define(
  'UserImBinding',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    platform: {
      type: DataTypes.ENUM('wecom', 'dingtalk', 'feishu', 'wechat_mp'),
      allowNull: false,
    },
    externalUserId: { type: DataTypes.STRING(128), allowNull: false },
    externalUnionId: { type: DataTypes.STRING(128), allowNull: true },
    externalName: { type: DataTypes.STRING(100), allowNull: true },
    boundAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [
      { unique: true, fields: ['platform', 'externalUserId'] },
      { fields: ['userId', 'platform'] },
    ],
  }
);

module.exports = UserImBinding;
