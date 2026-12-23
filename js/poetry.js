(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var poems = (window.POETRY_DATA && window.POETRY_DATA.poems) || [];
  var KEY = 'poetryRecite.v1';

  function blank() {
    return {
      version: 1,
      round: 1,
      done: {},
      roundForgot: {},
      forgot: {},
      stats: { pass: 0, forgot: 0, rounds: 0 },
      settings: { theme: 'auto', sound: true, font: 34 }
    };
  }
  var state = blank();
  try {
    var raw = localStorage.getItem(KEY);
    if (raw) {
      var p = JSON.parse(raw);
      if (p && p.version === 1) {
        state = p;
        state.done = p.done || {};
        state.roundForgot = p.roundForgot || {};
        state.forgot = p.forgot || {};
        state.stats = Object.assign(blank().stats, p.stats || {});
        state.settings = Object.assign(blank().settings, p.settings || {});
      }
    }
  } catch (e) { /* 存档损坏时从空白开始 */ }

  var saveTimer = null;
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 120); }
  function flush() { clearTimeout(saveTimer); try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 隐私模式可能写入失败 */ } }
  window.addEventListener('pagehide', flush);

  function queue() { return poems.filter(function (p) { return !state.done[p.id]; }); }
  var current = null;
  var revealed = false;

  function pick() {
    var q = queue();
    if (!q.length) return null;
    var candidates = q.filter(function (p) { return !current || p.id !== current.id; });
    if (!candidates.length) candidates = q;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function renderProgress() {
    var done = poems.length - queue().length;
    $('roundLbl').textContent = '第 ' + state.round + ' 轮';
    $('roundCount').textContent = done + ' / ' + poems.length;
    $('roundFill').style.width = (poems.length ? Math.round(done / poems.length * 100) : 0) + '%';
    $('stPass').textContent = state.stats.pass;
    $('stForgot').textContent = state.stats.forgot;
    $('stRounds').textContent = state.stats.rounds;
    var dots = $('dots');
    dots.innerHTML = '';
    poems.forEach(function (p) {
      var i = document.createElement('i');
      if (state.done[p.id]) i.className = 'pass';
      else if (state.roundForgot[p.id]) i.className = 'forgot';
      if (current && current.id === p.id) i.classList.add('cur');
      i.title = p.title + (state.done[p.id] ? ' · 已过' : (state.roundForgot[p.id] ? ' · 本轮曾忘' : ' · 待背'));
      dots.appendChild(i);
    });
  }
  function showCard(p) {
    current = p;
    revealed = false;
    $('doneCard').hidden = true;
    $('card').hidden = false;
    $('qKind').textContent = p.kind;
    $('qTitle').textContent = p.title;
    $('qAuthor').textContent = p.author + ' · ' + p.dynasty + (state.forgot[p.id] ? ' · 曾忘 ' + state.forgot[p.id] + ' 次' : '');
    $('qText').hidden = true;
    $('qText').textContent = p.lines.map(function (line) {
      return (line.match(/[^。？！]+[。？！]?/g) || [line]).join('\n');
    }).join('\n');
    $('btnsHidden').hidden = false;
    $('btnsRevealed').hidden = true;
    $('tip').textContent = '心里默背一遍，再点「看原文核对」对照。';
    $('card').style.animation = 'none';
    void $('card').offsetWidth;
    $('card').style.animation = '';
    renderProgress();
  }
  function showDone() {
    current = null;
    $('card').hidden = true;
    $('doneCard').hidden = false;
    $('doneRound').textContent = state.round;
    $('nextRoundNo').textContent = state.round + 1;
    $('doneSummary').textContent = '本轮 ' + poems.length + ' 首全部默背通过。累计默背 ' + state.stats.pass + ' 次，看原文 ' + state.stats.forgot + ' 次。';
    renderProgress();
  }
  function next() {
    var p = pick();
    if (!p) { showDone(); return; }
    showCard(p);
  }
  function reveal() {
    if (!current || revealed) return;
    revealed = true;
    $('qText').hidden = false;
    $('btnsHidden').hidden = true;
    $('btnsRevealed').hidden = false;
    $('tip').textContent = '对照原文：背对了点「默背对了」，没背对点「再记忆」，它稍后还会再出现。';
  }
  function pass() {
    if (!current || !revealed) return;
    state.done[current.id] = true;
    delete state.roundForgot[current.id];
    state.stats.pass++;
    save();
    stamp();
    beep(true);
    renderProgress();
    setTimeout(next, 420);
  }
  function fail() {
    if (!current || !revealed) return;
    state.forgot[current.id] = (state.forgot[current.id] || 0) + 1;
    state.roundForgot[current.id] = true;
    state.stats.forgot++;
    save();
    beep(false);
    renderProgress();
    setTimeout(next, 300);
  }
  function nextRound() {
    state.round++;
    state.done = {};
    state.roundForgot = {};
    state.stats.rounds++;
    save();
    next();
  }
  function stamp() {
    var el = $('stamp');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    setTimeout(function () { el.classList.remove('show'); }, 800);
  }

  var audio = null;
  function beep(ok) {
    if (!state.settings.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var t = audio.currentTime;
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.connect(gain); gain.connect(audio.destination);
      if (ok) {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, t);
        osc.frequency.setValueAtTime(880, t + 0.09);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        osc.start(t); osc.stop(t + 0.32);
      } else {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(200, t);
        osc.frequency.setValueAtTime(140, t + 0.12);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        osc.start(t); osc.stop(t + 0.25);
      }
    } catch (e) { /* 无音频环境时静默 */ }
  }

  var mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    var t = state.settings.theme;
    var dark = t === 'dark' || (t === 'auto' && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    $('themeLbl').textContent = t === 'auto' ? '自动' : (t === 'dark' ? '黑夜' : '白天');
  }
  mq.addEventListener('change', function () { if (state.settings.theme === 'auto') applyTheme(); });
  function cycleTheme() {
    var order = ['auto', 'light', 'dark'];
    state.settings.theme = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    applyTheme(); save();
  }
  function applyFont() {
    var f = state.settings.font;
    document.documentElement.style.setProperty('--title-size', f + 'px');
    document.documentElement.style.setProperty('--text-size', Math.round(f * 0.6) + 'px');
    $('optFont').value = f;
  }
  function applySound() {
    $('btnSound').classList.toggle('on', state.settings.sound);
    $('soundLbl').textContent = state.settings.sound ? '音效开' : '音效关';
  }
  function toast(msg, undoFn) {
    $('toastMsg').textContent = msg;
    var u = $('toastUndo');
    if (undoFn) { u.hidden = false; u.onclick = function () { undoFn(); $('toast').classList.remove('show'); }; }
    else u.hidden = true;
    $('toast').classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { $('toast').classList.remove('show'); }, 4000);
  }
  function exportJson() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '诗词默背-记录.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function reset() {
    var snap = JSON.stringify(state);
    state = blank();
    state.settings = JSON.parse(snap).settings;
    save();
    applyTheme(); applyFont(); applySound();
    next();
    toast('进度已重置。', function () { state = JSON.parse(snap); save(); applyTheme(); applyFont(); applySound(); next(); });
  }

  function bind() {
    $('btnReveal').addEventListener('click', reveal);
    $('btnPass').addEventListener('click', pass);
    $('btnFail').addEventListener('click', fail);
    $('btnNextRound').addEventListener('click', nextRound);
    $('btnTheme').addEventListener('click', cycleTheme);
    $('btnSound').addEventListener('click', function () { state.settings.sound = !state.settings.sound; applySound(); save(); });
    $('optFont').addEventListener('input', function () { state.settings.font = +this.value; applyFont(); save(); });
    $('btnExport').addEventListener('click', exportJson);
    $('btnReset').addEventListener('click', reset);
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!$('doneCard').hidden) nextRound();
        else if (current && !revealed) reveal();
        else if (current) pass();
      } else if ((e.key === 'Backspace' || e.key === 'x' || e.key === 'X') && current && revealed) {
        e.preventDefault();
        fail();
      }
    });
  }

  function init() {
    $('metaLine').textContent = poems.length + ' 首诗词文 · 随机轮流默背 · 数据 ' + (window.POETRY_DATA.generatedAt || '');
    applyTheme(); applyFont(); applySound();
    bind();
    next();
  }
  init();
})();