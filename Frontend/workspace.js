import { compareOffers, offers, product, requestFor } from './catalog.js';

const $ = selector => document.querySelector(selector);
const rubles = n => n.toLocaleString('ru-RU') + ' ₽';
const pack = n => n === 1000 ? '1 кг' : n + ' г';
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let currentView = 'home';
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
document.addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (button) {
    event.preventDefault();
    showView(button.dataset.view);
  }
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
  $('#import-name').textContent = file.name;
  $('#import-name').title = file.name;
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
const ray = $('#xray');
const rayOffers = $('#ray-offers');
const rayCards = new Map(offers.map(offer => {
  const large = offer.grams === 1000;
  const card = document.createElement('article');
  card.className = 'option';
  const heading = large ? 'Упаковка ' + pack(offer.grams) : 'Пачки по ' + pack(offer.grams);
  card.innerHTML = '<h4></h4><div class="parcels" aria-hidden="true"></div><strong></strong><span class="ray-count"></span><span class="ray-surplus"></span>';
  card.querySelector('h4').textContent = heading;
  const parcels = card.querySelector('.parcels');
  const symbol = large ? 'ray-block' : 'ray-foil';
  const parcel = '<svg class="' + symbol + '"><use href="#' + symbol + '"/></svg>';
  parcels.innerHTML = parcel.repeat(Math.ceil(Number(range.max) / offer.grams));
  rayOffers.append(card);
  return [offer.grams, {
    card, heading, parcels: parcels.children, price: card.querySelector('strong'),
    count: card.querySelector('.ray-count'), surplus: card.querySelector('.ray-surplus')
  }];
}));

