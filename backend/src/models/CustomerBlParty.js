'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 客户常用提单收发通（Shipper / Consignee / Notify Party）英文标准抬头模板
const CustomerBlParty = sequelize.define(
  'CustomerBlParty',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    partyType: {
      type: DataTypes.ENUM('shipper', 'consignee', 'notify'),
      allowNull: false,
      defaultValue: 'consignee',
    },
    label: { type: DataTypes.STRING(80), allowNull: false }, // 便于识别的简称，如 "美国西岸主收货人"
    companyNameEn: { type: DataTypes.STRING(200), allowNull: false },
    addressLines: { type: DataTypes.STRING(500), allowNull: true },
    taxIdOrEori: { type: DataTypes.STRING(80), allowNull: true }, // EORI / EIN / USCI / CNPJ
    countryCode: { type: DataTypes.STRING(10), allowNull: true },
    destPort: { type: DataTypes.STRING(60), allowNull: true },
    contactInfo: { type: DataTypes.STRING(150), allowNull: true },
    defaultIncoterms: { type: DataTypes.STRING(20), allowNull: true },
    defaultFreightClause: { type: DataTypes.STRING(50), allowNull: true },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    remark: { type: DataTypes.STRING(255), allowNull: true },
    groupId: { type: DataTypes.INTEGER, allowNull: true },
    ownerId: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
    paranoid: true,
    indexes: [{ fields: ['customerId', 'partyType'] }],
  }
);

module.exports = CustomerBlParty;
