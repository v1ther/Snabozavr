import { calculate } from './api.js';
import { startDraft } from './app.js';
import { loadCatalog, packs, quantity, requestFor, rubles } from './catalog.js';

const $ = selector => document.querySelector(selector);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let currentView = 'purchase';
const positions = new Map();
function showView(id) {
  const menu = $('#sections');
  if (menu.open) menu.close();
  if (id === currentView) return;
  positions.set(currentView, window.scrollY);
  document.getElementById(currentView).hidden = true;
  document.getElementById(id).hidden = false;
  currentView = id;
  if (id === 'radar') renderRadar();
  for (const item of menu.querySelectorAll('[data-view]')) {
    if (item.dataset.view === id) item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  window.scrollTo(0, positions.get(id) || 0);
  const heading = document.querySelector('#' + id + ' h1, #' + id + ' h2');
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
}
$('#sections nav').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (button) showView(button.dataset.view);
});
function setDraft(text, kind) {
  showView('purchase');
  startDraft(text, kind);
}
$('#apply-weight').onclick = () => {
  const field = $('#clarify');
  if (!field.value || !field.reportValidity()) return;
  if (!$('#receipt').hidden && order?.result.required?.товар === 'масло' && order.result.unit === 'kg') {
    $('#request').value = field.value + ' г';
    $('#request').dispatchEvent(new Event('input'));
    $('#request').focus();
  } else {
    setDraft(requestFor(field.valueAsNumber));
  }
};
$('#import-file').onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.size > 65536) throw new Error('Выберите текстовый файл до 64 КБ.');
    const draft = (await file.text()).trim();
    if (!draft) throw new Error('В файле нет текста заявки.');
    setDraft(draft);
    $('#import-note').textContent = 'Текст импортирован. Проверьте заявку перед расчётом.';
  } catch (error) { $('#import-note').textContent = error.message; }
  input.value = '';
};

let order, presetFrame = 0, timer, trial;
const range = $('#ray-range');

function renderRay(result) {
  const list = $('#ray-offers');
  if (!result.recommendation) {
    list.textContent = result.explanation;
    return;
  }
  list.replaceChildren(...[result.recommendation, result.alternative].filter(Boolean).map(item => {
    const best = item === result.recommendation;
    const card = document.createElement('div');
    card.className = best ? 'option best' : 'option';
    card.innerHTML = '<small></small><div class="parcels" aria-hidden="true"></div><b></b><strong></strong><span></span>';
    card.querySelector('small').textContent = (best ? 'Выбрано' : 'Меньше излишек') + ' · ' + item.offer_id;
    const parcels = card.querySelector('.parcels');
    for (let i = 0; i < item.packs; i++) parcels.append(document.createElement('i'));
    card.querySelector('b').textContent = packs(item);
    card.querySelector('strong').textContent = rubles(item.total_rub);
    card.querySelector('span').textContent = 'Сверх заявки ' + quantity(item.surplus, item.unit);
    return card;
  }));
}

function cancelTrial() {
  clearTimeout(timer);
  trial?.abort();
}
function showRay(grams) {
  cancelTrial();
  range.value = grams;
  $('#ray-weight').textContent = grams + ' г';
  $('#ray-offers').textContent = 'Считаем…';
  timer = setTimeout(async () => {
    trial = new AbortController();
    const { signal } = trial;
    try {
      const result = await calculate('compare', requestFor(grams), signal);
      if (!signal.aborted) renderRay(result);
    } catch (error) {
      if (!signal.aborted) $('#ray-offers').textContent = error.message;
    }
  }, 140);
}
range.addEventListener('pointerdown', () => cancelAnimationFrame(presetFrame));
range.oninput = () => { cancelAnimationFrame(presetFrame); showRay(+range.value); };
for (const button of document.querySelectorAll('[data-weight]')) {
  button.onclick = () => {
    cancelAnimationFrame(presetFrame);
    const from = +range.value, to = Number(button.dataset.weight);
    if (motion.matches) { showRay(to); return; }
    const start = performance.now();
    function step(now) {
      const t = Math.min(1,(now - start) / 360);
      showRay(Math.round(from + (to - from) * t * (3 - 2*t)));
      if (t < 1) presetFrame = requestAnimationFrame(step);
    }
    presetFrame = requestAnimationFrame(step);
  };
}

