'use strict';

// 全国八大集装箱主力口岸主数据包注册表
// 青岛港直接复用既有 qingdaoPresetPack.js（零数据丢失），其余七大口岸提供标准码头、场站/堆场、海关关区代码与本地港杂费模板。
const {
  QINGDAO_PACK_META,
  QINGDAO_PORTS,
  QINGDAO_TERMINALS,
  QINGDAO_DEPOTS,
  QINGDAO_CUSTOMS_DISTRICTS,
  QINGDAO_CARRIERS,
  QINGDAO_FEE_TEMPLATES,
} = require('./qingdaoPresetPack');

function makePortFeeTemplates(portName, prefix, thc40, thc20, docFee = 500) {
  return [
    {
      name: `${portName}海出整箱 40HQ 本地港杂费`,
      remark: `${portName} FCL 出口 40HQ 常用本地收费参考组合，实际金额请以船公司及场站当期账单为准`,
      items: [
        {
          direction: 'receivable',
          category: 'local_charge',
          description: '码头操作费 THC (40HQ)',
          amount: thc40,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'document_fee',
          description: '提单文件费 DOC',
          amount: docFee,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'port_fee',
          description: '港建/港杂/安保费',
          amount: 260,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'document_fee',
          description: '舱单发送费',
          amount: 200,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'customs_fee',
          description: '出口报关代理费',
          amount: 150,
          currency: 'CNY',
        },
      ],
    },
    {
      name: `${portName}海出整箱 20GP 本地港杂费`,
      remark: `${portName} FCL 出口 20GP 常用本地收费参考组合`,
      items: [
        {
          direction: 'receivable',
          category: 'local_charge',
          description: '码头操作费 THC (20GP)',
          amount: thc20,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'document_fee',
          description: '提单文件费 DOC',
          amount: docFee,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'port_fee',
          description: '港建/港杂/安保费',
          amount: 160,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'customs_fee',
          description: '出口报关代理费',
          amount: 150,
          currency: 'CNY',
        },
      ],
    },
    {
      name: `${portName}海进整箱换单清关本地费`,
      remark: `${portName} FCL 进口常用换单/清关/港杂参考组合`,
      items: [
        {
          direction: 'receivable',
          category: 'document_fee',
          description: `进口换单费 D/O (${prefix})`,
          amount: 450,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'customs_fee',
          description: '进口报关代理费',
          amount: 300,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'local_charge',
          description: '进口码头操作费 THC',
          amount: thc40,
          currency: 'CNY',
        },
        {
          direction: 'receivable',
          category: 'port_fee',
          description: '港杂/提还箱费（实报实销）',
          amount: 500,
          currency: 'CNY',
        },
      ],
    },
  ];
}

function buildFacility(
  code,
  name,
  shortName,
  facilityType,
  portCode,
  area,
  customsCode,
  sort,
  remark,
  platform = ''
) {
  return {
    code,
    name,
    shortName,
    facilityType,
    portCode,
    platform: platform || null,
    serviceScope:
      facilityType === 'terminal'
        ? 'FCL 集装箱装卸/进提箱'
        : facilityType === 'depot'
          ? '提空箱/还重箱/暂落箱'
          : '报关申报关区',
    carriers: null,
    area: area || null,
    address: null,
    customsCode: customsCode || null,
    contact: null,
    phone: null,
    enabled: true,
    sort,
    remark,
  };
}

function createRegionalPack({
  packCode,
  portCode,
  portName,
  region,
  description,
  terminals,
  depots,
  customsDistricts,
  thc40,
  thc20,
}) {
  return {
    meta: {
      packId: `${packCode}-port-master-pack`,
      packCode,
      version: '2026.1',
      portCode,
      portName,
      region,
      updatedAt: '2026-12-25',
      description,
      notes: [
        '港口清单与主力船公司（SCAC）全口岸共享，重复导入自动幂等跳过。',
        '各社会化堆场/场站未预置易变更的调度电话，作业前请以船司 EDO 及港口官方平台为准。',
      ],
    },
    ports: QINGDAO_PORTS,
    terminals,
    depots,
    customsDistricts,
    allFacilities: [...terminals, ...depots, ...customsDistricts],
    carriers: QINGDAO_CARRIERS,
    feeTemplates: makePortFeeTemplates(portName, portCode, thc40, thc20),
  };
}

