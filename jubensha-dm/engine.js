/* Core Jubensha Engine: schema validation, dynamic player scaling, deterministic PINs, theme, TTS, audio, storage */
(function (global) {
  'use strict';

  const ACT_IDS = ['act0', 'act1', 'act2', 'act3', 'act4'];
  const ROOM_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function nl2p(str) {
    const raw = String(str == null ? '' : str).trim();
    if (!raw) return '';
    return raw
      .split(/\n{2,}/)
      .map((para) => '<p>' + escHtml(para).replace(/\n/g, '<br>') + '</p>')
      .join('');
  }

  // Deterministic 32-bit FNV-1a + Murmur finalizer
  function hash32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function randomRoomCode() {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    }
    return out;
  }

  function normalizeRoomCode(code) {
    const cleaned = String(code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4);
    return cleaned || 'K7M2';
  }

  // Deterministic unique 4-digit PINs for roles and act1..act4 based on (roomCode, scriptId, playerCount)
  function generateSessionCodes(roomCode, scriptId, playerCount, roles) {
    const room = normalizeRoomCode(roomCode);
    const seedPrefix = room + '|' + scriptId + '|' + String(playerCount);
    const usedRolePins = new Set();
    const rolePins = {};

    (roles || []).forEach((role) => {
      let salt = 0;
      let pin = '';
      do {
        const h = hash32(seedPrefix + '|role|' + role.id + '|' + salt);
        pin = String(1000 + (h % 9000));
        salt++;
      } while (usedRolePins.has(pin));
      usedRolePins.add(pin);
      rolePins[role.id] = pin;
    });

    const usedActCodes = new Set();
    const actCodes = { act0: '' };
    ['act1', 'act2', 'act3', 'act4'].forEach((actId) => {
      let salt = 0;
      let code = '';
      do {
        const h = hash32(seedPrefix + '|act|' + actId + '|' + salt);
        code = String(1000 + (h % 9000));
        salt++;
      } while (usedActCodes.has(code) || usedRolePins.has(code));
      usedActCodes.add(code);
      actCodes[actId] = code;
    });

    return { roomCode: room, rolePins: rolePins, actCodes: actCodes };
  }

  // Schema v1.0 validator (used for imported local JSON and sanity checks)
  function validateScript(data) {
    const errors = [];
    if (!data || typeof data !== 'object') {
      return { valid: false, errors: ['文件内容不是有效的 JSON 对象'] };
    }
    const reqTop = ['schemaVersion', 'id', 'title', 'theme', 'playerRange', 'factions', 'acts', 'roles', 'clues', 'truth'];
    reqTop.forEach((k) => {
      if (data[k] === undefined || data[k] === null) errors.push('缺少必填字段: ' + k);
    });
    if (errors.length) return { valid: false, errors: errors };

    if (!Array.isArray(data.acts) || data.acts.length !== 5) {
      errors.push('acts 必须恰好包含 5 幕（act0–act4）');
    } else {
      ACT_IDS.forEach((id, idx) => {
        if (!data.acts[idx] || data.acts[idx].id !== id) {
          errors.push('第 ' + (idx + 1) + ' 幕的 id 应为 ' + id);
        }
      });
    }

    if (!Array.isArray(data.factions) || data.factions.length < 2) {
      errors.push('factions 至少包含 2 个阵营');
    }
    const factionIds = new Set((data.factions || []).map((f) => f.id));

    if (!Array.isArray(data.roles) || data.roles.length < (data.playerRange.min || 6)) {
      errors.push('roles 数量不足');
    }
    const roleIds = new Set();
    let culpritCount = 0;
    (data.roles || []).forEach((r) => {
      if (!r.id || !r.codename) errors.push('存在缺少 id 或 codename 的角色');
      roleIds.add(r.id);
      if (!factionIds.has(r.factionId)) errors.push('角色 ' + r.id + ' 引用了不存在的阵营 ' + r.factionId);
      if (r.isCulprit) culpritCount++;
      if (!r.acts || !r.acts.act0 || !r.acts.act1 || !r.acts.act2 || !r.acts.act3) {
        errors.push('角色 ' + r.id + ' 缺少 act0–act3 剧本内容');
      }
    });
    if (culpritCount !== 1) errors.push('必须恰好有 1 位真凶（当前: ' + culpritCount + '）');
    if (!data.truth || !roleIds.has(data.truth.culpritRoleId)) {
      errors.push('truth.culpritRoleId 指向了不存在的角色');
    }

    const clueIds = new Set();
    (data.clues || []).forEach((c) => {
      if (!c.id || !c.title || !c.content) errors.push('存在缺少必填字段的线索');
      clueIds.add(c.id);
      if (c.scope === 'role' && !roleIds.has(c.ownerRoleId)) {
        errors.push('私密线索 ' + c.id + ' 的 ownerRoleId 无效');
      }
      (c.requireRoleIds || []).forEach((rid) => {
        if (!roleIds.has(rid)) errors.push('线索 ' + c.id + ' 的 requireRoleIds 引用了无效角色 ' + rid);
      });
    });

    ((data.truth && data.truth.keyEvidenceIds) || []).forEach((cid) => {
      if (!clueIds.has(cid)) errors.push('truth.keyEvidenceIds 引用了不存在的线索 ' + cid);
    });

    return { valid: errors.length === 0, errors: errors };
  }

  // Dynamic player-count filtering
  function filterScriptForCount(script, n) {
    const minP = (script.playerRange && script.playerRange.min) || 6;
    const maxP = (script.playerRange && script.playerRange.max) || script.roles.length;
    const count = Math.max(minP, Math.min(maxP, parseInt(n, 10) || minP));

    const activeRoles = script.roles
      .filter((r) => (r.minPlayers || minP) <= count)
      .map((r) => Object.assign({}, r));

    const activeRoleIds = new Set(activeRoles.map((r) => r.id));

    activeRoles.forEach((r) => {
      r.activeRelationships = (r.relationships || []).filter((rel) => activeRoleIds.has(rel.targetRoleId));
    });

    const activeClues = (script.clues || []).filter((c) => {
      const reqOk = (c.requireRoleIds || []).every((id) => activeRoleIds.has(id));
      const ownerOk = c.scope !== 'role' || activeRoleIds.has(c.ownerRoleId);
      return reqOk && ownerOk;
    });

    const factionMap = {};
    (script.factions || []).forEach((f) => {
      factionMap[f.id] = Object.assign({}, f, { roles: [], count: 0 });
    });
    activeRoles.forEach((r) => {
      if (factionMap[r.factionId]) {
        factionMap[r.factionId].roles.push(r);
        factionMap[r.factionId].count++;
      }
    });

    const roleMap = {};
    activeRoles.forEach((r) => {
      roleMap[r.id] = r;
    });

    const clueMap = {};
    activeClues.forEach((c) => {
      clueMap[c.id] = c;
    });

    return {
      count: count,
      activeRoles: activeRoles,
      activeRoleIds: activeRoleIds,
      activeClues: activeClues,
      factions: (script.factions || []).map((f) => factionMap[f.id]),
      factionMap: factionMap,
      roleMap: roleMap,
      clueMap: clueMap
    };
  }

  // Hex color helpers for dynamic theming
  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16)
      ];
    }
    if (h.length === 6) {
      return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16)
      ];
    }
    return [0, 212, 170];
  }

  function applyTheme(theme) {
    const t = theme || {};
    const root = document.documentElement;
    const accent = t.accent || '#00d4aa';
    const accent2 = t.accent2 || '#6366f1';
    const bg = t.bg || '#0b1020';
    const surface = t.surface || '#131b31';
    const palette = t.palette || 'tech';

    const [ar, ag, ab] = hexToRgb(accent);
    const [a2r, a2g, a2b] = hexToRgb(accent2);
    const [sr, sg, sb] = hexToRgb(surface);

    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-rgb', ar + ',' + ag + ',' + ab);
    root.style.setProperty('--accent2', accent2);
    root.style.setProperty('--accent2-rgb', a2r + ',' + a2g + ',' + a2b);
    root.style.setProperty('--bg', bg);
    root.style.setProperty('--surface', surface);
    root.style.setProperty('--surface-rgb', sr + ',' + sg + ',' + sb);
    root.style.setProperty('--surface-elevated', 'rgba(' + Math.min(255, sr + 16) + ',' + Math.min(255, sg + 18) + ',' + Math.min(255, sb + 24) + ',0.92)');
    root.setAttribute('data-palette', palette);
  }

  function resetTheme() {
    applyTheme({
      palette: 'tech',
      accent: '#00d4aa',
      accent2: '#6366f1',
      bg: '#0b1020',
      surface: '#131b31'
    });
  }

  // LocalStorage JSON wrapper
  const Storage = {
    get: function (key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) {
        return fallback;
      }
    },
    set: function (key, val) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch (e) {
        // Ignore quota/private-mode errors gracefully
      }
    },
    remove: function (key) {
      try {
        localStorage.removeItem(key);
      } catch (e) {}
    }
  };

  // Script catalog & loader
  const CUSTOM_SCRIPTS_KEY = 'jubensha_custom_scripts_v1';
  const scriptCache = {};

  function getCustomScripts() {
    return Storage.get(CUSTOM_SCRIPTS_KEY, []);
  }

  function saveCustomScript(scriptObj) {
    const list = getCustomScripts().filter((s) => s.id !== scriptObj.id);
    list.unshift(scriptObj);
    Storage.set(CUSTOM_SCRIPTS_KEY, list);
    scriptCache[scriptObj.id] = scriptObj;
  }

  async function fetchCatalog() {
    let entries = [];
    try {
      const resp = await fetch('scripts/index.json', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        entries = Array.isArray(data.scripts) ? data.scripts : [];
      }
    } catch (e) {
      console.warn('Unable to load scripts/index.json:', e);
    }

    const custom = getCustomScripts();
    const merged = entries.slice();
    custom.forEach((s) => {
      const meta = {
        id: s.id,
        file: null,
        custom: true,
        title: s.title,
        subtitle: s.subtitle || '',
        duration: s.duration || '3 小时',
        playerRange: s.playerRange || { min: 6, max: s.roles.length, recommended: Math.min(11, s.roles.length) },
        tags: s.tags || [],
        badge: (s.theme && s.theme.badge) || '本地导入剧本',
        accent: (s.theme && s.theme.accent) || '#00d4aa'
      };
      const idx = merged.findIndex((m) => m.id === s.id);
      if (idx >= 0) merged[idx] = meta;
      else merged.unshift(meta);
      scriptCache[s.id] = s;
    });
    return merged;
  }

  async function loadScript(scriptId, catalog) {
    if (scriptCache[scriptId]) return scriptCache[scriptId];
    const custom = getCustomScripts().find((s) => s.id === scriptId);
    if (custom) {
      scriptCache[scriptId] = custom;
      return custom;
    }
    const list = catalog || (await fetchCatalog());
    const entry = list.find((item) => item.id === scriptId);
    const fileUrl = (entry && entry.file) || ('scripts/' + encodeURIComponent(scriptId) + '.json');
    const resp = await fetch(fileUrl, { cache: 'no-store' });
    if (!resp.ok) throw new Error('无法加载剧本文件：' + fileUrl + '（HTTP ' + resp.status + '）');
    const data = await resp.json();
    const check = validateScript(data);
    if (!check.valid) {
      throw new Error('剧本格式校验未通过：' + check.errors.join('；'));
    }
    scriptCache[scriptId] = data;
    return data;
  }

  // Gentle Web Audio chime (no external audio assets)
  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
      const now = ctx.currentTime;
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.9);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.95);
      });
      setTimeout(() => {
        try { ctx.close(); } catch (e) {}
      }, 2000);
    } catch (e) {
      // Audio blocked by autoplay policy — silently ignore
    }
  }

  // Browser-native SpeechSynthesis TTS with sentence chunking & Chinese voice auto-selection
  const TTS = {
    supported: typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined',
    rate: 1.0,
    speaking: false,
    paused: false,
    _chunks: [],
    _idx: 0,
    _onChange: null,

    getChineseVoice: function () {
      if (!this.supported) return null;
      const voices = window.speechSynthesis.getVoices() || [];
      const zhCN = voices.find((v) => /zh[-_]?cn/i.test(v.lang));
      if (zhCN) return zhCN;
      return voices.find((v) => /^zh/i.test(v.lang)) || null;
    },

    setRate: function (r) {
      this.rate = parseFloat(r) || 1.0;
    },

    onChange: function (fn) {
      this._onChange = fn;
    },

    _emit: function () {
      if (typeof this._onChange === 'function') {
        this._onChange({ speaking: this.speaking, paused: this.paused, supported: this.supported });
      }
    },

    speak: function (text) {
      if (!this.supported) return false;
      this.stop();
      const cleaned = String(text || '').trim();
      if (!cleaned) return false;
      // Split by Chinese/English sentence breaks to avoid browser long-utterance cutoff
      const parts = cleaned.match(/[^。！？!?\n]+[。！？!?\n]*/g) || [cleaned];
      this._chunks = parts.map((p) => p.trim()).filter(Boolean);
      this._idx = 0;
      this.speaking = true;
      this.paused = false;
      this._emit();
      this._speakNext();
      return true;
    },

    _speakNext: function () {
      if (!this.speaking || this._idx >= this._chunks.length) {
        this.speaking = false;
        this.paused = false;
        this._emit();
        return;
      }
      const utt = new SpeechSynthesisUtterance(this._chunks[this._idx]);
      utt.lang = 'zh-CN';
      utt.rate = this.rate;
      const v = this.getChineseVoice();
      if (v) utt.voice = v;
      utt.onend = () => {
        if (!this.speaking) return;
        this._idx++;
        this._speakNext();
      };
      utt.onerror = () => {
        this.speaking = false;
        this.paused = false;
        this._emit();
      };
      try {
        window.speechSynthesis.speak(utt);
      } catch (e) {
        this.speaking = false;
        this.paused = false;
        this._emit();
      }
    },

    pauseOrResume: function () {
      if (!this.supported || !this.speaking) return;
      if (this.paused) {
        window.speechSynthesis.resume();
        this.paused = false;
      } else {
        window.speechSynthesis.pause();
        this.paused = true;
      }
      this._emit();
    },

    stop: function () {
      this.speaking = false;
      this.paused = false;
      this._chunks = [];
      this._idx = 0;
      if (this.supported) {
        try { window.speechSynthesis.cancel(); } catch (e) {}
      }
      this._emit();
    }
  };

  // Build player entry URL based on current location
  function buildPlayerUrl(scriptId, playerCount, roomCode) {
    const base = window.location.origin + window.location.pathname;
    const params = new URLSearchParams();
    params.set('mode', 'player');
    params.set('script', scriptId);
    params.set('n', String(playerCount));
    params.set('room', normalizeRoomCode(roomCode));
    return base + '?' + params.toString();
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  global.JubenshaEngine = {
    ACT_IDS: ACT_IDS,
    escHtml: escHtml,
    nl2p: nl2p,
    randomRoomCode: randomRoomCode,
    normalizeRoomCode: normalizeRoomCode,
    generateSessionCodes: generateSessionCodes,
    validateScript: validateScript,
    filterScriptForCount: filterScriptForCount,
    applyTheme: applyTheme,
    resetTheme: resetTheme,
    Storage: Storage,
    fetchCatalog: fetchCatalog,
    loadScript: loadScript,
    saveCustomScript: saveCustomScript,
    playChime: playChime,
    TTS: TTS,
    buildPlayerUrl: buildPlayerUrl,
    copyText: copyText
  };
})(window);
