// 다온 키오스크 엔진: 화면 그리기, 15초 힌트·30초 초기화 타이머, 사건 감지, 다음 단계 계산, 미션 판정.
// 챗봇(서버)은 이 엔진이 만든 snapshot()을 읽기만 한다. 키오스크 조작은 사용자만 한다.

import { art } from './art.js';

export const won = (n) => `${n.toLocaleString('ko-KR')}원`;

export function josa(word, withBatchim, without) {
  const last = String(word).replace(/[^가-힣0-9a-zA-Z]+$/u, '').slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return word + ((code - 0xac00) % 28 ? withBatchim : without);
  if (/[0-9]/.test(last)) return word + ('013678'.includes(last) ? withBatchim : without);
  return word + without;
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
function hash(s) { let x = 2166136261; for (const c of s) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; }

// ============================================================ 공통
class BaseKiosk {
  constructor(root, data, { mode, mission, hooks = {}, now = () => new Date() }) {
    this.root = root; this.data = data; this.mode = mode; this.mission = mission;
    this.hooks = hooks; this.now = now;
    this.idle = 0; this.hinted = false; this.timer = null; this.finished = false;
    this.screen = null; this.title = ''; this.popup = null; this.highlightId = null; this.toast = null;
    this.pressHistory = [];
    this.log = { start: Date.now(), presses: 0, wrongPresses: 0, resets: 0, dwell: {} };
    this.screenSince = Date.now();
  }

  start() {
    this.resetOrder();
    this.go('attract');
    this.timer = setInterval(() => this.tick(), 1000);
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  // ---------------- 타이머 (대기 화면·완료 화면에서는 멈춤, 실제 키오스크와 같음)
  timerActive() { return !this.finished && !['attract', 'done', 'paying', 'card_out', 'receipt'].includes(this.screen); }
  tick() {
    if (!this.timerActive()) { this.idle = 0; this.renderCountdown(); return; }
    if (this.hooks.isHeld?.()) return; // 다온이가 말하는 동안에는 시간을 멈춘다
    this.idle += 1;
    if (this.mode === 'help' && !this.hinted && this.idle >= this.data.idle_hint_sec) {
      this.hinted = true;
      this.emit('idle');
    }
    if (this.mode === 'help' && !this.warned && this.data.reset_sec - this.idle <= 10) { this.warned = true; this.hooks.onWarn?.(); }
    if (this.idle >= this.data.reset_sec) this.timeoutReset();
    this.renderCountdown();
  }
  activity() { this.idle = 0; this.hinted = false; this.warned = false; this.renderCountdown(); }
  timeoutReset() {
    this.log.resets += 1;
    this.resetOrder();
    this.go('attract');
    this.emit('timeout_reset', { reset_after_sec: this.data.reset_sec });
  }
  renderCountdown() {
    const el = this.root.querySelector('.k-count');
    if (!el) return;
    const left = this.data.reset_sec - this.idle;
    el.textContent = this.timerActive() && left <= this.data.reset_sec / 2 ? `⏱ ${left}초 후 처음 화면으로 돌아갑니다` : '';
  }

  // ---------------- 화면 이동
  markDwell() {
    const sec = Math.round((Date.now() - this.screenSince) / 1000);
    const key = this.currentTitle();
    if (key && sec > 0) this.log.dwell[key] = Math.max(this.log.dwell[key] || 0, sec);
    this.screenSince = Date.now();
  }
  currentTitle() { return this.popup ? `팝업: ${this.popup.text}` : this.title; }
  go(screen) {
    this.markDwell();
    this.screen = screen; this.popup = null; this.highlightId = null;
    this.render();
    this.hooks.onScreen?.(screen);
    const voice = this.voiceFor(screen);
    if (voice) this.hooks.onVoice?.(voice, screen);
  }
  voiceFor(screen) { return { card: '카드를 투입구에 넣어 주세요.', card_out: '결제가 완료되었습니다. 카드를 빼 주세요.' }[screen]; }
  payScreen() { return 'pay_method'; }
  showPopup(p, onClose) {
    this.markDwell();
    this.popup = { ...p, onClose }; this.highlightId = null;
    this.render();
    this.hooks.onPopup?.();
    this.emit('popup', { popup: { text: p.text, sub: p.sub || '', buttons: [p.accept.label, p.decline.label] } });
  }
  closePopup(accepted) {
    const p = this.popup;
    this.markDwell();
    this.popup = null;
    this.hooks.onPopup?.();
    p.onClose?.(accepted);
    if (!this.popup) this.render();
  }

  // ---------------- 버튼
  btn(id, label, { cls = '', sub, emoji, disabled = false, reason, selected = false, onClick, aria } = {}) {
    const b = h('button', {
      class: `kb ${cls}${disabled ? ' is-disabled' : ''}${selected ? ' is-selected' : ''}`,
      'data-btn': id, 'data-label': aria || label, 'aria-disabled': disabled ? 'true' : null,
      'data-reason': disabled ? (reason || 'disabled') : null,
    },
    emoji ? h('span', { class: 'kb-emoji' }, emoji) : null,
    h('span', { class: 'kb-label' }, label),
    sub ? h('span', { class: 'kb-sub' }, sub) : null);
    b.addEventListener('click', (e) => { e.stopPropagation(); this.press(id, aria || label, onClick, disabled, reason); });
    return b;
  }

  press(id, label, fn, disabled, reason) {
    if (this.finished) return;
    this.activity();
    this.log.presses += 1;
    this.hooks.onPress?.(id);
    if (this.highlightId === id) this.highlightId = null;
    const t = Date.now();
    this.pressHistory = this.pressHistory.filter((p) => t - p.t < 30000);
    const watch = disabled || id === 'home';
    if (watch) {
      this.pressHistory.push({ id, t });
      const n = this.pressHistory.filter((p) => p.id === id).length;
      if (n >= 2) {
        this.log.wrongPresses += 1;
        this.pressHistory = this.pressHistory.filter((p) => p.id !== id);
        this.emit('wrong_press', { wrong_press: { id, label, reason: disabled ? reason || 'disabled' : id, count: n } });
      }
    }
    if (!disabled && fn) fn();
  }

  homeButton() { return this.btn('home', '처음으로', { cls: 'kb-home', emoji: '🏠', onClick: () => { this.resetOrder(); this.go('attract'); } }); }
  backButton(fn) { return this.btn('back', '이전', { cls: 'kb-back', emoji: '◀', onClick: fn }); }

  highlight(id) {
    this.highlightId = id;
    this.root.querySelectorAll('.is-hl').forEach((e) => e.classList.remove('is-hl'));
    const el = this.root.querySelector(`[data-btn="${CSS.escape(id)}"]`);
    if (el) { el.classList.add('is-hl'); el.scrollIntoView?.({ block: 'nearest' }); return true; }
    return false;
  }

  emit(event, extra = {}) { this.hooks.onEvent?.(event, extra); }

  // ---------------- 그리기
  render() {
    const view = this.view(this.screen) || { body: h('div') };
    this.title = view.title || '';
    const theme = this.data.theme;
    const head = h('div', { class: 'k-head' },
      h('span', { class: 'k-store' }, `${this.data.emoji} ${this.data.name}`),
      h('span', { class: 'k-count' }));
    const frame = h('div', { class: `k-frame theme-${theme} screen-${this.screen}` },
      head,
      view.title ? h('div', { class: 'k-title' }, view.title) : null,
      h('div', { class: 'k-body' }, view.body),
      view.foot ? h('div', { class: 'k-foot' }, view.foot) : null);
    if (view.overlay) frame.append(view.overlay);
    if (this.popup) frame.append(this.popupView());
    if (this.toast) frame.append(h('div', { class: 'k-toast' }, this.toast));
    this.root.replaceChildren(frame);
    if (this.highlightId) this.highlight(this.highlightId);
    this.renderCountdown();
  }
  popupView() {
    const p = this.popup;
    return h('div', { class: 'k-modal' }, h('div', { class: 'k-popup' },
      h('div', { class: 'k-popup-text' }, p.text),
      p.sub ? h('div', { class: 'k-popup-sub' }, p.sub) : null,
      h('div', { class: 'k-popup-btns' },
        this.btn('popup_yes', p.accept.label, { cls: 'kb-primary', onClick: () => this.closePopup(true) }),
        this.btn('popup_no', p.decline.label, { cls: 'kb-ghost', onClick: () => this.closePopup(false) }))));
  }
  flash(msg, ms = 1500, then) {
    this.toast = msg; this.render();
    setTimeout(() => { this.toast = null; then ? then() : this.render(); }, ms);
  }

  // ---------------- 공통 화면
  view(screen) {
    const fn = this[`v_${screen}`];
    return fn ? fn.call(this) : null;
  }
  v_attract() {
    // 햄버거 가게: 아래쪽 '주문하기'를 눌러야 시작
    if (this.data.start_button) {
      return { title: '', body: h('div', { class: 'attract' },
        h('div', { class: 'attract-art' }, h('div', { class: 'attract-emoji' }, this.data.emoji), h('div', {}, this.data.name)),
        this.btn('attract', this.data.start_button, { cls: 'kb-start', onClick: () => this.go(this.firstScreen()) })) };
    }
    const b = this.btn('attract', '주문하시려면 화면을 터치하세요', {
      cls: 'kb-attract', emoji: this.data.emoji, sub: '화면 아무 곳이나 눌러 주세요',
      onClick: () => this.go(this.firstScreen()),
    });
    return { title: '', body: h('div', { class: 'attract' }, b) };
  }
  v_pay_method() {
    const go = (id) => ({ card: 'card', transit: 'card', easy: 'pay_easy', gift: 'pay_gift' }[id]);
    return {
      title: '결제 방법을 골라 주세요',
      body: h('div', { class: 'grid-2' }, this.data.pay_methods.map((m) =>
        this.btn(`pay_${m.id}`, m.label, { cls: 'kb-big', emoji: { card: '💳', transit: '🚇', easy: '📱', gift: '🎁' }[m.id],
          onClick: () => { this.payMethod = m.id; this.go(go(m.id)); } }))),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => this.go(this.beforePay()))),
    };
  }
  v_pay_easy() {

  const scanQR = () => {
    if (this.screen !== 'pay_easy') return;

    this.activity();

    this.screen = 'paying';
    this.render();

    setTimeout(() => {
      if (this.screen === 'paying') {
        this.go('receipt');
      }
    }, 1500);
  };

  return {

    title: '휴대폰 결제 앱의 QR 코드를 스캐너에 대 주세요',

    body: h(
      'div',
      { class: 'card-area' },

      this.btn(
        'easy_scan',
        'QR 코드 스캔하기',
        {
          cls: 'kb-slot',
          emoji: '▦',
          sub: '연습용 QR 코드를 인식해 주세요',
          onClick: scanQR
        }
      ),

      h(
        'div',
        { class: 'deadend' },
        h('div', { class: 'qr' }, '▦▦▦'),
        h('p', {}, '연습용 휴대폰 결제 화면입니다.')
      )
    ),

    foot: h(
      'div',
      { class: 'foot-row' },
      this.homeButton(),
      this.backButton(() => this.go(this.payScreen()))
      )
    };
  }
  
  v_pay_gift() {

  const scanGift = () => {
    if (this.screen !== 'pay_gift') return;

    this.activity();

    this.screen = 'paying';
    this.render();

    setTimeout(() => {
      if (this.screen === 'paying') {
        this.go('receipt');
      }
    }, 1500);
  };

  return {

    title: '기프티콘 바코드를 스캐너에 대 주세요',

    body: h(
      'div',
      { class: 'card-area' },

      this.btn(
        'gift_scan',
        '바코드 스캔하기',
        {
          cls: 'kb-slot',
          emoji: '▥',
          sub: '연습용 바코드를 인식해 주세요',
          onClick: scanGift
        }
      ),

      h(
        'div',
        { class: 'deadend' },
        h('div', { class: 'qr' }, '|||| ||| ||||'),
        h(
          'p',
          {},
          '연습용 기프티콘입니다. 실제 번호는 입력하지 마세요.'
        )
      )
    ),

    foot: h(
      'div',
      { class: 'foot-row' },
      this.homeButton(),
      this.backButton(() => this.go(this.payScreen()))
      )
    };
  }
  v_card() {
    const guide = this.data.card_guide;
    const insert = () => {
      this.cardPicked = false;
      this.screen = 'paying'; this.render();
      setTimeout(() => { if (this.screen === 'paying') this.go('card_out'); }, 2000);
    };
    const tip = this.cardPicked ? '카드를 잡았어요' : '내 카드 (눌러서 집기)';
    const card = this.btn('card', tip, {
      cls: guide ? `cg-card${this.cardPicked ? ' is-picked' : ''}` : `kb-card${this.cardPicked ? ' is-selected' : ''}`, emoji: guide ? null : '💳', aria: '내 카드',
      onClick: () => { this.cardPicked = true; this.render(); } });
    const slot = this.btn('card_slot', guide ? '신용카드' : '카드 꽂는 곳', {
      cls: guide ? 'cg-slot' : 'kb-slot', emoji: guide ? null : '⬇', sub: guide ? null : 'IC칩이 위로, 화살표 방향으로', aria: '카드 꽂는 곳',
      onClick: () => { if (this.cardPicked) insert(); else this.flash('먼저 카드를 눌러서 집어 주세요'); } });
    if (guide) {
      card.replaceChildren(h('span', { class: 'cg-chip' }), h('span', { class: 'cg-num' }, '1111  1111  1111  1111'), h('span', { class: 'cg-tip' }, tip));
      slot.replaceChildren(h('span', { class: 'cg-slot-label' }, h('span', { class: 'cg-led' }), '신용카드'), h('span', { class: 'cg-mouth' }, h('span', {}, 'IC CARD')));
    }
    // 끌어다 놓기도 지원
    card.addEventListener('pointerdown', (e) => {
      card.setPointerCapture(e.pointerId); card.classList.add('dragging');
      const move = (ev) => { card.style.transform = `translate(${ev.clientX - e.clientX}px, ${ev.clientY - e.clientY}px)`; };
      const up = (ev) => {
        card.removeEventListener('pointermove', move); card.removeEventListener('pointerup', up);
        card.classList.remove('dragging'); card.style.transform = '';
        const r = slot.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
          this.activity(); insert();
        }
      };
      card.addEventListener('pointermove', move); card.addEventListener('pointerup', up);
    });
    const foot = h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => { this.cardPicked = false; this.go(this.payScreen()); }));
    if (!guide) return { title: 'IC카드를 투입구에 넣어 주세요', body: h('div', { class: 'card-area' }, slot, card), foot };
    return { title: '카드 삽입 대기',
      body: h('div', { class: 'card-area card-guide' },
        h('div', { class: 'cg-help' },
          h('div', { class: 'cg-mini' }, h('span', { class: 'cg-mini-chip' }), h('span', { class: 'cg-callout' }, 'IC칩', h('br'), '위쪽 방향')),
          h('p', {}, 'IC칩을 위쪽으로 향하게 하여', h('br'), '신용카드 넣는 곳에 넣으면', h('br'), '결제가 진행됩니다.')),
        slot, h('div', { class: 'cg-arrow' }, '▲'), card),
      foot };
  }

  v_card_out() {
    if (this.data.card_guide) {
      const card = this.btn('card_out', '내 카드 (눌러서 빼기)', { cls: 'cg-card is-out', aria: '내 카드 빼기', onClick: () => this.go('receipt') });
      card.replaceChildren(h('span', { class: 'cg-chip' }), h('span', { class: 'cg-num' }, '1111  1111  1111  1111'), h('span', { class: 'cg-tip' }, '내 카드 (눌러서 빼기)'));
      return { title: '카드를 빼 주세요',
        body: h('div', { class: 'card-area card-guide' }, h('div', { class: 'paid' }, '✔ 결제가 완료되었습니다'),
          h('div', { class: 'cg-slot is-static' }, h('span', { class: 'cg-slot-label' }, h('span', { class: 'cg-led' }), '신용카드'), h('span', { class: 'cg-mouth' }, h('span', {}, 'IC CARD'))),
          h('div', { class: 'cg-arrow down' }, '▼'), card) };
    }
    return { title: '카드를 빼 주세요',
      body: h('div', { class: 'card-area' }, h('div', { class: 'paid' }, '✔ 결제가 완료되었습니다'),
        this.btn('card_out', '내 카드 (눌러서 빼기)', { cls: 'kb-card', emoji: '💳', onClick: () => this.go('receipt') })) };
  }
  v_paying() {

  const messages = {
    card: '카드를 빼지 마세요.',
    transit: '결제가 끝날 때까지 기다려 주세요.',
    easy: 'QR 코드 결제를 처리하고 있어요.',
    gift: '기프티콘 바코드를 확인하고 있어요.'
  };

  return {
    title: '결제 중입니다',

    body: h(
      'div',
      { class: 'deadend' },
      h('div', { class: 'spin' }),
      h(
        'p',
        {},
        messages[this.payMethod] ||
        '잠시만 기다려 주세요.'
        )
      )
    };
  }
  
  v_receipt() {
    return { title: '영수증을 출력하시겠어요?',
      body: h('div', { class: 'grid-2' },
        this.btn('receipt_yes', '출력', { cls: 'kb-big', emoji: '🧾', onClick: () => this.finish() }),
        this.btn('receipt_no', '출력 안 함', { cls: 'kb-big', emoji: '✖', onClick: () => this.finish() })) };
  }
  v_done() {
    return { title: this.doneTitle(), body: h('div', { class: 'done' }, this.doneBody()) };
  }

  finish() {
    const result = this.checkMission();
    this.finished = true;
    this.go('done');
    this.markDwell();
    const total = Math.round((Date.now() - this.log.start) / 1000);
    const stuck = Object.entries(this.log.dwell).filter(([, s]) => s >= 10)
      .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([screen, sec]) => ({ screen, sec }));
    const log = {
      kiosk: this.data.id, kiosk_name: this.data.name, mode: this.mode, mission: this.mission.goal,
      result: result.ok ? '완료' : '주문 내용이 미션과 다름', mismatches: result.mismatches,
      total_sec: total, timeout_resets: this.log.resets, wrong_presses: this.log.wrongPresses,
      presses: this.log.presses, stuck_points: stuck, order: this.orderSummary(),
    };
    this.stop();
    this.hooks.onFinish?.(log);
  }

  // ---------------- 챗봇에게 넘길 상태
  visibleButtons() {
    const root = this.root.getBoundingClientRect();
    let els = [...this.root.querySelectorAll('[data-btn]')].filter((e) => !e.closest('[inert]')); // 뒤에 가려진 화면은 뺀다
    if (els.length > 50) els = els.filter((e) => !(e.dataset.btn.startsWith('seat_') && e.getAttribute('aria-disabled')));
    return els.map((e) => {
      const r = e.getBoundingClientRect();
      const x = (r.left + r.width / 2 - root.left) / root.width;
      const y = (r.top + r.height / 2 - root.top) / root.height;
      const v = y < 0.34 ? '위쪽' : y < 0.67 ? '가운데' : '아래쪽';
      const hz = x < 0.34 ? '왼쪽' : x < 0.67 ? '가운데' : '오른쪽';
      const b = { id: e.dataset.btn, label: e.dataset.label, position: v === '가운데' && hz === '가운데' ? '화면 가운데' : `${v} ${hz}` };
      if (e.getAttribute('aria-disabled')) b.state = e.dataset.reason === 'soldout' ? '품절' : e.dataset.reason === 'hours' ? '판매 시간 아님' : '누를 수 없음';
      else if (e.classList.contains('is-selected')) b.state = '선택됨';
      return b;
    });
  }
  snapshot() {
    const buttons = this.visibleButtons();
    const next = this.suggestNext();
    let next_step = null;
    if (next) {
      const b = buttons.find((x) => x.id === next.id);
      next_step = { id: next.id, label: b ? b.label : next.label || next.id, position: b ? b.position : null, why: next.why || '' };
    }
    return {
      kiosk: this.data.id, kiosk_name: this.data.name, mode: this.mode,
      screen: this.popup ? 'popup' : this.screen, screen_title: this.currentTitle(),
      popup: this.popup ? { text: this.popup.text, sub: this.popup.sub || '' } : null,
      visible_buttons: buttons, goal: this.mission.goal, next_step,
      seconds_idle: this.idle, ...this.extraSnapshot(),
    };
  }
}

