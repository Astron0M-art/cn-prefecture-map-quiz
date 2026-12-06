#!/usr/bin/env node
// 从阿里云 DataV.GeoAtlas 拉取省级边界，合并成全国地级行政区图层，生成 js/data.js。
// 原始下载缓存在 .cache/prov，重复执行只补不重下。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache', 'prov');
const SRC = 'https://geo.datav.aliyun.com/areas_v3/bound/';

// 27 个有地级下钻的省区
const PROVINCES = [
  '130000', '140000', '150000', '210000', '220000', '230000',
  '320000', '330000', '340000', '350000', '360000', '370000',
  '410000', '420000', '430000', '440000', '450000', '460000',
  '510000', '520000', '530000', '540000',
  '610000', '620000', '630000', '640000', '650000',
];

// 4 个直辖市，整体各算一个地级单位
const ZXS = ['110000', '120000', '310000', '500000'];

// 台湾省与两个特别行政区。中国地图必须完整画出，缺任一处都算错误产物。
// DataV 两代接口都没有台湾子级，县市界改用 ronnywang/twgeojson（内政部县市界，2010 版）
const TGB = ['810000', '820000'];
const TW_FILE = 'twcounty2010.3.json';
const TW_URL = 'https://raw.githubusercontent.com/ronnywang/twgeojson/master/twcounty2010.3.json';

// 该源为繁体；桃园 2010 年尚为县，2014 升格直辖市，此处归一
const TW_NAME = {
  臺北市: '台北市', 新北市: '新北市', 桃園縣: '桃园市', 臺中市: '台中市',
  臺南市: '台南市', 高雄市: '高雄市', 基隆市: '基隆市', 新竹市: '新竹市',
  嘉義市: '嘉义市', 新竹縣: '新竹县', 苗栗縣: '苗栗县', 彰化縣: '彰化县',
  南投縣: '南投县', 雲林縣: '云林县', 嘉義縣: '嘉义县', 屏東縣: '屏东县',
  宜蘭縣: '宜兰县', 臺東縣: '台东县', 花蓮縣: '花莲县', 澎湖縣: '澎湖县',
  金門縣: '金门县', 連江縣: '连江县',
};

// 南海九段线，藏在 100000_full.json 里，adcode 为 100000_JD
const NINE_DASH = '100000_JD';

const PRECISION = 4;

const ETHNIC = [
  '蒙古族', '回族', '藏族', '维吾尔族', '苗族', '彝族', '壮族', '布依族', '朝鲜族', '满族',
  '侗族', '瑶族', '白族', '土家族', '哈尼族', '哈萨克族', '傣族', '黎族', '傈僳族', '佤族',
  '畲族', '高山族', '拉祜族', '水族', '东乡族', '纳西族', '景颇族', '柯尔克孜族', '土族',
  '达斡尔族', '仫佬族', '羌族', '布朗族', '撒拉族', '毛南族', '仡佬族', '锡伯族', '阿昌族',
  '普米族', '塔吉克族', '怒族', '乌孜别克族', '俄罗斯族', '鄂温克族', '德昂族', '保安族',
  '裕固族', '京族', '塔塔尔族', '独龙族', '鄂伦春族', '赫哲族', '门巴族', '珞巴族', '基诺族',
];

async function load(code, full) {
  const remote = full ? code + '_full' : code;
  const file = path.join(CACHE, remote + '.json');
  if (fs.existsSync(file)) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 缓存损坏则重下 */ }
  }
  const url = SRC + remote + '.json';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`拉取失败 ${url} HTTP ${res.status}`);
  const text = await res.text();
  if (!text.startsWith('{')) throw new Error(`${url} 返回的不是 JSON`);
  fs.writeFileSync(file, text);
  return JSON.parse(text);
}

function roundCoords(ring) {
  return ring.map(pt => [
    Number(pt[0].toFixed(PRECISION)),
    Number(pt[1].toFixed(PRECISION)),
  ]);
}

// 统一成 MultiPolygon 坐标结构：[多边形[环[点[x,y]]]]
function toMultiPolygon(geometry) {
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.map(poly => poly.map(roundCoords));
  }
  if (geometry.type === 'Polygon') {
    return [geometry.coordinates.map(roundCoords)];
  }
  throw new Error('未知几何类型 ' + geometry.type);
}

function provinceShort(name) {
  if (PROV_SHORT[name]) return PROV_SHORT[name];
  if (name.endsWith('省')) return name.slice(0, -1);
  if (name.includes('特别行政区')) return name.slice(0, name.indexOf('特别行政区'));
  return name;
}

