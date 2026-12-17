import { calculate } from './api.js';
import { closeDialog, startDraft } from './app.js';
import { loadCatalog, packs, quantity, requestFor, rubles } from './catalog.js';

const $ = selector => document.querySelector(selector);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let currentView = 'home';
const positions = new Map();
function showView(id) {
  const menu = $('#sections');
  if (menu.open) {
    closeDialog(menu).then(closed => { if (closed) showView(id); });
    return;
  }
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
document.addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (button) {
    event.preventDefault();
    showView(button.dataset.view);
  }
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

let order, presetFrame = 0, timer, trial;
const range = $('#ray-range');
const ray = $('#xray');
const stamp = $('.ray-stamp');

function renderRay(result) {
  const list = $('#ray-offers');
  if (!result.recommendation) {
    list.textContent = result.explanation;
    return;
  }
  const items = [result.recommendation, result.alternative].filter(Boolean);
  items.sort((a, b) => a.pack_quantity - b.pack_quantity);
  list.classList.toggle('second-wins', items[1] === result.recommendation);
  list.replaceChildren(stamp, ...items.map(item => {
    const card = document.createElement('article');
    card.className = item === result.recommendation ? 'option best' : 'option';
    card.innerHTML = '<h4></h4><div class="parcels" aria-hidden="true"></div><strong></strong><span class="ray-count"></span><span class="ray-surplus"></span>';
    card.querySelector('h4').textContent = item.offer_id + ' · ' + quantity(item.pack_quantity, item.unit);
    const symbol = item.pack_quantity >= 1 ? 'ray-block' : 'ray-foil';
    const parcel = '<svg class="packed ' + symbol + '"><use href="#' + symbol + '"/></svg>';
    card.querySelector('.parcels').innerHTML = parcel.repeat(item.packs);
    card.querySelector('strong').textContent = rubles(item.total_rub);
    card.querySelector('.ray-count').textContent = item.packs + ' шт.';
    card.querySelector('.ray-surplus').textContent = 'Сверх заявки ' + quantity(item.surplus, item.unit);
    return card;
  }));
}

function setRayWeight(grams) {
  range.value = grams;
  range.setAttribute('aria-valuetext', grams + ' г');
  $('#ray-weight').textContent = grams + ' г';
}

function cancelTrial() {
  clearTimeout(timer);
  trial?.abort();
}
function showRay(grams) {
  cancelTrial();
  setRayWeight(grams);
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
// Measure both native states so wrapping text and different screen widths need no height limits.
for (const fold of document.querySelectorAll('.fold')) {
  const summary = fold.querySelector('summary');
  let animation;
  let expanding;
  summary.addEventListener('click', event => {
    if (motion.matches) return;
    event.preventDefault();
    expanding = animation ? !expanding : !fold.open;
    const from = fold.getBoundingClientRect().height;
    animation?.cancel();
    fold.open = true;
    const style = getComputedStyle(fold);
    const to = expanding ? fold.getBoundingClientRect().height
      : summary.getBoundingClientRect().height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    fold.style.overflow = 'clip';
    animation = fold.animate({ height: [from + 'px', to + 'px'] }, {
      duration: 200, easing: 'ease-out'
    });
    animation.onfinish = event => {
      if (event.target !== animation) return;
      fold.open = expanding;
      fold.style.overflow = '';
      animation = null;
    };
  });
  motion.addEventListener('change', () => animation?.finish());
  if (fold.closest('#receipt')) {
    $('#receipt').addEventListener('calculated', () => {
      animation?.cancel();
      animation = null;
      fold.style.overflow = '';
    });
  }
}
ray.addEventListener('toggle', () => {
  if (ray.open) ray.querySelector('.presets').scrollIntoView({
    block: 'nearest', behavior: motion.matches ? 'instant' : 'smooth'
  });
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

function updateOrder(event) {
  order = event.detail;
  $('#copy-note').textContent = '';
  $('#copy-manual').hidden = true;
  $('#copy-manual').value = '';
  $('#save-note').textContent = '';
  $('#save-order').disabled = false;
}
$('#receipt').addEventListener('selectionchanged', updateOrder);
$('#receipt').addEventListener('calculated', event => {
  updateOrder(event);
  const { result } = order;
  cancelAnimationFrame(presetFrame);
  cancelTrial();
  $('#copy-order').textContent = result.suppliers?.length > 1
    ? 'Скопировать заявки поставщикам' : 'Скопировать заявку поставщику';
  ray.open = false;
  ray.hidden = !(result.required?.товар === 'масло' && result.required.жирность === '82.5'
    && result.unit === 'kg' && result.requested_quantity >= 0.6 && result.requested_quantity <= 0.9);
  if (!ray.hidden) {
    setRayWeight(Math.round(result.requested_quantity * 1000));
    renderRay(result);
  }
});

$('#copy-order').onclick = async () => {
  const receipt = order;
  const { result } = receipt;
  const items = result.items || [order.choice];
  const bySupplier = new Map();
  for (const item of items) {
    if (!bySupplier.has(item.supplier_id)) bySupplier.set(item.supplier_id, []);
    bySupplier.get(item.supplier_id).push(
      item.name + ' (' + item.offer_id + ') — ' + packs(item) + ', ' + rubles(item.total_rub)
    );
  }
  const text = Array.from(bySupplier, ([supplier, lines]) =>
    supplier + '\nЗдравствуйте! Подтвердите, пожалуйста, наличие и цены по заявке.\n' + lines.join('\n')
  ).join('\n\n');
  const manual = $('#copy-manual');
  try {
    await navigator.clipboard.writeText(text);
    if (order !== receipt) return;
    manual.hidden = true;
    $('#copy-note').textContent = 'Заявка скопирована';
  } catch {
    if (order !== receipt) return;
    $('#copy-note').textContent = 'Скопируйте текст заявки вручную.';
    manual.value = text;
    manual.hidden = false;
    manual.focus();
    manual.select();
  }
};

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
    items: result.items || [order.choice],
    total: result.total_rub ?? order.choice.total_rub,
    alternative: order.choice === result.alternative ? result.recommendation : result.alternative,
    choseAlternative: Boolean(order.choice && order.choice === result.alternative), why: result.why_not?.explanation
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
    plan.textContent = backup ? (record.choseAlternative ? 'Дешевле у ' : 'Меньше излишек у ') + backup.supplier_id + ' · ' + packs(backup) + ' за ' + rubles(backup.total_rub) + ', сверх заявки ' + quantity(backup.surplus, backup.unit) + '.' : record.why || '';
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

// Labels and arrow keys use native radio activation. A drag commits just once on release.
const units = $('.price-units');
const radios = [...units.querySelectorAll('input')];
let drag;
let suppressClick = false;
units.addEventListener('pointerdown', event => {
  const label = event.target.closest('label');
  if (!label || !event.isPrimary || event.button !== 0 || drag) return;
  suppressClick = false;
  label.setPointerCapture(event.pointerId);
  drag = {
    id: event.pointerId, x: event.clientX, width: label.getBoundingClientRect().width,
    start: radios[1].checked ? 1 : 0
  };
});

function moveThumb(event) {
  const dx = event.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 4) return;
  drag.moved = true;
  const position = Math.max(0, Math.min(1, drag.start + dx / drag.width));
  drag.index = Math.round(position);
  units.classList.add('dragging');
  units.style.setProperty('--drag', position * 100 + '%');
  radios.forEach((radio, i) => radio.parentElement.classList.toggle('target', i === drag.index));
}
units.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) moveThumb(event);
});

