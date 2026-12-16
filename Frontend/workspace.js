import { compareOffers, offers, product, requestFor } from './catalog.js';

const $ = selector => document.querySelector(selector);
const rubles = n => n.toLocaleString('ru-RU') + ' ₽';
const pack = n => n === 1000 ? '1 кг' : n + ' г';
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
function setDraft(text) {
  showView('purchase');
  $('#request').value = text;
  $('#request').dispatchEvent(new Event('input'));
  $('#request').focus();
}
$('#apply-weight').onclick = () => {
  const field = $('#clarify');
  if (field.value && field.reportValidity()) setDraft(requestFor(field.valueAsNumber));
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

let quote, presetFrame = 0;
const range = $('#ray-range');
function showRay(grams) {
  range.value = grams;
  $('#ray-weight').textContent = grams + ' г';
  const prices = compareOffers(grams);
  $('#ray-offers').replaceChildren(...offers.map(offer => {
    const item = prices.find(row => row.grams === offer.grams);
    const card = document.createElement('div');
    card.className = 'option' + (item === prices[0] ? ' best' : '');
    const parcels = '<i></i>'.repeat(item.count);
    card.innerHTML = '<small>' + (item === prices[0] ? 'Выгоднее' : 'Альтернатива') + '</small><div class="parcels" aria-hidden="true">' + parcels + '</div><b>' + item.count + ' × ' + pack(item.grams) + '</b><strong>' + rubles(item.total) + '</strong><span>Сверх заявки ' + item.surplus + ' г</span>';
    return card;
  }));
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

function renderCart() {
  if (!quote) return;
  const delivery = +$('#delivery').value;
  $('#cart-total').textContent = quote.choice.count + ' × ' + pack(quote.choice.grams) + ' · ' + rubles(quote.choice.total) + ' + доставка ' + rubles(delivery) + ' = ' + rubles(quote.choice.total + delivery);
}
$('#delivery').onchange = renderCart;
$('#receipt').addEventListener('calculated', event => {
  quote = event.detail;
  cancelAnimationFrame(presetFrame);
  showRay(quote.grams >= 600 && quote.grams <= 900 ? quote.grams : 750);
  $('#xray').open = false;
  $('#save-note').textContent = '';
  $('#save-order').disabled = false;
  renderCart();
});
$('#export-order').onclick = () => {
  const {choice, grams} = quote;
  const delivery = +$('#delivery').value;
  const rows = [['Товар','Заявка, г','Поставщик','Фасовка, г','Упаковки','Излишек, г','Закупка, ₽','Доставка, ₽','Всего, ₽'],
    [product, grams, choice.supplier, choice.grams, choice.count, choice.surplus, choice.total, delivery, choice.total + delivery]];
  const blob = new Blob(['\uFEFF' + rows.map(row => row.join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'Снабозавр-закупка.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const storageKey = 'snabozavr.orders.v1';
const example = {id:'example', grams:750, label:'Образец заявки'};
function readOrders() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return [...saved.filter(row => typeof row.id === 'string' && typeof row.label === 'string' && Number.isInteger(row.grams) && row.grams > 0 && row.grams <= 100000), example];
  } catch { return [example]; }
}
let orders = readOrders();
$('#save-order').onclick = () => {
  const record = {id:crypto.randomUUID(), grams:quote.grams, label:new Date().toLocaleString('ru-RU')};
  orders = [record,...readOrders()];
  let note = 'Заявка сохранена на этом устройстве.';
  try { localStorage.setItem(storageKey, JSON.stringify(orders.filter(row => row.id !== example.id))); }
  catch { note = 'Заявка сохранена до закрытия страницы.'; }
  $('#save-note').textContent = note;
  $('#save-order').disabled = true;
  renderHistory();
};

function renderHistory() {
  const list = $('#order-list'), picker = $('#receive-order');
  const previousId = picker.value;
  list.replaceChildren(); picker.replaceChildren();
  for (const record of orders) {
    const [choice, backup] = compareOffers(record.grams);
    const card = document.createElement('article');
    card.className = 'order-card';
    card.innerHTML = '<p class="kicker"></p><h2></h2><p class="order-summary"></p><div class="actions"><button class="small repeat">Повторить</button><button class="small check">Сверить ответ поставщика</button><button class="small plan">План Б</button><button class="small receive">Начать приёмку</button></div><div class="reply" hidden><label>Цена пачки в ответе поставщика, ₽<input type="number" min="0" step=".01" required></label><p role="status"></p></div><p class="backup" hidden></p>';
    card.querySelector('.kicker').textContent = record.label + ' · Демо';
    card.querySelector('h2').textContent = product + ' · ' + record.grams + ' г';
    card.querySelector('.order-summary').textContent = choice.supplier + ' · ' + choice.count + ' × ' + pack(choice.grams) + ' · ' + rubles(choice.total);
    card.querySelector('.repeat').onclick = () => setDraft(requestFor(record.grams));
    const reply = card.querySelector('.reply');
    const price = reply.querySelector('input');
    price.value = choice.price;
    function compareReply() {
      const delta = Math.round((price.valueAsNumber - choice.price) * choice.count * 100)/100;
      reply.querySelector('p').textContent = !price.validity.valid ? 'Введите цену пачки.' : delta === 0 ? 'Цена совпадает с заявкой.' : 'Сумма поставщика ' + rubles(choice.total + delta) + '. Разница ' + (delta > 0 ? '+' : '') + rubles(delta) + '.';
    }
    price.oninput = compareReply;
    card.querySelector('.check').onclick = () => { reply.hidden = !reply.hidden; compareReply(); };
    const plan = card.querySelector('.backup');
    plan.textContent = 'Запасной поставщик — ' + backup.supplier + '. ' + backup.count + ' × ' + pack(backup.grams) + ' за ' + rubles(backup.total) + ', сверх заявки ' + backup.surplus + ' г.';
    card.querySelector('.plan').onclick = () => { plan.hidden = !plan.hidden; };
    card.querySelector('.receive').onclick = () => {
      picker.value = record.id; renderReceiving(); showView('receiving');
    };
    list.append(card);
    picker.add(new Option(record.label + ' · ' + record.grams + ' г',record.id));
  }
  if (orders.some(row => row.id === previousId)) picker.value = previousId;
  renderReceiving();
}
const received = new Map();
function renderReceiving(change = 0) {
  const record = orders.find(row => row.id === $('#receive-order').value);
  if (!record) return;
  const [choice] = compareOffers(record.grams);
  const actual = Math.max(0,(received.get(record.id) ?? choice.count) + change);
  received.set(record.id,actual);
  $('#expected').textContent = product + ' · По заявке ' + choice.count + ' × ' + pack(choice.grams) + ' · ' + choice.supplier;
  $('#actual').textContent = 'Принято ' + actual + ' шт.';
  $('#minus').disabled = actual === 0;
  const diff = actual - choice.count;
  const li = document.createElement('li');
  li.textContent = diff === 0 ? 'Количество совпадает с заявкой.' : (diff > 0 ? 'Излишек' : 'Недостача') + ' — ' + Math.abs(diff) + ' шт. (' + Math.abs(diff * choice.grams) + ' г)';
  $('#differences').replaceChildren(li);
}
$('#receive-order').onchange = () => renderReceiving();
$('#plus').onclick = () => renderReceiving(1);
$('#minus').onclick = () => renderReceiving(-1);
renderHistory();

for (const [index, offer] of offers.entries()) {
  const previous = [179,950][index];
  const section = document.createElement('article');
  section.className = 'order-card';
  section.innerHTML = '<h2>' + offer.supplier + ' · ' + pack(offer.grams) + '</h2><table><thead><tr><th>Каталог</th><th>За пачку</th><th>За кг</th></tr></thead><tbody>' +
    [previous,offer.price].map((price,i) => '<tr><th>' + (i ? 'Версия 2' : 'Версия 1') + '</th><td>' + rubles(price) + '</td><td>' + rubles(Math.round(price*100000/offer.grams)/100) + '</td></tr>').join('') + '</tbody></table>';
  $('#radar-list').append(section);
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
