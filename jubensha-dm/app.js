/* Router, Modal & Toast UI helpers, App Bootstrapper */
(function (global) {
  'use strict';

  const E = global.JubenshaEngine;

  const UI = {
    toast: function (message, isError) {
      const wrap = document.getElementById('toast-wrap');
      if (!wrap) return;
      const el = document.createElement('div');
      el.className = 'toast' + (isError ? ' toast-error' : '');
      el.textContent = message;
      wrap.appendChild(el);
      setTimeout(() => {
        el.style.transition = 'opacity 0.25s ease';
        el.style.opacity = '0';
        setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 280);
      }, 2800);
    },

    showModal: function (title, bodyHtml, wide) {
      const root = document.getElementById('modal-root');
      if (!root) return;
      root.innerHTML =
        '<div class="modal-backdrop" id="active-modal-backdrop">' +
          '<div class="modal-card' + (wide ? ' modal-wide' : '') + '" role="dialog" aria-modal="true">' +
            '<div class="between mb-2">' +
              '<h3 style="margin:0;font-size:19px;">' + E.escHtml(title) + '</h3>' +
              '<button class="btn btn-sm" id="active-modal-close" aria-label="关闭">✕</button>' +
            '</div>' +
            '<div>' + bodyHtml + '</div>' +
          '</div>' +
        '</div>';
      const backdrop = document.getElementById('active-modal-backdrop');
      const closeBtn = document.getElementById('active-modal-close');
      if (closeBtn) closeBtn.onclick = () => this.closeModal();
      if (backdrop) {
        backdrop.onclick = (e) => {
          if (e.target === backdrop) this.closeModal();
        };
      }
    },

    closeModal: function () {
      const root = document.getElementById('modal-root');
      if (root) root.innerHTML = '';
    }
  };

  const App = {
    goDmHub: function () {
      try {
        window.history.replaceState({}, '', window.location.pathname);
      } catch (e) {}
      global.JubenshaDM.openHub();
    },

    goPlayerJoin: function (scriptId) {
      global.JubenshaPlayer.openJoinForm(scriptId);
    },

    init: async function () {
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') UI.closeModal();
      });

      const params = new URLSearchParams(window.location.search);
      const mode = (params.get('mode') || 'dm').toLowerCase();
      const scriptId = params.get('script');
      const n = params.get('n');
      const room = params.get('room');

      if (mode === 'player') {
        if (scriptId && room) {
          await global.JubenshaPlayer.openRoom(scriptId, n, room);
        } else {
          await global.JubenshaPlayer.openJoinForm(scriptId);
        }
      } else {
        if (scriptId) {
          await global.JubenshaDM.openScript(scriptId, n, room);
        } else {
          await global.JubenshaDM.openHub();
        }
      }
    }
  };

  global.JubenshaUI = UI;
  global.JubenshaApp = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => App.init());
  } else {
    App.init();
  }
})(window);