function showRay(grams) {
  range.value = grams;
  range.setAttribute('aria-valuetext', grams + ' г');
  $('#ray-weight').textContent = grams + ' г';
  const prices = compareOffers(grams);
  for (const item of prices) {
    const view = rayCards.get(item.grams);
    const best = item === prices[0];
    if (view.card.classList.toggle('best', best)) {
      rayOffers.classList.toggle('second-wins', view.card === rayOffers.lastElementChild);
    }
    view.card.setAttribute('aria-label', view.heading + (best ? ' — выгоднее' : ''));
    if (view.count.textContent !== item.count + ' шт.') {
      view.price.textContent = rubles(item.total);
      view.count.textContent = item.count + ' шт.';
      Array.from(view.parcels).forEach((parcel, index) => {
        parcel.classList.toggle('packed', index < item.count);
      });
    }
    view.surplus.textContent = 'Остаток ' + item.surplus + ' г';
  }
}
ray.addEventListener('toggle', () => {
  if (ray.open) ray.querySelector('.presets').scrollIntoView({block: 'nearest'});
});
range.addEventListener('pointerdown', () => cancelAnimationFrame(presetFrame));
range.oninput = () => { cancelAnimationFrame(presetFrame); showRay(+range.value); };
for (const button of document.querySelectorAll('[data-weight]')) {
  button.onclick = () => {
    cancelAnimationFrame(presetFrame);
    const from = +range.value, to = Number(button.dataset.weight);
    if (motion.matches || from === to) { showRay(to); return; }
    const start = performance.now();
    function step(now) {
      const t = motion.matches ? 1 : Math.min(1, (now - start) / 360);
      showRay(Math.round(from + (to - from) * t * t * (3 - 2 * t)));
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
  $('#copy-note').textContent = '';
  $('#copy-manual').hidden = true;
  $('#copy-manual').value = '';
  cancelAnimationFrame(presetFrame);
  showRay(quote.grams >= 600 && quote.grams <= 900 ? quote.grams : 750);
  $('#xray').open = false;
  $('#save-note').textContent = '';
  $('#save-order').disabled = false;
  renderCart();
});
const packageForms = { one: 'упаковка', few: 'упаковки', many: 'упаковок' };
const packagePlural = new Intl.PluralRules('ru');
$('#copy-order').onclick = async () => {
  const receipt = quote;
  const { count, grams, total } = receipt.choice;
  const quantity = count + ' ' + packageForms[packagePlural.select(count)];
  const text = `Здравствуйте! Нужен товар «${product}»: ${quantity} по ${pack(grams)}, по каталогу ${rubles(total)}. Подскажите, пожалуйста, есть ли в наличии и актуальна ли цена?`;
  const manual = $('#copy-manual');
  try {
    await navigator.clipboard.writeText(text);
    if (quote !== receipt) return;
    manual.hidden = true;
    $('#copy-note').textContent = 'Заявка скопирована';
  } catch {
    if (quote !== receipt) return;
    $('#copy-note').textContent = 'Скопируйте текст заявки вручную.';
    manual.value = text;
    manual.hidden = false;
    manual.focus();
    manual.select();
  }
};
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

const previousPrices = { 'Молочный двор': 179, 'Фермерская артель': 950 };
const radarCatalog = offers.map(offer => {
  const versions = [previousPrices[offer.supplier], offer.price].map(perPack => ({
    perPack, perKg: Math.round(perPack * 100000 / offer.grams) / 100
  }));
  return { offer, versions };
});
const supplierSelect = $('#radar-supplier');
$('#radar-product').textContent = product;
for (const [index, { offer, versions }] of radarCatalog.entries()) {
  supplierSelect.add(new Option(offer.supplier + ' · ' + pack(offer.grams), index));
  const section = document.createElement('article');
  section.className = 'order-card';
  section.innerHTML = '<h2>' + offer.supplier + ' · ' + pack(offer.grams) + '</h2><table><thead><tr><th>Каталог</th><th>За пачку</th><th>За кг</th></tr></thead><tbody>' +
    versions.map(({perPack, perKg}, i) => '<tr><th>' + (i ? 'Версия 2' : 'Версия 1') + '</th><td>' + rubles(perPack) + '</td><td>' + rubles(perKg) + '</td></tr>').join('') + '</tbody></table>';
  $('#radar-list').append(section);
}

const chartColumns = [...document.querySelectorAll('#price-change .price-column')];
const chartMaximum = Math.max(...radarCatalog.flatMap(({versions}) =>
  versions.flatMap(({perPack, perKg}) => [perPack, perKg])
));
let displayedPrices;
let chartFrame;
function drawPrices(values) {
  displayedPrices = values;
  chartColumns.forEach((column, i) => {
    column.querySelector('strong').textContent = rubles(values[i]);
    column.querySelector('.price-bar').style.setProperty('--share', values[i] / chartMaximum);
  });
  const delta = Math.round((values[1] - values[0]) * 100) / 100;
  const sign = delta < 0 ? '−' : delta > 0 ? '+' : '';
  $('#radar-delta').textContent = sign + rubles(Math.abs(delta));
}
function updatePriceChart() {
  cancelAnimationFrame(chartFrame);
  const unit = $('#price-change input:checked').value;
  const target = radarCatalog[supplierSelect.value].versions.map(version => version[unit]);
  if (!displayedPrices || motion.matches) {
    drawPrices(target);
    return;
  }
  const from = displayedPrices;
  const start = performance.now();
  function step(now) {
    const t = Math.min(1, (now - start) / 300);
    const eased = 1 - (1 - t) ** 3;
    drawPrices(target.map((price, i) => Math.round((from[i] + (price - from[i]) * eased) * 100) / 100));
    if (t < 1) chartFrame = requestAnimationFrame(step);
  }
  chartFrame = requestAnimationFrame(step);
}
$('#price-change').addEventListener('change', updatePriceChart);
motion.addEventListener('change', () => { if (motion.matches) updatePriceChart(); });
updatePriceChart();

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

// Open a closed picker with Enter without submitting the surrounding form.
document.addEventListener('keydown', event => {
  const picker = event.target;
  if (event.key === 'Enter' && picker instanceof HTMLSelectElement &&
      picker.showPicker && !picker.matches(':open')) {
    event.preventDefault();
    picker.showPicker();
  }
});