function finishDrag(event) {
  if (drag?.id !== event.pointerId) return;
  const commit = event.type === 'pointerup';
  if (commit) moveThumb(event);
  const { moved, index } = drag;
  drag = null;
  if (!moved) return;
  units.classList.remove('dragging');
  units.style.removeProperty('--drag');
  for (const radio of radios) radio.parentElement.classList.remove('target');
  if (!commit) return;
  suppressClick = true;
  radios[index].focus({ preventScroll: true });
  if (!radios[index].checked) radios[index].click();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  units.addEventListener(type, finishDrag);
}
units.addEventListener('click', event => {
  // A captured pointer can still click its original label after a drag.
  if (suppressClick && event.detail) {
    event.preventDefault();
    suppressClick = false;
  }
});

async function renderRadar() {
  const list = $('#radar-list');
  const chart = $('#price-change');
  const supplier = $('#radar-supplier');
  chart.hidden = true;
  list.textContent = 'Загружаем цены…';
  try {
    const offers = (await loadCatalog()).filter(row =>
      row.category === 'Масло сливочное' && /82[,.]5%/.test(row.name)
    );
    if (!offers.length) {
      list.textContent = 'В каталоге нет предложений масла 82,5%.';
      return;
    }
    const selected = supplier.value;
    supplier.replaceChildren();
    list.replaceChildren();
    for (const offer of offers) {
      const label = offer.supplier_id + ' · ' + quantity(offer.pack_quantity, offer.base_unit);
      supplier.add(new Option(label, offer.offer_id, false, selected === offer.offer_id));
      const section = document.createElement('article');
      section.className = 'order-card';
      section.innerHTML = '<h2></h2><table><thead><tr><th>Предложение</th><th>За пачку</th><th>За кг</th></tr></thead><tbody><tr><th></th><td></td><td></td></tr></tbody></table>';
      section.querySelector('h2').textContent = label;
      section.querySelector('tbody th').textContent = offer.offer_id;
      const cells = section.querySelectorAll('td');
      cells[0].textContent = rubles(offer.pack_price_rub);
      cells[1].textContent = rubles(Math.round(offer.pack_price_rub * 100 / offer.pack_quantity) / 100);
      list.append(section);
    }
    chart.onchange = () => {
      const perKg = chart.querySelector('input:checked').value === 'perKg';
      const prices = offers.map(offer => perKg
        ? Math.round(100 * offer.pack_price_rub / offer.pack_quantity) / 100
        : offer.pack_price_rub);
      const minimum = Math.min(...prices);
      const current = prices[supplier.selectedIndex];
      const maximum = Math.max(...prices);
      chart.querySelectorAll('.price-column').forEach((column, i) => {
        const price = i === 0 ? minimum : current;
        column.querySelector('strong').textContent = rubles(price);
        column.querySelector('.price-bar').style.setProperty('--share', price / maximum);
      });
      $('#radar-delta').textContent = rubles(current - minimum);
    };
    chart.onchange();
    chart.hidden = false;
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

// Open a closed picker with Enter without submitting the surrounding form.
document.addEventListener('keydown', event => {
  const picker = event.target;
  if (event.key === 'Enter' && picker instanceof HTMLSelectElement &&
      picker.showPicker && CSS.supports('selector(:open)') && !picker.matches(':open')) {
    event.preventDefault();
    picker.showPicker();
  }
});