// ============================================================ 카페·햄버거 가게 (주문형)
export class OrderKiosk extends BaseKiosk {
  constructor(root, data, opts) {
    super(root, data, opts);
    this.items = Object.fromEntries(data.items.map((it) => [it.id, it]));
    this.groups = data.option_groups;
    this.tabOf = (it) => (Array.isArray(it.tab) ? it.tab : [it.tab]);
  }
  resetOrder() {
    this.place = null; this.cart = []; this.tab = this.data.start_tab; this.page = 0;
    this.pending = null; this.shownPopups = new Set(); this.cardPicked = false; this.phone = '';
    this.disposables = []; this.pointInfo = null;
  }
  firstScreen() { return this.data.place.at === 'cart' ? 'menu' : 'place'; }
  get stages() { return ['메뉴 고르기', '주문 확인', '결제하기']; }
  stageOf(s = this.screen) {
    if (s === 'done') return 3;
    if (['cart', 'disposables'].includes(s) || s.startsWith('point')) return 1;
    return ['card', 'card_out', 'paying', 'receipt'].includes(s) || s.startsWith('pay_') ? 2 : 0;
  }
  beforePay() { return this.data.point ? 'point' : 'cart'; }

  // ---------------- 메뉴 계산
  itemsInTab(tab) { return this.data.items.filter((it) => this.tabOf(it).includes(tab)); }
  pageOf(it, tab) { return Math.floor(this.itemsInTab(tab).indexOf(it) / this.data.page_size); }
  available(it) {
    if (it.soldout) return { ok: false, reason: 'soldout' };
    if (it.hours) {
      const d = this.now(); const m = d.getHours() * 60 + d.getMinutes();
      const [fh, fm] = it.hours.from.split(':').map(Number); const [th, tm] = it.hours.to.split(':').map(Number);
      if (m < fh * 60 + fm || m >= th * 60 + tm) return { ok: false, reason: 'hours' };
    }
    return { ok: true };
  }
  groupVisible(g, opts) {
    const w = this.groups[g].when;
    return !w || Object.entries(w).every(([k, vals]) => vals.includes(opts[k]));
  }
  defaultOpts(it) {
    const o = { ...(it.fixed || {}) };
    for (const g of [...(it.options || []), ...(it.flow || [])]) {
      if (o[g] !== undefined) continue;
      const grp = this.groups[g];
      const d = grp.choices.find((c) => c.default);
      o[g] = grp.multi ? [] : d ? d.id : null;
    }
    return o;
  }
  linePrice(it, opts, extras = []) {
    let p = it.price;
    for (const [g, v] of Object.entries(opts)) {
      const grp = this.groups[g]; if (!grp) continue;
      for (const id of Array.isArray(v) ? v : [v]) p += grp.choices.find((c) => c.id === id)?.add || 0;
    }
    return p + extras.reduce((s, e) => s + e.add, 0);
  }
  optLabels(it, opts, extras = []) {
    const out = [];
    for (const g of [...(it.options || []), ...(it.flow || [])]) {
      const grp = this.groups[g]; const v = opts[g];
      if (!this.groupVisible(g, opts) || v === null || v === undefined) continue;
      for (const id of Array.isArray(v) ? v : [v]) {
        const c = grp.choices.find((x) => x.id === id);
        if (c && (!c.default || g === 'temp')) out.push(c.label.replace(/ \(.*\)$/, ''));
      }
    }
    return [...out, ...extras.map((e) => e.label)];
  }
  cartTotal() { return this.cart.reduce((s, l) => s + l.unit * l.qty, 0); }

  // ---------------- 화면
  v_place() {
    const p = this.data.place;
    return { title: p.question,
      body: h('div', { class: 'grid-2 place' }, p.choices.map((c) => this.btn(`place_${c.id}`, c.label, {
        cls: 'kb-huge', emoji: c.id === 'dine_in' ? '🍽️' : '🛍️', onClick: () => { this.place = c.id; this.go('menu'); } }))),
      foot: h('div', { class: 'foot-row' }, this.homeButton()) };
  }

  v_menu() {
    const tabs = h('div', { class: 'tabs' }, this.data.tabs.map((t) => this.btn(`tab_${t}`, t, {
      cls: 'kb-tab', selected: t === this.tab, onClick: () => { this.tab = t; this.page = 0; this.render(); } })));
    const all = this.itemsInTab(this.tab);
    const pages = Math.max(1, Math.ceil(all.length / this.data.page_size));
    const slice = all.slice(this.page * this.data.page_size, (this.page + 1) * this.data.page_size);
    const grid = h('div', { class: 'menu-grid' }, slice.map((it) => {
      const av = this.available(it);
      return this.btn(`item_${it.id}`, it.name, {
        cls: 'kb-item', emoji: it.emoji,
        sub: av.ok ? won(it.price) : av.reason === 'soldout' ? '품절' : it.hours.label,
        disabled: !av.ok, reason: av.reason, onClick: () => this.openItem(it) });
    }));
    const pager = pages > 1 ? h('div', { class: 'pager' },
      this.btn('page_prev', '◀ 이전', { cls: 'kb-page', disabled: this.page === 0, reason: 'first_page', onClick: () => { this.page -= 1; this.render(); } }),
      h('span', { class: 'page-no' }, `${this.page + 1} / ${pages}`),
      this.btn('page_next', '다음 ▶', { cls: 'kb-page', disabled: this.page >= pages - 1, reason: 'last_page', onClick: () => { this.page += 1; this.render(); } }))
      : h('div', { class: 'pager' });
    const banner = this.btn('banner', this.data.banner.text, { cls: 'kb-banner',
      onClick: () => { this.tab = this.data.banner.tab; this.page = 0; this.render(); } });
    const count = this.cart.reduce((s, l) => s + l.qty, 0);
    return {
      title: '메뉴를 골라 주세요',
      body: h('div', { class: 'menu' }, banner, tabs, grid, pager),
      foot: h('div', { class: 'foot-row' }, this.homeButton(),
        h('div', { class: 'cart-sum' }, count ? `담은 메뉴 ${count}개 · ${won(this.cartTotal())}` : '담은 메뉴가 없어요'),
        this.btn('go_cart', '주문하기', { cls: 'kb-primary', disabled: !count, reason: 'empty_cart', onClick: () => this.go('cart') })),
      overlay: this.pending && this.data.option_style === 'sheet' ? this.sheetView() : null,
    };
  }

  openItem(it) {
    const groups = [...(it.options || []), ...(it.flow || [])];
    if (!groups.length) { this.pending = { item: it, opts: this.defaultOpts(it), extras: [] }; this.addPending(); return; }
    this.pending = { item: it, opts: this.defaultOpts(it), extras: [], step: -1 };
    if (this.data.option_style === 'sheet') this.render();
    else this.nextStep();
  }

  // ---- 카페: 한 장짜리 옵션 창
  sheetView() {
    const { item: it, opts } = this.pending;
    const rows = (it.options || []).filter((g) => this.groupVisible(g, opts)).map((g) => {
      const grp = this.groups[g];
      return h('div', { class: 'opt-row' }, h('div', { class: 'opt-label' }, grp.label),
        h('div', { class: 'opt-choices' }, grp.choices.map((c) => this.btn(`opt_${g}_${c.id}`, c.label, {
          cls: 'kb-opt', sub: c.add ? `+${won(c.add)}` : null, selected: opts[g] === c.id, aria: `${grp.label} ${c.label}`,
          onClick: () => { opts[g] = c.id; this.render(); } }))));
    });
    return h('div', { class: 'k-modal' }, h('div', { class: 'k-sheet' },
      h('div', { class: 'sheet-head' }, `${it.emoji} ${it.name}`),
      h('div', { class: 'sheet-body' }, rows),
      h('div', { class: 'sheet-foot' },
        this.btn('opt_cancel', '취소', { cls: 'kb-ghost', onClick: () => { this.pending = null; this.render(); } }),
        this.btn('opt_add', `담기 · ${won(this.linePrice(it, opts))}`, { cls: 'kb-primary', aria: '담기', onClick: () => this.addPending() }))));
  }

  // ---- 햄버거 가게: 단계별 화면
  stepsOf(p) { return (p.item.flow || []).filter((g) => !(p.item.fixed && g in p.item.fixed)); }
  nextStep() {
    const p = this.pending; const steps = this.stepsOf(p);
    const cur = steps[p.step];
    const afterCur = () => {
      let i = p.step + 1;
      while (i < steps.length && !this.groupVisible(steps[i], p.opts)) i += 1;
      if (i >= steps.length) { this.addPending(); return; }
      p.step = i; this.go('step');
    };
    if (cur) {
      const pop = (this.data.popups || []).find((x) => x.trigger === 'after_step' && x.step === cur &&
        (!x.when || Object.entries(x.when).every(([k, v]) => v.includes(p.opts[k]))));
      if (pop) {
        this.showPopup(pop, (yes) => {
          if (yes && pop.accept.set_opt) { const s = pop.accept.set_opt; p.opts[s.key] = s.value; p.extras.push({ label: s.label, add: s.add }); }
          afterCur();
        });
        return;
      }
    }
    afterCur();
  }
  v_step() {
    const p = this.pending; const g = this.stepsOf(p)[p.step]; const grp = this.groups[g];
    const choose = (c) => {
      if (grp.multi) { const a = p.opts[g]; const i = a.indexOf(c.id); if (i >= 0) a.splice(i, 1); else a.push(c.id); this.render(); }
      else { p.opts[g] = c.id; this.nextStep(); }
    };
    const body = h('div', { class: 'step' },
      h('div', { class: 'step-item' }, `${p.item.emoji} ${p.item.name}`),
      h('div', { class: grp.choices.length > 4 ? 'grid-2 step-choices' : 'step-choices' }, grp.choices.map((c) => this.btn(`opt_${g}_${c.id}`, c.label, {
        cls: 'kb-step', sub: c.add ? `+${won(c.add)}` : null, aria: c.label.replace(/ \(.*\)$/, ''),
        selected: grp.multi ? p.opts[g].includes(c.id) : p.opts[g] === c.id, onClick: () => choose(c) }))));
    const back = () => {
      let i = p.step - 1; const steps = this.stepsOf(p);
      while (i >= 0 && !this.groupVisible(steps[i], p.opts)) i -= 1;
      if (i < 0) { this.pending = null; this.go('menu'); } else { p.step = i; this.render(); }
    };
    return { title: grp.question, body,
      foot: h('div', { class: 'foot-row' },
        this.btn('opt_cancel', '취소', { cls: 'kb-ghost', onClick: () => { this.pending = null; this.go('menu'); } }),
        this.backButton(back),
        grp.multi ? this.btn('step_next', '선택 완료', { cls: 'kb-primary', onClick: () => this.nextStep() }) : null) };
  }

  addPending() {
    const { item: it, opts, extras } = this.pending;
    this.pending = null;
    const key = JSON.stringify([it.id, opts, extras]);
    const same = this.cart.find((l) => l.key === key);
    if (same) same.qty += 1;
    else this.cart.push({ key, id: it.id, name: it.name, emoji: it.emoji, qty: 1, opts: { ...opts }, extras, unit: this.linePrice(it, opts, extras), labels: this.optLabels(it, opts, extras) });
    if (this.mission?.check?.cart && !this.mission.check.cart.some((m) => m.item === it.id)) {
      this.emit('wrong_press', { wrong_press: { id: `item_${it.id}`, label: it.name, reason: 'not_in_goal', count: 1 } });
    }
    const tab = this.tab;
    const pop = (this.data.popups || []).find((x) => x.trigger === 'after_add' && !(x.once && this.shownPopups.has(x.id)) &&
      !(x.when_tab_not || []).includes(tab) && x.accept.add_item !== it.id);
    const backToMenu = () => this.render();
    // 단계 화면(햄버거 가게)에서 왔으면 메뉴 화면으로 먼저 돌아간 뒤 팝업·알림을 띄운다
    if (this.screen !== 'menu') { this.markDwell(); this.screen = 'menu'; this.highlightId = null; this.hooks.onScreen?.('menu'); }
    if (pop) {
      this.shownPopups.add(pop.id);
      this.showPopup(pop, (yes) => {
        if (yes && pop.accept.add_item) {
          const a = this.items[pop.accept.add_item];
          this.cart.push({ key: JSON.stringify([a.id, {}, []]), id: a.id, name: a.name, emoji: a.emoji, qty: 1, opts: {}, extras: [], unit: a.price, labels: [] });
        }
        backToMenu();
      });
      return;
    }
    this.flash(`${it.name} 담았어요`, 900, backToMenu);
  }

