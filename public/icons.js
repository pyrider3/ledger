/* 记账 · 线条图标（24×24，2px 线，圆头；照 Lucide 的画法自己画的一小套，不联网）和账户头像用的颜色 */
(function () {
  'use strict';
  const dot = (x, y) => '<circle cx="' + x + '" cy="' + y + '" r="1.3" fill="currentColor" stroke="none"/>';
  const P = {
    utensils: '<path d="M5 3v6a2 2 0 0 0 2 2 2 2 0 0 0 2-2V3M7 11v10M17 3c-2 1.2-3 3.6-3 6.5V13h3v8"/>',
    coffee: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9ZM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>',
    bus: '<path d="M6 4h12a2 2 0 0 1 2 2v11H4V6a2 2 0 0 1 2-2ZM4 11h16M7 17v3M17 17v3"/>' + dot(8, 14) + dot(16, 14),
    car: '<path d="M5 16h14v-4l-2-5H7l-2 5v4ZM5 12h14"/><circle cx="8" cy="16.5" r="1.6"/><circle cx="16" cy="16.5" r="1.6"/>',
    bag: '<path d="M5 8h14l-1 12H6L5 8ZM9 8V6a3 3 0 0 1 6 0v2"/>',
    house: '<path d="M3 11 12 4l9 7M5 10v10h14V10M10 20v-5h4v5"/>',
    repeat: '<path d="m17 2 3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v14H6a2 2 0 0 0-2 2V5ZM4 19a2 2 0 0 0 2 2h13v-4"/>',
    ticket: '<path d="M3 9V6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5V9a3 3 0 0 0 0 6v2.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5V15a3 3 0 0 0 0-6ZM14 5v2M14 11v2M14 17v2"/>',
    pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7ZM8.5 8.5l7 7"/>',
    users: '<path d="M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/><circle cx="9" cy="7" r="4"/>',
    heart: '<path d="M12 20s-8-4.6-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.4 12 20 12 20Z"/>',
    plane: '<path d="M10 14 3 11l1.5-1.5 7 1L16 6a2 2 0 0 1 3 3l-4.5 4.5 1 7L14 22l-3-7-3 3v2.5L6.5 22 5 19l-3-1.5L3.5 16H6l3-3"/>',
    paw: '<circle cx="6" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M8 17.5c0-2.5 1.8-5 4-5s4 2.5 4 5a2.5 2.5 0 0 1-4 1.5 2.5 2.5 0 0 1-4-1.5Z"/>',
    dots: dot(5, 12) + dot(12, 12) + dot(19, 12),
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
    sparkles: '<path d="m11 3 1.8 4.7L17.5 9.5l-4.7 1.8L11 16l-1.8-4.7L4.5 9.5l4.7-1.8L11 3ZM19 14l.8 1.9 1.9.8-1.9.8L19 19.4l-.8-1.9-1.9-.8 1.9-.8L19 14Z"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    coins: '<circle cx="9" cy="9" r="6"/><path d="M18.1 10.4a6 6 0 1 1-7.7 7.7M8 7h1v4"/>',
    transfer: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/>' + dot(17, 14),
    pie: '<path d="M21 12a9 9 0 1 1-9-9v9h9Z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15V3.5Z"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6L5.5 5Z"/>',
    tags: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Z"/>' + dot(7.5, 7.5),
    updown: '<path d="m3 8 4-4 4 4M7 4v16M21 16l-4 4-4-4M17 20V4"/>',
    settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/>' + dot(12, 17.5),
    chev: '<path d="m9 6 6 6-6 6"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4L6 21"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    bank: '<path d="M3 21h18M5 21V10M19 21V10M9.5 21V10M14.5 21V10M2 10l10-6 10 6Z"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  };
  function svg(name, cls) {
    return '<svg class="lc' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.dots) + '</svg>';
  }
  // 没选过图标的分类按名字猜一个
  const GUESS = [
    [/咖啡|奶茶|饮品|饮料/, 'coffee'], [/餐|饭|吃|食|外卖|零食/, 'utensils'], [/打车|汽车|油|停车/, 'car'], [/交通|地铁|公交|车/, 'bus'],
    [/旅|机票|出行/, 'plane'], [/购物|买|日用|超市/, 'bag'], [/住|房|水电|物业/, 'house'], [/订阅|软件|会员/, 'repeat'],
    [/学|书|课/, 'book'], [/娱乐|游戏|电影|玩/, 'ticket'], [/医|药|健康/, 'pill'], [/社交|人情|朋友|聚/, 'users'],
    [/宠|猫|狗/, 'paw'], [/恋|约会/, 'heart'], [/工资|薪/, 'briefcase'], [/副业|兼职|项目/, 'sparkles'], [/红包|转入|礼/, 'gift'],
    [/收入|利息|退款|理财/, 'coins'],
  ];
  function guess(name, kind) { for (const [re, n] of GUESS) if (re.test(name || '')) return n; return kind === 'income' ? 'coins' : 'dots'; }
  // 账户老的默认色太饱和，显示时换成同一家族的粉彩
  const PASTEL = { '#4dabf7': '#a9dcff', '#51cf66': '#b4edc0', '#ffd43b': '#f3dc8a', '#ff8787': '#ffb3a7', '#845ef7': '#d5c9ff', '#adb5bd': '#c9cdd6' };
  const pastel = (c) => PASTEL[String(c || '').toLowerCase()] || c || '#c9cdd6';
  const AV_COLORS = ['#a9dcff', '#b4edc0', '#f3dc8a', '#ffc9a8', '#ffc1d9', '#d5c9ff', '#ffb3a7', '#9fe6d6', '#e8d5b5', '#c9cdd6', '#ffe08a', '#c8e6a0'];
  const EMOJI = ['💳', '🏦', '💰', '👛', '📱', '💵', '🐷', '✈️', '🐜', '💬', '🧧', '💼', '🏠', '🎓', '⭐', '🌏'];
  const CAT_ICONS = ['utensils', 'coffee', 'bus', 'car', 'plane', 'bag', 'house', 'repeat', 'book', 'ticket', 'pill', 'users', 'paw', 'heart', 'gift', 'briefcase', 'sparkles', 'coins', 'card', 'dots'];
  window.Icons = { svg, guess, pastel, AV_COLORS, EMOJI, CAT_ICONS, has: (n) => !!P[n] };
})();
