#!/usr/bin/env node
// 抓县级（区/县/县级市）边界，按省切成小册子写进 js/county/。
// 一次下载一个市：363 个市 + 4 直辖市 + 港澳。原始响应缓存在 .cache/county，重跑只补不重下。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache', 'county');
const OUT = path.join(ROOT, 'js', 'county');
const SRC = 'https://geo.datav.aliyun.com/areas_v3/bound/';
const PRECISION = 4;

// 先读已建成的地级产物，拿到省/市代码表；县级代码表必须跟它对同一套省
const dataSrc = fs.readFileSync(path.join(ROOT, 'js', 'data.js'), 'utf8');
global.window = {};
new Function(dataSrc.replace('window.CN_DATA', 'globalThis.__CN_DATA'))();
const DATA = globalThis.__CN_DATA;

// 55 个民族名，和 build-data.mjs 保持同一份；县名里的民族组合比地级复杂得多
const ETHNIC = [
  '蒙古族', '回族', '藏族', '维吾尔族', '苗族', '彝族', '壮族', '布依族', '朝鲜族', '满族',
  '侗族', '瑶族', '白族', '土家族', '哈尼族', '哈萨克族', '傣族', '黎族', '傈僳族', '佤族',
  '畲族', '高山族', '拉祜族', '水族', '东乡族', '纳西族', '景颇族', '柯尔克孜族', '土族',
  '达斡尔族', '仫佬族', '羌族', '布朗族', '撒拉族', '毛南族', '仡佬族', '锡伯族', '阿昌族',
  '普米族', '塔吉克族', '怒族', '乌孜别克族', '俄罗斯族', '鄂温克族', '德昂族', '保安族',
  '裕固族', '京族', '塔塔尔族', '独龙族', '鄂伦春族', '赫哲族', '门巴族', '珞巴族', '基诺族',
];

// 从已建好的地级产物里取「省 -> 该市代码列表」，避免两份代码表打架
const provCities = new Map();
const zxs = [];
for (const u of DATA.units) {
  if (u.provName === '直辖市') zxs.push(u.adcode);
  else if (!provCities.has(u.prov)) provCities.set(u.prov, []);
  // 只收省下面的市州盟地区；省直辖县单独在市级文件里已经出现
  if (u.provName !== '直辖市' && u.provName !== '香港特别行政区' && u.provName !== '澳门特别行政区') {
    provCities.get(u.prov).push(u.adcode);
  }
}

// 直辖市和港澳没有「地级」这一层，直接下自己就能拿到区县
const DIRECT = zxs.concat([810000, 820000]);

async function get(code) {
  const file = path.join(CACHE, code + '_full.json');
  if (fs.existsSync(file)) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 缓存坏了重下 */ }
  }
  const url = SRC + code + '_full.json';
  const res = await fetch(url);
  if (!res.status === 200) throw new Error(url + ' HTTP ' + res.status);
  const text = await res.text();
  if (!text.startsWith('{')) throw new Error(url + ' 返回的不是 JSON');
  fs.writeFileSync(file, text);
  return JSON.parse(text);
}

function roundCoords(ring) {
  return ring.map(pt => [Number(pt[0].toFixed(PRECISION)), Number(pt[1].toFixed(PRECISION))]);
}
function toMultiPolygon(geometry) {
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map(p => p.map(roundCoords));
  if (geometry.type === 'Polygon') return [geometry.coordinates.map(roundCoords)];
  throw new Error('未知几何类型 ' + geometry.type);
}


// 县名里带民族名的情况比地级多得多（如「积石山保安族东乡族撒拉族自治县」），
// 直接按 ETHNIC 表逐个试截，取最早出现的那个
function baseName(name) {
  const m = name.match(/^(.+?)(自治县|自治旗|特区|林区|堂区|县|市|区|旗|地区|盟)$/);
  if (!m) return null;
  let body = m[1];
  if (m[2] === '自治县' || m[2] === '自治旗') {
    let cut = -1;
    for (const e of ETHNIC) {
      const stem = e.replace(/族$/, '');
      const idx = body.indexOf(stem.length >= 2 ? stem : e);
      if (idx > 0 && (cut < 0 || idx < cut)) cut = idx;
    }
    if (cut > 0) body = body.slice(0, cut);
  }
  return body;
}

