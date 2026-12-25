'use strict';

// 向后兼容封装：委托通用全国口岸数据包服务 portPackService（固定 packCode = 'qingdao'）
const {
  getPortPackSummary,
  importPortPack,
  exportPortPackWorkbook,
  exportPortPackSplitBuffers,
  buildPortPackJson,
} = require('./portPackService');

const getQingdaoPresetSummary = (deps = {}) => getPortPackSummary('qingdao', deps);
const importQingdaoPresetPack = (options = {}, actor = {}, deps = {}) =>
  importPortPack('qingdao', options, actor, deps);
const exportQingdaoPackWorkbook = () => exportPortPackWorkbook('qingdao');
const exportQingdaoSplitBuffers = () => exportPortPackSplitBuffers('qingdao');
const buildQingdaoPackJson = () => buildPortPackJson('qingdao');

module.exports = {
  getQingdaoPresetSummary,
  importQingdaoPresetPack,
  exportQingdaoPackWorkbook,
  exportQingdaoSplitBuffers,
  buildQingdaoPackJson,
};
