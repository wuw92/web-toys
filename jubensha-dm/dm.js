/* DM Big-Screen Command Center: Script Hub, Lobby, 5-Act Console, Public Clues, Mechanic Scoreboard & Voting, 4-Step Reveal */
(function (global) {
  'use strict';

  const E = global.JubenshaEngine;

  const DM = {
    catalog: [],
    script: null,
    filtered: null,
    codes: null,
    roomCode: 'K7M2',
    playerCount: 11,
    view: 'hub', // 'hub' | 'lobby' | 'console'
    currentActIdx: 0,
    activeTab: 'console', // 'console' | 'clues' | 'mechanic' | 'reveal'
    pinsVisible: true,
    factionsVisible: false,
    clueLocFilter: 'ALL',
    clueOnlyCurrentAct: false,
    timer: {
      secondsLeft: 1500,
      running: false,
      soundOn: true,
      intervalId: null,
      actIdSynced: null
    },
    state: null, // persisted per (scriptId, roomCode, playerCount)

    stateKey: function () {
      return 'jubensha_dm_v1:' + this.script.id + ':' + this.roomCode + ':' + this.playerCount;
    },

    loadSessionState: function () {
      const def = {
        nicknames: {},
        factionScores: {},
        playerScores: {},
        awardedItems: {},
        votes: {},
        voteSettled: false,
        voteBonusSnapshot: {},
        checklists: {},
        revealStep: 0,
        awardWinners: {}
      };
      const saved = E.Storage.get(this.stateKey(), null);
      this.state = Object.assign(def, saved || {});
      this.filtered.factions.forEach((f) => {
        if (typeof this.state.factionScores[f.id] !== 'number') this.state.factionScores[f.id] = 0;
      });
      this.filtered.activeRoles.forEach((r) => {
        if (typeof this.state.playerScores[r.id] !== 'number') this.state.playerScores[r.id] = 0;
      });
    },

    saveSessionState: function () {
      if (!this.script || !this.state) return;
      E.Storage.set(this.stateKey(), this.state);
    },

    openHub: async function () {
      this.stopTimer();
      E.TTS.stop();
      E.resetTheme();
      this.view = 'hub';
      this.catalog = await E.fetchCatalog();
      this.render();
    },

    openScript: async function (scriptId, preferredCount, preferredRoom) {
      try {
        this.catalog = await E.fetchCatalog();
        const script = await E.loadScript(scriptId, this.catalog);
        this.script = script;
        E.applyTheme(script.theme);

        const minP = (script.playerRange && script.playerRange.min) || 6;
        const maxP = (script.playerRange && script.playerRange.max) || script.roles.length;
        const rec = (script.playerRange && script.playerRange.recommended) || Math.min(11, maxP);
        this.playerCount = preferredCount ? Math.max(minP, Math.min(maxP, parseInt(preferredCount, 10))) : rec;

        const lastRoomKey = 'jubensha_last_room_v1:' + script.id;
        this.roomCode = E.normalizeRoomCode(preferredRoom || E.Storage.get(lastRoomKey, null) || E.randomRoomCode());
        E.Storage.set(lastRoomKey, this.roomCode);

        this.rebuildSession();
        this.view = 'lobby';
        this.currentActIdx = 0;
        this.activeTab = 'console';
        this.render();
      } catch (err) {
        global.JubenshaUI.toast(err.message || '加载剧本失败', true);
        await this.openHub();
      }
    },

    rebuildSession: function () {
      this.filtered = E.filterScriptForCount(this.script, this.playerCount);
      this.codes = E.generateSessionCodes(this.roomCode, this.script.id, this.playerCount, this.filtered.activeRoles);
      this.loadSessionState();
      this.syncTimerToCurrentAct(true);
    },

    syncTimerToCurrentAct: function (force) {
      const act = this.script && this.script.acts[this.currentActIdx];
      if (!act) return;
      if (force || this.timer.actIdSynced !== act.id) {
        this.stopTimer();
        this.timer.secondsLeft = (act.durationMin || 30) * 60;
        this.timer.actIdSynced = act.id;
      }
    },

    stopTimer: function () {
      if (this.timer.intervalId) {
        clearInterval(this.timer.intervalId);
        this.timer.intervalId = null;
      }
      this.timer.running = false;
    },

    toggleTimer: function () {
      if (this.timer.running) {
        this.stopTimer();
        this.updateTimerDom();
        return;
      }
      if (this.timer.secondsLeft <= 0) {
        const act = this.script.acts[this.currentActIdx];
        this.timer.secondsLeft = (act.durationMin || 30) * 60;
      }
      this.timer.running = true;
      this.timer.intervalId = setInterval(() => {
        if (this.timer.secondsLeft > 0) {
          this.timer.secondsLeft--;
          this.updateTimerDom();
          if (this.timer.secondsLeft === 0) {
            this.stopTimer();
            this.updateTimerDom();
            if (this.timer.soundOn) E.playChime();
            global.JubenshaUI.toast('本阶段倒计时结束！');
          }
        }
      }, 1000);
      this.updateTimerDom();
    },

    adjustTimer: function (deltaSec) {
      this.timer.secondsLeft = Math.max(0, this.timer.secondsLeft + deltaSec);
      this.updateTimerDom();
    },

    resetTimer: function () {
      const act = this.script.acts[this.currentActIdx];
      this.stopTimer();
      this.timer.secondsLeft = (act.durationMin || 30) * 60;
      this.updateTimerDom();
    },

    formatTime: function (sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    },

    updateTimerDom: function () {
      const el = document.getElementById('dm-timer-display');
      const btn = document.getElementById('dm-timer-toggle');
      if (el) {
        el.textContent = this.formatTime(this.timer.secondsLeft);
        el.className = 'timer-display' +
          (this.timer.secondsLeft === 0 ? ' finished' : this.timer.secondsLeft <= 60 ? ' warning' : '');
      }
      if (btn) {
        btn.textContent = this.timer.running ? '⏸️ 暂停' : '▶️ 开始';
      }
    },

    setAct: function (idx) {
      const bounded = Math.max(0, Math.min(this.script.acts.length - 1, idx));
      if (bounded !== this.currentActIdx) {
        E.TTS.stop();
        this.currentActIdx = bounded;
        this.clueLocFilter = 'ALL';
        this.clueOnlyCurrentAct = false;
        this.syncTimerToCurrentAct(true);
        if (bounded === 4) this.activeTab = 'reveal';
        else if (this.activeTab === 'reveal') this.activeTab = 'console';
      }
      this.render();
    },

    displayName: function (roleId) {
      const role = this.filtered.roleMap[roleId];
      if (!role) return roleId;
      const nick = this.state.nicknames[roleId];
      return nick ? role.codename + '（' + nick + '）' : role.codename;
    },

    shortName: function (roleId) {
      const role = this.filtered.roleMap[roleId];
      if (!role) return roleId;
      const base = role.codename.split('·')[0].trim();
      const nick = this.state.nicknames[roleId];
      return nick ? base + '·' + nick : base;
    },

    handleImportFile: function (file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ''));
          const check = E.validateScript(parsed);
          if (!check.valid) {
            global.JubenshaUI.showModal(
              '导入校验未通过',
              '<p class="muted">该 JSON 文件不符合剧本包规范 v1.0，请检查以下问题：</p>' +
              '<ul style="padding-left:18px;color:#fca5a5;">' +
              check.errors.map((e) => '<li>' + E.escHtml(e) + '</li>').join('') +
              '</ul>'
            );
            return;
          }
          E.saveCustomScript(parsed);
          global.JubenshaUI.toast('已导入剧本：' + parsed.title);
          this.openScript(parsed.id);
        } catch (err) {
          global.JubenshaUI.toast('JSON 解析失败：' + err.message, true);
        }
      };
      reader.readAsText(file, 'utf-8');
    },

    settleVotes: function () {
      const culpritId = this.script.truth.culpritRoleId;
      const tally = {};
      this.filtered.activeRoles.forEach((r) => { tally[r.id] = 0; });
      let totalVotes = 0;
      Object.keys(this.state.votes).forEach((voterId) => {
        const targetId = this.state.votes[voterId];
        if (this.filtered.roleMap[voterId] && targetId && tally[targetId] !== undefined) {
          tally[targetId]++;
          totalVotes++;
        }
      });

      if (totalVotes === 0) {
        global.JubenshaUI.toast('请先录入至少一位玩家的投票对象', true);
        return;
      }

      // Undo previous bonus if already settled
      if (this.state.voteSettled) {
        Object.keys(this.state.voteBonusSnapshot || {}).forEach((rid) => {
          this.state.playerScores[rid] = (this.state.playerScores[rid] || 0) - this.state.voteBonusSnapshot[rid];
        });
        this.state.voteSettled = false;
        this.state.voteBonusSnapshot = {};
        this.saveSessionState();
        global.JubenshaUI.toast('已撤销上一轮指凶加分');
        this.render();
        return;
      }

      let maxVotes = 0;
      Object.keys(tally).forEach((rid) => {
        if (tally[rid] > maxVotes) maxVotes = tally[rid];
      });
      const topIds = Object.keys(tally).filter((rid) => tally[rid] === maxVotes && maxVotes > 0);
      const culpritCaught = topIds.includes(culpritId);

      const snapshot = {};
      Object.keys(this.state.votes).forEach((voterId) => {
        if (this.state.votes[voterId] === culpritId && this.filtered.roleMap[voterId]) {
          snapshot[voterId] = (snapshot[voterId] || 0) + 15;
        }
      });
      if (!culpritCaught && this.filtered.roleMap[culpritId]) {
        snapshot[culpritId] = (snapshot[culpritId] || 0) + 30;
      }

      Object.keys(snapshot).forEach((rid) => {
        this.state.playerScores[rid] = (this.state.playerScores[rid] || 0) + snapshot[rid];
      });
      this.state.voteBonusSnapshot = snapshot;
      this.state.voteSettled = true;
      this.saveSessionState();
      global.JubenshaUI.toast(
        culpritCaught ? '指凶结算完成：真凶被成功锁定！投对玩家各 +15 分' : '指凶结算完成：真凶成功逃脱，真凶 +30 分！'
      );
      this.render();
    },

    showQrModal: function () {
      const url = E.buildPlayerUrl(this.script.id, this.playerCount, this.roomCode);
      const svg = global.LocalQR.toSVG(url, 300, '#0b1020', '#ffffff');
      global.JubenshaUI.showModal(
        '扫码加入玩家手机端',
        '<div class="qr-panel">' +
          '<div class="qr-box">' + svg + '</div>' +
          '<div class="room-code-big">' + E.escHtml(this.roomCode) + '</div>' +
          '<p class="muted small">房间码 ' + E.escHtml(this.roomCode) + ' · 当前 ' + this.playerCount + ' 人局 · 请使用手机扫码后输入 DM 给出的 4 位角色口令</p>' +
          '<input class="input mono small" readonly value="' + E.escHtml(url) + '" onclick="this.select()">' +
          '<button class="btn btn-primary btn-block" id="modal-copy-url-btn">📋 一键复制玩家入口链接</button>' +
        '</div>'
      );
      const btn = document.getElementById('modal-copy-url-btn');
      if (btn) {
        btn.onclick = async () => {
          const ok = await E.copyText(url);
          global.JubenshaUI.toast(ok ? '已复制玩家链接！' : '请手动全选输入框复制', !ok);
        };
      }
    },

    showClueModal: function (clue) {
      const act = this.script.acts.find((a) => a.id === clue.actId);
      const showKeyBadge = this.currentActIdx === 4 && clue.isKey;
      global.JubenshaUI.showModal(
        clue.title,
        '<div class="row mb-2">' +
          '<span class="badge">📍 ' + E.escHtml(clue.location || '案发现场') + '</span>' +
          '<span class="badge badge-soft">' + E.escHtml(act ? act.title : clue.actId) + '</span>' +
          (showKeyBadge ? '<span class="badge badge-warn">⭐ 核心关键证据</span>' : '') +
        '</div>' +
        '<div class="narration-text" style="font-size:19px;">' + E.nl2p(clue.content) + '</div>',
        true
      );
    },

    render: function () {
      const app = document.getElementById('app');
      if (!app) return;
      if (this.view === 'hub') {
        app.innerHTML = this.renderHub();
        this.bindHubEvents();
      } else if (this.view === 'lobby') {
        app.innerHTML = this.renderLobby();
        this.bindLobbyEvents();
      } else {
        app.innerHTML = this.renderConsole();
        this.bindConsoleEvents();
      }
    },

    renderHub: function () {
      const cards = this.catalog.map((s) => {
        const range = s.playerRange ? (s.playerRange.min + '–' + s.playerRange.max + ' 人（推荐 ' + (s.playerRange.recommended || s.playerRange.max) + ' 人）') : '6–12 人';
        return (
          '<article class="script-card" style="--card-accent:' + E.escHtml(s.accent || '#00d4aa') + ';">' +
            '<div class="between">' +
              '<span class="badge" style="color:' + E.escHtml(s.accent || '#00d4aa') + ';border-color:' + E.escHtml(s.accent || '#00d4aa') + '55;background:' + E.escHtml(s.accent || '#00d4aa') + '1e;">' +
                E.escHtml(s.badge || '精品剧本') +
              '</span>' +
              (s.custom ? '<span class="badge badge-warn">本地导入</span>' : '') +
            '</div>' +
            '<div>' +
              '<h2 style="font-size:21px;margin-bottom:4px;">' + E.escHtml(s.title) + '</h2>' +
              '<p class="muted small">' + E.escHtml(s.subtitle || '') + '</p>' +
            '</div>' +
            '<div class="script-meta-row">' +
              '<span>⏱️ ' + E.escHtml(s.duration || '3–3.5 小时') + '</span>' +
              '<span>👥 ' + E.escHtml(range) + '</span>' +
            '</div>' +
            '<div class="tag-row">' +
              (s.tags || []).map((t) => '<span class="badge badge-soft">' + E.escHtml(t) + '</span>').join('') +
            '</div>' +
            '<div class="row mt-2" style="margin-top:auto;padding-top:8px;">' +
              '<button class="btn btn-primary" style="flex:1;" data-open-dm="' + E.escHtml(s.id) + '">🎬 大屏 DM 开局</button>' +
              '<button class="btn" data-open-player="' + E.escHtml(s.id) + '">📱 玩家加入</button>' +
            '</div>' +
          '</article>'
        );
      }).join('');

      return (
        '<div class="container">' +
          '<header class="hero-header">' +
            '<div>' +
              '<span class="badge mb-1">零后端 · 纯静态 · 多剧本通用引擎</span>' +
              '<h1>剧本杀大屏 DM & 手机玩家工作台</h1>' +
              '<p class="hero-sub">支持 6–12 人动态缩放、无性别角色、防剧透口令锁、分幕解锁、原生语音播报与算力机制计分。选择下方剧本开局，或导入任意自定义 JSON 剧本包。</p>' +
            '</div>' +
            '<div class="row">' +
              '<input type="file" id="import-json-input" accept=".json,application/json" class="hidden">' +
              '<button class="btn btn-accent" id="import-json-btn">📥 导入本地剧本 JSON</button>' +
              '<button class="btn" id="hub-player-join-btn">📱 我是玩家，输码加入</button>' +
            '</div>' +
          '</header>' +
          (this.catalog.length
            ? '<section class="script-grid">' + cards + '</section>'
            : '<div class="card"><p class="muted">暂未检测到内置剧本，请点击右上角「导入本地剧本 JSON」加载剧本文件。</p></div>') +
        '</div>'
      );
    },

    bindHubEvents: function () {
      const importBtn = document.getElementById('import-json-btn');
      const importInput = document.getElementById('import-json-input');
      if (importBtn && importInput) {
        importBtn.onclick = () => importInput.click();
        importInput.onchange = (e) => {
          const f = e.target.files && e.target.files[0];
          if (f) this.handleImportFile(f);
          importInput.value = '';
        };
      }
      const joinBtn = document.getElementById('hub-player-join-btn');
      if (joinBtn) {
        joinBtn.onclick = () => global.JubenshaApp.goPlayerJoin();
      }
      document.querySelectorAll('[data-open-dm]').forEach((btn) => {
        btn.onclick = () => this.openScript(btn.getAttribute('data-open-dm'));
      });
      document.querySelectorAll('[data-open-player]').forEach((btn) => {
        btn.onclick = () => global.JubenshaApp.goPlayerJoin(btn.getAttribute('data-open-player'));
      });
    },

    renderLobby: function () {
      const s = this.script;
      const f = this.filtered;
      const minP = (s.playerRange && s.playerRange.min) || 6;
      const maxP = (s.playerRange && s.playerRange.max) || s.roles.length;
      const playerUrl = E.buildPlayerUrl(s.id, this.playerCount, this.roomCode);
      const qrSvg = global.LocalQR.toSVG(playerUrl, 196, '#0b1020', '#ffffff');

      let pillsHtml = '';
      for (let i = minP; i <= maxP; i++) {
        pillsHtml += '<button class="count-pill' + (i === this.playerCount ? ' active' : '') + '" data-count="' + i + '">' + i + '人</button>';
      }

      const factionCards = f.factions.map((fac) => (
        '<div class="faction-mini" style="border-left-color:' + E.escHtml(fac.color) + ';">' +
          '<div class="between">' +
            '<span class="small" style="font-weight:700;">' + E.escHtml(fac.icon + ' ' + fac.name) + '</span>' +
            '<span class="faction-mini-count" style="color:' + E.escHtml(fac.color) + ';">' + fac.count + '</span>' +
          '</div>' +
          '<div class="muted" style="font-size:12px;margin-top:4px;">' + E.escHtml(fac.publicDesc) + '</div>' +
        '</div>'
      )).join('');

      const roleRows = f.activeRoles.map((r, idx) => {
        const fac = f.factionMap[r.factionId];
        const pin = this.codes.rolePins[r.id];
        const nick = this.state.nicknames[r.id] || '';
        return (
          '<tr>' +
            '<td class="mono muted">' + String(idx + 1).padStart(2, '0') + '</td>' +
            '<td>' +
              '<div style="font-weight:700;">' + E.escHtml(r.avatar + ' ' + r.codename) + '</div>' +
              '<div class="muted" style="font-size:12px;">' + E.escHtml(r.roleTag) + '</div>' +
            '</td>' +
            '<td>' +
              (this.factionsVisible && fac
                ? '<span class="badge" style="color:' + E.escHtml(fac.color) + ';border-color:' + E.escHtml(fac.color) + '55;background:' + E.escHtml(fac.color) + '1e;">' + E.escHtml(fac.icon + ' ' + fac.name) + '</span>'
                : '<span class="muted small">已隐藏（防剧透）</span>') +
            '</td>' +
            '<td style="min-width:130px;">' +
              '<input class="input" style="min-height:34px;padding:4px 9px;font-size:13px;" placeholder="同事昵称（选填）" data-nick-role="' + E.escHtml(r.id) + '" value="' + E.escHtml(nick) + '">' +
            '</td>' +
            '<td>' +
              '<div class="row" style="gap:6px;flex-wrap:nowrap;">' +
                '<span class="pin-chip" data-pin-val="' + E.escHtml(pin) + '">' + (this.pinsVisible ? E.escHtml(pin) : '••••') + '</span>' +
                '<button class="btn btn-sm" data-copy-role-pin="' + E.escHtml(r.id) + '" title="复制该角色口令">📋</button>' +
              '</div>' +
            '</td>' +
          '</tr>'
        );
      }).join('');

      return (
        '<div class="container">' +
          '<div class="topbar">' +
            '<div class="topbar-title">' +
              '<button class="btn btn-sm" id="lobby-back-hub">← 切换剧本</button>' +
              '<span class="badge">' + E.escHtml((s.theme && s.theme.badge) || '开局大厅') + '</span>' +
              '<h2 style="margin:0;font-size:20px;">' + E.escHtml(s.title) + '</h2>' +
            '</div>' +
            '<div class="topbar-actions">' +
              '<button class="btn btn-primary" id="lobby-start-console">🚀 进入控场台 · 开始序幕</button>' +
            '</div>' +
          '</div>' +

          '<div class="lobby-grid">' +
            '<div style="display:flex;flex-direction:column;gap:16px;">' +
              '<section class="card">' +
                '<div class="between">' +
                  '<div>' +
                    '<h3>1. 选择实际到场人数（动态裁剪角色与线索）</h3>' +
                    '<p class="muted small">当前已激活 <strong>' + f.activeRoles.length + '</strong> 名角色、<strong>' + f.activeClues.length + '</strong> 条无悬空线索，全员无性别限制。</p>' +
                  '</div>' +
                  '<span class="badge badge-ok">推荐 ' + (s.playerRange.recommended || 11) + ' 人</span>' +
                '</div>' +
                '<input type="range" id="lobby-count-slider" min="' + minP + '" max="' + maxP + '" value="' + this.playerCount + '" style="width:100%;accent-color:var(--accent);margin-top:8px;">' +
                '<div class="count-pills">' + pillsHtml + '</div>' +
                '<div class="faction-preview-grid">' + factionCards + '</div>' +
              '</section>' +

              '<section class="card">' +
                '<div class="between mb-2">' +
                  '<div>' +
                    '<h3>2. 角色分配与 4 位防误看口令（PIN）</h3>' +
                    '<p class="muted small">私发给对应同事即可登录手机端。投屏时建议隐藏口令与阵营防剧透。</p>' +
                  '</div>' +
                  '<div class="row">' +
                    '<button class="btn btn-sm" id="toggle-pins-btn">' + (this.pinsVisible ? '🙈 隐藏全部口令' : '👁️ 展开全部口令') + '</button>' +
                    '<button class="btn btn-sm" id="toggle-factions-btn">' + (this.factionsVisible ? '🙈 隐藏阵营' : '👁️ 查看阵营') + '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="table-wrap">' +
                  '<table class="role-table">' +
                    '<thead><tr><th>#</th><th>角色与人设</th><th>阵营</th><th>同事昵称</th><th>4位口令</th></tr></thead>' +
                    '<tbody>' + roleRows + '</tbody>' +
                  '</table>' +
                '</div>' +
              '</section>' +
            '</div>' +

            '<aside style="display:flex;flex-direction:column;gap:16px;">' +
              '<section class="card qr-panel">' +
                '<div class="between" style="width:100%;">' +
                  '<h3>3. 房间码与玩家手机入口</h3>' +
                  '<button class="btn btn-sm" id="reroll-room-btn">🎲 随机换码</button>' +
                '</div>' +
                '<div class="row" style="width:100%;">' +
                  '<input class="input mono" id="room-code-input" maxlength="4" value="' + E.escHtml(this.roomCode) + '" style="text-align:center;font-size:22px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;">' +
                  '<button class="btn btn-accent" id="apply-room-btn">应用</button>' +
                '</div>' +
                '<div class="qr-box" id="lobby-qr-box" title="点击放大二维码">' + qrSvg + '</div>' +
                '<div class="muted small">点击二维码可全屏放大供会议室扫码</div>' +
                '<input class="input mono small" readonly value="' + E.escHtml(playerUrl) + '" onclick="this.select()">' +
                '<div class="row" style="width:100%;">' +
                  '<button class="btn btn-primary" style="flex:1;" id="copy-player-url-btn">📋 复制玩家链接</button>' +
                  '<a class="btn" href="' + E.escHtml(playerUrl) + '" target="_blank" rel="noopener">🔗 预览玩家端</a>' +
                '</div>' +
              '</section>' +

              '<section class="card">' +
                '<h3>剧情简介</h3>' +
                '<p class="soft small">' + E.escHtml(s.summary || '') + '</p>' +
                '<details class="mt-2">' +
                  '<summary class="small muted" style="cursor:pointer;font-weight:600;">🔑 查看本局各幕解锁码（仅 DM 可见）</summary>' +
                  '<div class="row mt-1" style="gap:8px;">' +
                    ['act1', 'act2', 'act3', 'act4'].map((aid, i) => (
                      '<div class="card-subtle" style="flex:1;min-width:110px;padding:8px 10px;text-align:center;">' +
                        '<div class="muted" style="font-size:11px;">' + ['第一幕', '第二幕', '第三幕', '复盘'][i] + '</div>' +
                        '<div class="mono" style="font-size:18px;font-weight:800;color:var(--accent);">' + E.escHtml(this.codes.actCodes[aid]) + '</div>' +
                      '</div>'
                    )).join('') +
                  '</div>' +
                '</details>' +
                '<button class="btn btn-primary btn-lg btn-block mt-3" id="lobby-start-console-bottom">🚀 一切就绪 · 进入逐幕控场台</button>' +
              '</section>' +
            '</aside>' +
          '</div>' +
        '</div>'
      );
    },

    bindLobbyEvents: function () {
      document.getElementById('lobby-back-hub').onclick = () => this.openHub();
      const enterConsole = () => {
        this.view = 'console';
        this.currentActIdx = 0;
        this.activeTab = 'console';
        this.syncTimerToCurrentAct(true);
        this.render();
      };
      document.getElementById('lobby-start-console').onclick = enterConsole;
      document.getElementById('lobby-start-console-bottom').onclick = enterConsole;

      const setCount = (n) => {
        this.playerCount = parseInt(n, 10);
        this.rebuildSession();
        this.render();
      };
      document.getElementById('lobby-count-slider').onchange = (e) => setCount(e.target.value);
      document.querySelectorAll('[data-count]').forEach((btn) => {
        btn.onclick = () => setCount(btn.getAttribute('data-count'));
      });

      document.getElementById('toggle-pins-btn').onclick = () => {
        this.pinsVisible = !this.pinsVisible;
        this.render();
      };
      document.getElementById('toggle-factions-btn').onclick = () => {
        this.factionsVisible = !this.factionsVisible;
        this.render();
      };

      const applyRoom = (newCode) => {
        this.roomCode = E.normalizeRoomCode(newCode);
        E.Storage.set('jubensha_last_room_v1:' + this.script.id, this.roomCode);
        this.rebuildSession();
        this.render();
      };
      document.getElementById('reroll-room-btn').onclick = () => applyRoom(E.randomRoomCode());
      document.getElementById('apply-room-btn').onclick = () => {
        const val = document.getElementById('room-code-input').value;
        applyRoom(val);
        global.JubenshaUI.toast('房间码已更新为 ' + this.roomCode);
      };

      document.getElementById('lobby-qr-box').onclick = () => this.showQrModal();
      document.getElementById('copy-player-url-btn').onclick = async () => {
        const url = E.buildPlayerUrl(this.script.id, this.playerCount, this.roomCode);
        const ok = await E.copyText(url);
        global.JubenshaUI.toast(ok ? '玩家链接已复制！' : '复制失败，请手动复制输入框链接', !ok);
      };

      document.querySelectorAll('[data-nick-role]').forEach((inp) => {
        inp.oninput = () => {
          const rid = inp.getAttribute('data-nick-role');
          this.state.nicknames[rid] = inp.value.trim();
          this.saveSessionState();
        };
      });

      document.querySelectorAll('[data-copy-role-pin]').forEach((btn) => {
        btn.onclick = async () => {
          const rid = btn.getAttribute('data-copy-role-pin');
          const role = this.filtered.roleMap[rid];
          const pin = this.codes.rolePins[rid];
          const url = E.buildPlayerUrl(this.script.id, this.playerCount, this.roomCode);
          const msg = '【' + this.script.title + '】你的角色是：' + role.codename + '，角色口令：' + pin + '，玩家入口：' + url;
          const ok = await E.copyText(msg);
          global.JubenshaUI.toast(ok ? '已复制 ' + role.codename + ' 的口令信息' : '口令：' + pin);
        };
      });
    },

    renderConsole: function () {
      const s = this.script;
      const act = s.acts[this.currentActIdx];
      const actCode = this.codes.actCodes[act.id];
      const checklistDone = this.state.checklists[act.id] || {};
      const checklistTotal = (act.dmChecklist || []).length;
      const checklistCheckedCount = (act.dmChecklist || []).filter((_, i) => checklistDone[i]).length;

      const stepperHtml = s.acts.map((a, idx) => {
        const cls = idx === this.currentActIdx ? ' active' : idx < this.currentActIdx ? ' done' : '';
        return (
          '<button class="act-step-btn' + cls + '" data-act-idx="' + idx + '">' +
            '<span class="act-step-idx">' + ['序幕', '第一幕', '第二幕', '第三幕', '复盘'][idx] + ' · ' + a.durationMin + 'm</span>' +
            '<span class="act-step-name">' + E.escHtml(a.title.replace(/^[^·]+·\s*/, '')) + '</span>' +
          '</button>'
        );
      }).join('');

      const unlockPublicCount = this.filtered.activeClues.filter((c) => c.scope === 'public' && E.ACT_IDS.indexOf(c.actId) <= this.currentActIdx).length;

      let mainContent = '';
      if (this.activeTab === 'console') mainContent = this.renderConsoleNarrationTab(act);
      else if (this.activeTab === 'clues') mainContent = this.renderConsoleCluesTab();
      else if (this.activeTab === 'mechanic') mainContent = this.renderConsoleMechanicTab();
      else mainContent = this.renderConsoleRevealTab();

      return (
        '<div class="container">' +
          '<div class="topbar">' +
            '<div class="topbar-title">' +
              '<button class="btn btn-sm" id="console-back-lobby">← 大厅</button>' +
              '<h2 style="margin:0;font-size:19px;">' + E.escHtml(s.title) + '</h2>' +
              '<span class="badge mono">房间 ' + E.escHtml(this.roomCode) + '</span>' +
              '<span class="badge badge-soft">' + this.playerCount + ' 人局</span>' +
            '</div>' +
            '<div class="topbar-actions">' +
              '<button class="btn btn-sm" id="console-qr-btn">📱 扫码入口</button>' +
              '<button class="btn btn-sm btn-danger" id="console-reset-btn">🗑️ 重置计分与投票</button>' +
            '</div>' +
          '</div>' +

          '<nav class="act-stepper" aria-label="幕次进度">' + stepperHtml + '</nav>' +

          '<section class="unlock-banner">' +
            '<div>' +
              '<div class="row">' +
                '<span class="badge">当前进度</span>' +
                '<span class="muted small">建议时长 ' + act.durationMin + ' 分钟</span>' +
              '</div>' +
              '<h2 style="margin:6px 0 0;font-size:23px;">' + E.escHtml(act.title) + '</h2>' +
            '</div>' +
            (actCode
              ? '<div class="row">' +
                  '<div class="unlock-code-pill">' +
                    '<span class="small muted">本幕玩家解锁码</span>' +
                    '<span class="unlock-code-value" id="dm-current-unlock-code">' + E.escHtml(actCode) + '</span>' +
                  '</div>' +
                  '<button class="btn btn-accent" id="copy-act-code-btn">📋 复制</button>' +
                '</div>'
              : '<div class="unlock-code-pill"><span class="small muted">序幕默认开放 · 房间码</span><span class="unlock-code-value">' + E.escHtml(this.roomCode) + '</span></div>') +
          '</section>' +

          '<div class="console-grid">' +
            '<main>' +
              '<div class="subtabs">' +
                '<button class="subtab' + (this.activeTab === 'console' ? ' active' : '') + '" data-subtab="console">🎙️ 控场与旁白</button>' +
                '<button class="subtab' + (this.activeTab === 'clues' ? ' active' : '') + '" data-subtab="clues">🔎 公开线索墙 (' + unlockPublicCount + ')</button>' +
                '<button class="subtab' + (this.activeTab === 'mechanic' ? ' active' : '') + '" data-subtab="mechanic">⚖️ 机制计分与指凶投票</button>' +
                '<button class="subtab' + (this.activeTab === 'reveal' ? ' active' : '') + '" data-subtab="reveal">🏆 终局复盘揭晓</button>' +
              '</div>' +
              mainContent +
              '<div class="between mt-3">' +
                '<button class="btn" id="prev-act-btn"' + (this.currentActIdx === 0 ? ' disabled' : '') + '>← 上一幕</button>' +
                '<button class="btn btn-primary" id="next-act-btn"' + (this.currentActIdx === s.acts.length - 1 ? ' disabled' : '') + '>推进到下一幕 →</button>' +
              '</div>' +
            '</main>' +

            '<aside style="display:flex;flex-direction:column;gap:16px;">' +
              '<section class="card">' +
                '<div class="between">' +
                  '<h3 style="margin:0;">⏱️ 阶段倒计时</h3>' +
                  '<button class="btn btn-sm" id="timer-sound-btn">' + (this.timer.soundOn ? '🔔 音效开' : '🔕 静音') + '</button>' +
                '</div>' +
                '<div id="dm-timer-display" class="timer-display' +
                  (this.timer.secondsLeft === 0 ? ' finished' : this.timer.secondsLeft <= 60 ? ' warning' : '') +
                  '">' + this.formatTime(this.timer.secondsLeft) + '</div>' +
                '<div class="timer-controls">' +
                  '<button class="btn btn-primary btn-sm" id="dm-timer-toggle">' + (this.timer.running ? '⏸️ 暂停' : '▶️ 开始') + '</button>' +
                  '<button class="btn btn-sm" id="dm-timer-reset">↺ 重置</button>' +
                  '<button class="btn btn-sm" data-timer-delta="-60">-1分</button>' +
                  '<button class="btn btn-sm" data-timer-delta="60">+1分</button>' +
                  '<button class="btn btn-sm" data-timer-delta="300">+5分</button>' +
                '</div>' +
              '</section>' +

              '<section class="card">' +
                '<div class="between">' +
                  '<h3 style="margin:0;">✅ 本幕 DM 操作清单</h3>' +
                  '<span class="badge badge-soft">' + checklistCheckedCount + '/' + checklistTotal + '</span>' +
                '</div>' +
                '<ul class="checklist">' +
                  (act.dmChecklist || []).map((item, idx) => {
                    const checked = !!checklistDone[idx];
                    return (
                      '<li class="checklist-item' + (checked ? ' checked' : '') + '">' +
                        '<input type="checkbox" data-check-idx="' + idx + '"' + (checked ? ' checked' : '') + '>' +
                        '<span>' + E.escHtml(item) + '</span>' +
                      '</li>'
                    );
                  }).join('') +
                '</ul>' +
              '</section>' +

              '<section class="card">' +
                '<details>' +
                  '<summary class="small" style="cursor:pointer;font-weight:700;">🔑 角色口令速查（防剧透折叠）</summary>' +
                  '<div class="mt-2" style="display:flex;flex-direction:column;gap:6px;">' +
                    this.filtered.activeRoles.map((r) => (
                      '<div class="between small">' +
                        '<span>' + E.escHtml(r.avatar + ' ' + this.shortName(r.id)) + '</span>' +
                        '<span class="mono" style="color:var(--accent);font-weight:700;">' + E.escHtml(this.codes.rolePins[r.id]) + '</span>' +
                      '</div>'
                    )).join('') +
                  '</div>' +
                '</details>' +
              '</section>' +
            '</aside>' +
          '</div>' +
        '</div>'
      );
    },

    renderConsoleNarrationTab: function (act) {
      const mech = act.mechanic || {};
      const items = Array.isArray(mech.items) ? mech.items : [];
      return (
        '<div style="display:flex;flex-direction:column;gap:16px;">' +
          '<section class="card">' +
            '<div class="between">' +
              '<h3 style="margin:0;">🎙️ DM 朗读旁白</h3>' +
              '<span class="muted small" id="tts-status-text">' +
                (E.TTS.supported ? (E.TTS.speaking ? (E.TTS.paused ? '已暂停' : '正在语音播报...') : '原生语音就绪') : '当前浏览器不支持原生语音播报，可直接人工朗读') +
              '</span>' +
            '</div>' +
            '<div class="narration-text">' + E.nl2p(act.dmNarration) + '</div>' +
            '<div class="tts-bar">' +
              '<button class="btn btn-accent btn-sm" id="tts-play-btn"' + (!E.TTS.supported ? ' disabled' : '') + '>🔊 语音播报</button>' +
              '<button class="btn btn-sm" id="tts-pause-btn"' + (!E.TTS.supported ? ' disabled' : '') + '>⏸️ 暂停/继续</button>' +
              '<button class="btn btn-sm" id="tts-stop-btn"' + (!E.TTS.supported ? ' disabled' : '') + '>⏹️ 停止</button>' +
              '<label class="row small muted" style="gap:6px;margin-left:auto;">语速' +
                '<select class="select" id="tts-rate-select" style="width:auto;min-height:32px;padding:3px 8px;">' +
                  [0.85, 1.0, 1.15, 1.3].map((r) => '<option value="' + r + '"' + (E.TTS.rate === r ? ' selected' : '') + '>' + r + 'x</option>').join('') +
                '</select>' +
              '</label>' +
            '</div>' +
          '</section>' +

          '<section class="card">' +
            '<h3>📰 本幕公开背景</h3>' +
            '<div class="soft">' + E.nl2p(act.publicBrief) + '</div>' +
          '</section>' +

          (mech.title
            ? '<section class="card">' +
                '<div class="between">' +
                  '<h3 style="margin:0;">🧩 本幕机制：' + E.escHtml(mech.title) + '</h3>' +
                  (this.currentActIdx === 2 || this.currentActIdx === 3
                    ? '<button class="btn btn-accent btn-sm" data-jump-tab="mechanic">打开计分与投票面板 →</button>'
                    : '') +
                '</div>' +
                '<div class="soft mt-1">' + E.nl2p(mech.instructions) + '</div>' +
                (items.length
                  ? '<div class="mechanic-items">' +
                      items.map((it) => (
                        '<div class="mechanic-item">' +
                          '<div class="between">' +
                            '<strong>' + E.escHtml(it.name) + '</strong>' +
                            (Number(it.basePoints) > 0 ? '<span class="badge">+' + E.escHtml(it.basePoints) + '分</span>' : '') +
                          '</div>' +
                          '<div class="muted small">' + E.escHtml(it.desc) + '</div>' +
                        '</div>'
                      )).join('') +
                    '</div>'
                  : '') +
              '</section>'
            : '') +
        '</div>'
      );
    },

    renderConsoleCluesTab: function () {
      const unlocked = this.filtered.activeClues.filter((c) => c.scope === 'public' && E.ACT_IDS.indexOf(c.actId) <= this.currentActIdx);
      const locations = Array.from(new Set(unlocked.map((c) => c.location || '其他地点')));
      const curActId = this.script.acts[this.currentActIdx].id;

      const shown = unlocked.filter((c) => {
        if (this.clueLocFilter !== 'ALL' && (c.location || '其他地点') !== this.clueLocFilter) return false;
        if (this.clueOnlyCurrentAct && c.actId !== curActId) return false;
        return true;
      });

      return (
        '<section class="card">' +
          '<div class="between mb-2">' +
            '<div>' +
              '<h3 style="margin:0;">🔎 公开线索墙（点击卡片可放大投屏）</h3>' +
              '<p class="muted small">已自动按 ' + this.playerCount + ' 人局裁剪并汇总截至当前幕的所有公开线索。</p>' +
            '</div>' +
            '<button class="btn btn-sm' + (this.clueOnlyCurrentAct ? ' btn-accent' : '') + '" id="clue-cur-act-toggle">' +
              (this.clueOnlyCurrentAct ? '✨ 仅看本幕新增' : '查看全部已解锁') +
            '</button>' +
          '</div>' +

          '<div class="row mb-2">' +
            '<button class="btn btn-sm' + (this.clueLocFilter === 'ALL' ? ' btn-accent' : '') + '" data-loc-filter="ALL">全部地点 (' + unlocked.length + ')</button>' +
            locations.map((loc) => (
              '<button class="btn btn-sm' + (this.clueLocFilter === loc ? ' btn-accent' : '') + '" data-loc-filter="' + E.escHtml(loc) + '">📍 ' + E.escHtml(loc) + '</button>'
            )).join('') +
          '</div>' +

          (shown.length
            ? '<div class="clue-grid">' +
                shown.map((c) => {
                  const isNew = c.actId === curActId;
                  return (
                    '<article class="clue-card clickable" data-open-clue="' + E.escHtml(c.id) + '">' +
                      '<div class="clue-meta">' +
                        '<span>📍 ' + E.escHtml(c.location || '现场') + '</span>' +
                        (isNew ? '<span class="badge">本幕新增</span>' : '<span class="badge badge-soft">' + E.escHtml(c.actId.toUpperCase()) + '</span>') +
                      '</div>' +
                      '<h4 style="margin:0;font-size:16px;">' + E.escHtml(c.title) + '</h4>' +
                      '<p class="soft small" style="display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;">' + E.escHtml(c.content) + '</p>' +
                    '</article>'
                  );
                }).join('') +
              '</div>'
            : '<div class="card-subtle muted">当前幕次或筛选条件下暂无已解锁的公开线索（首轮公开线索将在第一幕解锁）。</div>') +
        '</section>'
      );
    },

    renderConsoleMechanicTab: function () {
      // Collect scorable mechanic items from current act if any item awards >0 pts, else fall back to act2
      const curAct = this.script.acts[this.currentActIdx];
      const act2 = this.script.acts[2];
      const hasScorable = (m) => !!(m && m.items && m.items.some((it) => Number(it.basePoints) > 0));
      const mechSource = hasScorable(curAct.mechanic)
        ? curAct.mechanic
        : (hasScorable(act2 && act2.mechanic) ? act2.mechanic : null);

      const factionOptions = this.filtered.factions.map((fac) => (
        '<option value="' + E.escHtml(fac.id) + '">' + E.escHtml(fac.icon + ' ' + fac.name) + '</option>'
      )).join('');

      // Vote tally
      const tally = {};
      this.filtered.activeRoles.forEach((r) => { tally[r.id] = 0; });
      let totalVotes = 0;
      Object.keys(this.state.votes).forEach((vid) => {
        const tid = this.state.votes[vid];
        if (this.filtered.roleMap[vid] && tid && tally[tid] !== undefined) {
          tally[tid]++;
          totalVotes++;
        }
      });
      const sortedSuspects = this.filtered.activeRoles.slice().sort((a, b) => (tally[b.id] || 0) - (tally[a.id] || 0));

      return (
        '<div style="display:flex;flex-direction:column;gap:16px;">' +
          (mechSource
            ? '<section class="card">' +
                '<h3>🎯 议题 / 拍品快速授分：' + E.escHtml(mechSource.title) + '</h3>' +
                '<p class="muted small">' + E.escHtml(mechSource.instructions || '') + '</p>' +
                '<div class="mechanic-items">' +
                  mechSource.items.map((it) => {
                    const winnerFid = this.state.awardedItems[it.id] || '';
                    const winnerFac = winnerFid ? this.filtered.factionMap[winnerFid] : null;
                    return (
                      '<div class="mechanic-item">' +
                        '<div class="between">' +
                          '<strong>' + E.escHtml(it.name) + '</strong>' +
                          '<span class="badge">+' + it.basePoints + '分</span>' +
                        '</div>' +
                        '<div class="muted small">' + E.escHtml(it.desc) + '</div>' +
                        (winnerFac
                          ? '<div class="between mt-1">' +
                              '<span class="badge badge-ok">已归属：' + E.escHtml(winnerFac.icon + ' ' + winnerFac.name) + '</span>' +
                              '<button class="btn btn-sm" data-unaward-item="' + E.escHtml(it.id) + '" data-pts="' + it.basePoints + '">撤销</button>' +
                            '</div>'
                          : '<div class="row mt-1">' +
                              '<select class="select" style="flex:1;min-height:34px;padding:4px 8px;font-size:13px;" id="award-sel-' + E.escHtml(it.id) + '">' + factionOptions + '</select>' +
                              '<button class="btn btn-accent btn-sm" data-award-item="' + E.escHtml(it.id) + '" data-pts="' + it.basePoints + '">加分</button>' +
                            '</div>') +
                      '</div>'
                    );
                  }).join('') +
                '</div>' +
              '</section>'
            : '') +

          '<section class="card">' +
            '<h3>📊 阵营与个人实时计分板</h3>' +
            '<div class="mb-2">' +
              this.filtered.factions.map((fac) => {
                const sc = this.state.factionScores[fac.id] || 0;
                const memberSum = fac.roles.reduce((acc, r) => acc + (this.state.playerScores[r.id] || 0), 0);
                return (
                  '<div class="score-row" style="border-left:4px solid ' + E.escHtml(fac.color) + ';">' +
                    '<div>' +
                      '<strong>' + E.escHtml(fac.icon + ' ' + fac.name) + '</strong>' +
                      '<div class="muted" style="font-size:12px;">阵营直得分 ' + sc + ' · 成员累计 ' + memberSum + ' · 合计 <strong>' + (sc + memberSum) + '</strong></div>' +
                    '</div>' +
                    '<div class="row" style="gap:5px;">' +
                      '<button class="btn btn-sm" data-fscore="' + E.escHtml(fac.id) + '" data-delta="-5">-5</button>' +
                      '<button class="btn btn-sm" data-fscore="' + E.escHtml(fac.id) + '" data-delta="5">+5</button>' +
                      '<button class="btn btn-sm btn-accent" data-fscore="' + E.escHtml(fac.id) + '" data-delta="10">+10</button>' +
                      '<button class="btn btn-sm btn-accent" data-fscore="' + E.escHtml(fac.id) + '" data-delta="20">+20</button>' +
                      '<span class="score-num">' + sc + '</span>' +
                    '</div>' +
                  '</div>'
                );
              }).join('') +
            '</div>' +

            '<h4 class="mt-2 muted">个人得分（主支线 / 技能 / 破冰 / 指凶加分）</h4>' +
            this.filtered.activeRoles.map((r) => {
              const sc = this.state.playerScores[r.id] || 0;
              return (
                '<div class="score-row">' +
                  '<div style="min-width:160px;">' +
                    '<strong>' + E.escHtml(r.avatar + ' ' + this.displayName(r.id)) + '</strong>' +
                  '</div>' +
                  '<div class="row" style="gap:5px;">' +
                    '<button class="btn btn-sm" data-pscore="' + E.escHtml(r.id) + '" data-delta="-5">-5</button>' +
                    '<button class="btn btn-sm" data-pscore="' + E.escHtml(r.id) + '" data-delta="5">+5</button>' +
                    '<button class="btn btn-sm btn-accent" data-pscore="' + E.escHtml(r.id) + '" data-delta="10">+10</button>' +
                    '<button class="btn btn-sm btn-accent" data-pscore="' + E.escHtml(r.id) + '" data-delta="15">+15</button>' +
                    '<span class="score-num">' + sc + '</span>' +
                  '</div>' +
                '</div>'
              );
            }).join('') +
          '</section>' +

          '<section class="card">' +
            '<div class="between mb-2">' +
              '<div>' +
                '<h3 style="margin:0;">🗳️ 终局指凶投票录入器</h3>' +
                '<p class="muted small">已录入 ' + totalVotes + ' / ' + this.filtered.activeRoles.length + ' 票。结算后系统自动核算投中加分（+15）或凶手逃脱加分（+30）。</p>' +
              '</div>' +
              '<button class="btn ' + (this.state.voteSettled ? 'btn-danger' : 'btn-primary') + '" id="settle-votes-btn">' +
                (this.state.voteSettled ? '↺ 撤销指凶结算' : '⚖️ 一键结算指凶得分') +
              '</button>' +
            '</div>' +

            '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;">' +
              this.filtered.activeRoles.map((voter) => {
                const chosen = this.state.votes[voter.id] || '';
                return (
                  '<div class="card-subtle" style="padding:10px 12px;">' +
                    '<div class="small" style="font-weight:700;margin-bottom:6px;">' + E.escHtml(voter.avatar + ' ' + this.shortName(voter.id)) + ' 投给：</div>' +
                    '<select class="select" style="min-height:36px;padding:4px 9px;font-size:13px;" data-voter="' + E.escHtml(voter.id) + '"' + (this.state.voteSettled ? ' disabled' : '') + '>' +
                      '<option value="">-- 未投票 --</option>' +
                      this.filtered.activeRoles.map((target) => (
                        '<option value="' + E.escHtml(target.id) + '"' + (chosen === target.id ? ' selected' : '') + '>' +
                          E.escHtml(target.avatar + ' ' + this.shortName(target.id)) +
                        '</option>'
                      )).join('') +
                    '</select>' +
                  '</div>'
                );
              }).join('') +
            '</div>' +

            '<div class="mt-3">' +
              '<h4 class="muted">实时得票统计</h4>' +
              sortedSuspects.filter((r) => tally[r.id] > 0).map((r) => {
                const pct = totalVotes ? Math.round((tally[r.id] / totalVotes) * 100) : 0;
                return (
                  '<div class="mb-1">' +
                    '<div class="between small">' +
                      '<span>' + E.escHtml(r.avatar + ' ' + this.displayName(r.id)) + '</span>' +
                      '<span class="mono" style="color:var(--accent);font-weight:700;">' + tally[r.id] + ' 票 (' + pct + '%)</span>' +
                    '</div>' +
                    '<div class="vote-bar-track"><div class="vote-bar-fill" style="width:' + pct + '%;"></div></div>' +
                  '</div>'
                );
              }).join('') +
              (totalVotes === 0 ? '<p class="muted small">暂未录入投票</p>' : '') +
            '</div>' +
          '</section>' +
        '</div>'
      );
    },

    renderConsoleRevealTab: function () {
      const truth = this.script.truth;
      const culprit = this.filtered.roleMap[truth.culpritRoleId] || this.script.roles.find((r) => r.id === truth.culpritRoleId);
      const step = this.state.revealStep || 0;

      // Vote verdict
      const tally = {};
      this.filtered.activeRoles.forEach((r) => { tally[r.id] = 0; });
      let totalVotes = 0;
      Object.keys(this.state.votes).forEach((vid) => {
        const tid = this.state.votes[vid];
        if (this.filtered.roleMap[vid] && tid && tally[tid] !== undefined) {
          tally[tid]++;
          totalVotes++;
        }
      });
      let maxVotes = 0;
      Object.values(tally).forEach((v) => { if (v > maxVotes) maxVotes = v; });
      const topIds = Object.keys(tally).filter((rid) => tally[rid] === maxVotes && maxVotes > 0);
      const culpritCaught = topIds.includes(truth.culpritRoleId);

      // Faction rankings
      const rankedFactions = this.filtered.factions.map((fac) => {
        const direct = this.state.factionScores[fac.id] || 0;
        const members = fac.roles.reduce((a, r) => a + (this.state.playerScores[r.id] || 0), 0);
        return { fac: fac, direct: direct, members: members, total: direct + members };
      }).sort((a, b) => b.total - a.total);

      const rankedPlayers = this.filtered.activeRoles.map((r) => ({
        role: r,
        score: this.state.playerScores[r.id] || 0,
        votedCorrect: this.state.votes[r.id] === truth.culpritRoleId
      })).sort((a, b) => b.score - a.score);

      const keyClues = (truth.keyEvidenceIds || [])
        .map((cid) => this.filtered.clueMap[cid])
        .filter(Boolean);

      return (
        '<div style="display:flex;flex-direction:column;gap:16px;">' +
          '<section class="card">' +
            '<div class="between mb-2">' +
              '<h3 style="margin:0;">🎬 终局分步揭晓控制台</h3>' +
              '<button class="btn btn-sm btn-accent" id="reveal-all-btn">✨ 全部展开</button>' +
            '</div>' +
            '<div class="reveal-steps">' +
              [
                '① 揭晓真凶',
                '② 案情还原与关键证据',
                '③ 阵营与个人排行榜',
                '④ 趣味颁奖礼'
              ].map((label, idx) => (
                '<button class="btn ' + (step >= idx + 1 ? 'btn-primary' : '') + '" data-reveal-step="' + (idx + 1) + '">' + label + '</button>'
              )).join('') +
            '</div>' +
            (step === 0
              ? '<div class="card-subtle muted">点击上方「① 揭晓真凶」开始大屏逐项揭晓！建议先让玩家把手机解锁到第四幕。</div>'
              : '') +
          '</section>' +

          (step >= 1
            ? '<section class="culprit-reveal-hero">' +
                '<span class="badge badge-danger mb-1">真凶水落石出</span>' +
                '<div class="culprit-avatar-xl">' + E.escHtml(culprit ? culprit.avatar : '🕵️') + '</div>' +
                '<h2 style="font-size:28px;margin-bottom:6px;">真凶：' + E.escHtml(culprit ? this.displayName(culprit.id) : truth.culpritRoleId) + '</h2>' +
                '<p style="font-size:20px;font-weight:700;color:var(--accent);margin-bottom:10px;">' + E.escHtml(truth.headline) + '</p>' +
                (culprit ? '<p class="soft" style="max-width:680px;margin:0 auto 12px;">' + E.escHtml(culprit.secretIdentity) + '</p>' : '') +
                (totalVotes > 0
                  ? '<span class="badge ' + (culpritCaught ? 'badge-ok' : 'badge-warn') + '" style="font-size:14px;padding:6px 14px;">' +
                      (culpritCaught ? '🎉 全员破案成功！（真凶获得最高票 ' + (tally[truth.culpritRoleId] || 0) + ' 票）' : '😈 真凶金蝉脱壳！（仅获 ' + (tally[truth.culpritRoleId] || 0) + ' 票，未列第一）') +
                    '</span>'
                  : '<span class="badge badge-soft">尚未在投票器录入指凶票</span>') +
              '</section>'
            : '') +

          (step >= 2
            ? '<section class="card">' +
                '<h3>📜 完整案情时间线与手法还原</h3>' +
                '<div class="narration-text" style="font-size:15.5px;">' + E.nl2p(truth.fullStory) + '</div>' +
                '<h4 class="mt-3">⭐ 锁定真凶的关键证据链 (' + keyClues.length + ' 条)</h4>' +
                '<div class="clue-grid mt-1">' +
                  keyClues.map((c) => (
                    '<article class="clue-card key-highlight clickable" data-open-clue="' + E.escHtml(c.id) + '">' +
                      '<div class="clue-meta"><span>📍 ' + E.escHtml(c.location) + '</span><span class="badge badge-warn">关键证据</span></div>' +
                      '<h4 style="margin:0;">' + E.escHtml(c.title) + '</h4>' +
                      '<p class="soft small">' + E.escHtml(c.content) + '</p>' +
                    '</article>'
                  )).join('') +
                '</div>' +
              '</section>'
            : '') +

          (step >= 3
            ? '<section class="card">' +
                '<h3>🏆 阵营最终排行榜与秘密目标揭晓</h3>' +
                rankedFactions.map((item, idx) => (
                  '<div class="score-row" style="border-left:5px solid ' + E.escHtml(item.fac.color) + ';align-items:flex-start;">' +
                    '<div style="flex:1;">' +
                      '<div class="row">' +
                        '<span class="badge">#' + (idx + 1) + '</span>' +
                        '<strong>' + E.escHtml(item.fac.icon + ' ' + item.fac.name) + '</strong>' +
                      '</div>' +
                      '<div class="muted small mt-1">秘密目标：' + E.escHtml(item.fac.secretGoal) + '</div>' +
                      '<div class="muted" style="font-size:12px;margin-top:3px;">阵营直得分 ' + item.direct + ' + 成员累计 ' + item.members + '</div>' +
                    '</div>' +
                    '<div class="score-num" style="font-size:26px;">' + item.total + '</div>' +
                  '</div>'
                )).join('') +

                '<h4 class="mt-3">🎖️ 个人积分榜</h4>' +
                rankedPlayers.map((p, idx) => (
                  '<div class="score-row">' +
                    '<div class="row">' +
                      '<span class="mono muted" style="min-width:24px;">#' + (idx + 1) + '</span>' +
                      '<strong>' + E.escHtml(p.role.avatar + ' ' + this.displayName(p.role.id)) + '</strong>' +
                      (p.role.isCulprit ? '<span class="badge badge-danger">真凶</span>' : '') +
                      (p.votedCorrect ? '<span class="badge badge-ok">指凶命中</span>' : '') +
                    '</div>' +
                    '<span class="score-num">' + p.score + '</span>' +
                  '</div>'
                )).join('') +

                '<div class="card-subtle mt-2">' +
                  '<strong class="small">计分规则参考：</strong>' +
                  '<ul class="small muted" style="margin:6px 0 0;padding-left:18px;">' +
                    (truth.factionScoringRules || []).map((rule) => '<li>' + E.escHtml(rule) + '</li>').join('') +
                  '</ul>' +
                '</div>' +
              '</section>'
            : '') +

          (step >= 4
            ? '<section class="card">' +
                '<h3>🎉 趣味颁奖礼（现场投票颁给同事）</h3>' +
                '<div class="award-grid mt-2">' +
                  (truth.awards || []).map((aw, idx) => {
                    const winner = this.state.awardWinners[idx] || '';
                    return (
                      '<div class="award-card">' +
                        '<div class="badge badge-warn mb-1">🏅 特别荣誉</div>' +
                        '<h4 style="font-size:18px;">' + E.escHtml(aw.title) + '</h4>' +
                        '<p class="soft small">' + E.escHtml(aw.desc) + '</p>' +
                        '<select class="select mt-2" style="min-height:36px;font-size:13px;" data-award-idx="' + idx + '">' +
                          '<option value="">-- 选择获奖同事 --</option>' +
                          this.filtered.activeRoles.map((r) => (
                            '<option value="' + E.escHtml(r.id) + '"' + (winner === r.id ? ' selected' : '') + '>' +
                              E.escHtml(r.avatar + ' ' + this.displayName(r.id)) +
                            '</option>'
                          )).join('') +
                        '</select>' +
                      '</div>'
                    );
                  }).join('') +
                '</div>' +
              '</section>'
            : '') +
        '</div>'
      );
    },

    bindConsoleEvents: function () {
      const act = this.script.acts[this.currentActIdx];

      document.getElementById('console-back-lobby').onclick = () => {
        this.stopTimer();
        E.TTS.stop();
        this.view = 'lobby';
        this.render();
      };
      document.getElementById('console-qr-btn').onclick = () => this.showQrModal();
      document.getElementById('console-reset-btn').onclick = () => {
        global.JubenshaUI.showModal(
          '确认重置本局计分与投票？',
          '<p class="soft">将清空当前房间（' + E.escHtml(this.roomCode) + '）的阵营得分、个人得分、投票记录与揭晓进度（保留同事昵称）。</p>' +
          '<div class="row mt-3" style="justify-content:flex-end;">' +
            '<button class="btn" id="cancel-reset-btn">取消</button>' +
            '<button class="btn btn-danger" id="confirm-reset-btn">确认重置</button>' +
          '</div>'
        );
        document.getElementById('cancel-reset-btn').onclick = () => global.JubenshaUI.closeModal();
        document.getElementById('confirm-reset-btn').onclick = () => {
          const nicks = this.state.nicknames || {};
          E.Storage.remove(this.stateKey());
          this.loadSessionState();
          this.state.nicknames = nicks;
          this.saveSessionState();
          global.JubenshaUI.closeModal();
          global.JubenshaUI.toast('已重置本局计分与投票');
          this.render();
        };
      };

      const copyActBtn = document.getElementById('copy-act-code-btn');
      if (copyActBtn) {
        copyActBtn.onclick = async () => {
          const ok = await E.copyText(this.codes.actCodes[act.id]);
          global.JubenshaUI.toast(ok ? '已复制本幕解锁码：' + this.codes.actCodes[act.id] : '解锁码：' + this.codes.actCodes[act.id]);
        };
      }

      document.querySelectorAll('[data-act-idx]').forEach((btn) => {
        btn.onclick = () => this.setAct(parseInt(btn.getAttribute('data-act-idx'), 10));
      });
      document.getElementById('prev-act-btn').onclick = () => this.setAct(this.currentActIdx - 1);
      document.getElementById('next-act-btn').onclick = () => this.setAct(this.currentActIdx + 1);

      document.querySelectorAll('[data-subtab]').forEach((btn) => {
        btn.onclick = () => {
          this.activeTab = btn.getAttribute('data-subtab');
          this.render();
        };
      });
      document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
        btn.onclick = () => {
          this.activeTab = btn.getAttribute('data-jump-tab');
          this.render();
        };
      });

      // Timer bindings
      document.getElementById('dm-timer-toggle').onclick = () => this.toggleTimer();
      document.getElementById('dm-timer-reset').onclick = () => this.resetTimer();
      document.getElementById('timer-sound-btn').onclick = () => {
        this.timer.soundOn = !this.timer.soundOn;
        if (this.timer.soundOn) E.playChime();
        this.render();
      };
      document.querySelectorAll('[data-timer-delta]').forEach((btn) => {
        btn.onclick = () => this.adjustTimer(parseInt(btn.getAttribute('data-timer-delta'), 10));
      });

      // Checklist bindings
      document.querySelectorAll('[data-check-idx]').forEach((cb) => {
        cb.onchange = () => {
          const i = cb.getAttribute('data-check-idx');
          if (!this.state.checklists[act.id]) this.state.checklists[act.id] = {};
          this.state.checklists[act.id][i] = cb.checked;
          this.saveSessionState();
          this.render();
        };
      });

      // TTS bindings
      const ttsPlay = document.getElementById('tts-play-btn');
      const ttsPause = document.getElementById('tts-pause-btn');
      const ttsStop = document.getElementById('tts-stop-btn');
      const ttsRate = document.getElementById('tts-rate-select');
      E.TTS.onChange((st) => {
        const el = document.getElementById('tts-status-text');
        if (el) {
          el.textContent = !st.supported ? '当前浏览器不支持语音播报' : st.speaking ? (st.paused ? '已暂停' : '正在语音播报...') : '原生语音就绪';
        }
      });
      if (ttsPlay) ttsPlay.onclick = () => E.TTS.speak(act.dmNarration);
      if (ttsPause) ttsPause.onclick = () => E.TTS.pauseOrResume();
      if (ttsStop) ttsStop.onclick = () => E.TTS.stop();
      if (ttsRate) ttsRate.onchange = (e) => E.TTS.setRate(e.target.value);

      // Clues bindings
      const curToggle = document.getElementById('clue-cur-act-toggle');
      if (curToggle) {
        curToggle.onclick = () => {
          this.clueOnlyCurrentAct = !this.clueOnlyCurrentAct;
          this.render();
        };
      }
      document.querySelectorAll('[data-loc-filter]').forEach((btn) => {
        btn.onclick = () => {
          this.clueLocFilter = btn.getAttribute('data-loc-filter');
          this.render();
        };
      });
      document.querySelectorAll('[data-open-clue]').forEach((el) => {
        el.onclick = () => {
          const c = this.filtered.clueMap[el.getAttribute('data-open-clue')];
          if (c) this.showClueModal(c);
        };
      });

      // Mechanic scoring bindings
      document.querySelectorAll('[data-award-item]').forEach((btn) => {
        btn.onclick = () => {
          const itemId = btn.getAttribute('data-award-item');
          const pts = parseInt(btn.getAttribute('data-pts'), 10) || 0;
          const sel = document.getElementById('award-sel-' + itemId);
          const fid = sel && sel.value;
          if (!fid) return;
          this.state.awardedItems[itemId] = fid;
          this.state.factionScores[fid] = (this.state.factionScores[fid] || 0) + pts;
          this.saveSessionState();
          global.JubenshaUI.toast('已为 ' + this.filtered.factionMap[fid].name + ' +' + pts + ' 分');
          this.render();
        };
      });
      document.querySelectorAll('[data-unaward-item]').forEach((btn) => {
        btn.onclick = () => {
          const itemId = btn.getAttribute('data-unaward-item');
          const pts = parseInt(btn.getAttribute('data-pts'), 10) || 0;
          const fid = this.state.awardedItems[itemId];
          if (fid) {
            this.state.factionScores[fid] = (this.state.factionScores[fid] || 0) - pts;
            delete this.state.awardedItems[itemId];
            this.saveSessionState();
            this.render();
          }
        };
      });
      document.querySelectorAll('[data-fscore]').forEach((btn) => {
        btn.onclick = () => {
          const fid = btn.getAttribute('data-fscore');
          const d = parseInt(btn.getAttribute('data-delta'), 10);
          this.state.factionScores[fid] = (this.state.factionScores[fid] || 0) + d;
          this.saveSessionState();
          this.render();
        };
      });
      document.querySelectorAll('[data-pscore]').forEach((btn) => {
        btn.onclick = () => {
          const rid = btn.getAttribute('data-pscore');
          const d = parseInt(btn.getAttribute('data-delta'), 10);
          this.state.playerScores[rid] = (this.state.playerScores[rid] || 0) + d;
          this.saveSessionState();
          this.render();
        };
      });

      // Voting bindings
      document.querySelectorAll('[data-voter]').forEach((sel) => {
        sel.onchange = () => {
          const vid = sel.getAttribute('data-voter');
          if (sel.value) this.state.votes[vid] = sel.value;
          else delete this.state.votes[vid];
          this.saveSessionState();
          this.render();
        };
      });
      const settleBtn = document.getElementById('settle-votes-btn');
      if (settleBtn) settleBtn.onclick = () => this.settleVotes();

      // Reveal bindings
      document.querySelectorAll('[data-reveal-step]').forEach((btn) => {
        btn.onclick = () => {
          const target = parseInt(btn.getAttribute('data-reveal-step'), 10);
          this.state.revealStep = Math.max(this.state.revealStep || 0, target);
          this.saveSessionState();
          this.render();
        };
      });
      const revealAllBtn = document.getElementById('reveal-all-btn');
      if (revealAllBtn) {
        revealAllBtn.onclick = () => {
          this.state.revealStep = 4;
          this.saveSessionState();
          this.render();
        };
      }
      document.querySelectorAll('[data-award-idx]').forEach((sel) => {
        sel.onchange = () => {
          this.state.awardWinners[sel.getAttribute('data-award-idx')] = sel.value;
          this.saveSessionState();
        };
      });
    }
  };

  global.JubenshaDM = DM;
})(window);