  v_cart() {
    const next = this.data.disposables ? 'disposables' : this.afterOrder();
    const rows = this.cart.map((l, i) => h('div', { class: 'cart-row' },
      h('div', { class: 'cart-name' }, `${l.emoji} ${l.name}`, l.labels.length ? h('div', { class: 'cart-opt' }, l.labels.join(' · ')) : null),
      h('div', { class: 'cart-qty' },
        this.btn(`qty_minus_${i}`, '−', { cls: 'kb-qty', aria: `${l.name} 수량 빼기`, disabled: l.qty <= 1, reason: 'min_qty', onClick: () => { l.qty -= 1; this.render(); } }),
        h('span', { class: 'qty' }, `${l.qty}`),
        this.btn(`qty_plus_${i}`, '+', { cls: 'kb-qty', aria: `${l.name} 수량 더하기`, onClick: () => { l.qty += 1; this.render(); } })),
      h('div', { class: 'cart-price' }, won(l.unit * l.qty)),
      this.btn(`del_${i}`, '삭제', { cls: 'kb-del', aria: `${l.name} 삭제`, onClick: () => { this.cart.splice(i, 1); this.render(); } })));
    return { title: '주문 내역을 확인해 주세요',
      body: h('div', { class: 'cart' }, rows.length ? rows : h('p', { class: 'empty' }, '담은 메뉴가 없어요'),
        h('div', { class: 'cart-total' }, `합계 ${won(this.cartTotal())}`)),
      foot: h('div', { class: 'foot-row' }, this.homeButton(),
        this.btn('more', '메뉴 더 담기', { cls: 'kb-ghost', onClick: () => this.go('menu') }),
        ...(this.data.place.at === 'cart'
          ? this.data.place.choices.map((c) => this.btn(`place_${c.id}`, c.label, { cls: 'kb-primary', disabled: !this.cart.length, reason: 'empty_cart', onClick: () => { this.place = c.id; this.go(next); } }))
          : [this.btn('pay', '결제하기', { cls: 'kb-primary', disabled: !this.cart.length, reason: 'empty_cart', onClick: () => this.go(next) })])) };
  }
  afterOrder() { return this.data.point ? 'point' : 'pay_method'; }

  // ---- 카페: 일회용품 고르기 (여러 개 가능, '안 받기'는 혼자만)
  v_disposables() {
    const d = this.data.disposables;
    const alone = d.choices.filter((c) => c.exclusive).map((c) => c.id);
    const toggle = (c) => {
      const on = this.disposables.includes(c.id);
      if (on) this.disposables = this.disposables.filter((id) => id !== c.id);
      else if (c.exclusive) this.disposables = [c.id];
      else this.disposables = [...this.disposables.filter((id) => !alone.includes(id)), c.id];
      this.render();
    };
    return { title: d.question,
      body: h('div', { class: 'disposables' }, h('p', { class: 'note' }, d.note),
        h('div', { class: 'grid-2' }, d.choices.map((c) => this.btn(`disp_${c.id}`, c.label, {
          cls: 'kb-big', emoji: c.emoji, selected: this.disposables.includes(c.id), onClick: () => toggle(c) })))),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => this.go('cart')),
        this.btn('disp_done', '선택 완료', { cls: 'kb-primary', disabled: !this.disposables.length, reason: 'choose_first', onClick: () => this.go(this.afterOrder()) })) };
  }
  disposableLabels() { return (this.data.disposables?.choices || []).filter((c) => this.disposables.includes(c.id)).map((c) => c.label); }

  v_point() {
    return { title: '포인트를 적립하시겠어요?',
      body: h('div', { class: 'point' },
        this.btn('point_skip', '건너뛰기', { cls: 'kb-skip', onClick: () => { this.pointInfo = null; this.go('pay_method'); } }),
        h('div', { class: 'grid-2' },
          this.btn('point_phone', '전화번호로 적립', { cls: 'kb-big', emoji: '📞', onClick: () => { this.phone = '010'; this.go('point_phone'); } }),
          this.btn('point_barcode', '바코드로 적립', { cls: 'kb-big', emoji: '▥', onClick: () => this.go('point_barcode') }))),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => this.go(this.data.disposables ? 'disposables' : 'cart'))) };
  }
  // 휴대폰 번호 입력판 (실제 매장 키오스크처럼 010이 먼저 들어가 있음)
  phonePad({ onOk, onCancel }) {
    const n = this.phone;
    const disp = n.length <= 3 ? n : n.length <= 7 ? `${n.slice(0, 3)}-${n.slice(3)}` : `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7)}`;
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '전체지움', '0', '지움'];
    return h('div', { class: 'pp' },
      h('div', { class: 'pp-title' }, '핸드폰 번호를 입력해 주세요.'),
      h('div', { class: 'pp-input' }, disp),
      h('div', { class: 'pp-keys' }, keys.map((k) => this.btn(k === '전체지움' ? 'key_clear' : k === '지움' ? 'key_del' : `key_${k}`, k, {
        cls: `pp-key${k.length > 1 ? ' pp-small' : ''}`, onClick: () => {
          if (k === '전체지움') this.phone = '010';
          else if (k === '지움') this.phone = this.phone.length > 3 ? this.phone.slice(0, -1) : '010';
          else if (this.phone.length < 11) this.phone += k;
          this.render();
        } }))),
      h('div', { class: 'pp-btns' },
        this.btn('key_cancel', '취소', { cls: 'pp-cancel', onClick: onCancel }),
        this.btn('key_ok', '확인', { cls: 'pp-ok', disabled: n.length < 11, reason: 'short_number', onClick: onOk })));
  }
  v_point_phone() {
    return { title: '포인트 적립',
      body: h('div', { class: 'pp-wrap' }, this.phonePad({
        onOk: () => this.earnPoint(`010-****-${this.phone.slice(7)}`), onCancel: () => this.go('point') }),
        h('p', { class: 'note' }, '연습용이에요. 아무 숫자나 눌러 칸을 채우면 돼요.')),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => this.go('point'))) };
  }
  v_point_barcode() {
    return { title: '바코드를 아래 스캐너에 대 주세요',
      body: h('div', { class: 'card-area' },
        this.btn('point_scan', '바코드 스캔하기', { cls: 'kb-slot', emoji: '▥', sub: '연습용 멤버십 바코드를 인식해 주세요', onClick: () => this.earnPoint('멤버십 바코드') }),
        h('div', { class: 'deadend' }, h('div', { class: 'qr' }, '|||| ||| ||||'), h('p', {}, '연습용 멤버십 바코드예요'))),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => this.go('point'))) };
  }
  // 회원 확인 → 적립 내용 확인 → 결제 → 완료 화면에서 적립 결과
  earnPoint(who) {
    const from = this.screen; const order = this.cart;
    this.flash('회원 정보를 확인하고 있어요', 1200, () => {
      if (this.screen !== from || this.cart !== order) return; // 그사이 다른 화면으로 나감
      const earned = Math.floor(this.cartTotal() * 0.05);
      this.pointInfo = { who, earned, total: 1200 + earned };
      this.go('point_result');
    });
  }
  v_point_result() {
    const p = this.pointInfo;
    const row = (k, v) => h('div', { class: 'point-row' }, h('span', {}, k), h('b', {}, v));
    return { title: '포인트 적립 내용을 확인해 주세요',
      body: h('div', { class: 'point-result' }, row('회원', p.who), row('보유 포인트', `${(p.total - p.earned).toLocaleString('ko-KR')}점`),
        row('적립 예정 포인트', `+${p.earned.toLocaleString('ko-KR')}점`), h('p', { class: 'note' }, '결제가 완료되면 적립됩니다.')),
      foot: h('div', { class: 'foot-row' }, this.homeButton(), this.backButton(() => { this.pointInfo = null; this.go('point'); }),
        this.btn('point_ok', '확인', { cls: 'kb-primary', onClick: () => this.go('pay_method') })) };
  }

  doneTitle() { return '주문이 완료되었습니다'; }
  doneBody() {
    this.orderNo = this.orderNo || 100 + (hash(String(Date.now())) % 900);
    return [h('div', { class: 'order-no' }, `주문 번호 ${this.orderNo}번`), h('p', {}, '번호가 불리면 카운터에서 받아 가세요'),
      ...(this.pointInfo ? [h('p', { class: 'point-done' }, `포인트 ${this.pointInfo.earned.toLocaleString('ko-KR')}점 적립 (보유 포인트 ${this.pointInfo.total.toLocaleString('ko-KR')}점)`)] : [])];
  }
  orderSummary() {
    return { place: this.place === 'takeout' ? '포장' : this.place === 'dine_in' ? '매장' : '미선택',
      items: this.cart.map((l) => `${l.name}${l.labels.length ? ` (${l.labels.join(', ')})` : ''} × ${l.qty}`), total: this.cartTotal(),
      ...(this.data.disposables ? { disposables: this.disposableLabels() } : {}), point: this.pointInfo ? `${this.pointInfo.earned}점 적립` : '적립 안 함' };
  }
  extraSnapshot() {
    const names = this.data.items.map((it) => {
      const tab = this.tabOf(it)[0]; const av = this.available(it);
      return `${it.name} — ${tab} 탭 ${this.pageOf(it, tab) + 1}쪽${av.ok ? '' : av.reason === 'soldout' ? ' (품절)' : ' (판매 시간 아님)'}`;
    });
    return {
      place: this.place, cart: this.cart.map((l) => `${l.name}${l.labels.length ? ` (${l.labels.join(', ')})` : ''} × ${l.qty}`),
      cart_total: this.cartTotal(), current_tab: this.screen === 'menu' ? `${this.tab} ${this.page + 1}쪽` : null,
      selection: { disposables: this.disposableLabels(), point: this.pointInfo ? `${this.pointInfo.earned}점 적립 예정` : null },
      pending_item: this.pending ? this.pending.item.name : null, all_menu_names: names,
    };
  }

  // ---------------- 미션 판정
  lineMatches(l, m) { return l.id === m.item && Object.entries(m.opts || {}).every(([k, v]) => l.opts[k] === v); }
  missionState() {
    const ms = this.mission.check.cart;
    const need = ms.map((m) => ({ m, have: this.cart.filter((l) => this.lineMatches(l, m)).reduce((s, l) => s + l.qty, 0) }));
    const extra = this.cart.filter((l) => !ms.some((m) => this.lineMatches(l, m)));
    return { need, extra };
  }
  checkMission() {
    const c = this.mission.check; const out = [];
    if (c.place && this.place !== c.place) out.push(`${c.place === 'takeout' ? '포장' : '매장'}이어야 하는데 ${this.place === 'takeout' ? '포장' : '매장'}으로 골랐어요`);
    const { need, extra } = this.missionState();
    for (const { m, have } of need) {
      const it = this.items[m.item];
      if (have === m.qty) continue;
      const near = this.cart.find((l) => l.id === m.item && !this.lineMatches(l, m));
      if (near) {
        const diff = Object.entries(m.opts || {}).filter(([k, v]) => near.opts[k] !== v).map(([k, v]) => {
          const g = this.groups[k]; const lab = (id) => g.choices.find((x) => x.id === id)?.label.replace(/ \(.*\)$/, '') || id;
          return `${g.label}이(가) ${lab(near.opts[k])}(으)로 됐어요 (${lab(v)}여야 해요)`;
        });
        out.push(`${it.name}: ${diff.join(', ')}`);
      } else if (have === 0) out.push(`${josa(it.name, '이', '가')} 빠졌어요`);
      else out.push(`${josa(it.name, '을', '를')} ${have}개 담았어요 (${m.qty}개여야 해요)`);
    }
    for (const l of extra) if (!need.some(({ m }) => m.item === l.id)) out.push(`미션에 없는 ${josa(l.name, '이', '가')} 들어갔어요`);
    for (const id of c.disposables || []) {
      if (!this.disposables.includes(id)) out.push(`일회용품에서 '${this.data.disposables.choices.find((x) => x.id === id)?.label}'를 고르지 않았어요`);
    }
    if (c.point && !this.pointInfo) out.push('적립을 하지 않았어요');
    if (c.pay && this.payMethod !== c.pay) out.push(`결제를 '${c.pay_label || c.pay}'(으)로 하지 않았어요`);
    return { ok: out.length === 0, mismatches: out };
  }

  // ---------------- 다음에 누를 버튼 (코드가 정답 경로를 계산하고, 챗봇은 이걸 말로 풀어 줌)
  suggestNext() {
    const c = this.mission?.check; if (!c) return null;
    if (this.popup) return { id: 'popup_no', why: '미션에 필요 없는 추가 권유' };
    const s = this.screen;
    if (s === 'attract') return { id: 'attract', why: '시작하기' };
    if (s === 'place') return { id: `place_${c.place}`, why: '미션의 식사 장소' };
    const { need, extra } = this.missionState();
    const lack = need.find((x) => x.have < x.m.qty);
    if (s === 'menu' && this.pending) return this.suggestOption(lack);
    if (s === 'step') return this.suggestOption(lack);
    if (s === 'menu') {
      if (!lack || extra.length || need.some((x) => x.have > x.m.qty)) return { id: 'go_cart', why: '담기 끝, 주문 내역 확인' };
      const it = this.items[lack.m.item]; const tabs = this.tabOf(it);
      if (!tabs.includes(this.tab)) return { id: `tab_${tabs[0]}`, why: `${josa(it.name, '은', '는')} ${tabs[0]} 탭에 있음` };
      const pg = this.pageOf(it, this.tab);
      if (pg > this.page) return { id: 'page_next', why: `${josa(it.name, '은', '는')} ${pg + 1}쪽에 있음` };
      if (pg < this.page) return { id: 'page_prev', why: `${josa(it.name, '은', '는')} ${pg + 1}쪽에 있음` };
      return { id: `item_${it.id}`, why: '미션 메뉴' };
    }
    if (s === 'cart') {
      for (let i = 0; i < this.cart.length; i += 1) {
        const l = this.cart[i]; const m = c.cart.find((x) => this.lineMatches(l, x));
        if (!m) return { id: `del_${i}`, why: '미션에 없거나 옵션이 다른 메뉴' };
        const have = need.find((x) => x.m === m).have;
        if (have > m.qty) return { id: `qty_minus_${i}`, why: '수량이 많음' };
        if (have < m.qty) return { id: `qty_plus_${i}`, why: '수량이 모자람' };
      }
      if (lack) return { id: 'more', why: '아직 안 담은 메뉴가 있음' };
      return this.data.place.at === 'cart' ? { id: `place_${c.place}`, why: '주문 내역이 미션과 같음. 미션의 식사 장소 고르기' } : { id: 'pay', why: '주문 내역이 미션과 같음' };
    }
    return {
      disposables: this.disposables.length ? { id: 'disp_done', why: '일회용품 선택 끝' } : { id: 'disp_none', why: '무엇을 골라도 괜찮음. 필요한 것이 없으면 안 받기' },
      point: { id: 'point_skip', why: '적립은 해도 되고 건너뛰어도 됨. 적립하고 싶다면 전화번호로 적립' },
      point_phone: this.phone.length < 11 ? { id: 'key_1', why: '연습용이라 아무 숫자나 눌러 빈칸을 채우면 됨' } : { id: 'key_ok', why: '번호를 다 눌렀으니 적립' },
      point_barcode: { id: 'point_scan', why: '연습용 바코드 스캔하기' }, point_result: { id: 'point_ok', why: '적립 내용 확인' }, pay_method: { id: 'pay_card', why: '카드 결제' },
      pay_easy: {id: 'easy_scan', why: '연습용 QR 코드를 스캔하기'}, pay_gift: {id: 'gift_scan', why: '연습용 기프티콘 바코드를 스캔하기'},
      card: this.cardPicked ? { id: 'card_slot', why: '카드 꽂기' } : { id: 'card', why: '카드 집기' },
      card_out: { id: 'card_out', why: '결제가 끝났으니 카드 빼기' }, receipt: { id: 'receipt_no', why: '둘 다 괜찮음' },
    }[s] || null;
  }
  suggestOption(lack) {
    const p = this.pending; if (!p) return null;
    const m = lack && lack.m.item === p.item.id ? lack.m : this.mission.check.cart.find((x) => x.item === p.item.id);
    if (!m) return { id: 'opt_cancel', why: '미션에 없는 메뉴' };
    if (this.screen === 'step') {
      const g = this.stepsOf(p)[p.step]; const grp = this.groups[g];
      if (grp.multi) return { id: 'step_next', why: '추가·빼기는 필요 없음' };
      const want = m.opts?.[g] ?? grp.choices.find((x) => x.default)?.id ?? grp.choices[0].id;
      return { id: `opt_${g}_${want}`, why: '미션의 옵션' };
    }
    for (const g of (p.item.options || []).filter((x) => this.groupVisible(x, p.opts))) {
      const want = m.opts?.[g] ?? this.groups[g].choices.find((x) => x.default)?.id;
      if (want && p.opts[g] !== want) return { id: `opt_${g}_${want}`, why: '미션의 옵션' };
    }
    return { id: 'opt_add', why: '옵션이 맞음' };
  }
}

