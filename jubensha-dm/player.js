/* Mobile-First Player Phone Client: Join, Anti-Spoiler PIN Lock, Act Unlocking, 4-Tab Workspace */
(function (global) {
  'use strict';

  const E = global.JubenshaEngine;
  const ACT_SHORT = ['序幕', '第一幕', '第二幕', '第三幕', '复盘'];

  const Player = {
    catalog: [],
    script: null,
    filtered: null,
    codes: null,
    roomCode: '',
    playerCount: 11,
    activeTab: 'script', // 'script' | 'clues' | 'notes' | 'ending'
    viewingActId: 'act0',
    identityExpanded: false,
    clueScopeFilter: 'all', // 'all' | 'role' | 'public'
    clueActFilter: 'all',
    clueOnlyFav: false,
    endingPreview: 'win', // 'win' | 'lose'
    state: null,

    stateKey: function () {
      return 'jubensha_player_v1:' + this.script.id + ':' + this.roomCode + ':' + this.playerCount;
    },

    loadState: function () {
      const def = {
        roleId: null,
        unlockedActs: ['act0'],
        goalsDone: {},
        skillUsed: false,
        favClues: {},
        sharedClues: {},
        suspectMarks: {},
        roleNotes: {},
        freeNotes: ''
      };
      const saved = E.Storage.get(this.stateKey(), null);
      this.state = Object.assign(def, saved || {});
      if (!Array.isArray(this.state.unlockedActs) || !this.state.unlockedActs.includes('act0')) {
        this.state.unlockedActs = ['act0'];
      }
      if (this.state.roleId && !this.filtered.roleMap[this.state.roleId]) {
        this.state.roleId = null;
      }
      // Keep viewingActId on an unlocked act
      if (!this.state.unlockedActs.includes(this.viewingActId)) {
        this.viewingActId = this.state.unlockedActs[this.state.unlockedActs.length - 1] || 'act0';
      }
    },

    saveState: function () {
      if (!this.script || !this.state) return;
      E.Storage.set(this.stateKey(), this.state);
    },

    openJoinForm: async function (preferredScriptId) {
      this.catalog = await E.fetchCatalog();
      this.script = null;
      E.resetTheme();
      const defaultScript = preferredScriptId || (this.catalog[0] && this.catalog[0].id) || '';
      const app = document.getElementById('app');
      app.innerHTML =
        '<div class="player-shell">' +
          '<div class="between mb-2">' +
            '<span class="badge">📱 玩家手机端</span>' +
            '<button class="btn btn-sm" id="player-to-dm-btn">返回 DM 大屏</button>' +
          '</div>' +
          '<section class="card">' +
            '<h2 style="font-size:22px;">加入剧本杀房间</h2>' +
            '<p class="muted small mb-2">请输入大屏上显示的 4 位房间码与本局人数（扫码加入时已自动填入）。</p>' +
            '<div style="display:flex;flex-direction:column;gap:12px;">' +
              '<label class="small">选择剧本' +
                '<select class="select mt-1" id="join-script-sel">' +
                  this.catalog.map((s) => (
                    '<option value="' + E.escHtml(s.id) + '"' + (s.id === defaultScript ? ' selected' : '') + '>' +
                      E.escHtml(s.title) +
                    '</option>'
                  )).join('') +
                '</select>' +
              '</label>' +
              '<label class="small">本局人数' +
                '<select class="select mt-1" id="join-count-sel">' +
                  [6, 7, 8, 9, 10, 11, 12].map((n) => (
                    '<option value="' + n + '"' + (n === 11 ? ' selected' : '') + '>' + n + ' 人局</option>'
                  )).join('') +
                '</select>' +
              '</label>' +
              '<label class="small">4 位房间码' +
                '<input class="input pin-input-big mt-1" id="join-room-inp" maxlength="4" placeholder="K7M2" style="text-transform:uppercase;">' +
              '</label>' +
              '<button class="btn btn-primary btn-lg btn-block mt-1" id="join-submit-btn">进入房间选择角色 →</button>' +
            '</div>' +
          '</section>' +
        '</div>';

      document.getElementById('player-to-dm-btn').onclick = () => global.JubenshaApp.goDmHub();
      document.getElementById('join-submit-btn').onclick = () => {
        const sid = document.getElementById('join-script-sel').value;
        const n = parseInt(document.getElementById('join-count-sel').value, 10) || 11;
        const room = E.normalizeRoomCode(document.getElementById('join-room-inp').value);
        if (!sid) {
          global.JubenshaUI.toast('请先选择一个剧本', true);
          return;
        }
        const url = E.buildPlayerUrl(sid, n, room);
        try { window.history.replaceState({}, '', url); } catch (e) {}
        this.openRoom(sid, n, room);
      };
    },

    openRoom: async function (scriptId, n, roomCode) {
      try {
        this.catalog = await E.fetchCatalog();
        this.script = await E.loadScript(scriptId, this.catalog);
        E.applyTheme(this.script.theme);
        this.roomCode = E.normalizeRoomCode(roomCode);
        const minP = (this.script.playerRange && this.script.playerRange.min) || 6;
        const maxP = (this.script.playerRange && this.script.playerRange.max) || this.script.roles.length;
        this.playerCount = Math.max(minP, Math.min(maxP, parseInt(n, 10) || (this.script.playerRange.recommended || 11)));
        this.filtered = E.filterScriptForCount(this.script, this.playerCount);
        this.codes = E.generateSessionCodes(this.roomCode, this.script.id, this.playerCount, this.filtered.activeRoles);
        this.loadState();
        this.render();
      } catch (err) {
        global.JubenshaUI.toast(err.message || '无法进入该房间', true);
        await this.openJoinForm();
      }
    },

    maxUnlockedActIndex: function () {
      let maxIdx = 0;
      (this.state.unlockedActs || []).forEach((aid) => {
        const i = E.ACT_IDS.indexOf(aid);
        if (i > maxIdx) maxIdx = i;
      });
      return maxIdx;
    },

    nextLockedActId: function () {
      for (let i = 1; i < E.ACT_IDS.length; i++) {
        if (!this.state.unlockedActs.includes(E.ACT_IDS[i])) return E.ACT_IDS[i];
      }
      return null;
    },

    unlockUpTo: function (actId) {
      const idx = E.ACT_IDS.indexOf(actId);
      if (idx < 0) return;
      for (let i = 0; i <= idx; i++) {
        if (!this.state.unlockedActs.includes(E.ACT_IDS[i])) {
          this.state.unlockedActs.push(E.ACT_IDS[i]);
        }
      }
      this.viewingActId = actId;
      if (actId === 'act4') this.activeTab = 'ending';
      this.saveState();
      this.render();
    },

    openPinModal: function (role) {
      global.JubenshaUI.showModal(
        '验证角色口令',
        '<div class="row mb-2">' +
          '<div class="role-avatar-circle">' + E.escHtml(role.avatar) + '</div>' +
          '<div>' +
            '<h3 style="margin:0;">' + E.escHtml(role.codename) + '</h3>' +
            '<div class="muted small">' + E.escHtml(role.roleTag) + '</div>' +
          '</div>' +
        '</div>' +
        '<p class="soft small mb-2">请输入 DM 分配给该角色的 4 位数字短口令（防止误看他人剧本）。</p>' +
        '<input class="input pin-input-big" id="role-pin-input" type="tel" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off">' +
        '<div id="role-pin-error" class="small mt-1" style="color:#fca5a5;min-height:20px;"></div>' +
        '<div class="row mt-2">' +
          '<button class="btn" style="flex:1;" id="pin-cancel-btn">取消</button>' +
          '<button class="btn btn-primary" style="flex:1.4;" id="pin-confirm-btn">解锁角色剧本</button>' +
        '</div>'
      );

      const inp = document.getElementById('role-pin-input');
      const errEl = document.getElementById('role-pin-error');
      setTimeout(() => { if (inp) inp.focus(); }, 60);

      const verify = () => {
        const entered = String(inp.value || '').trim();
        const expected = this.codes.rolePins[role.id];
        if (entered !== expected) {
          errEl.textContent = '口令不正确，请向 DM 确认该角色的 4 位数字口令。';
          inp.value = '';
          inp.focus();
          return;
        }
        this.state.roleId = role.id;
        this.viewingActId = this.state.unlockedActs[this.state.unlockedActs.length - 1] || 'act0';
        this.saveState();
        global.JubenshaUI.closeModal();
        global.JubenshaUI.toast('欢迎入戏：' + role.codename);
        this.render();
      };

      document.getElementById('pin-cancel-btn').onclick = () => global.JubenshaUI.closeModal();
      document.getElementById('pin-confirm-btn').onclick = verify;
      inp.onkeydown = (e) => { if (e.key === 'Enter') verify(); };
    },

    openActUnlockModal: function (targetActId) {
      const idx = E.ACT_IDS.indexOf(targetActId);
      const actObj = this.script.acts[idx];
      if (!actObj) return;

      const renderCodeStep = () => {
        global.JubenshaUI.showModal(
          '解锁 ' + ACT_SHORT[idx],
          '<p class="soft small mb-2">即将解锁：<strong>' + E.escHtml(actObj.title) + '</strong>。请输入大屏显示的 4 位解锁码：</p>' +
          '<input class="input pin-input-big" id="act-unlock-input" type="tel" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off">' +
          '<div id="act-unlock-error" class="small mt-1" style="color:#fca5a5;min-height:20px;"></div>' +
          '<div class="row mt-2">' +
            '<button class="btn" style="flex:1;" id="act-cancel-btn">取消</button>' +
            '<button class="btn btn-primary" style="flex:1.4;" id="act-confirm-btn">确认解锁</button>' +
          '</div>' +
          '<div class="mt-3" style="text-align:center;border-top:1px solid var(--border);padding-top:10px;">' +
            '<button class="small muted" id="act-emergency-link" style="text-decoration:underline;">现场卡壳？紧急跳过 / DM代解锁</button>' +
          '</div>'
        );

        const inp = document.getElementById('act-unlock-input');
        const errEl = document.getElementById('act-unlock-error');
        setTimeout(() => { if (inp) inp.focus(); }, 60);

        const verify = () => {
          const entered = String(inp.value || '').trim();
          const expected = this.codes.actCodes[targetActId];
          if (entered !== expected) {
            errEl.textContent = '解锁码不正确，请核对 DM 大屏上的 4 位数字。';
            inp.value = '';
            inp.focus();
            return;
          }
          global.JubenshaUI.closeModal();
          this.unlockUpTo(targetActId);
          global.JubenshaUI.toast('已解锁 ' + ACT_SHORT[idx] + '！');
        };

        document.getElementById('act-cancel-btn').onclick = () => global.JubenshaUI.closeModal();
        document.getElementById('act-confirm-btn').onclick = verify;
        inp.onkeydown = (e) => { if (e.key === 'Enter') verify(); };
        document.getElementById('act-emergency-link').onclick = () => renderEmergencyConfirm();
      };

      const renderEmergencyConfirm = () => {
        global.JubenshaUI.showModal(
          '紧急跳过二次确认',
          '<div class="card-subtle" style="border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.08);">' +
            '<p style="color:#fcd34d;font-weight:700;">⚠️ 防剧透提醒</p>' +
            '<p class="soft small">提前解锁「' + E.escHtml(actObj.title) + '」可能会看到后续案情或复盘真相。请确认已获得 DM 同意跳过口令。</p>' +
          '</div>' +
          '<div class="row mt-3">' +
            '<button class="btn" style="flex:1;" id="emer-back-btn">返回输码</button>' +
            '<button class="btn btn-danger" style="flex:1.2;" id="emer-force-btn">确认跳过并解锁</button>' +
          '</div>'
        );
        document.getElementById('emer-back-btn').onclick = () => renderCodeStep();
        document.getElementById('emer-force-btn').onclick = () => {
          global.JubenshaUI.closeModal();
          this.unlockUpTo(targetActId);
          global.JubenshaUI.toast('已通过 DM 应急通道解锁 ' + ACT_SHORT[idx]);
        };
      };

      renderCodeStep();
    },

    render: function () {
      const app = document.getElementById('app');
      if (!app) return;
      if (!this.state.roleId) {
        app.innerHTML = this.renderRolePicker();
        this.bindRolePickerEvents();
      } else {
        app.innerHTML = this.renderWorkspace();
        this.bindWorkspaceEvents();
      }
    },

    renderRolePicker: function () {
      const s = this.script;
      return (
        '<div class="player-shell">' +
          '<div class="player-header">' +
            '<div>' +
              '<div class="row" style="gap:6px;">' +
                '<span class="badge mono">房间 ' + E.escHtml(this.roomCode) + '</span>' +
                '<span class="badge badge-soft">' + this.playerCount + ' 人局</span>' +
              '</div>' +
              '<h2 style="font-size:18px;margin:4px 0 0;">' + E.escHtml(s.title) + '</h2>' +
            '</div>' +
            '<button class="btn btn-sm" id="change-room-btn">换房间</button>' +
          '</div>' +

          '<div class="card-subtle mb-2">' +
            '<p class="small soft">请选择你抽到/认领的角色，并输入 DM 给出的 <strong>4 位专属口令</strong> 进入剧本（阵营与秘密在解锁前严格保密）。</p>' +
          '</div>' +

          '<section class="player-role-grid">' +
            this.filtered.activeRoles.map((r) => (
              '<button class="player-role-card" data-pick-role="' + E.escHtml(r.id) + '">' +
                '<div class="role-avatar-circle">' + E.escHtml(r.avatar) + '</div>' +
                '<div style="flex:1;min-width:0;">' +
                  '<div class="between">' +
                    '<strong style="font-size:16px;">' + E.escHtml(r.codename) + '</strong>' +
                    '<span class="badge badge-soft">🔒 选我</span>' +
                  '</div>' +
                  '<div class="small" style="color:var(--accent);margin:2px 0 4px;">' + E.escHtml(r.roleTag) + '</div>' +
                  '<div class="muted small">' + E.escHtml(r.publicBio) + '</div>' +
                '</div>' +
              '</button>'
            )).join('') +
          '</section>' +
        '</div>'
      );
    },

    bindRolePickerEvents: function () {
      document.getElementById('change-room-btn').onclick = () => this.openJoinForm(this.script.id);
      document.querySelectorAll('[data-pick-role]').forEach((btn) => {
        btn.onclick = () => {
          const role = this.filtered.roleMap[btn.getAttribute('data-pick-role')];
          if (role) this.openPinModal(role);
        };
      });
    },

    renderWorkspace: function () {
      const role = this.filtered.roleMap[this.state.roleId];
      const nextActId = this.nextLockedActId();
      const nextActIdx = nextActId ? E.ACT_IDS.indexOf(nextActId) : -1;

      const actPills = E.ACT_IDS.map((aid, idx) => {
        const unlocked = this.state.unlockedActs.includes(aid);
        const active = this.viewingActId === aid && this.activeTab === 'script';
        return (
          '<button class="player-act-pill' + (unlocked ? ' unlocked' : '') + (active ? ' active' : '') + '" data-p-act="' + aid + '">' +
            (unlocked ? ACT_SHORT[idx] : '🔒' + ['序', '一', '二', '三', '终'][idx]) +
          '</button>'
        );
      }).join('');

      let bodyHtml = '';
      if (this.activeTab === 'script') bodyHtml = this.renderScriptTab(role);
      else if (this.activeTab === 'clues') bodyHtml = this.renderCluesTab(role);
      else if (this.activeTab === 'notes') bodyHtml = this.renderNotesTab(role);
      else bodyHtml = this.renderEndingTab(role);

      return (
        '<div class="player-shell">' +
          '<header class="player-header">' +
            '<div class="row" style="gap:10px;min-width:0;">' +
              '<div class="role-avatar-circle" style="width:40px;height:40px;font-size:20px;">' + E.escHtml(role.avatar) + '</div>' +
              '<div style="min-width:0;">' +
                '<div style="font-weight:800;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + E.escHtml(role.codename) + '</div>' +
                '<div class="muted" style="font-size:12px;">房间 ' + E.escHtml(this.roomCode) + ' · ' + this.playerCount + '人局</div>' +
              '</div>' +
            '</div>' +
            '<button class="btn btn-sm" id="switch-role-btn">切换角色</button>' +
          '</header>' +

          '<div class="player-act-bar">' + actPills + '</div>' +

          (nextActId
            ? '<button class="btn btn-primary btn-block mb-2" id="unlock-next-act-btn">🔓 解锁下一幕：' + ACT_SHORT[nextActIdx] + '</button>'
            : '') +

          bodyHtml +

          '<nav class="bottom-nav" aria-label="玩家工作台导航">' +
            '<button class="bottom-nav-btn' + (this.activeTab === 'script' ? ' active' : '') + '" data-ptab="script"><span class="nav-ico">📜</span><span>剧本</span></button>' +
            '<button class="bottom-nav-btn' + (this.activeTab === 'clues' ? ' active' : '') + '" data-ptab="clues"><span class="nav-ico">🔎</span><span>线索</span></button>' +
            '<button class="bottom-nav-btn' + (this.activeTab === 'notes' ? ' active' : '') + '" data-ptab="notes"><span class="nav-ico">🕸️</span><span>关系笔记</span></button>' +
            '<button class="bottom-nav-btn' + (this.activeTab === 'ending' ? ' active' : '') + '" data-ptab="ending"><span class="nav-ico">🎬</span><span>结局</span></button>' +
          '</nav>' +
        '</div>'
      );
    },

    renderScriptTab: function (role) {
      const fac = this.filtered.factionMap[role.factionId];
      const actIdx = E.ACT_IDS.indexOf(this.viewingActId);
      const actObj = this.script.acts[actIdx] || this.script.acts[0];
      const roleAct = (role.acts && role.acts[this.viewingActId]) || { story: '', timeline: [], prompts: [] };

      return (
        '<div style="display:flex;flex-direction:column;gap:12px;">' +
          '<section class="card" style="padding:14px;">' +
            '<button class="between" style="width:100%;text-align:left;" id="toggle-identity-btn">' +
              '<span style="font-weight:700;font-size:15px;">🕵️ 我的机密身份、目标与技能卡</span>' +
              '<span class="badge">' + (this.identityExpanded ? '收起 ▲' : '防偷看·点击展开 ▼') + '</span>' +
            '</button>' +
            (this.identityExpanded
              ? '<div class="mt-2" style="display:flex;flex-direction:column;gap:10px;">' +
                  (role.isCulprit
                    ? '<div class="card-subtle" style="border-color:rgba(239,68,68,0.5);background:rgba(239,68,68,0.12);color:#fecaca;font-size:13.5px;">' +
                        '<strong>⚠️ 你是本案真凶！</strong> 请稳住心态、合理解释你的时间线并善用他人的秘密来转移怀疑！' +
                      '</div>'
                    : '') +
                  (fac
                    ? '<div class="card-subtle" style="border-left:4px solid ' + E.escHtml(fac.color) + ';">' +
                        '<div style="font-weight:700;color:' + E.escHtml(fac.color) + ';">' + E.escHtml(fac.icon + ' 阵营：' + fac.name) + '</div>' +
                        '<div class="small muted mt-1">' + E.escHtml(fac.publicDesc) + '</div>' +
                        '<div class="small mt-1"><strong>🎯 阵营秘密目标：</strong>' + E.escHtml(fac.secretGoal) + '</div>' +
                      '</div>'
                    : '') +
                  '<div class="card-subtle">' +
                    '<div class="small"><strong>🔐 我的隐藏秘密：</strong>' + E.escHtml(role.secretIdentity) + '</div>' +
                  '</div>' +
                  '<div class="card-subtle">' +
                    '<div class="small" style="font-weight:700;margin-bottom:6px;">🎯 个人主支线任务（自检打卡）</div>' +
                    '<ul class="checklist" style="margin:0;">' +
                      (role.personalGoals || []).map((g, i) => {
                        const done = !!this.state.goalsDone[i];
                        return (
                          '<li class="checklist-item' + (done ? ' checked' : '') + '">' +
                            '<input type="checkbox" data-p-goal="' + i + '"' + (done ? ' checked' : '') + '>' +
                            '<span style="flex:1;">' +
                              '<span class="badge ' + (g.type === 'main' ? '' : 'badge-warn') + '" style="margin-right:6px;">' +
                                (g.type === 'main' ? '主线' : '趣味') + ' +' + g.points + '分' +
                              '</span>' +
                              E.escHtml(g.text) +
                            '</span>' +
                          '</li>'
                        );
                      }).join('') +
                    '</ul>' +
                  '</div>' +
                  (role.skill
                    ? '<div class="skill-card">' +
                        '<div class="between">' +
                          '<strong>⚡ 专属技能：' + E.escHtml(role.skill.name) + '</strong>' +
                          '<button class="btn btn-sm ' + (this.state.skillUsed ? 'badge-soft' : 'btn-accent') + '" id="toggle-skill-used-btn">' +
                            (this.state.skillUsed ? '已发动 (重置)' : '标记已发动') +
                          '</button>' +
                        '</div>' +
                        '<div class="small muted mt-1">发动时机：' + E.escHtml(role.skill.timing) + '</div>' +
                        '<div class="small mt-1">' + E.escHtml(role.skill.desc) + '</div>' +
                      '</div>'
                    : '') +
                '</div>'
              : '') +
          '</section>' +

          '<section class="card">' +
            '<div class="between mb-1">' +
              '<span class="badge">' + E.escHtml(ACT_SHORT[actIdx]) + '</span>' +
              '<span class="muted small">' + actObj.durationMin + ' 分钟</span>' +
            '</div>' +
            '<h2 style="font-size:20px;margin-bottom:10px;">' + E.escHtml(actObj.title) + '</h2>' +

            '<details class="card-subtle mb-2">' +
              '<summary class="small" style="cursor:pointer;font-weight:600;">📰 本幕公开事件背景（点此展开）</summary>' +
              '<div class="small soft mt-1">' + E.nl2p(actObj.publicBrief) + '</div>' +
            '</details>' +

            '<div class="player-story-body">' + E.nl2p(roleAct.story || '本幕无额外个人剧情。') + '</div>' +

            ((roleAct.timeline && roleAct.timeline.length)
              ? '<div class="mt-3">' +
                  '<h4 style="font-size:15px;">🕒 我的时间线记录</h4>' +
                  '<ul class="timeline-list">' +
                    roleAct.timeline.map((t) => '<li>' + E.escHtml(t) + '</li>').join('') +
                  '</ul>' +
                '</div>'
              : '') +

            ((roleAct.prompts && roleAct.prompts.length)
              ? '<div class="prompt-box">' +
                  '<div style="font-weight:700;font-size:14px;color:var(--accent);margin-bottom:6px;">💡 本幕新手行动提示</div>' +
                  '<ul style="margin:0;padding-left:18px;font-size:14px;" class="soft">' +
                    roleAct.prompts.map((p) => '<li style="margin-bottom:4px;">' + E.escHtml(p) + '</li>').join('') +
                  '</ul>' +
                '</div>'
              : '') +

            (actObj.mechanic && actObj.mechanic.title
              ? '<div class="card-subtle mt-2">' +
                  '<div class="small" style="font-weight:700;">🧩 本幕玩法：' + E.escHtml(actObj.mechanic.title) + '</div>' +
                  '<div class="small muted mt-1">' + E.escHtml(actObj.mechanic.instructions) + '</div>' +
                '</div>'
              : '') +
          '</section>' +
        '</div>'
      );
    },

    renderCluesTab: function (role) {
      const maxIdx = this.maxUnlockedActIndex();
      const visible = this.filtered.activeClues.filter((c) => {
        const cIdx = E.ACT_IDS.indexOf(c.actId);
        if (cIdx > maxIdx) return false;
        if (c.scope === 'public') return true;
        return c.scope === 'role' && c.ownerRoleId === role.id;
      });

      const shown = visible.filter((c) => {
        if (this.clueScopeFilter !== 'all' && c.scope !== this.clueScopeFilter) return false;
        if (this.clueActFilter !== 'all' && c.actId !== this.clueActFilter) return false;
        if (this.clueOnlyFav && !this.state.favClues[c.id]) return false;
        return true;
      });

      const privCount = visible.filter((c) => c.scope === 'role').length;
      const pubCount = visible.filter((c) => c.scope === 'public').length;

      return (
        '<div style="display:flex;flex-direction:column;gap:10px;">' +
          '<section class="card" style="padding:13px;">' +
            '<div class="row" style="gap:6px;">' +
              '<button class="btn btn-sm' + (this.clueScopeFilter === 'all' ? ' btn-accent' : '') + '" data-cscope="all">全部 (' + visible.length + ')</button>' +
              '<button class="btn btn-sm' + (this.clueScopeFilter === 'role' ? ' btn-accent' : '') + '" data-cscope="role">🔒 我的私密 (' + privCount + ')</button>' +
              '<button class="btn btn-sm' + (this.clueScopeFilter === 'public' ? ' btn-accent' : '') + '" data-cscope="public">📢 公开 (' + pubCount + ')</button>' +
              '<button class="btn btn-sm' + (this.clueOnlyFav ? ' btn-accent' : '') + '" id="p-clue-fav-toggle">⭐ 收藏</button>' +
            '</div>' +
            '<div class="row mt-1" style="gap:6px;">' +
              '<button class="btn btn-sm' + (this.clueActFilter === 'all' ? ' btn-accent' : '') + '" data-cact="all">全部幕次</button>' +
              ['act1', 'act2', 'act3'].filter((aid) => this.state.unlockedActs.includes(aid)).map((aid) => (
                '<button class="btn btn-sm' + (this.clueActFilter === aid ? ' btn-accent' : '') + '" data-cact="' + aid + '">' + ACT_SHORT[E.ACT_IDS.indexOf(aid)] + '</button>'
              )).join('') +
            '</div>' +
          '</section>' +

          (shown.length
            ? shown.map((c) => {
                const isPriv = c.scope === 'role';
                const isFav = !!this.state.favClues[c.id];
                const isShared = !!this.state.sharedClues[c.id];
                return (
                  '<article class="clue-card' + (isPriv ? ' private-clue' : '') + '">' +
                    '<div class="clue-meta">' +
                      '<span class="badge ' + (isPriv ? 'badge-warn' : 'badge-soft') + '">' +
                        (isPriv ? '🔒 仅你可见 · 私密筹码' : '📢 公开线索') +
                      '</span>' +
                      '<span>' + ACT_SHORT[E.ACT_IDS.indexOf(c.actId)] + ' · 📍' + E.escHtml(c.location) + '</span>' +
                    '</div>' +
                    '<h4 style="margin:0;font-size:16px;">' + E.escHtml(c.title) + '</h4>' +
                    '<div class="soft" style="font-size:14.5px;line-height:1.7;">' + E.nl2p(c.content) + '</div>' +
                    '<div class="between mt-1">' +
                      (isPriv
                        ? '<button class="btn btn-sm' + (isShared ? ' btn-accent' : '') + '" data-share-clue="' + E.escHtml(c.id) + '">' +
                            (isShared ? '✅ 已标记分享' : '🤫 暂保密（点此标记已分享）') +
                          '</button>'
                        : '<span></span>') +
                      '<button class="btn btn-sm' + (isFav ? ' btn-accent' : '') + '" data-fav-clue="' + E.escHtml(c.id) + '">' +
                        (isFav ? '⭐ 已收藏' : '☆ 收藏') +
                      '</button>' +
                    '</div>' +
                  '</article>'
                );
              }).join('')
            : '<div class="card muted small">当前筛选下暂无已解锁线索。线索将在解锁第一幕后陆续出现。</div>') +
        '</div>'
      );
    },

    renderNotesTab: function (role) {
      const rels = role.activeRelationships || [];
      const others = this.filtered.activeRoles.filter((r) => r.id !== role.id);

      return (
        '<div style="display:flex;flex-direction:column;gap:12px;">' +
          '<section class="card">' +
            '<h3 style="font-size:17px;">🕸️ 我的在场人物关系网 (' + rels.length + ')</h3>' +
            (rels.length
              ? '<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">' +
                  rels.map((rel) => {
                    const target = this.filtered.roleMap[rel.targetRoleId];
                    if (!target) return '';
                    return (
                      '<div class="card-subtle">' +
                        '<div class="between">' +
                          '<strong>' + E.escHtml(target.avatar + ' ' + target.codename) + '</strong>' +
                          '<span class="badge">' + E.escHtml(rel.label) + '</span>' +
                        '</div>' +
                        '<div class="small soft mt-1">' + E.escHtml(rel.note) + '</div>' +
                      '</div>'
                    );
                  }).join('') +
                '</div>'
              : '<p class="muted small">当前人数下无额外预设关系。</p>') +
          '</section>' +

          '<section class="card">' +
            '<h3 style="font-size:17px;">🕵️ 全员嫌疑标记与私密笔记</h3>' +
            '<p class="muted small mb-2">仅保存在你的本机浏览器，刷新不丢失。</p>' +
            '<div style="display:flex;flex-direction:column;gap:10px;">' +
              others.map((other) => {
                const mark = this.state.suspectMarks[other.id] || 'none';
                const note = this.state.roleNotes[other.id] || '';
                return (
                  '<div class="card-subtle">' +
                    '<div class="between mb-1">' +
                      '<strong class="small">' + E.escHtml(other.avatar + ' ' + other.codename) + '</strong>' +
                      '<div class="suspect-btn-group">' +
                        '<button class="suspect-chip' + (mark === 'clear' ? ' active-clear' : '') + '" data-smark="' + other.id + ':clear">🟢 无辜</button>' +
                        '<button class="suspect-chip' + (mark === 'sus' ? ' active-sus' : '') + '" data-smark="' + other.id + ':sus">🟡 可疑</button>' +
                        '<button class="suspect-chip' + (mark === 'culprit' ? ' active-culprit' : '') + '" data-smark="' + other.id + ':culprit">🔴 锁凶</button>' +
                      '</div>' +
                    '</div>' +
                    '<input class="input" style="min-height:36px;font-size:13.5px;padding:6px 10px;" placeholder="记录对方的不在场证明、漏洞或私聊筹码..." data-rnote="' + other.id + '" value="' + E.escHtml(note) + '">' +
                  '</div>'
                );
              }).join('') +
            '</div>' +
          '</section>' +

          '<section class="card">' +
            '<h3 style="font-size:17px;">📝 我的自由推理草稿本</h3>' +
            '<textarea class="textarea mt-1" id="p-free-notes" placeholder="随手记下时间线、算力筹码余额、结盟计划或关键疑点...">' + E.escHtml(this.state.freeNotes || '') + '</textarea>' +
          '</section>' +
        '</div>'
      );
    },

    renderEndingTab: function (role) {
      const unlockedAct4 = this.state.unlockedActs.includes('act4');
      if (!unlockedAct4) {
        return (
          '<section class="card" style="text-align:center;padding:30px 18px;">' +
            '<div style="font-size:44px;margin-bottom:8px;">🔒</div>' +
            '<h3>终局结局尚未解锁</h3>' +
            '<p class="muted small mb-2">请等待 DM 推进到「复盘」阶段后，输入大屏显示的第四幕解锁码，即可揭晓你的专属胜/败结局与彩蛋后日谈！</p>' +
            '<button class="btn btn-primary" id="ending-unlock-btn">🔓 输入复盘解锁码</button>' +
          '</section>'
        );
      }

      const truth = this.script.truth;
      const culprit = this.filtered.roleMap[truth.culpritRoleId];
      const act4Role = (role.acts && role.acts.act4) || {};
      const ending = role.ending || {};

      return (
        '<div style="display:flex;flex-direction:column;gap:12px;">' +
          '<section class="culprit-reveal-hero" style="padding:20px 16px;margin:0;">' +
            '<span class="badge badge-danger">真相揭晓</span>' +
            '<h2 style="font-size:20px;margin:8px 0 4px;">真凶：' + E.escHtml(culprit ? culprit.avatar + ' ' + culprit.codename : truth.culpritRoleId) + '</h2>' +
            '<p class="small" style="color:var(--accent);font-weight:700;">' + E.escHtml(truth.headline) + '</p>' +
          '</section>' +

          (act4Role.story
            ? '<section class="card">' +
                '<h3>🧭 你的终局视角</h3>' +
                '<div class="player-story-body">' + E.nl2p(act4Role.story) + '</div>' +
              '</section>'
            : '') +

          '<section class="card">' +
            '<div class="between mb-2">' +
              '<h3 style="margin:0;">🎭 你的专属结局</h3>' +
              '<div class="row" style="gap:6px;">' +
                '<button class="btn btn-sm' + (this.endingPreview === 'win' ? ' btn-primary' : '') + '" data-end-mode="win">🎉 胜出线</button>' +
                '<button class="btn btn-sm' + (this.endingPreview === 'lose' ? ' btn-primary' : '') + '" data-end-mode="lose">😅 落败线</button>' +
              '</div>' +
            '</div>' +
            '<div class="player-story-body">' +
              E.nl2p(this.endingPreview === 'win' ? (ending.win || '') : (ending.lose || '')) +
            '</div>' +
          '</section>' +

          (ending.epilogue
            ? '<section class="card" style="border-color:rgba(var(--accent-rgb),0.4);">' +
                '<h3>✨ 角色彩蛋后日谈</h3>' +
                '<div class="player-story-body soft">' + E.nl2p(ending.epilogue) + '</div>' +
              '</section>'
            : '') +
        '</div>'
      );
    },

    bindWorkspaceEvents: function () {
      document.getElementById('switch-role-btn').onclick = () => {
        global.JubenshaUI.showModal(
          '切换角色确认',
          '<p class="soft small">切换角色后需重新输入目标角色的 4 位口令（你的已解锁幕次与笔记暂不会丢失）。</p>' +
          '<div class="row mt-3" style="justify-content:flex-end;">' +
            '<button class="btn" id="sw-cancel">取消</button>' +
            '<button class="btn btn-danger" id="sw-confirm">返回角色列表</button>' +
          '</div>'
        );
        document.getElementById('sw-cancel').onclick = () => global.JubenshaUI.closeModal();
        document.getElementById('sw-confirm').onclick = () => {
          this.state.roleId = null;
          this.saveState();
          global.JubenshaUI.closeModal();
          this.render();
        };
      };

      const unlockBtn = document.getElementById('unlock-next-act-btn');
      if (unlockBtn) {
        unlockBtn.onclick = () => {
          const next = this.nextLockedActId();
          if (next) this.openActUnlockModal(next);
        };
      }

      document.querySelectorAll('[data-p-act]').forEach((btn) => {
        btn.onclick = () => {
          const aid = btn.getAttribute('data-p-act');
          if (this.state.unlockedActs.includes(aid)) {
            this.viewingActId = aid;
            this.activeTab = aid === 'act4' ? 'ending' : 'script';
            this.render();
          } else {
            this.openActUnlockModal(aid);
          }
        };
      });

      document.querySelectorAll('[data-ptab]').forEach((btn) => {
        btn.onclick = () => {
          this.activeTab = btn.getAttribute('data-ptab');
          this.render();
        };
      });

      // Script tab events
      const idBtn = document.getElementById('toggle-identity-btn');
      if (idBtn) {
        idBtn.onclick = () => {
          this.identityExpanded = !this.identityExpanded;
          this.render();
        };
      }
      document.querySelectorAll('[data-p-goal]').forEach((cb) => {
        cb.onchange = () => {
          this.state.goalsDone[cb.getAttribute('data-p-goal')] = cb.checked;
          this.saveState();
          this.render();
        };
      });
      const skBtn = document.getElementById('toggle-skill-used-btn');
      if (skBtn) {
        skBtn.onclick = () => {
          this.state.skillUsed = !this.state.skillUsed;
          this.saveState();
          this.render();
        };
      }

      // Clues tab events
      document.querySelectorAll('[data-cscope]').forEach((btn) => {
        btn.onclick = () => {
          this.clueScopeFilter = btn.getAttribute('data-cscope');
          this.render();
        };
      });
      document.querySelectorAll('[data-cact]').forEach((btn) => {
        btn.onclick = () => {
          this.clueActFilter = btn.getAttribute('data-cact');
          this.render();
        };
      });
      const favToggle = document.getElementById('p-clue-fav-toggle');
      if (favToggle) {
        favToggle.onclick = () => {
          this.clueOnlyFav = !this.clueOnlyFav;
          this.render();
        };
      }
      document.querySelectorAll('[data-fav-clue]').forEach((btn) => {
        btn.onclick = () => {
          const cid = btn.getAttribute('data-fav-clue');
          this.state.favClues[cid] = !this.state.favClues[cid];
          this.saveState();
          this.render();
        };
      });
      document.querySelectorAll('[data-share-clue]').forEach((btn) => {
        btn.onclick = () => {
          const cid = btn.getAttribute('data-share-clue');
          this.state.sharedClues[cid] = !this.state.sharedClues[cid];
          this.saveState();
          this.render();
        };
      });

      // Notes tab events
      document.querySelectorAll('[data-smark]').forEach((btn) => {
        btn.onclick = () => {
          const parts = btn.getAttribute('data-smark').split(':');
          const rid = parts[0];
          const val = parts[1];
          this.state.suspectMarks[rid] = this.state.suspectMarks[rid] === val ? 'none' : val;
          this.saveState();
          this.render();
        };
      });
      document.querySelectorAll('[data-rnote]').forEach((inp) => {
        inp.oninput = () => {
          this.state.roleNotes[inp.getAttribute('data-rnote')] = inp.value;
          this.saveState();
        };
      });
      const freeNotes = document.getElementById('p-free-notes');
      if (freeNotes) {
        freeNotes.oninput = () => {
          this.state.freeNotes = freeNotes.value;
          this.saveState();
        };
      }

      // Ending tab events
      const endUnlock = document.getElementById('ending-unlock-btn');
      if (endUnlock) endUnlock.onclick = () => this.openActUnlockModal('act4');
      document.querySelectorAll('[data-end-mode]').forEach((btn) => {
        btn.onclick = () => {
          this.endingPreview = btn.getAttribute('data-end-mode');
          this.render();
        };
      });
    }
  };

  global.JubenshaPlayer = Player;
})(window);