$('#receipt').addEventListener('calculated', event => {
  order = event.detail;
  const { result } = order;
  cancelAnimationFrame(presetFrame);
  cancelTrial();
  $('#xray').open = false;
  $('#ray-controls').hidden = !(result.required?.товар === 'масло' && result.required.жирность === '82.5'
    && result.unit === 'kg' && result.requested_quantity >= 0.6 && result.requested_quantity <= 0.9);
  if (!$('#ray-controls').hidden) {
    range.value = Math.round(result.requested_quantity * 1000);
    $('#ray-weight').textContent = range.value + ' г';
    renderRay(result);
  }
  $('#save-note').textContent = '';
  $('#save-order').disabled = false;
});

// Store the displayed prices and quantities, without saving the chat session.
const storageKey = 'snabozavr.orders.v2';
function readOrders() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return saved.filter(row => typeof row.text === 'string' && row.items?.length);
  } catch { return []; }
}
const orders = readOrders();
$('#save-order').onclick = () => {
  const { text, route, result } = order;
  const record = {
    id: crypto.randomUUID(), label: new Date().toLocaleString('ru-RU'), text, route,
    items: result.items || [result.recommendation],
    total: result.total_rub ?? result.recommendation.total_rub,
    alternative: result.alternative, why: result.why_not?.explanation
  };
  orders.unshift(record);
  let note = 'Заявка сохранена на этом устройстве.';
  try { localStorage.setItem(storageKey, JSON.stringify(orders)); }
  catch { note = 'Заявка сохранена до закрытия страницы.'; }
  $('#save-note').textContent = note;
  $('#save-order').disabled = true;
  renderHistory();
};

const receiving = new Map();
const received = new Map();
function renderHistory() {
  const list = $('#order-list'), picker = $('#receive-order');
  const previousId = picker.value;
  list.replaceChildren();
  picker.replaceChildren();
  receiving.clear();
  if (!orders.length) list.textContent = 'Сохраните расчёт в накладной, чтобы вернуться к нему позже.';
  for (const record of orders) {
    const choice = record.items[0];
    const card = document.createElement('article');
    card.className = 'order-card';
    card.innerHTML = '<p class="kicker"></p><h2></h2><p class="order-summary"></p><div class="actions"><button class="small repeat">Повторить</button><button class="small check">Сверить ответ поставщика</button><button class="small plan">План Б</button><button class="small receive">Начать приёмку</button></div><div class="reply" hidden><label>Цена упаковки в ответе поставщика, ₽<input type="number" min="0" step=".01" required></label><p role="status"></p></div><p class="backup" hidden></p>';
    card.querySelector('.kicker').textContent = record.label;
    card.querySelector('h2').textContent = record.text;
    card.querySelector('.order-summary').textContent = record.items.map(item =>
      item.supplier_id + ' · ' + packs(item)).join(' / ') + ' · ' + rubles(record.total);
    card.querySelector('.repeat').onclick = () => setDraft(record.text, record.route);
    const reply = card.querySelector('.reply');
    const price = reply.querySelector('input');
    price.value = choice.pack_price_rub;
    function compareReply() {
      const delta = Math.round((price.valueAsNumber - choice.pack_price_rub) * choice.packs * 100)/100;
      reply.querySelector('p').textContent = !price.validity.valid ? 'Введите цену упаковки.' : delta === 0 ? 'Цена совпадает с заявкой.' : 'Сумма поставщика ' + rubles(choice.total_rub + delta) + '. Разница ' + (delta > 0 ? '+' : '') + rubles(delta) + '.';
    }
    price.oninput = compareReply;
    card.querySelector('.check').hidden = record.items.length > 1;
    card.querySelector('.check').onclick = () => { reply.hidden = !reply.hidden; compareReply(); };
    const plan = card.querySelector('.backup');
    const backup = record.alternative;
    card.querySelector('.plan').hidden = !backup && !record.why;
    plan.textContent = backup ? 'Меньше излишек у ' + backup.supplier_id + ' · ' + packs(backup) + ' за ' + rubles(backup.total_rub) + ', сверх заявки ' + quantity(backup.surplus, backup.unit) + '.' : record.why || '';
    if (record.why) card.querySelector('.plan').textContent = 'Почему этот поставщик?';
    card.querySelector('.plan').onclick = () => { plan.hidden = !plan.hidden; };
    record.items.forEach((item, index) => {
      const id = record.id + '-' + index;
      receiving.set(id, item);
      picker.add(new Option(record.label + ' · ' + item.name, id));
    });
    card.querySelector('.receive').onclick = () => {
      picker.value = record.id + '-0';
      renderReceiving();
      showView('receiving');
    };
    list.append(card);
  }
  if (receiving.has(previousId)) picker.value = previousId;
  renderReceiving();
}