// ============================================================ 기차표
export class TrainKiosk extends BaseKiosk {
  constructor(root, data, opts) {
    super(root, data, opts);
    this.st = Object.fromEntries(data.stations.map((s) => [s.name, s]));
    this.types = Object.fromEntries(data.train_types.map((t) => [t.id, t]));
  }
  resetOrder() {
    this.from = this.data.default_from; this.to = null; this.date = null; this.hour = null;
    this.pax = { adult: 1, child: 0, senior: 0, disabled: 0 }; this.train = null; this.seats = []; this.seatMode = null;
    this.draft = null;
    this.monthOffset = 0; this.allPage = 0; this.cardPicked = false; this.resv = '';
  }
  firstScreen() { return 'task'; }
  get stages() { return ['기차 고르기', '좌석 고르기', '결제하기']; }
  stageOf(s = this.screen) {
    if (s === 'done') return 3;
    if (s.startsWith('seat_')) return 1;
    return ['confirm', 'card', 'card_out', 'paying', 'receipt'].includes(s) || s.startsWith('pay_') ? 2 : 0;
  }
  beforePay() { return 'confirm'; }
  today() { const d = this.now(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  dayLabel(iso) {
    const t = this.today(); const tm = new Date(t); tm.setDate(t.getDate() + 1);
    if (iso === isoDate(t)) return '오늘'; if (iso === isoDate(tm)) return '내일'; return null;
  }
  paxTotal(pax = this.pax) { return Object.values(pax).reduce((a, b) => a + b, 0); }
  foot(back, extra) { return h('div', { class: 'foot-row' }, this.homeButton(), back ? this.backButton(back) : null, extra || null); }

  editBooking(screen) {
    this.draft = { from: this.from, date: this.date, pax: { ...this.pax } };
    this.monthOffset = 0;
    if (screen === 'date' && this.date) {
      const today = this.today();
      const [year, month] = this.date.split('-').map(Number);
      this.monthOffset = Math.max(0, Math.min(1, (year - today.getFullYear()) * 12 + month - 1 - today.getMonth()));
    }
    this.go(screen);
  }
  returnToBooking(changes = {}) {
    Object.assign(this, changes);
    this.draft = null;
    this.train = null;
    this.seats = [];
    this.seatMode = null;
    this.cardPicked = false;
    this.go('booking');
  }
  searchTrains() {
    if (!this.st[this.from]) return this.flash('출발역을 골라 주세요.');
    if (!this.st[this.to]) return this.flash('도착역을 골라 주세요.');
    if (this.from === this.to) return this.flash('출발역과 도착역은 달라야 해요.');
    if (!this.date || this.hour === null) return this.flash('출발 날짜와 시간을 골라 주세요.');
    if (!this.paxTotal()) return this.flash('인원을 한 명 이상 골라 주세요.');
    this.go('trains');
  }
  v_booking() {
    const field = (screen, label, value) => this.btn(`booking_${screen}`, label, {
      cls: 'kb-booking-field', sub: value, aria: `${label}, ${value}`, onClick: () => this.editBooking(screen),
    });
    const date = this.date ? `${this.date} · ${pad(this.hour)}시` : '날짜와 시간 선택';
    const pax = this.data.passenger_types.filter((p) => this.pax[p.id])
      .map((p) => `${p.label} ${this.pax[p.id]}명`).join(' · ');
    return { title: '어디로 떠나볼까요?',
      body: h('div', { class: 'booking-form' },
        h('div', { class: 'booking-route' },
          field('from', '출발역', this.from || '역 선택'),
          h('span', { class: 'booking-arrow', 'aria-hidden': 'true' }, '→'),
          field('to', '도착역', this.to || '역 선택')),
        field('date', '가는 날', date),
        field('pax', '인원', pax || '인원 선택'),
        this.btn('booking_search', '열차 조회', { cls: 'kb-primary kb-booking-search', onClick: () => this.searchTrains() })),
      foot: this.foot(() => this.go('task')) };
  }

  v_task() {
    return { title: '원하시는 업무를 골라 주세요',
      body: h('div', { class: 'task-list' }, this.data.tasks.map((t) => this.btn(`task_${t.id}`, t.label, {
        cls: 'kb-huge', emoji: { buy: '🎫', find: '🔎', refund: '↩️' }[t.id],
        onClick: () => this.go(t.id === 'buy' ? 'booking' : 'find') }))),
      foot: this.foot() };
  }
  v_find() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '지우기', '0', '확인'];
    return { title: '예약 번호를 입력해 주세요',
      body: h('div', { class: 'keypad-wrap' }, h('div', { class: 'phone' }, this.resv || '__________'),
        h('div', { class: 'keypad' }, keys.map((k) => this.btn(k === '지우기' ? 'key_del' : k === '확인' ? 'key_ok' : `key_${k}`, k, {
          cls: k === '확인' ? 'kb-primary kb-key' : 'kb-key', onClick: () => {
            if (k === '지우기') this.resv = this.resv.slice(0, -1);
            else if (k === '확인') { this.flash('예약 내역이 없습니다'); return; }
            else if (this.resv.length < 10) this.resv += k;
            this.render();
          } })))),
      foot: this.foot(() => this.go('task')) };
  }
  v_from() {
    const main = this.data.stations.filter((s) => s.main);
    return { title: '출발역을 확인해 주세요',
      body: h('div', { class: 'station-wrap' },
        h('div', { class: 'cur-sel' }, `출발역: ${this.draft.from}`),
        h('div', { class: 'station-grid' }, main.map((s) => this.btn(`from_${s.name}`, s.name, {
          cls: 'kb-station', selected: s.name === this.draft.from, onClick: () => { this.draft.from = s.name; this.render(); } })))),
      foot: this.foot(() => this.returnToBooking(), this.btn('from_ok', '선택 완료', { cls: 'kb-primary', onClick: () => this.returnToBooking({ from: this.draft.from }) })) };
  }
  v_to() {
    const main = this.data.stations.filter((s) => s.main);
    return { title: '도착역을 골라 주세요',
      body: h('div', { class: 'station-wrap' },
        h('div', { class: 'cur-sel' }, `${this.from} → ?`),
        h('div', { class: 'station-grid' }, main.map((s) => this.btn(`to_${s.name}`, s.name, {
          cls: 'kb-station', selected: s.name === this.to, disabled: s.name === this.from, reason: 'same_station',
          onClick: () => this.returnToBooking({ to: s.name }) })),
        this.btn('to_all', '전체 역 보기 (가나다순)', { cls: 'kb-station kb-wide', emoji: '🔎', onClick: () => { this.allPage = 0; this.go('to_all'); } }))),
      foot: this.foot(() => this.returnToBooking()) };
  }
  v_to_all() {
    const all = [...this.data.stations].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const per = 12; const pages = Math.ceil(all.length / per);
    return { title: '도착역을 골라 주세요 (전체)',
      body: h('div', { class: 'station-wrap' },
        h('div', { class: 'station-grid' }, all.slice(this.allPage * per, (this.allPage + 1) * per).map((s) => this.btn(`to_${s.name}`, s.name, {
          cls: 'kb-station', selected: s.name === this.to, disabled: s.name === this.from, reason: 'same_station',
          onClick: () => this.returnToBooking({ to: s.name }) }))),
        h('div', { class: 'pager' },
          this.btn('page_prev', '◀ 이전', { cls: 'kb-page', disabled: this.allPage === 0, reason: 'first_page', onClick: () => { this.allPage -= 1; this.render(); } }),
          h('span', { class: 'page-no' }, `${this.allPage + 1} / ${pages}`),
          this.btn('page_next', '다음 ▶', { cls: 'kb-page', disabled: this.allPage >= pages - 1, reason: 'last_page', onClick: () => { this.allPage += 1; this.render(); } }))),
      foot: this.foot(() => this.go('to')) };
  }
  v_date() {
    const t = this.today();
    const first = new Date(t.getFullYear(), t.getMonth() + this.monthOffset, 1);
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < first.getDay(); i += 1) cells.push(h('span', { class: 'cal-empty' }));
    const limit = new Date(t); limit.setDate(t.getDate() + 30);
    for (let d = 1; d <= days; d += 1) {
      const dt = new Date(first.getFullYear(), first.getMonth(), d); const iso = isoDate(dt);
      const tag = this.dayLabel(iso);
      cells.push(this.btn(`date_${iso}`, `${d}`, { cls: `kb-day${tag ? ' is-near' : ''}`, sub: tag, aria: `${first.getMonth() + 1}월 ${d}일${tag ? ` (${tag})` : ''}`,
        selected: iso === this.draft.date, disabled: dt < t || dt > limit, reason: dt < t ? 'past' : 'too_far',
        onClick: () => { this.draft.date = iso; this.go('time'); } }));
    }
    return { title: '출발 날짜를 골라 주세요',
      body: h('div', { class: 'cal' },
        h('div', { class: 'cal-head' },
          this.btn('month_prev', '◀', { cls: 'kb-page', aria: '이전 달', disabled: this.monthOffset === 0, reason: 'first_page', onClick: () => { this.monthOffset -= 1; this.render(); } }),
          h('span', {}, `${first.getFullYear()}년 ${first.getMonth() + 1}월`),
          this.btn('month_next', '▶', { cls: 'kb-page', aria: '다음 달', disabled: this.monthOffset >= 1, reason: 'last_page', onClick: () => { this.monthOffset += 1; this.render(); } })),
        h('div', { class: 'cal-week' }, ['일', '월', '화', '수', '목', '금', '토'].map((w) => h('span', {}, w))),
        h('div', { class: 'cal-grid' }, cells)),
      foot: this.foot(() => this.returnToBooking()) };
  }
  availableHours(date) {
    const first = this.dayLabel(date) === '오늘' ? Math.max(5, this.now().getHours()) : 5;
    return Array.from({ length: Math.max(0, 23 - first) }, (_, i) => first + i);
  }
  v_time() {
    const date = this.draft.date;
    const available = this.availableHours(date);
    const hours = []; for (let x = 5; x <= 22; x += 1) hours.push(x);
    return { title: '출발 시간을 골라 주세요',
      body: h('div', { class: 'time-wrap' }, h('div', { class: 'cur-sel' }, date),
        !available.length ? h('p', { class: 'cur-sel' }, '남은 시간대가 없어요. 이전을 눌러 날짜를 바꿔 주세요.') : null,
        h('div', { class: 'time-grid' }, hours.map((x) => this.btn(`hour_${pad(x)}`, `${pad(x)}시`, {
          cls: 'kb-time', aria: `${pad(x)}시 (${x < 12 ? '오전' : '오후'} ${x <= 12 ? x : x - 12}시)`,
          selected: date === this.date && x === this.hour, disabled: !available.includes(x), reason: 'past',
          onClick: () => this.returnToBooking({ date, hour: x }) })))),
      foot: this.foot(() => this.go('date')) };
  }
  v_pax() {
    const pax = this.draft.pax;
    const rows = this.data.passenger_types.map((p) => h('div', { class: 'pax-row' },
      h('div', { class: 'pax-label' }, p.label, h('span', { class: 'pax-note' }, p.note)),
      this.btn(`pax_${p.id}_minus`, '−', { cls: 'kb-qty', aria: `${p.label} 빼기`, disabled: pax[p.id] <= 0, reason: 'min_qty', onClick: () => { pax[p.id] -= 1; this.render(); } }),
      h('span', { class: 'qty' }, `${pax[p.id]}명`),
      this.btn(`pax_${p.id}_plus`, '+', { cls: 'kb-qty', aria: `${p.label} 더하기`, disabled: this.paxTotal(pax) >= 9, reason: 'max_qty', onClick: () => { pax[p.id] += 1; this.render(); } })));
    return { title: '인원을 골라 주세요', body: h('div', { class: 'pax' }, rows),
      foot: this.foot(() => this.returnToBooking(), this.btn('pax_ok', '선택 완료', { cls: 'kb-primary', disabled: this.paxTotal(pax) < 1, reason: 'no_pax', onClick: () => this.returnToBooking({ pax }) })) };
  }
  trainList() {
    const st = this.st[this.to]; const base = this.hour * 60;
    const offs = [5, 20, 38, 52, 70, 95]; const order = ['KTX', '무궁화', 'KTX', '새마을', 'KTX', '무궁화'];
    const isToday = this.dayLabel(this.date) === '오늘'; const n = this.now(); const nowMin = n.getHours() * 60 + n.getMinutes();
    return offs.map((o, i) => {
      let type = order[i]; if (type === 'KTX' && !st.ktx) type = '새마을';
      const tt = this.types[type]; const dep = base + o; const dur = Math.max(10, Math.round(st.min * tt.speed));
      const n = (hash(this.to + this.hour + i) % 80) + 1;
      const no = type === 'KTX' ? pad(n).padStart(3, '0') : String((type === '새마을' ? 1000 : 1200) + n);
      const soldout = hash(`${this.to}${this.date}${this.hour}${i}`) % 5 === 0;
      return { no, type, label: tt.label, dep, arr: dep + dur, dur, price: Math.round((st.price * tt.price) / 100) * 100,
        soldout, past: isToday && dep < nowMin };
    });
  }
  v_trains() {
    const list = this.trainList();
    return { title: '열차를 골라 주세요',
      body: h('div', { class: 'trains' },
        h('div', { class: 'cur-sel' }, `${this.from} → ${this.to} · ${this.date} · ${this.paxTotal()}명`),
        h('div', { class: 'train-head' }, h('span', {}, '열차'), h('span', {}, '출발'), h('span', {}, '도착'), h('span', {}, '소요'), h('span', {}, '어른 요금')),
        list.map((t) => this.btn(`train_${t.no}`, `${t.label} ${t.no}  ${hhmm(t.dep)} → ${hhmm(t.arr)}  ${Math.floor(t.dur / 60)}시간 ${t.dur % 60}분  ${t.soldout ? '매진' : won(t.price)}`, {
          cls: `kb-train type-${t.type}`, aria: `${t.label} ${t.no}번 ${hhmm(t.dep)} 출발 ${hhmm(t.arr)} 도착${t.soldout ? ' 매진' : ''}`,
          disabled: t.soldout || t.past, reason: t.soldout ? 'soldout' : 'past', onClick: () => { this.train = t; this.seats = []; this.go('seat_mode'); } }))),
      foot: this.foot(() => this.returnToBooking()) };
  }
  v_seat_mode() {
    return { title: '좌석을 어떻게 고를까요?',
      body: h('div', { class: 'grid-2' },
        this.btn('seat_auto', '자동 배정', { cls: 'kb-huge', emoji: '🎲', sub: '빈자리를 알아서 골라 줘요', onClick: () => { this.seatMode = 'auto'; this.autoSeats(); this.go('confirm'); } }),
        this.btn('seat_manual', '직접 선택', { cls: 'kb-huge', emoji: '💺', sub: '창가·통로, 방향을 골라요', onClick: () => { this.seatMode = 'manual'; this.seats = []; this.go('seat_map'); } })),
      foot: this.foot(() => this.go('trains')) };
  }
  occupied(row, col) { return hash(`${this.train.no}${this.date}${row}${col}`) % 10 < 4; }
  seatInfo(row, col) {
    const back = this.data.seat_map.backward_rows.includes(row);
    return { window: col === 'A' || col === 'D', dir: back ? '역방향' : '순방향' };
  }
  autoSeats() {
    const need = this.paxTotal(); const out = [];
    for (let r = 9; r <= this.data.seat_map.rows && out.length < need; r += 1) {
      for (const c of ['C', 'B', 'D', 'A']) if (out.length < need && !this.occupied(r, c)) out.push(`${r}${c}`);
    }
    this.seats = out;
  }
  v_seat_map() {
    const need = this.paxTotal(); const rows = [];
    for (let r = 1; r <= this.data.seat_map.rows; r += 1) {
      const cell = (c) => {
        const id = `${r}${c}`; const occ = this.occupied(r, c); const inf = this.seatInfo(r, c); const sel = this.seats.includes(id);
        return this.btn(`seat_${id}`, id, { cls: `kb-seat${inf.window ? ' win' : ''}`, selected: sel,
          aria: `${id} ${inf.window ? '창가' : '통로'} ${inf.dir}${occ ? ' (예약됨)' : ''}`, disabled: occ, reason: 'taken',
          onClick: () => {
            if (sel) this.seats = this.seats.filter((x) => x !== id);
            else if (this.seats.length < need) this.seats.push(id);
            else { this.flash(`${need}자리까지만 고를 수 있어요`); return; }
            this.render();
          } });
      };
      rows.push(h('div', { class: 'seat-row' }, h('span', { class: 'row-no' }, `${r}`), cell('A'), cell('B'), h('span', { class: 'aisle' }), cell('C'), cell('D'),
        h('span', { class: 'row-dir' }, this.seatInfo(r, 'A').dir === '순방향' ? '▲순' : '▼역')));
    }
    return { title: `좌석을 ${need}개 골라 주세요`,
      body: h('div', { class: 'seatmap' }, h('div', { class: 'seat-legend' }, `${this.data.seat_map.car}호차 일반실 · 창가 A·D / 통로 B·C · 고른 자리: ${this.seats.join(', ') || '없음'}`),
        h('div', { class: 'seat-scroll' }, rows)),
      foot: this.foot(() => this.go('seat_mode'), this.btn('seat_ok', '선택 완료', { cls: 'kb-primary', disabled: this.seats.length !== need, reason: 'seat_count', onClick: () => this.go('confirm') })) };
  }
  fare() {
    return this.data.passenger_types.filter((p) => this.pax[p.id]).map((p) => {
      const unit = Math.round((this.train.price * (1 - p.discount)) / 100) * 100;
      return { label: p.label, n: this.pax[p.id], unit, sum: unit * this.pax[p.id] };
    });
  }
  v_confirm() {
    const f = this.fare(); const total = f.reduce((s, x) => s + x.sum, 0);
    return { title: '선택하신 내용을 확인해 주세요',
      body: h('div', { class: 'confirm' },
        h('div', {}, `${this.from} → ${this.to}`), h('div', {}, `${this.date} (${this.dayLabel(this.date) || ''}) ${hhmm(this.train.dep)} 출발`),
        h('div', {}, `${this.train.label} ${this.train.no}번 · ${this.data.seat_map.car}호차 ${this.seats.join(', ')}`),
        f.map((x) => h('div', { class: 'fare' }, `${x.label} ${x.n}명 × ${won(x.unit)}`)),
        h('div', { class: 'cart-total' }, `합계 ${won(total)}`)),
      foot: this.foot(() => this.go(this.seatMode === 'manual' ? 'seat_map' : 'seat_mode'), this.btn('confirm_pay', '결제하기', { cls: 'kb-primary', onClick: () => this.go('pay_method') })) };
  }
  doneTitle() { return '승차권이 발권되었습니다'; }
  doneBody() {
    return [h('div', { class: 'ticket' }, `🎫 ${this.from} → ${this.to}`, h('br'), `${this.date} ${hhmm(this.train.dep)} · ${this.train.label} ${this.train.no}`, h('br'), `${this.data.seat_map.car}호차 ${this.seats.join(', ')}`),
      h('p', {}, '아래 출구에서 승차권을 받아 가세요')];
  }
  orderSummary() {
    return { route: `${this.from} → ${this.to}`, date: this.date, train: this.train ? `${this.train.label} ${this.train.no} ${hhmm(this.train.dep)}` : null,
      pax: { ...this.pax }, seats: [...this.seats] };
  }
  extraSnapshot() {
    const date = ['date', 'time'].includes(this.screen) ? this.draft.date : this.date;
    const day = date && this.dayLabel(date);
    return { selection: {
      from: this.screen === 'from' ? this.draft.from : this.from, to: this.to,
      date: day ? `${date} (${day})` : date, hour: date === this.date ? this.hour : null,
      pax: { ...(this.screen === 'pax' ? this.draft.pax : this.pax) },
      train: this.train ? `${this.train.label} ${this.train.no} ${hhmm(this.train.dep)}` : null, seats: [...this.seats],
    } };
  }

  targetDate() { const t = this.today(); if (this.mission.check.date === 'tomorrow') t.setDate(t.getDate() + 1); return isoDate(t); }
  paxOk() { const want = this.mission.check.pax || {}; return Object.keys(this.pax).every((k) => this.pax[k] === (want[k] || 0)); }
  seatOk(seats) {
    const r = this.mission.check.seats; if (!r) return true;
    if (seats.length < 2) return !r.window || seats.some((s) => /[AD]$/.test(s));
    const rowsSame = new Set(seats.map((s) => parseInt(s, 10))).size === 1;
    const side = new Set(seats.map((s) => ('AB'.includes(s.slice(-1)) ? 'L' : 'R'))).size === 1;
    return (!r.adjacent || (rowsSame && side)) && (!r.window || seats.some((s) => /[AD]$/.test(s)));
  }
  checkMission() {
    const c = this.mission.check; const out = [];
    if (this.from !== '서울') out.push(`출발역이 ${this.from}(으)로 됐어요 (서울이어야 해요)`);
    if (this.to !== c.to) out.push(`도착역이 ${this.to}(으)로 됐어요 (${c.to}여야 해요)`);
    if (this.date !== this.targetDate()) out.push(`날짜가 ${this.date}(으)로 됐어요 (${c.date === 'tomorrow' ? '내일' : '오늘'}이어야 해요)`);
    const h0 = Math.floor(this.train.dep / 60) % 24;
    if (c.period && (c.period === 'am') !== (h0 < 12)) out.push(`${c.period === 'am' ? '오전' : '오후'} 열차여야 하는데 ${hhmm(this.train.dep)} 열차를 골랐어요`);
    if (c.type && this.train.type !== c.type) out.push(`${c.type}여야 하는데 ${this.train.label}를 골랐어요`);
    if (!this.paxOk()) out.push(`인원이 미션과 달라요 (${Object.entries(this.pax).filter(([, v]) => v).map(([k, v]) => `${this.data.passenger_types.find((p) => p.id === k).label} ${v}명`).join(', ')})`);
    if (!this.seatOk(this.seats)) out.push(`좌석 ${this.seats.join(', ')}이(가) 조건(나란히, 창가 포함)에 맞지 않아요`);
    return { ok: out.length === 0, mismatches: out };
  }
  suggestNext() {
    const c = this.mission?.check; if (!c) return null;
    const s = this.screen; const want = this.targetDate();
    const correction =
      this.from !== '서울' ? { id: 'booking_from', why: '출발역은 서울' } :
      this.to !== c.to ? { id: 'booking_to', why: '미션의 도착역 선택' } :
      this.date !== want || this.hour === null || (c.period && (c.period === 'am') !== (this.hour < 12))
        ? { id: 'booking_date', why: '미션의 날짜와 시간 선택' } :
      !this.paxOk() ? { id: 'booking_pax', why: '미션의 인원 선택' } : null;
    if (correction && ['trains', 'seat_mode', 'seat_map', 'confirm'].includes(s)) {
      return { id: 'back', why: correction.why };
    }
    switch (s) {
      case 'attract': return { id: 'attract', why: '시작하기' };
      case 'task': return { id: 'task_buy', why: '표 사기' };
      case 'booking': return correction || { id: 'booking_search', why: '조회 조건이 미션과 같음' };
      case 'find': return { id: 'back', why: '예약한 표가 없음' };
      case 'from': return this.draft.from === '서울' ? { id: 'from_ok', why: '출발역은 이미 서울' } : { id: 'from_서울', why: '출발역은 서울' };
      case 'to':
        if (this.from === c.to) return { id: 'back', why: '출발역과 도착역은 달라야 함' };
        return this.st[c.to].main ? { id: `to_${c.to}`, why: '미션의 도착역' } : { id: 'to_all', why: '목록에 없는 역' };
      case 'to_all': {
        if (this.from === c.to) return { id: 'back', why: '출발역과 도착역은 달라야 함' };
        const all = [...this.data.stations].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        const pg = Math.floor(all.findIndex((x) => x.name === c.to) / 12);
        return pg > this.allPage ? { id: 'page_next', why: '다음 쪽에 있음' } : pg < this.allPage ? { id: 'page_prev', why: '이전 쪽에 있음' } : { id: `to_${c.to}`, why: '미션의 도착역' };
      }
      case 'date': {
        const t = this.today(); const [wy, wm] = want.split('-').map(Number); const off = (wy - t.getFullYear()) * 12 + (wm - 1) - t.getMonth();
        if (off > this.monthOffset) return { id: 'month_next', why: '다음 달' };
        if (off < this.monthOffset) return { id: 'month_prev', why: '이전 달' };
        return { id: `date_${want}`, why: c.date === 'tomorrow' ? '내일' : '오늘' };
      }
      case 'time': {
        if (this.draft.date !== want) return { id: 'back', why: '날짜가 미션과 다름' };
        const hours = this.availableHours(this.draft.date).filter((hour) => !c.period || (c.period === 'am') === (hour < 12));
        const preferred = c.period === 'am' ? 9 : 14;
        const hour = hours.includes(preferred) ? preferred : hours[0];
        return hour === undefined ? { id: 'back', why: '미션에 맞는 남은 시간대가 없음' }
          : { id: `hour_${pad(hour)}`, why: '미션에 맞는 시간대' };
      }
      case 'pax': {
        const w = c.pax || {};
        for (const p of this.data.passenger_types) {
          const goal = w[p.id] || 0;
          if (this.paxTotal(this.draft.pax) < 9 && this.draft.pax[p.id] < goal) return { id: `pax_${p.id}_plus`, why: `${p.label} ${goal}명` };
        }
        for (const p of this.data.passenger_types) if (this.draft.pax[p.id] > (w[p.id] || 0)) return { id: `pax_${p.id}_minus`, why: `${josa(p.label, '은', '는')} ${w[p.id] || 0}명` };
        return { id: 'pax_ok', why: '인원이 맞음' };
      }
      case 'trains': {
        const t = this.trainList().find((x) => !x.soldout && !x.past && (!c.type || x.type === c.type) && (!c.period || (c.period === 'am') === (Math.floor(x.dep / 60) % 24 < 12)));
        return t ? { id: `train_${t.no}`, why: '조건에 맞는 첫 열차' } : { id: 'back', why: '조건에 맞는 열차가 없음, 시간을 바꾸기' };
      }
      case 'seat_mode': return c.seats ? { id: 'seat_manual', why: '창가·나란히는 직접 골라야 함' } : { id: 'seat_auto', why: '자동 배정이면 충분' };
      case 'seat_map': {
        const need = this.paxTotal();
        if (this.seats.length === need && this.seatOk(this.seats)) return { id: 'seat_ok', why: '좌석이 조건에 맞음' };
        if (need > 2) return null;
        // 창가(A·D)부터 같은 줄 같은 쪽으로 need개가 모두 빈 묶음 찾기
        const blocks = [];
        for (let r = 1; r <= this.data.seat_map.rows; r += 1) {
          for (const pair of [['A', 'B'], ['D', 'C']]) {
            const ids = pair.slice(0, need).map((x) => `${r}${x}`);
            if (ids.every((x) => !this.occupied(r, x.slice(-1)))) blocks.push(ids);
          }
        }
        const fits = blocks.find((ids) => this.seats.every((s) => ids.includes(s)));
        if (!fits) return this.seats.length ? { id: `seat_${this.seats[0]}`, why: '조건에 안 맞는 자리 취소' } : null;
        const nxt = fits.find((x) => !this.seats.includes(x));
        return nxt ? { id: `seat_${nxt}`, why: '창가가 포함된 나란한 빈자리' } : { id: 'seat_ok', why: '좌석이 조건에 맞음' };
      }
      case 'confirm': return { id: 'confirm_pay', why: '내용이 미션과 같음' };
      case 'pay_method': return { id: 'pay_card', why: '카드 결제' };
      case 'pay_easy': return {id: 'easy_scan', why: '연습용 QR 코드를 스캔하기'};
      case 'pay_gift': return {id: 'gift_scan', why: '연습용 기프티콘 바코드를 스캔하기'};
      case 'card': return this.cardPicked ? { id: 'card_slot', why: '카드 꽂기' } : { id: 'card', why: '카드 집기' };
      case 'card_out': return { id: 'card_out', why: '결제가 끝났으니 카드 빼기' };
      case 'receipt': return { id: 'receipt_no', why: '둘 다 괜찮음' };
      default: return null;
    }
  }
}

