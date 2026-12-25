'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// SHA-256 指纹去重缓存表（同文件/同文本重复解析 0 Token 命中）
const AiResultCache = sequelize.define(
  'AiResultCache',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cacheKey: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    moduleCode: { type: DataTypes.STRING(64), allowNull: false },
    resultJson: { type: DataTypes.JSONB, allowNull: false },
    hitCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
  },
  {
    tableName: 'AiResultCaches',
    timestamps: true,
    indexes: [{ fields: ['cacheKey'], unique: true }, { fields: ['expiresAt'] }],
  }
);

module.exports = AiResultCache;