const PORT_PACKS = {
  qingdao: {
    meta: { ...QINGDAO_PACK_META, packCode: 'qingdao', region: '环渤海 / 山东' },
    ports: QINGDAO_PORTS,
    terminals: QINGDAO_TERMINALS,
    depots: QINGDAO_DEPOTS,
    customsDistricts: QINGDAO_CUSTOMS_DISTRICTS,
    allFacilities: [...QINGDAO_TERMINALS, ...QINGDAO_DEPOTS, ...QINGDAO_CUSTOMS_DISTRICTS],
    carriers: QINGDAO_CARRIERS,
    feeTemplates: QINGDAO_FEE_TEMPLATES,
  },
  shanghai: createRegionalPack({
    packCode: 'shanghai',
    portCode: 'CNSHA',
    portName: '上海港',
    region: '长三角 / 华东',
    description:
      '面向上海口岸的开箱主数据包：涵盖外高桥一二四五期、洋山深水港一至四期码头、常用堆场、2248/2200/2225 关区与本地费模板。',
    terminals: [
      buildFacility(
        'SHA-YS12',
        '洋山盛东国际集装箱码头（一二期）',
        '洋山盛东',
        'terminal',
        'CNSHA',
        '洋山',
        '2248',
        10,
        '洋山深水港一期二期',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-YS3',
        '洋山冠东国际集装箱码头（三期）',
        '洋山冠东',
        'terminal',
        'CNSHA',
        '洋山',
        '2248',
        12,
        '洋山深水港三期',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-YS4',
        '洋山尚东自动化码头（四期）',
        '洋山尚东',
        'terminal',
        'CNSHA',
        '洋山',
        '2248',
        14,
        '洋山深水港自动化四期',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-WGQ1',
        '外高桥浦东集装箱码头（一期）',
        '外一',
        'terminal',
        'CNSHA',
        '浦东外高桥',
        '2225',
        20,
        '外高桥港区',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-WGQ2',
        '外高桥振东集装箱码头（二期）',
        '外二',
        'terminal',
        'CNSHA',
        '浦东外高桥',
        '2225',
        22,
        '外高桥港区',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-WGQ4',
        '外高桥沪东集装箱码头（四期）',
        '外四',
        'terminal',
        'CNSHA',
        '浦东外高桥',
        '2225',
        24,
        '外高桥港区',
        'EIR/上港'
      ),
      buildFacility(
        'SHA-WGQ5',
        '外高桥明东集装箱码头（五期）',
        '外五',
        'terminal',
        'CNSHA',
        '浦东外高桥',
        '2225',
        26,
        '外高桥港区',
        'EIR/上港'
      ),
    ],
    depots: [
      buildFacility(
        'SHA-DP-SHD',
        '上海上港物流外高桥堆场',
        '上港外高桥',
        'depot',
        'CNSHA',
        '浦东外高桥',
        '2225',
        10,
        '常用提还箱堆场'
      ),
      buildFacility(
        'SHA-DP-LGC',
        '上海临港芦潮港集装箱堆场',
        '芦潮港堆场',
        'depot',
        'CNSHA',
        '浦东临港',
        '2248',
        12,
        '洋山航线常用堆场'
      ),
      buildFacility(
        'SHA-DP-SINO',
        '中外运上海外高桥场站',
        '中外运外高桥',
        'depot',
        'CNSHA',
        '浦东外高桥',
        '2225',
        14,
        '拼箱与整箱场站'
      ),
      buildFacility(
        'SHA-DP-COSCO',
        '中远海运上海东海场站',
        '中远东海',
        'depot',
        'CNSHA',
        '浦东',
        '2225',
        16,
        '常用还箱与内装点'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'SHA-CD-2200',
        '上海海关',
        '2200 上海关区',
        'customs_district',
        'CNSHA',
        '上海',
        '2200',
        10,
        '上海直属关区'
      ),
      buildFacility(
        'SHA-CD-2225',
        '外高桥港区海关',
        '2225 外港',
        'customs_district',
        'CNSHA',
        '浦东外高桥',
        '2225',
        12,
        '外高桥出口/进口申报'
      ),
      buildFacility(
        'SHA-CD-2248',
        '洋山海关',
        '2248 洋山',
        'customs_district',
        'CNSHA',
        '洋山',
        '2248',
        14,
        '洋山深水港申报'
      ),
      buildFacility(
        'SHA-CD-2202',
        '吴淞海关',
        '2202 吴淞',
        'customs_district',
        'CNSHA',
        '宝山',
        '2202',
        16,
        '吴淞港区申报'
      ),
    ],
    thc40: 1200,
    thc20: 800,
  }),
  ningbo: createRegionalPack({
    packCode: 'ningbo',
    portCode: 'CNNGB',
    portName: '宁波舟山港',
    region: '长三角 / 华东',
    description:
      '面向宁波舟山港的开箱主数据包：涵盖北仑、梅山、穿山、大榭码头、常用堆场、3104/3115/3116 关区与本地费模板。',
    terminals: [
      buildFacility(
        'NGB-MS',
        '梅山港区集装箱码头（MSICT）',
        '梅山码头',
        'terminal',
        'CNNGB',
        '北仑梅山',
        '3115',
        10,
        '宁波梅山港区',
        '易港通'
      ),
      buildFacility(
        'NGB-BLCT2',
        '北仑第二集装箱码头（NBCT）',
        '北二/NBCT',
        'terminal',
        'CNNGB',
        '北仑',
        '3104',
        12,
        '北仑核心港区',
        '易港通'
      ),
      buildFacility(
        'NGB-BLCT3',
        '北仑第三集装箱码头（穿山/CMICT）',
        '北三/穿山',
        'terminal',
        'CNNGB',
        '北仑穿山',
        '3116',
        14,
        '穿山港区',
        '易港通'
      ),
      buildFacility(
        'NGB-DX',
        '大榭招商国际码头（DXCM）',
        '大榭码头',
        'terminal',
        'CNNGB',
        '北仑大榭',
        '3114',
        16,
        '大榭岛港区',
        '易港通'
      ),
      buildFacility(
        'NGB-YD',
        '远东码头（YZCT）',
        '远东码头',
        'terminal',
        'CNNGB',
        '北仑',
        '3104',
        18,
        '北仑港区',
        '易港通'
      ),
    ],
    depots: [
      buildFacility(
        'NGB-DP-HY',
        '宁波北仑宏远集装箱堆场',
        '宏远堆场',
        'depot',
        'CNNGB',
        '北仑',
        '3104',
        10,
        '常用提还箱堆场'
      ),
      buildFacility(
        'NGB-DP-NBG',
        '宁波港东南物流堆场',
        '港东南',
        'depot',
        'CNNGB',
        '北仑',
        '3104',
        12,
        '易港通联网堆场'
      ),
      buildFacility(
        'NGB-DP-YJT',
        '宁波梅山综合保税区场站',
        '梅山场站',
        'depot',
        'CNNGB',
        '梅山',
        '3115',
        14,
        '梅山航线常用堆场'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'NGB-CD-3104',
        '北仑海关',
        '3104 北仑',
        'customs_district',
        'CNNGB',
        '北仑',
        '3104',
        10,
        '北仑/穿山常用关区'
      ),
      buildFacility(
        'NGB-CD-3115',
        '梅山海关',
        '3115 梅山',
        'customs_district',
        'CNNGB',
        '梅山',
        '3115',
        12,
        '梅山港区申报'
      ),
      buildFacility(
        'NGB-CD-3114',
        '大榭海关',
        '3114 大榭',
        'customs_district',
        'CNNGB',
        '大榭',
        '3114',
        14,
        '大榭港区申报'
      ),
      buildFacility(
        'NGB-CD-3116',
        '穿山港区',
        '3116 穿山',
        'customs_district',
        'CNNGB',
        '穿山',
        '3116',
        16,
        '穿山港区申报'
      ),
    ],
    thc40: 1180,
    thc20: 780,
  }),
  shenzhen: createRegionalPack({
    packCode: 'shenzhen',
    portCode: 'CNSZX',
    portName: '深圳港',
    region: '粤港澳大湾区 / 华南',
    description:
      '面向深圳口岸的开箱主数据包：涵盖盐田 YICT、蛇口 SCT、赤湾 CCT、大铲湾 DCB 码头、常用堆场、5316/5304 关区与本地费模板。',
    terminals: [
      buildFacility(
        'SZX-YICT',
        '盐田国际集装箱码头（YICT）',
        '盐田 YICT',
        'terminal',
        'CNSZX',
        '盐田',
        '5316',
        10,
        '深圳东部欧美主干线',
        '易物流盐田'
      ),
      buildFacility(
        'SZX-SCT',
        '蛇口集装箱码头（SCT）',
        '蛇口 SCT',
        'terminal',
        'CNSZX',
        '南山蛇口',
        '5304',
        12,
        '深圳西部母港',
        'ePort'
      ),
      buildFacility(
        'SZX-CCT',
        '赤湾集装箱码头（CCT）',
        '赤湾 CCT',
        'terminal',
        'CNSZX',
        '南山赤湾',
        '5304',
        14,
        '深圳西部母港',
        'ePort'
      ),
      buildFacility(
        'SZX-DCB',
        '大铲湾码头（DCB）',
        '大铲湾 DCB',
        'terminal',
        'CNSZX',
        '宝安大铲湾',
        '5348',
        16,
        '深圳西部近洋/远洋',
        'DCB Online'
      ),
    ],
    depots: [
      buildFacility(
        'SZX-DP-YT1',
        '盐田港东港区外堆场',
        '盐田港外堆场',
        'depot',
        'CNSZX',
        '盐田',
        '5316',
        10,
        '盐田还重提空'
      ),
      buildFacility(
        'SZX-DP-SK1',
        '招商局蛇口前海堆场',
        '蛇口堆场',
        'depot',
        'CNSZX',
        '前海',
        '5304',
        12,
        '蛇口赤湾常用堆场'
      ),
      buildFacility(
        'SZX-DP-SINO',
        '中外运深圳盐田仓库场站',
        '中外运盐田',
        'depot',
        'CNSZX',
        '盐田',
        '5316',
        14,
        '内装/暂存场站'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'SZX-CD-5316',
        '大鹏海关（盐田）',
        '5316 盐田',
        'customs_district',
        'CNSZX',
        '盐田',
        '5316',
        10,
        '盐田港区申报'
      ),
      buildFacility(
        'SZX-CD-5304',
        '蛇口海关',
        '5304 蛇口',
        'customs_district',
        'CNSZX',
        '蛇口',
        '5304',
        12,
        '蛇口/赤湾申报'
      ),
      buildFacility(
        'SZX-CD-5348',
        '大铲湾海关',
        '5348 大铲湾',
        'customs_district',
        'CNSZX',
        '大铲湾',
        '5348',
        14,
        '大铲湾港区申报'
      ),
    ],
    thc40: 1350,
    thc20: 900,
  }),
  guangzhou: createRegionalPack({
    packCode: 'guangzhou',
    portCode: 'CNCAN',
    portName: '广州南沙港',
    region: '粤港澳大湾区 / 华南',
    description:
      '面向广州南沙/黄埔口岸的开箱主数据包：涵盖南沙一至四期、黄埔新港码头、常用堆场、5166/5201 关区与本地费模板。',
    terminals: [
      buildFacility(
        'CAN-NS12',
        '南沙一二期集装箱码头（GOCT）',
        '南沙一二期',
        'terminal',
        'CNCAN',
        '南沙',
        '5166',
        10,
        '南沙港区',
        '广港通'
      ),
      buildFacility(
        'CAN-NS3',
        '南沙三期集装箱码头（NICT）',
        '南沙三期',
        'terminal',
        'CNCAN',
        '南沙',
        '5166',
        12,
        '南沙港区',
        '广港通'
      ),
      buildFacility(
        'CAN-NS4',
        '南沙四期自动化码头',
        '南沙四期',
        'terminal',
        'CNCAN',
        '南沙',
        '5166',
        14,
        '南沙自动化港区',
        '广港通'
      ),
      buildFacility(
        'CAN-HP',
        '黄埔老港/新港集装箱码头',
        '黄埔新港',
        'terminal',
        'CNCAN',
        '黄埔',
        '5201',
        16,
        '珠江内河及支线',
        '广港通'
      ),
    ],
    depots: [
      buildFacility(
        'CAN-DP-NS1',
        '广州港南沙物流园堆场',
        '南沙物流园',
        'depot',
        'CNCAN',
        '南沙',
        '5166',
        10,
        '南沙常用提还箱'
      ),
      buildFacility(
        'CAN-DP-HP1',
        '黄埔乌冲口集装箱堆场',
        '乌冲口堆场',
        'depot',
        'CNCAN',
        '黄埔',
        '5201',
        12,
        '黄埔常用场站'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'CAN-CD-5166',
        '南沙海关',
        '5166 南沙',
        'customs_district',
        'CNCAN',
        '南沙',
        '5166',
        10,
        '南沙港区申报'
      ),
      buildFacility(
        'CAN-CD-5201',
        '黄埔老港海关',
        '5201 黄埔',
        'customs_district',
        'CNCAN',
        '黄埔',
        '5201',
        12,
        '黄埔港区申报'
      ),
    ],
    thc40: 1280,
    thc20: 850,
  }),
  tianjin: createRegionalPack({
    packCode: 'tianjin',
    portCode: 'CNTSN',
    portName: '天津港',
    region: '环渤海 / 华北',
    description:
      '面向天津新港口岸的开箱主数据包：涵盖太平洋、联盟、欧亚、五洲国际码头、常用堆场、0202/0201 关区与本地费模板。',
    terminals: [
      buildFacility(
        'TSN-TPCT',
        '天津港太平洋国际集装箱码头',
        '太平洋码头',
        'terminal',
        'CNTSN',
        '东疆',
        '0202',
        10,
        '天津东疆核心码头',
        '津港通'
      ),
      buildFacility(
        'TSN-TACT',
        '天津港联盟国际集装箱码头',
        '联盟码头',
        'terminal',
        'CNTSN',
        '北疆',
        '0202',
        12,
        '天津北疆核心码头',
        '津港通'
      ),
      buildFacility(
        'TSN-TECT',
        '天津港欧亚国际集装箱码头',
        '欧亚码头',
        'terminal',
        'CNTSN',
        '北疆',
        '0202',
        14,
        '天津北疆码头',
        '津港通'
      ),
      buildFacility(
        'TSN-TFCT',
        '天津港五洲国际集装箱码头',
        '五洲码头',
        'terminal',
        'CNTSN',
        '北疆',
        '0202',
        16,
        '天津北疆码头',
        '津港通'
      ),
    ],
    depots: [
      buildFacility(
        'TSN-DP-DJ',
        '天津东疆保税港区堆场',
        '东疆堆场',
        'depot',
        'CNTSN',
        '东疆',
        '0202',
        10,
        '东疆常用堆场'
      ),
      buildFacility(
        'TSN-DP-BJ',
        '天津新港中远物流场站',
        '新港中远',
        'depot',
        'CNTSN',
        '塘沽',
        '0202',
        12,
        '北疆常用场站'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'TSN-CD-0202',
        '新港海关',
        '0202 新港',
        'customs_district',
        'CNTSN',
        '滨海新区',
        '0202',
        10,
        '天津新港主要关区'
      ),
      buildFacility(
        'TSN-CD-0201',
        '天津东疆海关',
        '0201 东疆',
        'customs_district',
        'CNTSN',
        '东疆',
        '0201',
        12,
        '东疆保税港区申报'
      ),
    ],
    thc40: 1100,
    thc20: 750,
  }),
  xiamen: createRegionalPack({
    packCode: 'xiamen',
    portCode: 'CNXMN',
    portName: '厦门港',
    region: '东南沿海 / 福建',
    description:
      '面向厦门港的开箱主数据包：涵盖海天、嵩屿、远海自动化码头、常用堆场、3708/3711 关区与本地费模板。',
    terminals: [
      buildFacility(
        'XMN-HT',
        '厦门海天集装箱码头（XMCT）',
        '海天码头',
        'terminal',
        'CNXMN',
        '湖里东渡',
        '3708',
        10,
        '厦门岛内主码头',
        '海润通'
      ),
      buildFacility(
        'XMN-SY',
        '厦门嵩屿集装箱码头（XCT）',
        '嵩屿码头',
        'terminal',
        'CNXMN',
        '海沧',
        '3711',
        12,
        '海沧港区深水码头',
        '海润通'
      ),
      buildFacility(
        'XMN-YH',
        '厦门远海集装箱自动化码头',
        '远海码头',
        'terminal',
        'CNXMN',
        '海沧',
        '3711',
        14,
        '海沧自动化码头',
        '海润通'
      ),
    ],
    depots: [
      buildFacility(
        'XMN-DP-HC',
        '厦门海沧港务物流堆场',
        '海沧堆场',
        'depot',
        'CNXMN',
        '海沧',
        '3711',
        10,
        '海沧航线常用堆场'
      ),
      buildFacility(
        'XMN-DP-DD',
        '厦门象屿保税区场站',
        '象屿场站',
        'depot',
        'CNXMN',
        '东渡',
        '3708',
        12,
        '东渡常用场站'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'XMN-CD-3708',
        '东渡海关',
        '3708 东渡',
        'customs_district',
        'CNXMN',
        '东渡',
        '3708',
        10,
        '海天港区常用关区'
      ),
      buildFacility(
        'XMN-CD-3711',
        '海沧海关',
        '3711 海沧',
        'customs_district',
        'CNXMN',
        '海沧',
        '3711',
        12,
        '嵩屿/远海港区申报'
      ),
    ],
    thc40: 1180,
    thc20: 780,
  }),
  dalian: createRegionalPack({
    packCode: 'dalian',
    portCode: 'CNDLC',
    portName: '大连港',
    region: '环渤海 / 东北',
    description:
      '面向大连港的开箱主数据包：涵盖大窑湾 DCT/DPCM 集装箱码头、常用堆场、0908/0906 关区与本地费模板。',
    terminals: [
      buildFacility(
        'DLC-DCT',
        '大连集装箱码头（DCT）',
        '大窑湾 DCT',
        'terminal',
        'CNDLC',
        '大窑湾',
        '0908',
        10,
        '大窑湾核心港区',
        '辽港e站'
      ),
      buildFacility(
        'DLC-DPCM',
        '大连港湾集装箱码头（DPCM）',
        '大窑湾 DPCM',
        'terminal',
        'CNDLC',
        '大窑湾',
        '0908',
        12,
        '大窑湾深水码头',
        '辽港e站'
      ),
    ],
    depots: [
      buildFacility(
        'DLC-DP-DYW',
        '大连大窑湾中远海运堆场',
        '大窑湾中远',
        'depot',
        'CNDLC',
        '大窑湾',
        '0908',
        10,
        '常用提还箱堆场'
      ),
      buildFacility(
        'DLC-DP-SINO',
        '中外运大连保税区场站',
        '中外运大连',
        'depot',
        'CNDLC',
        '保税区',
        '0906',
        12,
        '内装/暂落场站'
      ),
    ],
    customsDistricts: [
      buildFacility(
        'DLC-CD-0908',
        '大窑湾海关',
        '0908 大窑湾',
        'customs_district',
        'CNDLC',
        '大窑湾',
        '0908',
        10,
        '大窑湾港区申报'
      ),
      buildFacility(
        'DLC-CD-0906',
        '大连保税区海关',
        '0906 保税区',
        'customs_district',
        'CNDLC',
        '保税区',
        '0906',
        12,
        '保税港区申报'
      ),
    ],
    thc40: 1080,
    thc20: 740,
  }),
};