// ============================================================ 햄버거 가게 (실제 매장 키오스크 화면을 본뜸)
const BURGER_PROGRESS = ['메뉴선택', '주문확인', '결제하기', '결제완료'];
const LANGS = [['ko', '한국어'], ['en', 'English'], ['zh', '中國語'], ['ja', '日本語']];

export class BurgerKiosk extends OrderKiosk {
  get ownProgress() { return true; }
  resetOrder() {
    super.resetOrder();
    this.disc = null; this.paySel = null; this.phoneOpen = false;
  }
  firstScreen() { return 'menu'; }
  payScreen() { return 'checkout'; }
  pageOf() { return 0; }
  voiceFor(screen) {
    return { checkout: '포장 여부를 선택해 주세요.' }[screen] || super.voiceFor(screen);
  }
  progressOf(s = this.screen) {
    if (['receipt', 'done'].includes(s)) return 3;
    if (s === 'checkout') return 1;
    if (['card', 'card_out', 'paying'].includes(s) || s.startsWith('pay_')) return 2;
    return 0;
  }
  // 위쪽 단계 표시와 같은 기준으로 다온이 쪽 단계도 맞춘다
  get stages() { return BURGER_PROGRESS.slice(0, 3); }
  stageOf(s = this.screen) { return this.progressOf(s); }

  renderCountdown() {
    const el = this.root.querySelector('.k-count');
    if (!el) return;
    el.textContent = this.timerActive() ? `00:${pad(Math.max(0, this.data.reset_sec - this.idle))}` : '';
  }
  backFor(s = this.screen) {
    return {
      menu: () => this.go('attract'),
      options: () => { this.pending = null; this.go('menu'); },
      checkout: () => { this.phoneOpen = false; this.go('menu'); },
      card: () => { this.cardPicked = false; this.go('checkout'); },
      pay_easy: () => this.go('checkout'),
      pay_gift: () => this.go('checkout'),
    }[s];
  }

  render() {
    const view = this.view(this.screen) || { body: h('div') };
    this.title = view.title || '';
    const s = this.screen;
    const top = h('div', { class: 'bk-top' },
      this.btn('home', '처음으로', { cls: 'bk-home', emoji: '⌂', onClick: () => { this.resetOrder(); this.go('attract'); } }),
      h('span', { class: 'k-count bk-time' }),
      h('div', { class: 'bk-langs-top' }, LANGS.map(([id, label]) => this.btn(`lang_${id}`, label, {
        cls: `bk-lang${id === 'ko' ? ' is-on' : ''}`, onClick: () => { if (id !== 'ko') this.flash('연습에서는 한국어만 쓸 수 있어요'); } }))));
    const now = this.progressOf();
    const progress = s === 'attract' ? null : h('div', { class: 'bk-progress' }, BURGER_PROGRESS.map((name, i) => h('div', {
      class: `bk-pg${i < now || s === 'done' ? ' is-done' : ''}${i === now && s !== 'done' ? ' is-now' : ''}` },
      h('span', { class: 'bk-pg-dot' }, i < now || s === 'done' ? '✓' : `${i + 1}`), h('span', {}, name))));
    const back = this.backFor();
    const util = h('div', { class: 'bk-util' },
      this.btn('back', '이전', { cls: 'bk-ubtn', disabled: !back, reason: 'no_back', onClick: () => back?.() }),
      this.btn('util_staff', '직원호출', { cls: 'bk-ubtn', onClick: () => this.flash('직원을 호출했어요. 잠시만 기다려 주세요') }),
      this.btn('util_zoom', '화면확대', { cls: 'bk-ubtn', onClick: () => this.flash('연습 화면에서는 화면확대를 쓸 수 없어요') }),
      this.btn('util_voice', '음성안내', { cls: 'bk-ubtn', onClick: () => this.hooks.onVoice?.(this.title || '주문하시려면 주문하기를 눌러 주세요', this.screen) }));
    const ownFoot = ['menu', 'options', 'checkout'].includes(s);
    const frame = h('div', { class: `k-frame theme-fastfood bk screen-${s}` },
      top, progress,
      view.title ? h('div', { class: 'k-title bk-title' }, view.title) : null,
      h('div', { class: 'k-body bk-body' }, view.body),
      ownFoot && view.foot ? h('div', { class: 'bk-foot' }, view.foot) : null,
      util);
    if (view.overlay) frame.append(view.overlay);
    if (this.popup) frame.append(this.popupView());
    if (this.toast) frame.append(h('div', { class: 'k-toast' }, this.toast));
    this.root.replaceChildren(frame);
    if (this.highlightId) this.highlight(this.highlightId);
    this.renderCountdown();
  }

  v_attract() {
    return { title: '', body: h('div', { class: 'bk-attract' },
      h('div', { class: 'bk-ad' },
        h('div', { class: 'bk-ad-new' }, 'NEW'),
        h('div', { class: 'bk-ad-emoji' }, '🍔'),
        h('div', { class: 'bk-ad-name' }, this.data.banner.text.replace(/^\W+\s*/u, ''))),
      h('div', { class: 'bk-start-area' },
        h('div', { class: 'bk-start-q' }, '주문하시려면 아래 버튼을 눌러 주세요'),
        this.btn('attract', '주문하기', { cls: 'bk-start', onClick: () => this.go('menu') }))) };
  }