// 自治区按习惯简称截，不能只截到「自治区」前面（会剩成「宁夏回族」）
const PROV_SHORT = {
  内蒙古自治区: '内蒙古',
  广西壮族自治区: '广西',
  西藏自治区: '西藏',
  宁夏回族自治区: '宁夏',
  新疆维吾尔自治区: '新疆',
  北京市: '北京',
  天津市: '天津',
  上海市: '上海',
  重庆市: '重庆',
};

// 去掉民族名，取出地名本体：恩施土家族苗族自治州 -> 恩施
function stripEthnic(body) {
  let best = null;
  for (const e of ETHNIC) {
    const variants = [e];
    const stem = e.replace(/族$/, '');
    if (stem.length >= 2) variants.push(stem);
    for (const v of variants) {
      const idx = body.indexOf(v);
      if (idx <= 0) continue;
      if (!best || idx < best.idx || (idx === best.idx && v.length > best.len)) {
        best = { idx, len: v.length };
      }
    }
  }
  return best ? body.slice(0, best.idx) : null;
}

function buildAliases(name) {
  const out = new Set();
  if (name.endsWith('自治州') || name.endsWith('自治县')) {
    const tail = name.endsWith('自治州') ? '自治州' : '自治县';
    const body = name.slice(0, -tail.length);
    const base = stripEthnic(body);
    if (base) {
      out.add(base);
      if (tail === '自治州') out.add(base + '州');
    }
  } else if (name.endsWith('地区')) {
    out.add(name.slice(0, -2));
  } else if (name.endsWith('林区')) {
    out.add(name.slice(0, -2));
  } else if (name.endsWith('特别行政区')) {
    out.add(name.slice(0, -5));
  } else if (name.endsWith('省')) {
    out.add(name.slice(0, -1));
  } else if (name.endsWith('盟') || name.endsWith('市') || name.endsWith('县')) {
    out.add(name.slice(0, -1));
  }
  return [...out].filter(a => a && a !== name);
}

