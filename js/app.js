/* 地级市填色练习 —— 无依赖、可离线，双击 index.html 即可运行 */
(function () {
  'use strict';

  var DATA = window.CN_DATA;
  var STORE_KEY = 'cnCityQuiz.v1';
  var $ = function (id) { return document.getElementById(id); };

  /* ---------------- 名称规范化与匹配 ---------------- */

  function norm(s) {
    return String(s)
      .replace(/[\s　]/g, '')
      .replace(/[·・]/g, '')
      .replace(/[！-～]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .toLowerCase();
  }

  var units = DATA.units;
  var byCode = {};
  units.forEach(function (u) {
    var seen = {}, keys = [];
    [u.name].concat(u.aliases || []).forEach(function (k) {
      var n = norm(k);
      if (n && !seen[n]) { seen[n] = 1; keys.push(n); }
    });
    u.keys = keys;
    byCode[u.adcode] = u;
  });

  /* ---------------- 关卡定义 ---------------- */

  var STAGES = DATA.stages.map(function (s) {
    return { key: 's' + s.adcode, label: s.short, full: s.name, codes: s.units.slice() };
  });
  var NATIONAL = { key: 'all', label: '全国', full: '全国 ' + units.length + ' 个地级行政区（含 4 直辖市）', codes: units.map(function (u) { return u.adcode; }) };
  var WRONG = { key: 'wrong', label: '错题库', full: '只练没写出来的城市', codes: [] };
  var ALL_SELECTS = [WRONG, NATIONAL].concat(STAGES);

  /* ---------------- 存储 ---------------- */

  function blank() {
    return {
      version: 1,
      settings: { prefix: true, clickFill: false, labels: true, master: 2, secPerCity: 20, theme: 'auto', pinRail: false },
      wrong: {},   // adcode -> {w 累计错次, s 连续答对, t 最近答错时间}
      best: {},    // stageKey -> {ok, total, sec, at, cleared}
      history: []
    };
  }

  function loadStore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return blank();
      var obj = JSON.parse(raw);
      var base = blank();
      if (obj && obj.version === 1) {
        base.settings = Object.assign(base.settings, obj.settings || {});
        base.wrong = obj.wrong || {};
        base.best = obj.best || {};
        base.history = obj.history || [];
      }
      // 数据版本变了可能删过城市，清掉不认识的代码
      Object.keys(base.wrong).forEach(function (c) { if (!byCode[c]) delete base.wrong[c]; });
      return base;
    } catch (e) {
      console.warn('本机记录读不出来，按新记录开始：', e);
      return blank();
    }
  }

  var store = loadStore();
  var saveTimer = null;
  function writeNow() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }
    catch (e) { console.warn('本机记录写入失败', e); }
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeNow, 120);
  }

  // 防抖窗口内关页面会丢掉刚结算的错题库，所以关页/切后台时立刻同步写一次
  function flush() { clearTimeout(saveTimer); writeNow(); }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });

  /* ---------------- 投影：Albers 等积圆锥，中国常用口径 ---------------- */

  var RAD = Math.PI / 180;
  var n0 = (Math.sin(25 * RAD) + Math.sin(47 * RAD)) / 2;
  var C0 = Math.cos(25 * RAD) * Math.cos(25 * RAD) + 2 * n0 * Math.sin(25 * RAD);
  var rho0 = Math.sqrt(C0 - 2 * n0 * Math.sin(37 * RAD)) / n0;

  units.forEach(function (u) {
    u.prj = u.geom.map(function (poly) {
      return poly.map(function (ring) {
        return ring.map(function (pt) {
          var rho = Math.sqrt(C0 - 2 * n0 * Math.sin(pt[1] * RAD)) / n0;
          var th = (pt[0] - 105) * RAD * n0;
          return [rho * Math.sin(th), rho0 - rho * Math.cos(th)];
        });
      });
    });
    var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, big = null, bigArea = -1;
    u.prj.forEach(function (poly) {
      poly.forEach(function (ring) {
        var a = 0;
        for (var i = 0; i < ring.length; i++) {
          var p = ring[i], q = ring[(i + 1) % ring.length];
          a += p[0] * q[1] - q[0] * p[1];
          if (p[0] < bx0) bx0 = p[0]; if (p[0] > bx1) bx1 = p[0];
          if (p[1] < by0) by0 = p[1]; if (p[1] > by1) by1 = p[1];
        }
        if (Math.abs(a) > bigArea) { bigArea = Math.abs(a); big = ring; }
      });
    });
    u.box = [bx0, by0, bx1, by1];
    if (big) {
      var sx = 0, sy = 0;
      big.forEach(function (p) { sx += p[0]; sy += p[1]; });
      u.mid = [sx / big.length, sy / big.length];
    } else {
      u.mid = [(bx0 + bx1) / 2, (by0 + by1) / 2];
    }
  });

  // 南海九段线单独投影一份，画在图上但不参与答题
  var JD_BOX = null;
  var JD_PRJ = (DATA.nineDash || []).map(function (poly) {
    return poly.map(function (ring) {
      return ring.map(function (pt) {
        var rho = Math.sqrt(C0 - 2 * n0 * Math.sin(pt[1] * RAD)) / n0;
        var th = (pt[0] - 105) * RAD * n0;
        return [rho * Math.sin(th), rho0 - rho * Math.cos(th)];
      });
    });
  });
  if (JD_PRJ.length) {
    JD_BOX = [Infinity, Infinity, -Infinity, -Infinity];
    JD_PRJ.forEach(function (poly) {
      poly.forEach(function (ring) {
        ring.forEach(function (p) {
          if (p[0] < JD_BOX[0]) JD_BOX[0] = p[0];
          if (p[0] > JD_BOX[2]) JD_BOX[2] = p[0];
          if (p[1] < JD_BOX[1]) JD_BOX[1] = p[1];
          if (p[1] > JD_BOX[3]) JD_BOX[3] = p[1];
        });
      });
    });
  }

  function fitBox(codes, extra) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (extra) {
      x0 = extra[0]; y0 = extra[1]; x1 = extra[2]; y1 = extra[3];
    }
    codes.forEach(function (c) {
      var u = byCode[c]; if (!u) return;
      if (u.box[0] < x0) x0 = u.box[0];
      if (u.box[1] < y0) y0 = u.box[1];
      if (u.box[2] > x1) x1 = u.box[2];
      if (u.box[3] > y1) y1 = u.box[3];
    });
    if (!isFinite(x0)) return null;
    return [x0, y0, x1, y1];
  }

  /* ---------------- 渲染 ---------------- */

  var svg = $('map');
  var view = { stage: NATIONAL, bgCodes: [], fgCodes: [] };
  var tr = null;

  function pathOf(u) {
    var d = '';
    for (var i = 0; i < u.prj.length; i++) {
      var poly = u.prj[i];
      for (var j = 0; j < poly.length; j++) {
        var ring = poly[j];
        for (var k = 0; k < ring.length; k++) {
          d += (k ? 'L' : 'M') + ((ring[k][0] - tr.x0) * tr.s + tr.ox).toFixed(1) + ' ' +
               ((tr.y1 - ring[k][1]) * tr.s + tr.oy).toFixed(1);
        }
        d += 'Z';
      }
    }
    return d;
  }

  function renderMap() {
    var W = svg.clientWidth || svg.parentNode.clientWidth;
    var H = svg.clientHeight || svg.parentNode.clientHeight;
    if (!W || !H) return;

    var allCodes = view.fgCodes.concat(view.bgCodes);
    // 视野里有三沙市就意味着要画南海，九段线一并纳入裁剪范围，不能被裁掉
    var hasNanhai = !!JD_BOX && allCodes.indexOf(460300) >= 0;
    var box = fitBox(hasNanhai ? allCodes : (view.fgCodes.length ? allCodes : view.bgCodes),
                     hasNanhai ? JD_BOX : null);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = '';
    zoom = { k: 1, tx: 0, ty: 0 };
    if (!box) { vp = null; hint('这一组暂时没有可显示的区块。'); return; }

    var pad = 18;
    var bw = box[2] - box[0], bh = box[3] - box[1];
    var s = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
    tr = {
      s: s, x0: box[0], y1: box[3],
      ox: (W - bw * s) / 2, oy: (H - bh * s) / 2
    };

    vp = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    vp.setAttribute('class', 'vp');
    view.bgCodes.concat(view.fgCodes).forEach(function (c) {
      var u = byCode[c]; if (!u) return;
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', pathOf(u));
      p.setAttribute('class', 'u' + (view.bgCodes.indexOf(c) >= 0 ? ' bg' : ''));
      p.dataset.code = c;
      if (R.ok.has(c)) p.classList.add('done');
      p.addEventListener('mouseenter', onHover);
      p.addEventListener('mouseleave', onLeave);
      p.addEventListener('click', onClickRegion);
      vp.appendChild(p);
    });
    svg.appendChild(vp);

    if (hasNanhai) {
      var jd = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      jd.setAttribute('class', 'jd');
      jd.setAttribute('d', pathOf({ prj: JD_PRJ }));
      jd.setAttribute('pointer-events', 'none');
      vp.appendChild(jd);
    }

    applyZoom();
  }

  // 区块在屏幕上太窄就跳过地名，否则全国关会糊成一团；放大后会自动补上
  function labelFits(u) {
    return (u.box[2] - u.box[0]) * tr.s * zoom.k >= 34;
  }

  function refreshLabels() {
    if (!vp || !tr) return;
    [].forEach.call(vp.querySelectorAll('text.lbl'), function (t) { t.remove(); });
    if (!store.settings.labels) return;
    view.fgCodes.forEach(function (c) {
      if (!R.ok.has(c)) return;
      var u = byCode[c];
      if (u && labelFits(u)) addLabel(u);
    });
  }

  /* ---------------- 缩放与平移 ---------------- */

  var zoom = { k: 1, tx: 0, ty: 0 };
  var vp = null;

  function applyZoom() {
    if (vp) {
      vp.setAttribute('transform', 'translate(' + zoom.tx.toFixed(1) + ' ' + zoom.ty.toFixed(1) + ') scale(' + zoom.k.toFixed(4) + ')');
      [].forEach.call(vp.querySelectorAll('text.lbl'), function (t) {
        t.setAttribute('font-size', (11 / zoom.k).toFixed(2));
      });
    }
    $('zoomLbl').textContent = zoom.k.toFixed(1) + '×';
    $('map').classList.toggle('draggable', zoom.k > 1);
    refreshLabels();
  }

  function setZoom(k2, px, py) {
    k2 = Math.min(14, Math.max(1, k2));
    var r = svg.getBoundingClientRect();
    if (px == null) { px = r.width / 2; py = r.height / 2; }
    else { px -= r.left; py -= r.top; }
    var real = k2 / zoom.k;
    zoom.tx = px - (px - zoom.tx) * real;
    zoom.ty = py - (py - zoom.ty) * real;
    zoom.k = k2;
    if (zoom.k === 1) { zoom.tx = 0; zoom.ty = 0; }
    clampPan();
    applyZoom();
  }

  function clampPan() {
    var W = svg.clientWidth, H = svg.clientHeight;
    var lim = Math.max(W, H) * (zoom.k - 1) * 0.75;
    zoom.tx = Math.min(lim, Math.max(-lim, zoom.tx));
    zoom.ty = Math.min(lim, Math.max(-lim, zoom.ty));
  }

  function onWheel(e) {
    if (!(e.ctrlKey || e.metaKey)) return;   // 不带修饰键的滚轮留给页面本身
    e.preventDefault();
    setZoom(zoom.k * (e.deltaY < 0 ? 1.18 : 1 / 1.18), e.clientX, e.clientY);
  }

  var drag = null;

  function onMouseDown(e) {
    if (zoom.k <= 1 || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, tx: zoom.tx, ty: zoom.ty };
    e.preventDefault();
  }
  function onMouseMove(e) {
    if (!drag) return;
    zoom.tx = drag.tx + (e.clientX - drag.x);
    zoom.ty = drag.ty + (e.clientY - drag.y);
    clampPan(); applyZoom();
  }
  function onMouseUp() { drag = null; }

  /* ---------------- 答题时收起侧栏 ---------------- */

  var sideEl = null, sensorEl = null, bodyEl = null;
  var peekTimer = null;

  function railWanted() {
    return R.running && !R.paused && !store.settings.pinRail;
  }

  function syncRail() {
    if (!bodyEl) return;
    var on = railWanted();
    if (on === bodyEl.classList.contains('rail')) {
      if (!on) sideEl.classList.remove('peek');
      return;
    }
    bodyEl.classList.toggle('rail', on);
    if (!on) sideEl.classList.remove('peek');
    // 布局宽度变了，地图要重算一次比例；只在切这一刀时发生一次，不是每帧
    requestAnimationFrame(renderMap);
  }

  function peek(on) {
    if (!bodyEl || !bodyEl.classList.contains('rail')) return;
    clearTimeout(peekTimer);
    if (on) sideEl.classList.add('peek');
    else peekTimer = setTimeout(function () { sideEl.classList.remove('peek'); }, 260);
  }

  function bindRail() {
    bodyEl = document.querySelector('.body');
    sideEl = $('side');
    sensorEl = $('edgeSensor');
    sensorEl.addEventListener('mouseenter', function () { peek(true); });
    sensorEl.addEventListener('mouseleave', function () { peek(false); });
    sideEl.addEventListener('mouseenter', function () { peek(true); });
    sideEl.addEventListener('mouseleave', function () { peek(false); });
    $('btnPin').addEventListener('click', function () {
      store.settings.pinRail = !store.settings.pinRail;
      this.classList.toggle('on', store.settings.pinRail);
      this.title = store.settings.pinRail ? '已钉住：答题时侧栏保持展开（点击取消）' : '钉住侧栏，答题时不自动收起';
      save();
      syncRail();
    });
  }

  /* ---------------- 对局状态 ---------------- */

  var R = {
    stageKey: null, codes: [], ok: new Set(),
    running: false, paused: false, finished: false,
    limitMs: 0, base: 0, acc: 0, tick: null
  };

  function elapsed() { return R.running && !R.paused ? R.acc + (Date.now() - R.base) : R.acc; }
  function fmt(sec) {
    sec = Math.floor(sec / 1000);
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }

  function resolveCodes(stage) {
    if (stage.key === 'wrong') {
      return Object.keys(store.wrong).map(Number).filter(function (c) { return byCode[c]; })
        .sort(function (a, b) { return byCode[a].prov - byCode[b].prov; });
    }
    return stage.codes.slice();
  }

  function setStage(stageKey, autostart) {
    var stage = ALL_SELECTS.filter(function (s) { return s.key === stageKey; })[0] || NATIONAL;
    view.stage = stage;
    R.stageKey = stage.key;
    R.codes = resolveCodes(stage);
    R.ok = new Set();
    R.finished = false;
    stopClock();
    R.running = false; R.paused = false; R.acc = 0; R.limitMs = 0;

    view.fgCodes = R.codes.slice();
    if (stage.key === 'wrong') {
      view.bgCodes = units.map(function (u) { return u.adcode; })
        .filter(function (c) { return R.codes.indexOf(c) < 0; });
    } else {
      view.bgCodes = [];
    }

    $('stageName').textContent = stage.full;
    $('input').value = '';
    renderMap();
    syncHud();
    syncButtons();
    syncRail();
    renderStageList();
    if (stage.key === 'wrong' && !R.codes.length) hint('错题库是空的，先去练几关。');
    else if (autostart) start();
    else hint('选好关卡点「开始」，或直接按回车。');
  }

  function start(opts) {
    opts = opts || {};
    if (!R.codes.length) { toast('这一组没有可练的城市'); return; }
    R.ok = new Set();
    R.finished = false;
    if (!opts.keepInput) $('input').value = '';
    renderMap();
    R.running = true; R.paused = false; R.base = Date.now(); R.acc = 0;
    var per = store.settings.secPerCity || 0;
    // 全国关 363 城 × 20 秒 = 两小时，这种倒计时没有意义，直接按不限时处理
    var lim = per ? R.codes.length * per * 1000 : 0;
    R.limitMs = lim > 3600000 ? 0 : lim;
    startClock();
    $('mask').hidden = true;
    $('input').focus();
    syncHud(); syncButtons();
    syncRail();
    hint('共 ' + R.codes.length + ' 个' + (R.limitMs ? '，限时 ' + fmt(R.limitMs) : '，不限时') + '。自动匹配，无需回车。');
  }

  function startClock() {
    stopClock();
    R.tick = setInterval(function () {
      tickHud();
      if (R.limitMs && remaining() <= 0) { finish('时间到'); }
    }, 250);
  }
  function stopClock() { clearInterval(R.tick); R.tick = null; }

  function remaining() { return R.limitMs - elapsed(); }

  function tickHud() {
    var el = $('timer');
    if (R.limitMs) {
      var r = Math.max(0, remaining());
      el.textContent = '剩 ' + fmt(r);
      el.classList.toggle('danger', r <= R.limitMs * 0.25);
    } else {
      el.textContent = fmt(elapsed());
      el.classList.remove('danger');
    }
  }

  function togglePause() {
    if (!R.running) return;
    if (R.paused) { R.paused = false; R.base = Date.now(); startClock(); $('mask').hidden = true; }
    else { R.paused = true; R.acc = elapsed(); stopClock(); showMask('已暂停', '计时停了，随时继续。', []); }
    syncButtons();
    syncRail();
  }

  function syncButtons() {
    $('btnStart').textContent = R.running ? '重新开始' : '开始';
    $('btnPause').disabled = !R.running;
    $('btnPause').textContent = R.paused ? '继续' : '暂停';
    $('btnGiveUp').disabled = !R.running || left() === 0;
  }

  function left() { return R.codes.length - R.ok.size; }

  function syncHud() {
    tickHud();
    $('cntOk').textContent = R.ok.size;
    $('cntLeft').textContent = left();
    $('barFill').style.width = (R.codes.length ? R.ok.size / R.codes.length * 100 : 0).toFixed(1) + '%';
  }

  /* ---------------- 输入匹配 ---------------- */

  var composing = false;

  function candidates() {
    return R.codes.filter(function (c) { return !R.ok.has(c); })
      .map(function (c) { return byCode[c]; });
  }

  function match(raw) {
    var q = norm(raw);
    if (!q) return null;
    var cand = candidates();
    var exact = cand.filter(function (u) { return u.keys.indexOf(q) >= 0; });
    if (exact.length === 1) return { hit: exact[0] };
    if (exact.length > 1) return { multi: exact };
    if (store.settings.prefix && q.length >= 2) {
      var pf = cand.filter(function (u) { return u.keys.some(function (k) { return k.indexOf(q) === 0; }); });
      if (pf.length === 1) return { hit: pf[0] };
      if (pf.length > 1) return { multi: pf };
    }
    return null;
  }

  function onInput() {
    if (composing || R.paused) return;
    var v = $('input').value;
    if (!norm(v)) return;
    // 直接开打就开局；结算卡还盖着时不抢这一下，免得把刚跑完的结果抹掉
    if (!R.running) {
      if (!$('mask').hidden) return;
      if (!R.codes.length) { hint('这一组没有可练的城市，换一个关卡。'); return; }
      start({ keepInput: true });
    }
    var m = match(v);
    if (m && m.hit) { hit(m.hit); }
    else if (m && m.multi) { hint('「' + v + '」还分不出：' + m.multi.map(function (u) { return u.name; }).join('、')); }
    else if (norm(v).length >= 3) {
      $('input').classList.add('shake');
      setTimeout(function () { $('input').classList.remove('shake'); }, 300);
      hint('没有以「' + v + '」开头的城市，检查一下字。');
    } else {
      // 字还太短，别把上一条「✓」留在屏上，容易误判成已经答对了
      hint('正在输入「' + v + '」…');
    }
  }

  function hit(u) {
    R.ok.add(u.adcode);
    $('input').value = '';
    var p = svg.querySelector('path[data-code="' + u.adcode + '"]');
    if (p) { p.classList.add('flash'); setTimeout(function () { p.classList.remove('flash'); p.classList.add('done'); }, 260); }
    if (store.settings.labels) refreshLabels();
    syncHud(); syncButtons();
    hint('✓ ' + u.name + '　（' + u.provName + '）');
    if (left() === 0) finish('本关全部写出');
  }

  function addLabel(u) {
    if (!vp) return;
    var t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('class', 'lbl');
    t.setAttribute('x', ((u.mid[0] - tr.x0) * tr.s + tr.ox).toFixed(1));
    t.setAttribute('y', ((tr.y1 - u.mid[1]) * tr.s + tr.oy).toFixed(1));
    t.setAttribute('font-size', (11 / zoom.k).toFixed(2));
    t.textContent = shortLabel(u);
    vp.appendChild(t);
  }

  function shortLabel(u) { return u.name.replace(/(市|地区|盟|林区|自治州|县)$/, ''); }

  /* ---------------- 结算 ---------------- */

  function finish(title) {
    var sec = elapsed();          // 必须在改 running 之前取，否则 elapsed() 会退回 0
    R.running = false; R.paused = false; R.finished = true;
    R.acc = sec;
    stopClock();
    var missedCodes = R.codes.filter(function (c) { return !R.ok.has(c); });

    // 答对 → 若在错题库则累计连对，够了就销号
    R.ok.forEach(function (c) {
      var w = store.wrong[c];
      if (!w) return;
      w.s = (w.s || 0) + 1;
      if (w.s >= (store.settings.master || 2)) delete store.wrong[c];
    });
    // 没写出来 → 进错题库，连对清零
    missedCodes.forEach(function (c) {
      var w = store.wrong[c] || { w: 0, s: 0 };
      w.w = (w.w || 0) + 1; w.s = 0; w.t = Date.now();
      store.wrong[c] = w;
    });

    var key = R.stageKey;
    var prev = store.best[key] || { ok: 0, total: R.codes.length, sec: 0 };
    var cleared = missedCodes.length === 0;
    store.best[key] = {
      ok: R.ok.size, total: R.codes.length,
      sec: cleared && (!prev.cleared || sec < prev.sec) ? sec : prev.sec,
      at: Date.now(),
      cleared: prev.cleared || cleared
    };

    store.history.push({
      at: Date.now(), stage: view.stage.label, total: R.codes.length,
      ok: R.ok.size, sec: Math.round(sec / 1000), missed: missedCodes
    });
    if (store.history.length > 200) store.history = store.history.slice(-200);

    save();
    missedCodes.forEach(function (c) {
      var p = svg.querySelector('path[data-code="' + c + '"]');
      if (p) p.classList.add('wrongmark');
    });
    syncHud(); syncButtons();
    renderWrongTable(); renderStageList(); renderGlobalStat();
    showMask(title, '用时 ' + fmt(sec) + '　写出 ' + R.ok.size + '/' + R.codes.length + '　未写出 ' + missedCodes.length + ' 个', missedCodes);
    syncRail();
  }

  function showMask(title, summary, missedCodes) {
    $('maskTitle').textContent = title;
    $('maskSummary').textContent = summary;
    var box = $('maskMissed');
    box.innerHTML = '';
    if (!missedCodes || !missedCodes.length) {
      var s0 = document.createElement('span');
      s0.className = 'none';
      s0.textContent = '全部写出，没有遗漏';
      box.appendChild(s0);
    } else {
      missedCodes.forEach(function (c) {
        var s = document.createElement('span');
        s.textContent = byCode[c].name;
        s.title = byCode[c].provName;
        box.appendChild(s);
      });
    }
    $('mask').hidden = false;
  }

  /* ---------------- 侧栏渲染 ---------------- */

  function renderStageList() {
    var ul = $('stageList');
    ul.innerHTML = '';
    var clearedAll = 0;
    ALL_SELECTS.forEach(function (s) {
      if (s.key === 'wrong') return;
      var li = document.createElement('li');
      if (s.key === R.stageKey) li.className = 'cur';
      var name = document.createElement('span');
      name.textContent = s.label;
      var b = store.best[s.key];
      var prog = document.createElement('span');
      prog.className = 'prog';
      var total = s.codes.length;
      var done = b && b.cleared;
      if (done) clearedAll++;
      prog.innerHTML = (done ? '<span class="tick">✓</span> ' : '') + total +
        (b && !done ? '／上次写出 ' + b.ok : '');
      li.appendChild(name); li.appendChild(prog);
      li.addEventListener('click', function () { setStage(s.key); $('stageSel').value = s.key; });
      ul.appendChild(li);
    });
    $('stagesStat').textContent = '已通关 ' + clearedAll + ' / ' + (ALL_SELECTS.length - 1) + ' 组';
  }

  function renderWrongTable() {
    var tb = $('wrongTable').querySelector('tbody');
    tb.innerHTML = '';
    var codes = Object.keys(store.wrong).map(Number).filter(function (c) { return byCode[c]; });
    codes.sort(function (a, b) {
      var wa = store.wrong[a], wb = store.wrong[b];
      return (wb.w || 0) - (wa.w || 0) || (wa.s || 0) - (wb.s || 0) || byCode[a].name.localeCompare(byCode[b].name, 'zh');
    });
    codes.forEach(function (c) {
      var u = byCode[c], w = store.wrong[c];
      var tr2 = document.createElement('tr');
      tr2.innerHTML = '<td>' + u.name + '</td><td>' + u.provName + '</td>' +
        '<td class="num">' + (w.w || 0) + '</td><td class="num">' + (w.s || 0) + '</td>' +
        '<td class="num">' + (w.t ? new Date(w.t).toLocaleDateString('zh-CN') : '—') + '</td>';
      tb.appendChild(tr2);
    });
    $('wrongStat').textContent = '错题库 ' + codes.length + ' 个（连对满 ' + store.settings.master + ' 次自动移出）';
    $('wrongNote').textContent = codes.length
      ? '点上方「只练错题库」直接清这批；表里的「连对」是最近连续写出的次数。'
      : '现在没有需要重点补的城市。';
    WRONG.codes = codes;
    var opt = $('stageSel').querySelector('option[value="wrong"]');
    if (opt) opt.textContent = '错题库（' + codes.length + '）';
  }

  function renderGlobalStat() {
    var cleared = 0;
    ALL_SELECTS.forEach(function (s) {
      if (s.key === 'wrong') return;
      var b = store.best[s.key];
      if (b && b.cleared) cleared++;
    });
    var runs = store.history.length;
    var last = store.history[runs - 1];
    var bestTime = 0;
    Object.keys(store.best).forEach(function (k) { if (store.best[k].cleared && store.best[k].sec) bestTime += store.best[k].sec; });
    $('globalStat').innerHTML =
      '<span>已通关组</span><b>' + cleared + ' / ' + (ALL_SELECTS.length - 1) + '</b>' +
      '<span>错题库</span><b>' + Object.keys(store.wrong).length + ' 个</b>' +
      '<span>累计测验</span><b>' + runs + ' 场</b>' +
      '<span>最近一场</span><b>' + (last ? new Date(last.at).toLocaleString('zh-CN') + '　' + last.stage + ' ' + last.ok + '/' + last.total : '—') + '</b>' +
      '<span>通关用时合计</span><b>' + (bestTime ? fmt(bestTime) : '—') + '</b>';
  }

  /* ---------------- 地图交互 ---------------- */

  // 地名只在「本关已经结算」后才可查；作答中点区块不给答案，否则没法练
  function canReveal() { return R.finished; }

  function onHover(e) {
    var u = byCode[+e.target.dataset.code];
    if (!u) return;
    var t = $('tipbox');
    t.hidden = false;
    if (R.ok.has(u.adcode)) { t.textContent = '✓ ' + u.name + '　' + u.provName; return; }
    if (canReveal()) { t.textContent = u.name + '　' + u.provName + '　未写出'; return; }
    t.textContent = '未写出';
  }
  function onLeave() { $('tipbox').hidden = true; }

  function onClickRegion(e) {
    var u = byCode[+e.target.dataset.code];
    if (!u) return;
    if (view.bgCodes.indexOf(u.adcode) >= 0) return;
    if (R.ok.has(u.adcode)) return;
    if (store.settings.clickFill && R.running && !R.paused) { hit(u); return; }
    if (canReveal()) {
      hint('这一关漏掉的是：' + u.name + '（' + u.provName + '）');
    } else {
      hint('作答中不能查地名。写不出来就点「放弃」，结束后可以自由点着看。');
    }
  }

  /* ---------------- 导入导出 ---------------- */

  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 800);
  }
  function stamp() { return new Date().toISOString().slice(0, 10); }

  function exportJson() {
    download('地级市练习-存档-' + stamp() + '.json',
      JSON.stringify({ app: 'cn-prefecture-map-quiz', version: 1, exportedAt: Date.now(), store: store }, null, 2),
      'application/json;charset=utf-8');
    toast('已导出完整存档');
  }

  function exportCsv() {
    var head = '城市名称,所属省级单位,累计错次,连续答对,最近答错日期,行政区划代码\n' +
               'cityName,province,wrongTimes,streak,lastWrongDate,adcode\n';
    var rows = Object.keys(store.wrong).map(Number).filter(function (c) { return byCode[c]; })
      .sort(function (a, b) { return (store.wrong[b].w || 0) - (store.wrong[a].w || 0); })
      .map(function (c) {
        var u = byCode[c], w = store.wrong[c];
        return [u.name, u.provName, w.w || 0, w.s || 0,
          w.t ? new Date(w.t).toLocaleDateString('zh-CN') : '', c].join(',');
      });
    download('地级市错题库-' + stamp() + '.csv', '\ufeff' + head + rows.join('\n') + '\n', 'text/csv;charset=utf-8');
    toast('已导出错题库 CSV（' + rows.length + ' 行）');
  }

  function pickFile(mode) {
    var inp = $('filePick');
    inp.onchange = function () {
      var f = inp.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try { applyImport(JSON.parse(fr.result), mode); }
        catch (e) { toast('文件读不出来：' + e.message); }
        inp.value = '';
      };
      fr.readAsText(f, 'utf-8');
    };
    inp.click();
  }

  function applyImport(payload, mode) {
    var incoming = payload && payload.store ? payload.store : payload;
    if (!incoming || incoming.version !== 1 || typeof incoming.wrong !== 'object') {
      toast('这个文件不像本工具的存档，已忽略');
      return;
    }
    if (mode === 'overwrite') {
      store.wrong = {}; store.best = {}; store.history = [];
      store.settings = Object.assign(blank().settings, incoming.settings || {});
      applySettings();
      Object.keys(incoming.wrong).forEach(function (c) { if (byCode[c]) store.wrong[c] = incoming.wrong[c]; });
      store.best = incoming.best || {};
      store.history = incoming.history || [];
      toast('已覆盖：错题库 ' + Object.keys(store.wrong).length + ' 个（含设置）');
    } else {
      var added = 0;
      Object.keys(incoming.wrong).forEach(function (c) {
        if (!byCode[c]) return;
        var a = store.wrong[c], b = incoming.wrong[c];
        if (!a) { store.wrong[c] = { w: b.w || 1, s: b.s || 0, t: b.t || null }; added++; }
        else {
          a.w = (a.w || 0) + (b.w || 0);
          a.s = Math.max(a.s || 0, b.s || 0);
          a.t = Math.max(a.t || 0, b.t || 0) || null;
        }
      });
      Object.keys(incoming.best || {}).forEach(function (k) {
        var x = store.best[k], y = incoming.best[k];
        if (!x || (y.cleared && !x.cleared) || (y.cleared && x.cleared && y.sec < x.sec)) store.best[k] = y;
      });
      store.history = (store.history || []).concat(incoming.history || []).slice(-200);
      toast('已合并：新增错题库 ' + added + ' 个');
    }
    save();
    renderWrongTable(); renderStageList(); renderGlobalStat();
    renderMap();
    if (R.stageKey === 'wrong') setStage('wrong');
  }

  /* ---------------- 杂项 ---------------- */

  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function hint(msg) { $('hint').textContent = msg; }

  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolvedTheme() {
    var t = store.settings.theme || 'auto';
    if (t !== 'auto') return t;
    return (mq && mq.matches) ? 'dark' : 'light';
  }

  var THEME_LABEL = { auto: '跟随系统', light: '白天', dark: '黑夜' };

  function applyTheme() {
    var t = store.settings.theme || 'auto';
    document.documentElement.setAttribute('data-theme', resolvedTheme());
    [].forEach.call(document.querySelectorAll('#themeSeg button'), function (b) {
      b.classList.toggle('on', b.dataset.mode === t);
    });
    var seg = $('themeSeg');
    if (seg) seg.title = '外观主题：' + THEME_LABEL[t] + '（当前实际 ' + resolvedTheme() + '）';
    var sel2 = $('optTheme');
    if (sel2) sel2.value = t;
  }

  function setTheme(t) {
    store.settings.theme = t;
    save();
    applyTheme();
  }

  function applySettings() {
    $('optPrefix').checked = store.settings.prefix;
    $('optClick').checked = store.settings.clickFill;
    $('optLabels').checked = store.settings.labels;
    $('optMaster').value = String(store.settings.master);
    var sec = store.settings.secPerCity || 0;
    if (!$('optSec').querySelector('option[value="' + sec + '"]')) {
      var o = document.createElement('option');
      o.value = String(sec); o.textContent = sec + ' 秒';
      $('optSec').appendChild(o);
    }
    $('optSec').value = String(sec);
    applyTheme();
  }

  function bind() {
    var sel = $('stageSel');
    ALL_SELECTS.forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.key === 'wrong' ? '错题库（' + Object.keys(store.wrong).length + '）' :
        s.key === 'all' ? '全国（' + s.codes.length + '）' : s.label + '（' + s.codes.length + '）';
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { setStage(sel.value); });

    $('btnStart').addEventListener('click', function () { start(); });
    $('btnPause').addEventListener('click', togglePause);
    $('btnGiveUp').addEventListener('click', function () { if (left() > 0) finish('本关放弃'); });

    $('btnRetry').addEventListener('click', function () { $('mask').hidden = true; start(); });
    $('btnCloseMask').addEventListener('click', function () { $('mask').hidden = true; });
    $('btnNextStage').addEventListener('click', function () {
      var i = ALL_SELECTS.findIndex(function (s) { return s.key === R.stageKey; });
      var next = ALL_SELECTS[(i + 1) % ALL_SELECTS.length];
      sel.value = next.key;
      setStage(next.key);
    });

    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    svg.addEventListener('dblclick', function (e) { e.preventDefault(); setZoom(1); });
    $('btnZoomIn').addEventListener('click', function () { setZoom(zoom.k * 1.35); });
    $('btnZoomOut').addEventListener('click', function () { setZoom(zoom.k / 1.35); });
    $('btnZoomReset').addEventListener('click', function () { setZoom(1); });

    var inp = $('input');
    inp.addEventListener('compositionstart', function () { composing = true; });    inp.addEventListener('compositionend', function () { composing = false; onInput(); });
    inp.addEventListener('input', onInput);
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (!R.running) start(); }
      if (e.key === 'Escape' && R.running) togglePause();
    });

    $('tabs').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (!b) return;
      [].forEach.call($('tabs').children, function (x) { x.classList.toggle('on', x === b); });
      [].forEach.call(document.querySelectorAll('.panel'), function (p) {
        p.classList.toggle('on', p.dataset.panel === b.dataset.tab);
      });
    });

    $('btnPracticeWrong').addEventListener('click', function () {
      $('stageSel').value = 'wrong'; setStage('wrong');
    });
    $('btnClearWrong').addEventListener('click', function () {
      if (!Object.keys(store.wrong).length) { toast('错题库本来就是空的'); return; }
      if (!confirm('清空错题库？进度和测验记录不动。')) return;
      store.wrong = {}; save(); renderWrongTable(); renderGlobalStat();
      if (R.stageKey === 'wrong') setStage('wrong');
      toast('错题库已清空');
    });
    $('btnResetAll').addEventListener('click', function () {
      if (!confirm('重置全部记录（错题库、通关状态、测验历史、设置）？建议先导出一份存档。')) return;
      store = blank(); save(); applySettings();
      renderWrongTable(); renderStageList(); renderGlobalStat(); setStage('all');
      $('stageSel').value = 'all';
      toast('已恢复到全新状态');
    });

    $('btnExportJson').addEventListener('click', exportJson);
    $('btnExportCsv').addEventListener('click', exportCsv);
    $('btnImportMerge').addEventListener('click', function () { pickFile('merge'); });
    $('btnImportOverwrite').addEventListener('click', function () { pickFile('overwrite'); });

    [].forEach.call(document.querySelectorAll('#themeSeg button'), function (b) {
      b.addEventListener('click', function () { setTheme(b.dataset.mode); });
    });
    $('optTheme').addEventListener('change', function () { setTheme(this.value); });
    if (mq) {
      var onSys = function () { if ((store.settings.theme || 'auto') === 'auto') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onSys);
      else if (mq.addListener) mq.addListener(onSys);
    }

    $('optPrefix').addEventListener('change', function () { store.settings.prefix = this.checked; save(); });
    $('optClick').addEventListener('change', function () { store.settings.clickFill = this.checked; save(); });
    $('optLabels').addEventListener('change', function () { store.settings.labels = this.checked; save(); renderMap(); });
    $('optMaster').addEventListener('change', function () { store.settings.master = +this.value; save(); renderWrongTable(); });
    $('optSec').addEventListener('change', function () {
      store.settings.secPerCity = +this.value; save();
      if (R.running) { R.limitMs = R.codes.length * store.settings.secPerCity * 1000; tickHud(); }
      hint('每城限时 ' + (+this.value || 0) + ' 秒' + (this.value === '0' ? '（不限时）' : '') + '，下一关生效。');
    });

    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () { if (R.running) { R.acc = elapsed(); R.base = Date.now(); } renderMap(); }, 180);
    });

    bindRail();
    $('btnPin').classList.toggle('on', !!store.settings.pinRail);
  }

  /* ---------------- 启动 ---------------- */

  function boot() {
    var m = DATA.meta;
    var line = $('metaLine');
    line.textContent = m.unitCount + ' 个地级行政区 · 含台湾省 22 县市与港澳 · 数据 ' + m.generatedAt;
    line.title = m.scope + ' · 边界数据源：' + m.source;
    applySettings();
    bind();
    renderWrongTable();
    renderStageList();
    renderGlobalStat();
    var first = STAGES.filter(function (s) { return !(store.best[s.key] && store.best[s.key].cleared); })[0] || STAGES[0];
    $('stageSel').value = first.key;
    setStage(first.key);
    // 等布局稳定后再画一次，避免首屏拿到 0 尺寸
    requestAnimationFrame(function () { renderMap(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