  priceText(it) { return `${it.price.toLocaleString('ko-KR')}${it.flow ? ' ~' : ''}`; }
  v_menu() {
    const tabs = h('div', { class: 'bk-tabs' }, this.data.tabs.map((t) => this.btn(`tab_${t}`, t, {
      cls: 'bk-tab', selected: t === this.tab, onClick: () => { this.tab = t; this.render(); } })));
    const grid = h('div', { class: 'bk-grid' }, this.itemsInTab(this.tab).map((it) => {
      const av = this.available(it);
      const b = this.btn(`item_${it.id}`, it.name, { cls: 'bk-item', emoji: it.emoji, sub: this.priceText(it),
        disabled: !av.ok, reason: av.reason, onClick: () => this.openItem(it) });
      if (!av.ok) b.append(h('span', { class: 'bk-soldout' }, av.reason === 'soldout' ? 'SOLD OUT' : '판매시간 아님'));
      return b;
    }));
    const count = this.cart.reduce((s, l) => s + l.qty, 0);
    const cards = this.cart.map((l, i) => h('div', { class: 'bk-cc' },
      h('div', { class: 'bk-cc-top' }, h('span', { class: 'bk-cc-emoji' }, l.emoji),
        h('div', { class: 'bk-cc-info' }, h('div', { class: 'bk-cc-name' }, l.name),
          l.labels.length ? h('div', { class: 'bk-cc-opt' }, l.labels.join(' · ')) : null,
          h('div', { class: 'bk-cc-price' }, won(l.unit * l.qty))),
        this.btn(`del_${i}`, '×', { cls: 'bk-x', aria: `${l.name} 삭제`, onClick: () => { this.cart.splice(i, 1); this.render(); } })),
      h('div', { class: 'bk-cc-qty' },
        this.btn(`qty_minus_${i}`, '−', { cls: 'bk-q', aria: `${l.name} 수량 빼기`, disabled: l.qty <= 1, reason: 'min_qty', onClick: () => { l.qty -= 1; this.render(); } }),
        h('span', {}, `${l.qty}`),
        this.btn(`qty_plus_${i}`, '+', { cls: 'bk-q', aria: `${l.name} 수량 더하기`, onClick: () => { l.qty += 1; this.render(); } }))));
    const drawer = h('div', { class: 'bk-cart' },
      h('div', { class: 'bk-cart-head' }, h('span', {}, '주문수 ', h('b', {}, `${count}`)),
        h('span', {}, '총 주문금액 ', h('b', {}, this.cartTotal().toLocaleString('ko-KR')), ' 원')),
      h('div', { class: 'bk-cart-list' }, cards.length ? cards : h('div', { class: 'bk-cart-empty' }, h('span', {}, '🛍️'), '아직 주문 내역을 담지 않으셨습니다.')));
    return { title: '',
      body: h('div', { class: 'bk-menu' }, h('div', { class: 'bk-menu-main' }, tabs, grid), drawer),
      foot: h('div', { class: 'bk-actions' },
        this.btn('onebarcode', '원바코드', { cls: 'bk-teal', emoji: '😊', onClick: () => this.flash('결제 화면에서 바코드를 쓸 수 있어요') }),
        this.btn('coupon', '쿠폰·교환권', { cls: 'bk-light', onClick: () => this.flash('등록된 쿠폰이 없어요') }),
        this.btn('pay', '결제', { cls: 'bk-red', disabled: !count, reason: 'empty_cart', onClick: () => { this.disc = null; this.paySel = null; this.go('checkout'); } })) };
  }

  // ---- 옵션: 한 화면에서 위에서 아래로, 필수 선택을 하나 고르면 다음 칸이 나타난다
  flowOf(p) { return this.stepsOf(p).filter((g) => this.groupVisible(g, p.opts)); }
  openItem(it) {
    if (!(it.flow || []).length) { this.pending = { item: it, opts: this.defaultOpts(it), extras: [] }; this.addPending(); return; }
    const opts = { ...(it.fixed || {}) };
    for (const g of it.flow) if (opts[g] === undefined) opts[g] = this.groups[g].multi ? [] : null;
    this.pending = { item: it, opts, extras: [], popped: new Set() };
    this.go('options');
  }
  sections(p) {
    const out = [];
    for (const g of this.flowOf(p)) {
      const grp = this.groups[g]; const done = grp.multi ? p.opts[g].length > 0 : p.opts[g] !== null;
      out.push({ g, grp, done, need: !grp.multi });
      if (!grp.multi && !done) break; // 필수 칸을 고르기 전에는 다음 칸을 보여 주지 않는다
    }
    return out;
  }
  chooseOpt(g, c) {
    const p = this.pending; const grp = this.groups[g];
    if (grp.multi) { const a = p.opts[g]; const i = a.indexOf(c.id); if (i >= 0) a.splice(i, 1); else a.push(c.id); }
    else {
      p.opts[g] = c.id;
      if (g === 'set_choice') p.extras = [];
      for (const x of p.item.flow) if (!this.groupVisible(x, p.opts) && !(p.item.fixed && x in p.item.fixed)) p.opts[x] = this.groups[x].multi ? [] : null;
    }
    const pop = (this.data.popups || []).find((x) => x.trigger === 'after_step' && x.step === g && !p.popped.has(x.id) &&
      (!x.when || Object.entries(x.when).every(([k, v]) => v.includes(p.opts[k]))));
    if (pop) {
      p.popped.add(pop.id);
      this.showPopup(pop, (yes) => {
        if (yes && pop.accept.set_opt) { const s = pop.accept.set_opt; p.opts[s.key] = s.value; p.extras.push({ label: s.label, add: s.add }); }
      });
      return;
    }
    this.render();
    this.root.querySelector('.bk-sec.is-todo')?.scrollIntoView?.({ block: 'nearest' });
  }
  clean(label) { return label.replace(/ \(.*\)$/, ''); }
  v_options() {
    const p = this.pending; const it = p.item; const secs = this.sections(p);
    const ready = this.flowOf(p).every((g) => this.groups[g].multi || p.opts[g] !== null) && secs.every((x) => !x.need || x.done);
    const body = h('div', { class: 'bk-opt' },
      h('div', { class: 'bk-oi' }, h('span', { class: 'bk-oi-emoji' }, it.emoji),
        h('div', {}, h('div', { class: 'bk-oi-name' }, it.name), h('div', { class: 'bk-red-text' }, this.priceText(it)))),
      secs.map(({ g, grp, done, need }) => h('div', { class: `bk-sec${need && !done ? ' is-todo' : ''}` },
        h('div', { class: 'bk-sec-head' }, h('span', { class: `bk-check${done ? ' on' : ''}` }, '✓'), h('b', {}, grp.label),
          need ? h('span', { class: 'bk-limit' }, '선택 가능 수량 1') : null,
          h('span', { class: `bk-badge${need ? ' req' : ''}` }, need ? '필수 선택' : '추가 선택')),
        h('div', { class: 'bk-tiles' }, grp.choices.map((c) => this.btn(`opt_${g}_${c.id}`, this.clean(c.label), {
          cls: 'bk-tile', emoji: c.emoji || '🍽️', sub: `+${(c.add || 0).toLocaleString('ko-KR')}`, aria: `${grp.label} ${this.clean(c.label)}`,
          selected: grp.multi ? p.opts[g].includes(c.id) : p.opts[g] === c.id, onClick: () => this.chooseOpt(g, c) }))))));
    const chosen = [];
    for (const g of this.flowOf(p)) {
      if (p.item.fixed && g in p.item.fixed) continue;
      for (const id of [p.opts[g]].flat()) {
        const c = id && this.groups[g].choices.find((x) => x.id === id);
        if (c) chosen.push({ g, c });
      }
    }
    const total = this.linePrice(it, p.opts, p.extras);
    const panel = h('div', { class: 'bk-op' },
      h('div', { class: 'bk-op-head' }, h('span', {}, '선택수 ', h('b', {}, `${chosen.length}`), ' · 총 선택금액 ',
        h('b', {}, (total - it.price).toLocaleString('ko-KR')), ' 원')),
      h('div', { class: 'bk-chips' }, chosen.map(({ g, c }) => h('div', { class: 'bk-chip' }, h('span', { class: 'bk-chip-emoji' }, c.emoji || '🍽️'),
        h('div', {}, h('div', {}, this.clean(c.label)), h('div', { class: 'bk-red-text' }, `+${(c.add || 0).toLocaleString('ko-KR')}`)),
        this.btn(`unopt_${g}_${c.id}`, '×', { cls: 'bk-x', aria: `${this.clean(c.label)} 빼기`, onClick: () => {
          if (this.groups[g].multi) p.opts[g] = p.opts[g].filter((x) => x !== c.id);
          else { p.opts[g] = null; for (const x of p.item.flow) if (!this.groupVisible(x, p.opts)) p.opts[x] = this.groups[x].multi ? [] : null; }
          this.render(); } }))),
        p.extras.map((e) => h('div', { class: 'bk-chip' }, h('span', { class: 'bk-chip-emoji' }, '⬆️'),
          h('div', {}, h('div', {}, e.label), h('div', { class: 'bk-red-text' }, `+${e.add.toLocaleString('ko-KR')}`))))),
      h('div', { class: 'bk-op-total' }, '총 금액 ', h('b', {}, total.toLocaleString('ko-KR'))));
    return { title: '옵션을 선택해주세요', body: h('div', { class: 'bk-opt-wrap' }, body, panel),
      foot: h('div', { class: 'bk-actions bk-actions-2' },
        this.btn('opt_cancel', '취소', { cls: 'bk-black', onClick: () => { this.pending = null; this.go('menu'); } }),
        this.btn('opt_add', '주문담기', { cls: 'bk-red', disabled: !ready, reason: 'required_option', onClick: () => this.addPending() })) };
  }

  // ---- 결제: 포장 선택, 할인·적립, 결제 수단을 한 화면에서 차례로
  // 세 단계는 한꺼번에 보이고 어느 것부터 눌러도 된다. 말풍선은 아직 안 고른 첫 단계를 가리킨다.
  stepNow() { return !this.place ? 1 : !this.disc ? 2 : !this.paySel ? 3 : 4; }
  earnInCheckout(who, disc) {
    this.flash('회원 정보를 확인하고 있어요', 1200, () => {
      if (this.screen !== 'checkout') return;
      const earned = Math.floor(this.cartTotal() * 0.05);
      this.pointInfo = { who, earned, total: 1200 + earned }; this.disc = disc;
      this.render();
    });
  }
  v_checkout() {
    const total = this.cartTotal(); const now = this.stepNow();
    const row = (k, v, cls = '') => h('div', { class: `bk-sum-row ${cls}` }, h('span', {}, k), h('b', {}, v.toLocaleString('ko-KR')));
    const left = h('div', { class: 'bk-co-left' },
      h('div', { class: 'bk-co-table' },
        h('div', { class: 'bk-co-th' }, h('span', {}, '제품'), h('span', {}, '수량'), h('span', {}, '금액')),
        this.cart.map((l) => h('div', { class: 'bk-co-tr' },
          h('span', {}, l.name, l.labels.length ? h('small', {}, l.labels.join(' · ')) : null), h('span', {}, `${l.qty}`), h('span', {}, (l.unit * l.qty).toLocaleString('ko-KR'))))),
      h('div', { class: 'bk-co-sum' }, row('주문금액', total), row('할인금액', 0), row('결제할금액', total, 'is-pay'), row('결제한금액', 0)),
      h('div', { class: 'bk-co-paid' }, h('div', { class: 'bk-co-th bk-paid-th' }, h('span', {}, '결제종류'), h('span', {}, '금액'))),
      now < 4 ? h('div', { class: `bk-bubble at-${now}` }, h('b', {}, `Step ${now}`),
        h('span', {}, ['포장여부를', '할인/적립을', '결제수단을'][now - 1]), h('span', {}, '선택해 주세요')) : null);
    const tile = (n, id, label, sub, emoji, selected, onClick) => this.btn(id, label, {
      cls: 'bk-ptile', sub, emoji, selected, onClick });
    const box = (n, title, tiles) => h('div', { class: `bk-step${now === n ? ' is-now' : ''}` },
      h('div', { class: 'bk-step-head' }, h('span', { class: 'bk-step-no' }, `STEP ${n}`), title), h('div', { class: 'bk-step-grid' }, tiles));
    const pi = this.pointInfo;
    const right = h('div', { class: 'bk-co-right' },
      box(1, '포장을 선택하세요.', [
        tile(1, 'place_takeout', '포장', '(1회용기 제공)', '🛍️', this.place === 'takeout', () => { this.place = 'takeout'; this.render(); }),
        tile(1, 'place_dine_in', '매장', '(다회용기 제공)', '🏪', this.place === 'dine_in', () => { this.place = 'dine_in'; this.render(); })]),
      box(2, '할인/적립을 선택하세요.', [
        tile(2, 'disc_app', '앱 ONE바코드', this.disc === 'app' && pi ? `${pi.earned}점 적립 예정` : null, '📱', this.disc === 'app', () => this.earnInCheckout('앱 ONE바코드', 'app')),
        tile(2, 'disc_partner', '제휴사 할인', null, '🏷️', false, () => this.flash('등록된 제휴 할인이 없어요. 다른 것을 골라 주세요', 1800)),
        tile(2, 'disc_point', '포인트 적립/사용', this.disc === 'point' && pi ? `${pi.earned}점 적립 예정` : null, 'Ⓜ️', this.disc === 'point', () => { this.phone = '010'; this.phoneOpen = true; this.render(); }),
        tile(2, 'disc_none', '선택없음/결제하기', null, '✖️', this.disc === 'none', () => { this.disc = 'none'; this.pointInfo = null; this.render(); })]),
      box(3, '결제를 선택하세요.', [
        ['card', '신용/체크카드', '💳'], ['easy', '모바일/바코드/페이류(PAY)', '📲'], ['gift', '기프티콘·교환권', '🎁'], ['transit', '교통카드', '🚇'],
      ].map(([id, label, emoji]) => tile(3, `paysel_${id}`, label, null, emoji, this.paySel === id, () => { this.paySel = id; this.payMethod = id; this.render(); }))),
      this.btn('pay_done', '선택완료', { cls: 'bk-done', disabled: now < 4, reason: 'choose_steps',
        onClick: () => this.go({ card: 'card', transit: 'card', easy: 'pay_easy', gift: 'pay_gift' }[this.paySel]) }));
    const keypad = this.phoneOpen ? h('div', { class: 'k-modal' }, h('div', { class: 'bk-pp-box' }, this.phonePad({
      onOk: () => { this.phoneOpen = false; this.earnInCheckout(`010-****-${this.phone.slice(7)}`, 'point'); },
      onCancel: () => { this.phoneOpen = false; this.render(); } }))) : null;
    return { title: '', body: h('div', { class: 'bk-co' }, left, right), overlay: keypad,
      foot: h('div', { class: 'bk-actions bk-actions-2' },
        this.btn('pay_cancel', '결제취소', { cls: 'bk-light', onClick: () => { this.place = null; this.disc = null; this.paySel = null; this.pointInfo = null; this.go('menu'); } }),
        this.btn('add_more', '추가주문', { cls: 'bk-yellow', onClick: () => this.go('menu') })) };
  }

  doneTitle() { return '결제가 완료되었습니다.'; }
  doneBody() {
    this.orderNo = this.orderNo || 100 + (hash(String(Date.now())) % 900);
    return [h('div', { class: 'bk-no-pill' }, '주문번호'), h('div', { class: 'bk-no' }, `${this.orderNo}`),
      h('p', {}, 'ⓘ 출력한 주문번호표를 받아가세요.'),
      ...(this.pointInfo ? [h('p', { class: 'point-done' }, `포인트 ${this.pointInfo.earned.toLocaleString('ko-KR')}점 적립 (보유 포인트 ${this.pointInfo.total.toLocaleString('ko-KR')}점)`)] : [])];
  }
  extraSnapshot() {
    const s = super.extraSnapshot();
    s.current_tab = this.screen === 'menu' ? this.tab : null;
    s.all_menu_names = this.data.items.map((it) => {
      const av = this.available(it);
      return `${it.name} — 왼쪽 '${this.tabOf(it)[0]}' 칸${av.ok ? '' : av.reason === 'soldout' ? ' (품절)' : ' (판매 시간 아님)'}`;
    });
    s.selection = { ...s.selection,
      step1_place: this.place ? (this.place === 'takeout' ? '포장' : '매장') : null,
      step2_discount: { app: '앱 ONE바코드', point: '포인트 적립', none: '선택없음' }[this.disc] || null,
      step3_payment: { card: '신용/체크카드', easy: '모바일/바코드/페이', gift: '기프티콘·교환권', transit: '교통카드' }[this.paySel] || null,
      phone_keypad_open: this.phoneOpen };
    return s;
  }

