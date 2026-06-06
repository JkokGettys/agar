// hud.js — all DOM overlays + panels (start screen, game over, score, leaderboard).
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';

export class HUD {
  constructor() {
    this.startScreen = document.getElementById('start-screen');
    this.gameOver = document.getElementById('game-over');
    this.nameInput = document.getElementById('name-input');
    this.playBtn = document.getElementById('play-btn');
    this.againBtn = document.getElementById('again-btn');
    this.swatches = document.getElementById('swatches');
    this.scoreEl = document.getElementById('score-value');
    this.lbEl = document.getElementById('leaderboard-list');
    this.playersEl = document.getElementById('players');
    this.pingEl = document.getElementById('ping');
    this.statusEl = document.getElementById('status');
    this.color = Utils.pick(CONFIG.colors.cells);
    this._buildSwatches();
  }

  _buildSwatches() {
    CONFIG.colors.cells.forEach((col) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = col;
      if (col === this.color) b.classList.add('selected');
      b.addEventListener('click', () => {
        this.color = col;
        this.swatches.querySelectorAll('.swatch').forEach((s) => s.classList.remove('selected'));
        b.classList.add('selected');
      });
      this.swatches.appendChild(b);
    });
  }

  name() { return (this.nameInput.value || '').trim().slice(0, 14); }

  onPlay(fn) {
    this.playBtn.addEventListener('click', () => fn(this.name(), this.color));
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(this.name(), this.color); });
  }
  onRespawn(fn) { this.againBtn.addEventListener('click', fn); }

  hideStart() { this.startScreen.classList.add('hidden'); }
  showStart() { this.startScreen.classList.remove('hidden'); }
  hideGameOver() { this.gameOver.classList.add('hidden'); }
  showGameOver(stats) {
    document.getElementById('go-score').textContent = Utils.formatNumber(stats.score | 0);
    document.getElementById('go-rank').textContent = '#' + (stats.rank || 1);
    document.getElementById('go-time').textContent = this._fmtTime(stats.time || 0);
    document.getElementById('go-killer').textContent = stats.killedBy || '???';
    this.gameOver.classList.remove('hidden');
  }

  _fmtTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ':' + String(sec).padStart(2, '0');
  }

  setScore(n) { this.scoreEl.textContent = Utils.formatNumber(n); }
  setPlayers(n) { this.playersEl.textContent = n; }
  setPing(ms) { this.pingEl.textContent = ms == null ? '' : `  ·  ${ms} ms`; }

  setStatus(text) {
    if (!text) { this.statusEl.classList.add('hidden'); return; }
    this.statusEl.textContent = text;
    this.statusEl.classList.remove('hidden');
  }

  setLeaderboard(list, selfId) {
    const el = this.lbEl;
    el.replaceChildren();
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const li = document.createElement('li');
      if (c.me) li.className = 'me';
      const rank = document.createElement('span'); rank.className = 'rank'; rank.textContent = i + 1;
      const name = document.createElement('span'); name.className = 'lname'; name.textContent = c.n;
      const mass = document.createElement('span'); mass.className = 'lmass'; mass.textContent = Utils.formatNumber(c.m);
      li.append(rank, name, mass);
      el.appendChild(li);
    }
  }
}