function aliasesOf(name) {
  const out = new Set();
  const b = baseName(name);
  if (b && b !== name) {
    out.add(b);
    if (name.endsWith('市')) out.add(b + '市');
    if (name.endsWith('县')) out.add(b + '县');
    if (name.endsWith('自治县')) out.add(b + '县');
    if (name.endsWith('自治旗')) out.add(b + '旗');
  }
  return [...out].filter(a => a && a !== name);
}

const PROV_NAMES = new Map();
for (const s of DATA.stages) PROV_NAMES.set(s.adcode, s.short);
// 直辖市和港澳不立关，DATA.stages 里查不到；不补这张表的话分片名会退化成「110000」这种代码
const EXTRA_SHORT = { 110000: '北京', 120000: '天津', 310000: '上海', 500000: '重庆', 810000: '香港', 820000: '澳门' };
for (const k of Object.keys(EXTRA_SHORT)) PROV_NAMES.set(Number(k), EXTRA_SHORT[k]);

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });

  const byProv = new Map();   // provCode -> units[]
  const seen = new Set();
  const problems = [];

  // 省直辖县级单位 + 直筒子市（东莞/中山/嘉峪关/儋州）下面不设县，
  // 抓不到下级是正常的：这种情况把单位自己当成县级单位，而不是当失败。
  const SELF_COUNTY = new Map();
  for (const u of DATA.units) SELF_COUNTY.set(u.adcode, u);

  async function harvest(parentCode, provCode, provShort) {
    let fc = null;
    try { fc = await get(parentCode); } catch (e) { fc = null; }
    const kids = fc && fc.features ? fc.features.filter(f => f.properties && f.properties.adcode) : [];
    if (!kids.length) {
      const self = SELF_COUNTY.get(parentCode);
      if (!self) { problems.push(parentCode + ' 无下级且不在地级层，无法自成县级单位'); return; }
      if (seen.has(self.adcode)) return;
      seen.add(self.adcode);
      if (!byProv.has(provCode)) byProv.set(provCode, []);
      byProv.get(provCode).push({
        adcode: self.adcode, name: self.name, prov: provCode, provName: provShort,
        parent: parentCode, level: 'self', aliases: self.aliases.slice(), geom: self.geom,
      });
      return;
    }
    for (const f of kids) {
      const p = f.properties;
      if (seen.has(p.adcode)) continue;
      if (!f.geometry || !f.geometry.coordinates) { problems.push(p.adcode + ' ' + p.name + ' 缺几何'); continue; }
      seen.add(p.adcode);
      if (!byProv.has(provCode)) byProv.set(provCode, []);
      byProv.get(provCode).push({
        adcode: p.adcode,
        name: p.name,
        prov: provCode,
        provName: provShort,
        parent: parentCode,
        level: p.level || 'district',
        aliases: aliasesOf(p.name),
        geom: toMultiPolygon(f.geometry),
      });
    }
  }

  // 台湾没有公开的乡镇级边界源（twgeojson 那 22 个县市本身就是县级），
  // 所以县级层不含台湾；地级层的 22 县市照常完整。这里显式登记豁免，不让闸门静默放过。
  const NO_COUNTY = { 710000: '台湾省无公开乡镇级边界源，县级层不纳入' };
  const provList = [...provCities.keys()].filter(c => !NO_COUNTY[c]);
  for (const provCode of provList) {
    const short = PROV_NAMES.get(provCode) || String(provCode);
    for (const city of provCities.get(provCode)) {
      await harvest(city, provCode, short);
      process.stdout.write('.');
    }
    process.stdout.write(' ' + short + '\n');
  }
  for (const code of DIRECT) {
    const name = code === 810000 ? '香港' : code === 820000 ? '澳门' : PROV_NAMES.get(code) || String(code);
    await harvest(code, code, name);
    process.stdout.write(' ' + name + '\n');
  }

  // 完整性闸门：写文件之前。宁可什么都不产出，也不要产出一套缺县的地图。
  const total = [...byProv.values()].reduce((s, a) => s + a.length, 0);
  // 真正的覆盖性检查：每个地级单位都必须至少落到一个县级单位上（自己也算），
  // 比「猜一个总数下限」强得多——任何一个市悄悄丢了县都会被抓出来。
  const covered = new Set();
  for (const list of byProv.values()) for (const u of list) covered.add(u.parent);
  const needCover = new Set();
  for (const c of provList) for (const city of provCities.get(c)) needCover.add(city);
  for (const c of DIRECT) needCover.add(c);
  const uncovered = [...needCover].filter(c => !covered.has(c));
  if (uncovered.length) {
    throw new Error('有 ' + uncovered.length + ' 个地级单位没有对应县级数据：' +
      uncovered.slice(0, 12).join(',') + (uncovered.length > 12 ? '…' : '') + '，不写产物');
  }
  if (total < 2600) throw new Error('县级单位总数 ' + total + ' 明显偏低（预期 2600+），不写产物');
  for (const provCode of provList) {
    const n = (byProv.get(provCode) || []).length;
    if (n === 0) throw new Error('省 ' + provCode + ' 一个县都没有，产物不完整');
  }
  // 豁免表必须与实际数据一致：万一以后真找到了台湾乡镇源，这条会逼着人来改豁免表而不是默默多出一批野数据
  for (const code of Object.keys(NO_COUNTY)) {
    if ((byProv.get(Number(code)) || []).length) {
      throw new Error('豁免表与实际数据矛盾：' + code + ' 已有县级数据却仍被豁免，请移除豁免');
    }
  }

  const index = [];
  for (const [provCode, units] of byProv) {
    units.sort((a, b) => a.adcode - b.adcode);
    const shard = { adcode: provCode, name: PROV_NAMES.get(provCode) || String(provCode), units };
    const file = path.join(OUT, provCode + '.js');
    fs.writeFileSync(file,
      '/* 由 tools/build-county-data.mjs 生成，勿手改 */\n' +
      'window.CN_COUNTY[' + provCode + '] = ' + JSON.stringify({ name: shard.name, units: units }) + ';\n');
    index.push({ adcode: provCode, name: shard.name, count: units.length, bytes: fs.statSync(file).size });
  }
  index.sort((a, b) => a.adcode - b.adcode);

  const boot = '/* 由 tools/build-county-data.mjs 生成，勿手改 */\n' +
    'window.CN_COUNTY = window.CN_COUNTY || {};\n' +
    'window.CN_COUNTY_INDEX = ' + JSON.stringify({
      generatedAt: new Date().toISOString().slice(0, 10),
      precision: PRECISION,
      total: total,
      provinces: index,
    }) + ';\n';
  fs.writeFileSync(path.join(OUT, 'index.js'), boot);

  console.log('\n县级单位总数：', total);
  console.log('县级层豁免：', Object.keys(NO_COUNTY).map(k => NO_COUNTY[k]).join('；'));
  console.log('分片数：', index.length);
  console.log('分片总体积：', (index.reduce((s, i) => s + i.bytes, 0) / 1048576).toFixed(2), 'MB');
  console.log('最大单片：', index.reduce((m, i) => i.bytes > m.bytes ? i : m, index[0]).name,
    (Math.max(...index.map(i => i.bytes)) / 1048576).toFixed(2), 'MB');
  if (problems.length) console.log('异常：\n  ' + problems.join('\n  '));
}


main().catch(e => { console.error('\n构建失败：', e.message); process.exit(1); });