  suggestNext() {
    const c = this.mission?.check; if (!c) return null;
    if (this.popup) return { id: 'popup_no', why: '미션에 필요 없는 추가 권유' };
    const s = this.screen;
    if (s === 'attract') return { id: 'attract', why: '주문하기를 눌러 시작' };
    const { need, extra } = this.missionState();
    const lack = need.find((x) => x.have < x.m.qty);
    if (s === 'options') return this.suggestOption(lack);
    const wrong = extra.length || need.some((x) => x.have > x.m.qty);
    if (s === 'menu') {
      for (let i = 0; i < this.cart.length; i += 1) {
        const l = this.cart[i]; const m = c.cart.find((x) => this.lineMatches(l, x));
        if (!m) return { id: `del_${i}`, why: '미션에 없거나 옵션이 다른 메뉴는 빼기' };
        if (need.find((x) => x.m === m).have > m.qty) return { id: `qty_minus_${i}`, why: '수량이 많음' };
      }
      if (!lack) return { id: 'pay', why: '다 담았으니 결제' };
      const it = this.items[lack.m.item]; const tabs = this.tabOf(it);
      if (!tabs.includes(this.tab)) return { id: `tab_${tabs[0]}`, why: `${josa(it.name, '은', '는')} 왼쪽 '${tabs[0]}' 칸에 있음` };
      return { id: `item_${it.id}`, why: '미션 메뉴' };
    }
    if (s === 'checkout') {
      if (this.phoneOpen) return this.phone.length < 11 ? { id: 'key_1', why: '연습용이라 아무 숫자나 눌러 빈칸을 채우면 됨' } : { id: 'key_ok', why: '번호를 다 눌렀으니 확인' };
      if (lack || wrong) return { id: 'add_more', why: '주문 내역이 미션과 다름. 추가주문으로 메뉴 화면에 가서 고치기' };
      if (this.place !== c.place) return { id: `place_${c.place}`, why: 'STEP 1: 미션의 식사 장소' };
      if (c.point && !this.pointInfo) return { id: 'disc_point', why: 'STEP 2: 미션에 포인트 적립이 있음' };
      if (!this.disc) return { id: 'disc_none', why: 'STEP 2: 할인·적립은 안 해도 됨' };
      if (this.paySel !== (c.pay || 'card')) return { id: `paysel_${c.pay || 'card'}`, why: `STEP 3: 미션의 결제수단 ${c.pay_label || '신용/체크카드'}` };
      return { id: 'pay_done', why: '세 단계를 다 골랐으니 선택완료' };
    }
    return super.suggestNext();
  }
  suggestOption(lack) {
    const p = this.pending; if (!p) return null;
    const m = lack && lack.m.item === p.item.id ? lack.m : this.mission.check.cart.find((x) => x.item === p.item.id);
    if (!m) return { id: 'opt_cancel', why: '미션에 없는 메뉴' };
    for (const g of this.flowOf(p)) {
      const grp = this.groups[g]; if (grp.multi) continue;
      const want = m.opts?.[g] ?? grp.choices.find((x) => x.default)?.id ?? grp.choices[0].id;
      if (p.opts[g] !== want) return { id: `opt_${g}_${want}`, why: m.opts?.[g] ? '미션의 옵션' : '필수 선택. 미션에 없으니 기본으로 골라도 됨' };
    }
    return { id: 'opt_add', why: '필수 선택을 다 골랐으니 주문담기' };
  }
}

// ============================================================ 카페 (실제 커피 전문점 키오스크 화면을 본뜸)
const MG_DISC = [['kt', 'KT VIP 초이스', '#e8424f'], ['tmem', 'T 멤버십', '#e5462e'], ['cjone', 'CJ ONE 포인트', '#7a52c7'],
  ['kia', '기아멤버스', '#333'], ['skt', 'SKT 우주패스', '#5b4cd6'], ['coupon', '앱 연동 쿠폰', '#f5a623']];
const MG_PAYS = [['kakao', '카카오페이', '#f7d417', 'easy'], ['payco', '페이코', '#e33d3d', 'easy'], ['naver', '네이버페이', '#2bb34a', 'easy'],
  ['zero', '제로페이', '#2b6fd8', 'easy'], ['bc', 'BC페이북', '#e8505b', 'easy'], ['hana', '하나PAY', '#1aa39a', 'easy'],
  ['kb', 'KB PAY', '#f2b705', 'easy'], ['ali', '알리페이/위챗페이', '#1677ff', 'easy'], ['mgift', '모바일상품권', '#ff8a00', 'gift', '교환권/금액권'],
  ['prepaid', '선불카드', '#6b4226', 'card'], ['giftcard', '기프트카드', '#8e44ad', 'card'], ['hpoint', '포인트', '#16a085', 'easy', '20% 사용']];

export class MegaKiosk extends OrderKiosk {
  resetOrder() { super.resetOrder(); this.payMethod = null; this.payVia = null; this.cardIn = false; }
  firstScreen() { return 'menu'; }
  payScreen() { return 'pay_select'; }
  pageOf() { return 0; }
  get stages() { return ['메뉴 고르기', '주문 확인', '결제하기']; }
  stageOf(s = this.screen) {
    if (s === 'done') return 3;
    if (['attract', 'menu', 'options'].includes(s)) return 0;
    return ['confirm', 'disposables'].includes(s) ? 1 : 2;
  }
  voiceFor(s) {
    return { card: '다음 그림과 같이 신용카드를 넣어 주세요.', stamp: '스탬프 적립을 원하시면 휴대폰 번호를 입력해 주세요.',
      receipt: this.payMethod === 'card' ? '정상 승인되었습니다. 카드를 빼 주세요.' : null }[s];
  }
  renderCountdown() {
    const el = this.root.querySelector('.k-count');
    if (el) el.textContent = `${this.timerActive() ? Math.max(0, this.data.reset_sec - this.idle) : this.data.reset_sec}`;
  }
  pic(key, color) { const s = h('span', { class: 'mg-pic' }); s.innerHTML = art(key, color); return s; }
  itemPic(it) { return it.cup ? this.pic(`cup_${it.cup}`, it.color) : h('span', { class: 'mg-pic mg-emoji' }, it.emoji); }
  count() { return this.cart.reduce((s, l) => s + l.qty, 0); }

  render() {
    const s = this.screen;
    let frame;
    if (s === 'attract') {
      this.title = '시작 화면';
      frame = h('div', { class: 'k-frame mg screen-attract' }, h('div', { class: 'mg-attract' },
        h('div', { class: 'mg-attract-store' }, this.data.name),
        h('div', { class: 'mg-attract-art' }, this.pic('cup_ice', '#4a2a1a'), this.pic('cup_frappe', '#e8789a'), this.pic('cup_latte', '#c89a6a')),
        h('div', { class: 'mg-attract-copy' }, '겨울 신메뉴 출시'),
        this.btn('attract', '주문하시려면 화면을 터치해 주세요', { cls: 'mg-attract-btn', onClick: () => this.go('menu') })));
    } else {
      const modal = s === 'menu' ? null : this.modalView(s);
      this.title = modal ? modal.title : '메뉴를 선택해 주세요';
      const main = h('div', { class: 'mg-main' }, this.headView(), this.menuView());
      if (modal) main.setAttribute('inert', '');
      frame = h('div', { class: `k-frame mg screen-${s}` }, main, modal ? modal.el : null);
    }
    if (this.popup) frame.append(this.popupView());
    if (this.toast) frame.append(h('div', { class: 'k-toast' }, this.toast));
    this.root.replaceChildren(frame);
    if (this.highlightId) this.highlight(this.highlightId);
    this.renderCountdown();
  }
  headView() {
    return h('div', { class: 'mg-head' },
      h('div', { class: 'mg-head-row' },
        this.btn('home', '처음으로', { cls: 'mg-pill', onClick: () => { this.resetOrder(); this.go('attract'); } }),
        h('div', { class: 'mg-store' }, this.data.name),
        this.btn('lang', 'LANGUAGE', { cls: 'mg-pill', onClick: () => this.flash('연습에서는 한국어만 쓸 수 있어요') })),
      h('div', { class: 'mg-tabs' }, this.data.tabs.map((t) => this.btn(`tab_${t}`, t, {
        cls: 'mg-tab', selected: t === this.tab, onClick: () => { this.tab = t; this.render(); } }))));
  }
  menuView() {
    const grid = h('div', { class: 'mg-grid' }, this.itemsInTab(this.tab).map((it) => {
      const av = this.available(it);
      const b = this.btn(`item_${it.id}`, it.name, { cls: 'mg-item', sub: won(it.price), disabled: !av.ok, reason: av.reason, onClick: () => this.openItem(it) });
      b.prepend(this.itemPic(it));
      if (!av.ok) b.append(h('span', { class: 'mg-sold' }, av.reason === 'soldout' ? '품절' : '판매시간 아님'));
      return b;
    }));
    const n = this.count();
    const rows = this.cart.map((l, i) => h('div', { class: 'mg-row' },
      h('span', { class: 'mg-row-name' }, l.name, l.labels.length ? h('small', {}, l.labels.join(', ')) : null),
      h('span', { class: 'mg-qty' },
        this.btn(`qty_minus_${i}`, '−', { cls: 'mg-round', aria: `${l.name} 빼기`, onClick: () => { if (l.qty > 1) l.qty -= 1; else this.cart.splice(i, 1); this.render(); } }),
        h('b', {}, `${l.qty}개`),
        this.btn(`qty_plus_${i}`, '+', { cls: 'mg-round', aria: `${l.name} 더하기`, onClick: () => { l.qty += 1; this.render(); } })),
      h('span', { class: 'mg-row-price' }, won(l.unit * l.qty))));
    const pay = this.btn('pay', '결제하기', { cls: 'mg-pay', disabled: !n, reason: 'empty_cart', onClick: () => this.go('confirm') });
    pay.prepend(h('span', { class: 'mg-pay-price' }, n ? won(this.cartTotal()) : '0원'));
    return h('div', { class: 'mg-menu' },
      h('div', { class: 'mg-season' }, this.tab === this.data.start_tab ? this.data.season : this.tab),
      grid,
      h('div', { class: 'mg-cart' },
        h('div', { class: 'mg-cart-left' },
          h('div', { class: 'mg-cart-label' }, '장바구니 조회'),
          h('div', { class: 'mg-cart-th' }, h('span', {}, '메뉴'), h('span', {}, '수량'), h('span', {}, '가격')),
          h('div', { class: 'mg-cart-rows' }, rows)),
        h('div', { class: 'mg-cart-right' },
          h('div', { class: 'mg-timer-row' },
            h('div', { class: 'mg-timer' }, h('div', {}, '남은시간'), h('div', {}, h('b', { class: 'k-count' }), ' 초')),
            this.btn('clear_cart', '전체 삭제', { cls: 'mg-clear', disabled: !n, reason: 'empty_cart', onClick: () => { this.cart = []; this.render(); } })),
          h('div', { class: 'mg-sel' }, h('span', {}, '선택한 상품'), h('b', {}, `${n}개`)),
          pay)));
  }

  // ---- 창(모달)
  mbox(title, body, { close, cls = '', sub } = {}) {
    return h('div', { class: `mg-box ${cls}` },
      h('div', { class: 'mg-box-head' }, h('div', {}, h('b', {}, title), sub ? h('small', {}, sub) : null),
        close ? this.btn(close.id, '×', { cls: 'mg-x', aria: '닫기', onClick: close.fn }) : null),
      h('div', { class: 'mg-box-body' }, body));
  }
  layer(...kids) { return h('div', { class: 'mg-dim' }, ...kids); }
  modalView(s) {
    const own = { options: 'mOptions', confirm: 'mConfirm', disposables: 'mConfirm', pay_select: 'mConfirm',
      stamp: 'mStamp', card: 'mCard', paying: 'mPaying', receipt: 'mReceipt', done: 'mDone' }[s];
    if (own) return this[own](s);
    const v = this.view(s); // 앱카드 QR, 모바일상품권 화면
    if (!v) return null;
    return { title: v.title, el: this.layer(this.mbox(v.title, h('div', { class: 'mg-generic' }, v.body),
      { close: { id: 'pay_back', fn: () => this.go('pay_select') }, cls: 'mg-box-mid' })) };
  }

  openItem(it) {
    const opts = { ...(it.fixed || {}) };
    for (const g of it.options || []) opts[g] = null;
    this.pending = { item: it, opts, extras: [], qty: 1 };
    if (!(it.options || []).length) { this.addPending(); return; }
    this.go('options');
  }
  addPending() {
    const { item, opts, extras, qty = 1 } = this.pending;
    const key = JSON.stringify([item.id, opts, extras]);
    super.addPending();
    const l = this.cart.find((x) => x.key === key);
    if (l && qty > 1) { l.qty += qty - 1; this.render(); }
  }
  mOptions() {
    const p = this.pending; const it = p.item;
    const chosen = (it.options || []).map((g) => this.groups[g].choices.find((c) => c.id === p.opts[g])).filter(Boolean);
    const unit = this.linePrice(it, p.opts, p.extras);
    const close = () => { this.pending = null; this.go('menu'); };
    const head = h('div', { class: 'mg-oi' }, this.itemPic(it),
      h('div', { class: 'mg-oi-info' },
        h('div', { class: 'mg-oi-top' }, h('b', {}, it.name),
          h('span', { class: 'mg-qty' },
            this.btn('optqty_minus', '−', { cls: 'mg-round', aria: '수량 빼기', disabled: p.qty <= 1, reason: 'min_qty', onClick: () => { p.qty -= 1; this.render(); } }),
            h('b', {}, `${p.qty}개`),
            this.btn('optqty_plus', '+', { cls: 'mg-round', aria: '수량 더하기', onClick: () => { p.qty += 1; this.render(); } })),
          h('span', { class: 'mg-orange mg-oi-price' }, won(unit * p.qty))),
        it.desc ? h('p', {}, it.desc) : null));
    const selbar = h('div', { class: 'mg-selbar' }, h('b', {}, '선택된 옵션'),
      h('div', { class: 'mg-selpill' }, chosen.map((c) => c.label).join(', ')),
      this.btn('opt_reset', '초기화', { cls: 'mg-pill', onClick: () => { for (const g of it.options) p.opts[g] = null; this.render(); } }));
    const groups = it.options.map((g) => {
      const grp = this.groups[g];
      return h('div', { class: 'mg-og' }, h('div', { class: 'mg-og-title' }, grp.label),
        h('div', { class: 'mg-og-row' }, h('div', { class: `mg-og-tag${grp.tip ? ' is-tip' : ''}` }, grp.tip ? '추천옵션' : '선택옵션'),
          h('div', { class: 'mg-og-tiles' }, grp.choices.map((c) => {
            const b = this.btn(`opt_${g}_${c.id}`, c.label, { cls: 'mg-tile', sub: `+${c.add.toLocaleString('ko-KR')}원`, aria: `${grp.label} ${c.label}`,
              selected: p.opts[g] === c.id, onClick: () => { p.opts[g] = p.opts[g] === c.id ? null : c.id; this.render(); } });
            b.prepend(this.pic(c.icon));
            return b;
          }))));
    });
    const body = h('div', { class: 'mg-opt' }, head, selbar, h('div', { class: 'mg-og-list' }, groups),
      h('div', { class: 'mg-btns' },
        this.btn('opt_cancel', '취소', { cls: 'mg-brown', onClick: close }),
        this.btn('opt_add', '주문담기', { cls: 'mg-orange-btn', onClick: () => this.addPending() })));
    const title = '선택하신 상품의 옵션상품을 모두 선택해주세요';
    return { title, el: this.layer(this.mbox(title, body, { close: { id: 'opt_close', fn: close }, cls: 'mg-box-full' })) };
  }

