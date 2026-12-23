/* 全国精选 + 全量名片构建。
   运行：node tools/build-famous.mjs
   文案源：tools/intro-list.mjs（唯一改文案的地方）
   产物：js/county-intro.js（名字→介绍，常驻）
         js/county-famous.js（精选 120 个单位边界预提取，点「全国精选」才加载）
   闸门：覆盖集 = 县级市/县/旗/特区/省直辖县级单位（不含市辖区、不含地级同地单位），
         每个必须恰好一条介绍；介绍 1~50 字；名字必须在分片里。任一不满足报错退出、不写产物。 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ENTRIES } from './intro-list.mjs';
import { CITY_ENTRIES } from './intro-city-list.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 地级同地单位与林区不算县级市/县，不给名片
const EXCLUDE_SELF = new Set(['神农架林区', '东莞市', '中山市', '儋州市', '嘉峪关市']);

globalThis.window = { CN_COUNTY: {} };
for (const f of fs.readdirSync(path.join(ROOT, 'js/county')).filter((f) => /^\d+\.js$/.test(f))) {
  new Function('window', fs.readFileSync(path.join(ROOT, 'js/county', f), 'utf8'))(globalThis.window);
}

const isDistrict = (n) => /区$/.test(n) && !/特区$/.test(n) && n !== '神农架林区';
const coverage = {};
for (const prov of Object.keys(globalThis.window.CN_COUNTY)) {
  for (const u of globalThis.window.CN_COUNTY[prov].units) {
    if (u.level === 'self') { if (EXCLUDE_SELF.has(u.name)) continue; }
    else if (isDistrict(u.name)) continue;
    if (coverage[u.name]) { console.error('构建失败：覆盖集名字重复 ' + u.name); process.exit(1); }
    coverage[u.name] = u;
  }
}

const problems = [];
const seen = {};
const units = [];
const introMap = {};
const codes = { cities: [], counties: [] };
for (const [name, intro, famous] of ENTRIES) {
  const u = coverage[name];
  if (!u) { problems.push('不在覆盖集（名字错或属市辖区/地级）：' + name); continue; }
  if (seen[name]) problems.push('清单重复：' + name);
  seen[name] = 1;
  const n = [...intro].length;
  if (!n || n > 50) problems.push('介绍字数 ' + n + ' 不在 1~50：' + name);
  introMap[name] = intro;
  const kind = /市$/.test(name) ? 'cities' : 'counties';
  if (famous) {
    codes[kind].push(u.adcode);
    units.push({
      adcode: u.adcode, name: u.name, prov: u.prov, provName: u.provName,
      parent: u.parent, level: u.level, aliases: u.aliases || [], geom: u.geom,
    });
  }
}
const missing = Object.keys(coverage).filter((n) => !seen[n]);
if (missing.length) problems.push('缺介绍 ' + missing.length + ' 个：' + missing.join('、'));

// 地级 391 个单位名片：data.js 全量覆盖
globalThis.window.CN_DATA = null;
new Function('window', fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8'))(globalThis.window);
const cityUnits = globalThis.window.CN_DATA.units;
const citySeen = {};
const cityMap = {};
for (const [name, intro] of CITY_ENTRIES) {
  if (!cityUnits.some((u) => u.name === name)) { problems.push('地级名单外：' + name); continue; }
  if (citySeen[name]) problems.push('地级清单重复：' + name);
  citySeen[name] = 1;
  const n = [...intro].length;
  if (!n || n > 50) problems.push('地级介绍字数 ' + n + ' 不在 1~50：' + name);
  cityMap[name] = intro;
}
const cityMissing = cityUnits.filter((u) => !citySeen[u.name]).map((u) => u.name);
if (cityMissing.length) problems.push('地级缺介绍 ' + cityMissing.length + ' 个：' + cityMissing.join('、'));

if (problems.length) {
  console.error('构建失败：\n' + problems.join('\n'));
  process.exit(1);
}

const stamp = new Date().toISOString().slice(0, 10);
const famousSrc = '/* 由 tools/build-famous.mjs 生成，勿手改。精选 120 个单位边界预提取。 */\n' +
  'window.CN_FAMOUS = ' + JSON.stringify({
    generatedAt: stamp, source: 'js/county 分片预提取（清单见 tools/intro-list.mjs）',
    cities: codes.cities, counties: codes.counties, units,
  }) + ';\n';
const introSrc = '/* 由 tools/build-famous.mjs 生成，勿手改。名字→名片介绍。 */\n' +
  'window.CN_INTRO = ' + JSON.stringify({ generatedAt: stamp, map: introMap, codes: codes.cities.concat(codes.counties) }) + ';\n';

fs.writeFileSync(path.join(ROOT, 'js/county-famous.js'), famousSrc);
fs.writeFileSync(path.join(ROOT, 'js/county-intro.js'), introSrc);
const citySrc = '/* 由 tools/build-famous.mjs 生成，勿手改。地级 391 个单位名字→名片介绍。 */\n' +
  'window.CN_INTRO_CITY = ' + JSON.stringify({ generatedAt: stamp, map: cityMap }) + ';\n';
fs.writeFileSync(path.join(ROOT, 'js/city-intro.js'), citySrc);
const maxLen = Math.max(...Object.values(introMap).map((s) => [...s].length));
const cityMax = Math.max(...Object.values(cityMap).map((s) => [...s].length));
console.log('构建成功：县级覆盖 ' + Object.keys(introMap).length + ' / ' + Object.keys(coverage).length + '；地级覆盖 ' + Object.keys(cityMap).length + ' / ' + cityUnits.length + '；精选 市' + codes.cities.length + ' 县' + codes.counties.length + '；介绍最长 县' + maxLen + ' 地' + cityMax + ' 字');
console.log('county-famous.js ' + (famousSrc.length / 1048576).toFixed(2) + 'MB，county-intro.js ' + (introSrc.length / 1024).toFixed(1) + 'KB，city-intro.js ' + (citySrc.length / 1024).toFixed(1) + 'KB');