async function loadFile(name, url) {
  const file = path.join(ROOT, '.cache', name);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const res = await fetch(url);
  if (!res.ok) throw new Error('拉取失败 ' + url + ' HTTP ' + res.status);
  const text = await res.text();
  if (!text.startsWith('{')) throw new Error(url + ' 返回的不是 JSON');
  fs.writeFileSync(file, text);
  return text;
}

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  const units = [];
  const stages = [];

  for (const code of PROVINCES) {
    const fc = await load(code, true);
    const pname = await provinceName(code);
    const adcodes = [];
    for (const f of fc.features) {
      const p = f.properties;
      if (p.level !== 'city') continue;
      adcodes.push(p.adcode);
      units.push({
        adcode: p.adcode,
        name: p.name,
        prov: Number(code),
        provName: pname.short,
        aliases: buildAliases(p.name),
        geom: toMultiPolygon(f.geometry),
      });
    }
    stages.push({
      adcode: Number(code),
      name: pname.full,
      short: pname.short,
      units: adcodes,
    });
  }

  const zxCodes = [];
  for (const code of ZXS) {
    const fc = await load(code, false);
    const f = fc.features[0];
    zxCodes.push(Number(code));
    units.push({
      adcode: Number(code),
      name: f.properties.name,
      prov: Number(code),
      provName: '直辖市',
      aliases: buildAliases(f.properties.name),
      geom: toMultiPolygon(f.geometry),
    });
  }
  // 直辖市不单独立关（不像广东、广西那样占一个选项），但全国关卡里照常可答

  for (const code of TGB) {
    const fc = await load(code, false);
    const f = fc.features[0];
    const pname = await provinceName(code);
    units.push({
      adcode: Number(code),
      name: f.properties.name,
      prov: Number(code),
      provName: pname.short,
      aliases: buildAliases(f.properties.name),
      geom: toMultiPolygon(f.geometry),
    });
  }

  // 台湾省 22 个县市，作为独立关卡与广东广西并列
  const twRaw = await loadFile(TW_FILE, TW_URL);
  const twfc = JSON.parse(twRaw);
  if (twfc.features.length !== 22) throw new Error('台湾县市数量异常：' + twfc.features.length + '，应为 22');
  const twCodes = [];
  twfc.features.forEach(function (f, i) {
    const trad = f.properties.county;
    const name = TW_NAME[trad];
    if (!name) throw new Error('未登记的台湾县市名：' + trad);
    const code = 710001 + i;   // 本项目内部编号，非国标 adcode
    twCodes.push(code);
    units.push({
      adcode: code,
      name: name,
      prov: 710000,
      provName: '台湾省',
      aliases: buildAliases(name),
      geom: toMultiPolygon(f.geometry),
    });
  });
  stages.push({ adcode: 710000, name: '台湾省', short: '台湾', units: twCodes });

  // 九段线：不是行政区，单独存一份几何，渲染时永远画在南海，不参与答题也不参与视野裁剪
  const nat = await load('100000', true);
  const jd = nat.features.find(x => String(x.properties.adcode) === NINE_DASH);
  if (!jd) throw new Error('九段线要素缺失，产物不完整，拒绝生成');
  const nineDash = toMultiPolygon(jd.geometry);

  // 别名冲突体检：只在可答题的单位之间比，抢答案才会出问题
  const byAlias = new Map();
  for (const u of units) {
    for (const a of [...u.aliases, u.name]) {
      if (!byAlias.has(a)) byAlias.set(a, []);
      byAlias.get(a).push(u.name);
    }
  }
  const clashes = [...byAlias.entries()].filter(([, v]) => v.length > 1);

  stages.sort((a, b) => a.units.length - b.units.length || a.adcode - b.adcode);

  const data = {
    meta: {
      generatedAt: new Date().toISOString().slice(0, 10),
      source: '阿里云 DataV.GeoAtlas areas_v3/bound',
      precision: PRECISION,
      unitCount: units.length,
      scope: '全国 34 个省级单位完整覆盖，台湾省下辖 22 个县市，含港澳与南海九段线',
    },
    stages: stages.map(s => ({
      adcode: s.adcode, name: s.name, short: s.short,
      count: s.units.length, units: s.units,
    })),
    units,
    nineDash,
  };

  // 完整性闸门：必须在落盘之前，否则等于先写出一张缺角的地图再报错
  const must = [
    ['香港特别行政区', u => u.adcode === 810000],
    ['澳门特别行政区', u => u.adcode === 820000],
  ];
  const missing = must.filter(([n, test]) => !units.some(test));
  const twCount = units.filter(u => u.prov === 710000).length;
  if (twCount !== 22) missing.push(['台湾省县市（现有 ' + twCount + '/22）', 1]);
  if (missing.length) throw new Error('领土要素缺失：' + missing.map(m => m[0]).join('、') + '，不生成产物');
  if (!data.nineDash || !data.nineDash.length) throw new Error('九段线缺失，不生成产物');

  const banner = '/* 由 tools/build-data.mjs 自动生成，勿手改。数据源：阿里云 DataV.GeoAtlas */\n';
  const js = banner + 'window.CN_DATA = ' + JSON.stringify(data) + ';\n';
  fs.writeFileSync(path.join(ROOT, 'js', 'data.js'), js);

  console.log('省级关卡数：', stages.length);
  console.log('可答题单位：', data.meta.unitCount);
  console.log('其中直辖市：', units.filter(u => u.provName === '直辖市').length);
  console.log('领土完整性：台湾省 ' + units.filter(u => u.prov === 710000).length + ' 县市' +
    ' / 香港 ' + units.filter(u => u.adcode === 810000).length +
    ' / 澳门 ' + units.filter(u => u.adcode === 820000).length +
    ' / 九段线 ' + data.nineDash.length + ' 段');
  console.log('其中「市」：', units.filter(u => u.name.endsWith('市')).length);
  console.log('自治州/盟/地区/林区/县：', units.filter(u => !u.name.endsWith('市')).length);
  console.log('产物体积：', (fs.statSync(path.join(ROOT, 'js', 'data.js')).size / 1048576).toFixed(2), 'MB');
  console.log('全局别名冲突：', clashes.length ? clashes.map(([a, v]) => `${a}->${v.join('/')}`).join('; ') : '无');
  const noAlias = units.filter(u => !u.aliases.length);
  console.log('无简称可用：', noAlias.length ? noAlias.map(u => u.name).join(', ') : '无');
}

const PROV_NAMES = {
  '130000': '河北省', '140000': '山西省', '150000': '内蒙古自治区', '210000': '辽宁省',
  '220000': '吉林省', '230000': '黑龙江省', '320000': '江苏省', '330000': '浙江省',
  '340000': '安徽省', '350000': '福建省', '360000': '江西省', '370000': '山东省',
  '410000': '河南省', '420000': '湖北省', '430000': '湖南省', '440000': '广东省',
  '450000': '广西壮族自治区', '460000': '海南省', '510000': '四川省', '520000': '贵州省',
  '530000': '云南省', '540000': '西藏自治区', '610000': '陕西省', '620000': '甘肃省',
  '630000': '青海省', '640000': '宁夏回族自治区', '650000': '新疆维吾尔自治区',
  '110000': '北京市', '120000': '天津市', '310000': '上海市', '500000': '重庆市',
  '710000': '台湾省', '810000': '香港特别行政区', '820000': '澳门特别行政区',
};
async function provinceName(code) {
  const full = PROV_NAMES[code];
  if (!full) throw new Error('未知省级代码 ' + code);
  return { full, short: provinceShort(full) };
}

main().catch(e => { console.error('构建失败：', e.message); process.exit(1); });