  confirmBox() {
    const rows = this.cart.map((l, i) => h('div', { class: 'mg-cf-row' }, h('span', { class: 'mg-orange' }, `${i + 1}`),
      h('span', { class: 'mg-cf-name' }, l.name, l.labels.length ? h('small', {}, l.labels.join(', ')) : null),
      h('span', {}, `${l.qty}개`), h('span', {}, `${(l.unit * l.qty).toLocaleString('ko-KR')} 원`)));
    const pick = (id) => { this.place = id; this.go('disposables'); };
    const body = h('div', { class: 'mg-cf' }, h('div', { class: 'mg-cf-list' }, rows),
      h('p', { class: 'mg-red' }, '매장 이용 시 일회용컵 사용 불가'),
      h('div', { class: 'mg-cf-sum' }, h('span', {}, '총 수량'), h('b', { class: 'mg-orange' }, `${this.count()}`), h('span', {}, '개'),
        h('span', { class: 'mg-cf-gap' }, '총 결제금액'), h('b', { class: 'mg-orange' }, this.cartTotal().toLocaleString('ko-KR')), h('span', {}, '원')),
      h('div', { class: 'mg-cf-btns' },
        this.btn('confirm_back', '←', { cls: 'mg-brown', aria: '뒤로 (메뉴로)', onClick: () => this.go('menu') }),
        this.btn('place_dine_in', '먹고가기', { cls: 'mg-yellow', sub: '(다회용컵)', selected: this.place === 'dine_in', onClick: () => pick('dine_in') }),
        this.btn('place_takeout', '포장하기', { cls: 'mg-orange-btn', sub: '(일회용컵)', selected: this.place === 'takeout', onClick: () => pick('takeout') })));
    return this.mbox('주문 세부 내역을 다시 한번 확인하여주세요', body, { close: { id: 'confirm_close', fn: () => this.go('menu') }, cls: 'mg-box-full' });
  }
  mConfirm(s) {
    const box = this.confirmBox();
    if (s === 'confirm') return { title: '주문 세부 내역을 다시 한번 확인하여주세요', el: this.layer(box) };
    box.setAttribute('inert', '');
    const top = s === 'disposables' ? this.disposablesBox() : this.payBox();
    return { title: s === 'disposables' ? '일회용품 선택' : '결제수단 선택', el: this.layer(box, h('div', { class: 'mg-dim mg-dim-2' }, top)) };
  }
  disposablesBox() {
    const toggle = (id) => { this.disposables = this.disposables.includes(id) ? this.disposables.filter((x) => x !== id) : [...this.disposables, id]; this.render(); };
    const next = () => { this.phone = '010'; this.go('pay_select'); };
    const rows = this.data.disposables.choices.map((c) => {
      const on = this.disposables.includes(c.id);
      const b = this.btn(`disp_${c.id}`, c.label, { cls: 'mg-check', selected: on, onClick: () => toggle(c.id) });
      b.prepend(h('span', { class: 'mg-checkbox' }, on ? '✓' : ''), this.pic(c.icon));
      return b;
    });
    return this.mbox('일회용품 선택', h('div', { class: 'mg-disp' }, rows,
      h('div', { class: 'mg-btns' },
        this.btn('disp_none', '선택안함', { cls: 'mg-gray', onClick: () => { this.disposables = []; next(); } }),
        this.btn('disp_done', '선택완료', { cls: 'mg-orange-btn', disabled: !this.disposables.length, reason: 'choose_first', onClick: next }))),
    { cls: 'mg-box-small' });
  }
  payBox() {
    const choose = (via, kind) => { this.payVia = via; this.payMethod = kind; this.phone = '010'; this.go('stamp'); };
    const disc = MG_DISC.map(([id, label, color]) => {
      const b = this.btn(`disc_${id}`, label, { cls: 'mg-disc', onClick: () => this.flash('할인 대상 회원 정보가 없어요. 아래에서 결제수단을 선택해 주세요', 2000) });
      b.prepend(this.pic('discount', color)); return b;
    });
    const big = [['card', '카드결제', '삼성페이/애플페이', 'card', 'card'], ['appcard', '앱카드', 'QR/바코드', 'appcard', 'easy']].map(([id, label, sub, icon, kind]) => {
      const b = this.btn(`paysel_${id}`, label, { cls: 'mg-paybig', sub, onClick: () => choose(id, kind) });
      b.prepend(this.pic(icon)); return b;
    });
    const small = MG_PAYS.map(([id, label, color, kind, sub]) => {
      const b = this.btn(`paysel_${id}`, label, { cls: 'mg-paysmall', sub, onClick: () => choose(id, kind) });
      b.prepend(this.pic(kind === 'gift' ? 'giftcon' : kind === 'card' ? 'prepaid' : 'pay', color)); return b;
    });
    const total = this.cartTotal().toLocaleString('ko-KR');
    return this.mbox('결제수단 선택', h('div', { class: 'mg-pay-sel' },
      h('div', { class: 'mg-step' }, h('span', {}, 'STEP1'), '할인수단을 선택해주세요'), h('div', { class: 'mg-disc-grid' }, disc),
      h('div', { class: 'mg-step' }, h('span', {}, 'STEP2'), '결제수단을 선택해주세요'), h('div', { class: 'mg-paybig-row' }, big),
      h('div', { class: 'mg-paysmall-grid' }, small),
      h('div', { class: 'mg-pay-sum' }, h('span', {}, '주문금액'), h('b', {}, `${total}원`), h('span', { class: 'mg-red' }, '결제할 금액'), h('b', { class: 'mg-red' }, `${total}원`))),
    { close: { id: 'paysel_close', fn: () => this.go('confirm') }, cls: 'mg-box-pay' });
  }

  goPay() { this.go({ card: 'card', easy: 'pay_easy', gift: 'pay_gift' }[this.payMethod] || 'card'); }
  mStamp() {
    const n = this.phone || '010';
    const disp = n.length <= 3 ? `${n}-` : n.length <= 7 ? `${n.slice(0, 3)}-${n.slice(3)}` : `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7)}`;
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '010', '0', '←'];
    const pad = h('div', { class: 'mg-keys' }, keys.map((k) => this.btn(k === '←' ? 'key_del' : `key_${k}`, k, {
      cls: 'mg-key', aria: k === '←' ? '지우기' : k, onClick: () => {
        if (k === '010') this.phone = '010';
        else if (k === '←') this.phone = this.phone.slice(0, -1);
        else if (this.phone.length < 11) this.phone += k;
        this.render();
      } })));
    const ok = () => {
      const stamps = this.cart.filter((l) => this.items[l.id].cup).reduce((s, l) => s + l.qty, 0);
      this.pointInfo = { who: `010-****-${this.phone.slice(7)}`, earned: stamps, total: 3 + stamps, stamp: true };
      this.goPay(); this.flash(`스탬프 ${stamps}개가 적립되었어요`, 1500);
    };
    const body = h('div', { class: 'mg-stamp' }, h('div', { class: 'mg-stamp-num' }, disp), pad,
      this.btn('key_ok', '적립', { cls: 'mg-orange-btn mg-stamp-ok', disabled: n.length < 11, reason: 'short_number', onClick: ok }),
      h('p', {}, '입력하신 번호는 스탬프 적립, 혜택 제공을 위해 수집·이용됩니다. (연습용이라 아무 숫자나 눌러도 돼요)'));
    return { title: '스탬프 적립', el: this.layer(this.mbox('스탬프 적립', body, {
      sub: '앱 가입 시 적립된 스탬프 확인 및 사용 가능', cls: 'mg-box-stamp',
      close: { id: 'stamp_skip', fn: () => { this.pointInfo = null; this.goPay(); } } })) };
  }

  // IC칩 방향 안내 + 카드 꽂는 곳 + 내 카드 (끌어다 놓기도 지원)
  icParts(insert) {
    const tip = this.cardPicked ? '카드를 잡았어요' : '내 카드 (눌러서 집기)';
    const card = this.btn('card', tip, { cls: `cg-card${this.cardPicked ? ' is-picked' : ''}`, aria: '내 카드', onClick: () => { this.cardPicked = true; this.render(); } });
    card.replaceChildren(h('span', { class: 'cg-chip' }), h('span', { class: 'cg-num' }, '1111  1111  1111  1111'), h('span', { class: 'cg-tip' }, tip));
    const slot = this.btn('card_slot', '신용카드', { cls: 'cg-slot', aria: '카드 꽂는 곳', onClick: () => { if (this.cardPicked) insert(); else this.flash('먼저 카드를 눌러서 집어 주세요'); } });
    slot.replaceChildren(h('span', { class: 'cg-slot-label' }, h('span', { class: 'cg-led' }), '신용카드'), h('span', { class: 'cg-mouth' }, h('span', {}, 'IC CARD')));
    card.addEventListener('pointerdown', (e) => {
      card.setPointerCapture(e.pointerId); card.classList.add('dragging');
      const move = (ev) => { card.style.transform = `translate(${ev.clientX - e.clientX}px, ${ev.clientY - e.clientY}px)`; };
      const up = (ev) => {
        card.removeEventListener('pointermove', move); card.removeEventListener('pointerup', up);
        card.classList.remove('dragging'); card.style.transform = '';
        const r = slot.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) { this.activity(); insert(); }
      };
      card.addEventListener('pointermove', move); card.addEventListener('pointerup', up);
    });
    const help = h('div', { class: 'cg-help' },
      h('div', { class: 'cg-mini' }, h('span', { class: 'cg-mini-chip' }), h('span', { class: 'cg-callout' }, 'IC칩', h('br'), '위쪽 방향')),
      h('p', {}, 'IC칩을 위쪽으로 향하게 하여', h('br'), '신용카드 넣는 곳에 넣어 주세요.'));
    return { help, slot, card };
  }
  mCard() {
    const total = this.cartTotal().toLocaleString('ko-KR');
    const insert = () => { this.cardPicked = false; this.cardIn = true; this.render(); };
    let pic;
    if (this.cardIn) {
      pic = h('div', { class: 'card-area card-guide mg-card-pic' },
        h('div', { class: 'cg-slot is-static is-in' }, h('span', { class: 'cg-slot-label' }, h('span', { class: 'cg-led' }), '신용카드'),
          h('span', { class: 'cg-mouth' }, h('span', {}, 'IC CARD'))),
        h('div', { class: 'cg-inserted' }, '💳 카드가 꽂혔어요. 위의 [승인 요청]을 눌러 주세요'));
    } else {
      const { help, slot, card } = this.icParts(insert);
      pic = h('div', { class: 'card-area card-guide mg-card-pic' }, help, h('div', { class: 'mg-card-row' }, slot, h('div', { class: 'cg-arrow' }, '◀'), card));
    }
    const back = () => { this.cardIn = false; this.cardPicked = false; this.go('pay_select'); };
    const row = (k, v, cls = '') => h('div', { class: 'mg-cr' }, h('span', {}, k), h('b', { class: cls }, v));
    const body = h('div', { class: 'mg-cardpay' },
      row('총 결제금액', `${total}원`, 'mg-red'), row('할부개월', '일시불'), row('카드번호', this.cardIn ? '1111-****-****-1111' : ''),
      h('div', { class: 'mg-btns mg-btns-card' },
        this.btn('card_cancel', '취소', { cls: 'mg-black', onClick: back }),
        this.btn('card_approve', '승인 요청', { cls: 'mg-orange-btn', disabled: !this.cardIn, reason: 'insert_card_first', onClick: () => {
          this.screen = 'paying'; this.render();
          setTimeout(() => { if (this.screen === 'paying') this.go('receipt'); }, 1800);
        } })),
      h('p', { class: 'mg-card-note' }, '다음 그림과 같이 신용/체크카드를 넣어주세요.', h('br'), '(삼성페이는 카드 리더기에, 애플페이는 NFC 리더기에 휴대폰을 터치해주세요.)'),
      pic);
    return { title: '카드 결제(간편 결제)', el: this.layer(this.mbox('카드 결제(간편 결제)', body, { close: { id: 'card_close', fn: back }, cls: 'mg-box-card' })) };
  }
  mPaying() {
    const v = this.v_paying();
    return { title: v.title, el: this.layer(this.mbox(v.title, v.body, { cls: 'mg-box-small' })) };
  }
  mReceipt() {
    this.orderNo = this.orderNo || 1 + (hash(String(Date.now())) % 99);
    return { title: '영수증을 출력하시겠습니까?', el: this.layer(this.mbox('', h('div', { class: 'mg-receipt' },
      h('p', {}, '[정상승인]'), h('p', {}, '영수증을 출력하시겠습니까?'), h('p', { class: 'mg-orange' }, `${this.orderNo}`),
      this.payMethod === 'card' ? h('p', { class: 'mg-red' }, '카드를 빼 주세요') : null,
      h('div', { class: 'mg-btns' },
        this.btn('receipt_yes', '출력', { cls: 'mg-black', onClick: () => this.finish() }),
        this.btn('receipt_no', '미출력', { cls: 'mg-orange-btn', onClick: () => this.finish() }))), { cls: 'mg-box-small' })) };
  }
  doneTitle() { return '주문이 완료되었습니다'; }
  doneBody() {
    return [h('div', { class: 'mg-done-label' }, '주문번호'), h('div', { class: 'mg-done-no' }, `${this.orderNo}`),
      h('p', {}, '번호가 불리면 픽업대에서 받아 가세요'),
      this.pointInfo ? h('p', { class: 'mg-orange' }, `스탬프 ${this.pointInfo.earned}개 적립 (모은 스탬프 ${this.pointInfo.total}개)`) : null];
  }
  mDone() { return { title: this.doneTitle(), el: this.layer(this.mbox(this.doneTitle(), h('div', { class: 'mg-done' }, this.doneBody()), { cls: 'mg-box-small' })) }; }
  orderSummary() {
    const s = super.orderSummary();
    s.point = this.pointInfo ? `스탬프 ${this.pointInfo.earned}개 적립` : '적립 안 함';
    s.payment = this.payVia ? [...MG_PAYS, ['card', '카드결제'], ['appcard', '앱카드']].find((x) => x[0] === this.payVia)?.[1] : null;
    return s;
  }
  extraSnapshot() {
    const s = super.extraSnapshot();
    s.current_tab = this.screen === 'menu' ? this.tab : null;
    s.all_menu_names = this.data.items.map((it) => {
      const av = this.available(it);
      return `${it.name} — 위쪽 '${this.tabOf(it)[0]}' 탭${av.ok ? '' : ' (품절)'}`;
    });
    s.selection = { ...s.selection, place: this.place, payment: this.payVia, stamp_phone_digits: this.phone?.length || 0, card_inserted: this.cardIn };
    return s;
  }

  suggestNext() {
    const c = this.mission?.check; if (!c) return null;
    if (this.popup) return { id: 'popup_no', why: '미션에 필요 없는 추가 권유' };
    const s = this.screen;
    if (s === 'attract') return { id: 'attract', why: '화면을 눌러 시작' };
    const { need, extra } = this.missionState();
    const lack = need.find((x) => x.have < x.m.qty);
    const wrong = extra.length || need.some((x) => x.have > x.m.qty);
    if (s === 'options') return this.suggestOption(lack);
    if (s === 'menu') {
      for (let i = 0; i < this.cart.length; i += 1) {
        const l = this.cart[i]; const m = c.cart.find((x) => this.lineMatches(l, x));
        if (!m) return { id: `qty_minus_${i}`, why: '미션에 없거나 옵션이 다른 메뉴. 장바구니에서 − 를 눌러 빼기' };
        const have = need.find((x) => x.m === m).have;
        if (have > m.qty) return { id: `qty_minus_${i}`, why: '수량이 많음' };
        if (have < m.qty) return { id: `qty_plus_${i}`, why: '같은 메뉴를 하나 더. 장바구니의 + 누르기' };
      }
      if (!lack) return { id: 'pay', why: '다 담았으니 오른쪽 아래 결제하기' };
      const it = this.items[lack.m.item]; const tabs = this.tabOf(it);
      if (!tabs.includes(this.tab)) return { id: `tab_${tabs[0]}`, why: `${josa(it.name, '은', '는')} 위쪽 '${tabs[0]}' 탭에 있음` };
      return { id: `item_${it.id}`, why: '미션 메뉴' };
    }
    if (s === 'confirm') return lack || wrong ? { id: 'confirm_back', why: '주문 내역이 미션과 다름. 메뉴로 돌아가 고치기' } : { id: `place_${c.place}`, why: '미션의 식사 장소' };
    if (s === 'disposables') {
      const want = c.disposables || [];
      const miss = want.find((x) => !this.disposables.includes(x));
      if (miss) return { id: `disp_${miss}`, why: '미션에서 필요한 일회용품' };
      return want.length ? { id: 'disp_done', why: '골랐으니 선택완료' } : { id: 'disp_none', why: '필요한 것이 없으면 선택안함' };
    }
    if (s === 'pay_select') return { id: { card: 'paysel_card', easy: 'paysel_appcard', gift: 'paysel_mgift' }[c.pay || 'card'], why: `미션의 결제수단: ${c.pay_label || '카드결제'}. 할인(STEP1)은 안 해도 됨` };
    if (s === 'stamp') {
      if (!c.point) return { id: 'stamp_skip', why: '적립은 안 해도 됨. 오른쪽 위 × 로 닫기' };
      return this.phone.length < 11 ? { id: 'key_1', why: '연습용이라 아무 숫자나 눌러 번호를 채우면 됨' } : { id: 'key_ok', why: '번호를 다 눌렀으니 적립' };
    }
    if (s === 'card') return this.cardIn ? { id: 'card_approve', why: '카드를 꽂았으니 승인 요청' } : this.cardPicked ? { id: 'card_slot', why: '카드 꽂기' } : { id: 'card', why: '카드 집기' };
    return { pay_easy: { id: 'easy_scan', why: '연습용 QR 코드 스캔' }, pay_gift: { id: 'gift_scan', why: '연습용 상품권 바코드 스캔' }, receipt: { id: 'receipt_no', why: '둘 다 괜찮음' } }[s] || null;
  }
  suggestOption(lack) {
    const p = this.pending; if (!p) return null;
    const m = lack && lack.m.item === p.item.id ? lack.m : this.mission.check.cart.find((x) => x.item === p.item.id);
    if (!m) return { id: 'opt_cancel', why: '미션에 없는 메뉴' };
    for (const g of p.item.options || []) {
      const want = m.opts?.[g] ?? null;
      if (p.opts[g] !== want) return want ? { id: `opt_${g}_${want}`, why: '미션의 옵션' } : { id: `opt_${g}_${p.opts[g]}`, why: '미션에 없는 옵션이라 한 번 더 눌러 빼기' };
    }
    const left = lack && lack.m === m ? m.qty - lack.have : 1;
    if (p.qty < left) return { id: 'optqty_plus', why: `${left}개가 필요해서 수량 + 누르기` };
    return { id: 'opt_add', why: '옵션이 맞으니 주문담기' };
  }
}

export function createKiosk(root, data, opts) {
  if (data.type === 'train') return new TrainKiosk(root, data, opts);
  if (data.style === 'mega') return new MegaKiosk(root, data, opts);
  return data.style === 'burger' ? new BurgerKiosk(root, data, opts) : new OrderKiosk(root, data, opts);
}