const PORT_CODE_ALIASES = {
  cntao: 'qingdao',
  cnsha: 'shanghai',
  cnngb: 'ningbo',
  cnszx: 'shenzhen',
  cncan: 'guangzhou',
  cnnsa: 'guangzhou',
  cntsn: 'tianjin',
  cntxg: 'tianjin',
  cnxmn: 'xiamen',
  cndlc: 'dalian',
};

function resolvePackCode(input) {
  const key = String(input || 'qingdao')
    .trim()
    .toLowerCase();
  if (PORT_PACKS[key]) return key;
  if (PORT_CODE_ALIASES[key]) return PORT_CODE_ALIASES[key];
  return null;
}

function getPortPack(packCode = 'qingdao') {
  const key = resolvePackCode(packCode);
  if (!key) {
    const err = new Error(`不支持的口岸数据包编码：${packCode}`);
    err.status = 404;
    err.code = 'PORT_PACK_NOT_FOUND';
    throw err;
  }
  return PORT_PACKS[key];
}

function listPortPacks() {
  return Object.values(PORT_PACKS).map((pack) => ({
    ...pack.meta,
    counts: {
      ports: pack.ports.length,
      terminals: pack.terminals.length,
      depots: pack.depots.length,
      customsDistricts: pack.customsDistricts.length,
      carriers: pack.carriers.length,
      feeTemplates: pack.feeTemplates.length,
    },
  }));
}

module.exports = {
  PORT_PACKS,
  resolvePackCode,
  getPortPack,
  listPortPacks,
};