function renderReceiving(change = 0) {
  const picker = $('#receive-order');
  const item = receiving.get(picker.value);
  picker.disabled = !item;
  $('#receiving .stepper').hidden = !item;
  $('#receiving h2').hidden = !item;
  $('#differences').replaceChildren();
  if (!item) {
    $('#expected').textContent = 'Сначала сохраните расчёт в историю закупок.';
    return;
  }
  const actual = Math.max(0, (received.get(picker.value) ?? item.packs) + change);
  received.set(picker.value, actual);
  $('#expected').textContent = item.name + ' · По заявке ' + packs(item) + ' · ' + item.supplier_id;
  $('#actual').textContent = 'Принято ' + actual + ' шт.';
  $('#minus').disabled = actual === 0;
  const diff = actual - item.packs;
  const li = document.createElement('li');
  li.textContent = diff === 0 ? 'Количество совпадает с заявкой.' : (diff > 0 ? 'Излишек' : 'Недостача') + ' — ' + Math.abs(diff) + ' уп. (' + quantity(Math.abs(diff * item.pack_quantity), item.unit) + ')';
  $('#differences').append(li);
}
$('#receive-order').onchange = () => renderReceiving();
$('#plus').onclick = () => renderReceiving(1);
$('#minus').onclick = () => renderReceiving(-1);
renderHistory();

async function renderRadar() {
  const list = $('#radar-list');
  list.textContent = 'Загружаем цены…';
  try {
    const offers = await loadCatalog();
    list.replaceChildren();
    for (const offer of offers.filter(row => row.category === 'Масло сливочное' && /82[,.]5%/.test(row.name))) {
      const section = document.createElement('article');
      section.className = 'order-card';
      section.innerHTML = '<h2></h2><table><thead><tr><th>Предложение</th><th>За пачку</th><th>За кг</th></tr></thead><tbody><tr><th></th><td></td><td></td></tr></tbody></table>';
      section.querySelector('h2').textContent = offer.supplier_id + ' · ' + quantity(offer.pack_quantity, offer.base_unit);
      section.querySelector('tbody th').textContent = offer.offer_id;
      const cells = section.querySelectorAll('td');
      cells[0].textContent = rubles(offer.pack_price_rub);
      cells[1].textContent = rubles(Math.round(offer.pack_price_rub * 100 / offer.pack_quantity) / 100);
      list.append(section);
    }
  } catch { list.textContent = 'Не удалось загрузить цены. Откройте раздел ещё раз.'; }
}

const banquet = $('#banquet-form');
function banquetWeight() {
  return Math.max(0, +$('#recipe').value * $('#guests').valueAsNumber - $('#stock').valueAsNumber);
}
function renderBanquet() {
  const grams = banquetWeight();
  const valid = banquet.querySelector(':invalid') === null;
  $('#missing').textContent = valid ? grams ? 'К закупке — ' + grams + ' г масла.' : 'Запасов достаточно.' : 'Проверьте количество гостей и запас масла.';
  banquet.querySelector('button').disabled = !valid || !grams;
}
banquet.oninput = renderBanquet;
banquet.onsubmit = event => { event.preventDefault(); if (banquetWeight()) setDraft(requestFor(banquetWeight())); };
renderBanquet();
