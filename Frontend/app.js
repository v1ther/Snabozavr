import { calculate, downloadCsv } from './api.js';
import { loadCatalog, quantity, requestFor, rubles } from './catalog.js';

const $ = selector => document.querySelector(selector);
const form = $('#order-form');
const requestField = $('#request');
const receipt = $('#receipt');
const feedback = $('#feedback');
const hint = $('#request-hint').textContent;
const submit = form.querySelector('[type=submit]');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const mode = $('#order-mode');
let activeRequest;
let conversation;
let order;

function textElement(tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}

function priceRow(title, description, price, className) {
  const row = document.createElement('div');
  row.className = className;
  const label = document.createElement('div');
  label.append(textElement('p', title, 'row-main'), textElement('p', description, 'row-detail'));
  row.append(label, textElement('span', rubles(price), 'row-price'));
  return row;
}

// Keep the dialog modal (including its focus trap and backdrop) until the exit ends.
export async function closeDialog(dialog) {
  if (!dialog.open || dialog.classList.contains('closing')) return false;
  dialog.classList.add('closing');
  const transitions = dialog.getAnimations();
  if (transitions.length) await Promise.allSettled(transitions.map(item => item.finished));
  dialog.close();
  dialog.classList.remove('closing');
  return true;
}

for (const trigger of document.querySelectorAll('[data-open]')) {
  trigger.addEventListener('click', () => document.getElementById(trigger.dataset.open).showModal());
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeDialog(dialog);
  });
  dialog.querySelector('.close').addEventListener('click', () => closeDialog(dialog));
  dialog.querySelector('.dialog-purchase')?.addEventListener('click', () => closeDialog(dialog));
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) closeDialog(dialog);
  });
}

const catalogQuery = $('#catalog-query');
const catalogRows = $('#catalog-rows');
let catalogLoading = false;

function searchText(value) {
  return value.toLowerCase().replace(/(\d),(?=\d)/g, '$1.');
}

function filterCatalog() {
  const terms = searchText(catalogQuery.value.trim()).split(/\s+/);
  let matches = 0;
  for (const row of catalogRows.children) {
    row.hidden = !terms.every(term => row.dataset.search.includes(term));
    if (!row.hidden) matches++;
  }
  $('#catalog-empty').hidden = !catalogRows.childElementCount || matches > 0;
  $('#catalog-items').scrollTop = 0;
}

catalogQuery.addEventListener('input', filterCatalog);
$('#catalog-clear').onclick = () => {
  catalogQuery.value = '';
  filterCatalog();
  catalogQuery.focus({ preventScroll: true });
};

$('#catalog').addEventListener('toggle', async () => {
  if (!$('#catalog').open || catalogLoading || catalogRows.childElementCount) return;
  catalogLoading = true;
  catalogRows.textContent = 'Загружаем каталог…';
  try {
    const offers = await loadCatalog();
    catalogRows.replaceChildren(...offers.map(offer => {
      const row = priceRow(
        offer.name, offer.supplier_id + ' · ' + offer.offer_id + ' · в наличии ' + offer.stock_packs + ' уп.',
        offer.pack_price_rub, 'catalog-row'
      );
      row.dataset.search = searchText([offer.name, offer.category, offer.offer_id].join(' '));
      return row;
    }));
    filterCatalog();
  } catch {
    catalogRows.textContent = 'Каталог недоступен. Закройте окно и попробуйте ещё раз.';
  } finally {
    catalogLoading = false;
  }
});

function busy(loading) {
  form.setAttribute('aria-busy', String(loading));
  submit.setAttribute('aria-disabled', String(loading));
  $('#submit-label').textContent = loading ? 'Считаем…' : 'Подобрать закупку';
}

function clearResult() {
  activeRequest?.abort();
  busy(false);
  order = null;
  receipt.hidden = true;
  feedback.hidden = true;
  requestField.removeAttribute('aria-invalid');
  requestField.setAttribute('aria-describedby', 'demo-hint');
  $('#export-order').disabled = false;
  $('#export-note').textContent = '';
}

function resetConversation() {
  conversation = null;
  $('#new-dialog').hidden = true;
  $('#request-hint').textContent = hint;
  clearResult();
}

export function startDraft(text, kind = 'auto') {
  resetConversation();
  mode.value = kind === detectMode(text) ? 'auto' : kind;
  requestField.value = text;
  $('#import-note').textContent = '';
  requestField.focus();
}

function reveal(panel, focusTarget) {
  panel.hidden = false;
  if ($('#purchase').hidden || document.querySelector('dialog[open]')) return;
  focusTarget.focus({ preventScroll: true });
  panel.scrollIntoView({
    block: panel === receipt ? 'start' : 'nearest',
    behavior: motion.matches ? 'instant' : 'smooth'
  });
}

function showMessage(message) {
  $('#error-message').textContent = message;
  requestField.setAttribute('aria-invalid', 'true');
  requestField.setAttribute('aria-describedby', 'error-message demo-hint');
  reveal(feedback, requestField);
}

function invoice(details) {
  $('#invoice-lines').replaceChildren(...details.map(([label, value]) => {
    const line = document.createElement('div');
    line.append(textElement('dt', label), textElement('dd', value));
    return line;
  }));
}

function selection(item) {
  return item.supplier_id + ' · ' + item.offer_id;
}

const packSymbols = new Map([
  ['Молоко', 'pack-milk'],
  ['Мука', 'pack-flour'],
  ['Яйца', 'pack-eggs'],
  ['Томаты', 'pack-tomatoes'],
  ['Курица', 'pack-chicken'],
  ['Сливки', 'pack-cream'],
  ['Сыр', 'pack-cheese'],
  ['Масло растительное', 'pack-oil'],
  ['Рис', 'pack-rice']
]);

function packIllustration(item, category) {
  const symbol = category === 'Масло сливочное'
    ? (item.pack_quantity >= 1 ? 'ray-block' : 'ray-foil')
    : packSymbols.get(category) ?? 'pack-box';
  const art = document.createElement('div');
  art.className = 'pack-art';
  art.setAttribute('aria-hidden', 'true');
  const count = item.packs > 5 ? 1 : item.packs;
  const ns = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < count; i++) {
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#' + symbol);
    svg.append(use);
    art.append(svg);
  }
  if (item.packs > 5) art.append(textElement('span', '× ' + item.packs));
  return art;
}

function packCard(item, categories, label) {
  const card = document.createElement('article');
  card.className = 'pack-card';
  const meta = textElement('div', selection(item), 'pack-meta');
  if (label) meta.append(textElement('span', label));
  // Reserve the illustration's height without holding up the invoice.
  const art = document.createElement('div');
  art.className = 'pack-art';
  categories.then(byId => art.replaceWith(packIllustration(item, byId.get(item.offer_id))));
  card.append(
    meta,
    textElement('h4', item.name),
    art,
    textElement('strong', rubles(item.total_rub)),
    textElement('p', item.packs + ' уп. по ' + rubles(item.pack_price_rub) + ' · всего ' + quantity(item.quantity, item.unit))
  );
  if (item.surplus != null) {
    card.append(textElement('p', item.surplus > 0
      ? 'Сверх заявки ' + quantity(item.surplus, item.unit)
      : 'Без остатка', 'pack-surplus'));
  }
  return card;
}

function packGroup(cards, title) {
  const group = document.createElement('section');
  group.className = 'pack-group';
  if (title) group.setAttribute('aria-label', title);
  group.append(...cards);
  return group;
}

function renderSingle({ result, categories, choice }) {
  const { recommendation, alternative } = result;
  $('#total').textContent = rubles(choice.total_rub);
  for (const button of $('#offer-switch').children) {
    button.setAttribute('aria-pressed', String(result[button.dataset.choice] === choice));
  }
  $('#receipt-product').textContent = choice.name;
  invoice([
    ['Поставщик', selection(choice)],
    ['Подбор', result.status === 'analog' ? 'Разрешённая замена' : 'Точное совпадение'],
    ['По заявке', quantity(result.requested_quantity, result.unit)],
    ['Фасовка', quantity(choice.pack_quantity, choice.unit)],
    ['Число упаковок', choice.packs + ' шт.'],
    ['Фактически', quantity(choice.quantity, choice.unit)],
    ['Сверх заявки', quantity(choice.surplus, choice.unit)]
  ]);
  $('#comparison-title').textContent = alternative ? 'Сравнение фасовок' : 'Расчёт стоимости';
  const cards = [packCard(recommendation, categories, choice === recommendation ? 'Выбрано' : 'Дешевле')];
  if (alternative) cards.push(packCard(alternative, categories, choice === alternative ? 'Выбрано' : 'Меньше излишка'));
  $('#comparison').replaceChildren(packGroup(cards, choice.name));
  $('#trade-off').hidden = !alternative;
  if (alternative) {
    $('#trade-off').textContent = 'Излишек меньше на ' + quantity(alternative.surplus_reduction, result.unit)
      + (alternative.extra_rub ? ' за доплату ' + rubles(alternative.extra_rub) : ' без доплаты') + '.';
  }
  $('#explanation').textContent = choice === recommendation ? result.explanation
    : 'Выбрано предложение с меньшим излишком. ' + $('#trade-off').textContent;
}

function renderCart(result, categories) {
  $('#receipt-product').textContent = 'Корзина с доставкой';
  invoice([
    ['Поставщики', result.suppliers.map(s => s.supplier_id).join(', ')],
    ['Товары', rubles(result.goods_rub)],
    ['Доставка', rubles(result.delivery_rub)]
  ]);
  $('#comparison-title').textContent = 'Позиции корзины';
  $('#comparison').replaceChildren(...result.items.map(item => {
    const card = packCard(item, categories, item.status === 'analog' ? 'Замена' : '');
    return packGroup([card], item.text);
  }));
  $('#trade-off').hidden = true;
  $('#cart-total').replaceChildren(...result.suppliers.map(supplier => priceRow(
    supplier.supplier_id, 'Товары ' + rubles(supplier.goods_rub) + ' · доставка ' + rubles(supplier.delivery_rub),
    supplier.total_rub, 'comparison-row'
  )));
  $('#why-not').hidden = !result.why_not;
  $('#why-not p').textContent = result.why_not?.explanation || '';
}

function renderReceipt(route, text, result, categories) {
  order = { route, text, result, categories, choice: result.recommendation };
  const basket = route === 'cart';
  $('#offer-switch').hidden = basket || !result.alternative;
  if (basket) $('#total').textContent = rubles(result.total_rub);
  $('#shipping').hidden = !basket;
  $('#shipping').open = basket;
  $('#reason').hidden = basket;
  $('#reason').open = false;
  if (basket) renderCart(result, categories);
  else renderSingle(order);
  receipt.dispatchEvent(new CustomEvent('calculated', { detail: order }));
  reveal(receipt, receipt);
}

$('#offer-switch').onclick = event => {
  const choice = order?.result[event.target.dataset.choice];
  if (!choice || choice === order.choice) return;
  activeRequest.abort();
  activeRequest = new AbortController();
  order = { ...order, choice };
  renderSingle(order);
  $('#export-order').disabled = false;
  $('#export-note').textContent = '';
  receipt.dispatchEvent(new CustomEvent('selectionchanged', { detail: order }));
};

function detectMode(text) {
  if (/\sи\s|[;\n]|\s\+\s/iu.test(text)) return 'cart';
  // Не принимаем запятую в жирности или перед «можно ...» за новую строку.
  const parts = text.split(/(?<!\d),|,(?!\d)/);
  const amounts = parts.filter(part => /\d\s*(?:кг|кило|г|мл|миллилитр|л|шт|яиц|яйц|курин|перепелин)/iu.test(part));
  return amounts.length > 1 ? 'cart' : 'compare';
}

async function single(text, signal) {
  // /compare не создаёт сессию. Открываем её при первом уточнении.
  let id = conversation?.id;
  if (conversation && !id) {
    const initial = await calculate('chat', conversation.text, signal);
    if (!initial.session_id) return initial;
    id = initial.session_id;
  }
  const followUp = id || /^(?:а\s+)?(?:давай|пересчитай|теперь|измени|поменяй)/iu.test(text);
  const result = await calculate(followUp ? 'chat' : 'compare', text, signal, id);
  if (signal.aborted) return;
  if (result.status === 'clarification') {
    if (conversation) conversation.id = id;
    return result;
  }
  if (result.required?.товар) {
    conversation = { id: result.session_id, text: result.request_text || text };
    $('#new-dialog').hidden = false;
    $('#request-hint').textContent = 'Для пересчёта напишите новое количество с единицей. Текущая заявка — ' + conversation.text;
  }
  return result;
}

requestField.addEventListener('input', clearResult);
mode.addEventListener('change', resetConversation);
$('#new-dialog').onclick = () => startDraft('');
$('#restore').onclick = () => startDraft(requestFor(750));
// A local response can arrive between the two clicks of a double-click.
for (const type of ['mousedown', 'click']) {
  submit.addEventListener(type, event => {
    if (event.detail > 1) event.preventDefault();
  });
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (form.getAttribute('aria-busy') === 'true') return;
  const text = requestField.value.trim();
  clearResult();
  if (!text) return showMessage('Введите товар, количество и единицу измерения.');
  if (text.length > 2000) return showMessage('Сократите заявку до 2000 символов.');
  const basket = (mode.value === 'auto' ? detectMode(text) : mode.value) === 'cart';
  if (basket) {
    resetConversation();
    $('#new-dialog').hidden = false;
  }
  activeRequest = new AbortController();
  const { signal } = activeRequest;
  busy(true);
  // Load illustration metadata in parallel with the calculation.
  const categories = loadCatalog()
    .then(offers => new Map(offers.map(offer => [offer.offer_id, offer.category])))
    .catch(() => new Map());
  try {
    const result = basket ? await calculate('cart', text, signal) : await single(text, signal);
    if (signal.aborted) return;
    if (result.status === 'clarification' || result.status === 'no_match') {
      const needsProduct = result.status === 'no_match' && !basket && !result.required?.товар;
      showMessage(result.explanation + (needsProduct ? ' Укажите товар, количество и единицу измерения.' : ''));
      return;
    }
    renderReceipt(basket ? 'cart' : 'compare', result.request_text || text, result, categories);
  } catch (error) {
    if (!signal.aborted) showMessage(error.message);
  } finally {
    if (!signal.aborted) busy(false);
  }
});

$('#print').onclick = () => window.print();
$('#export-order').onclick = async () => {
  if (!order) return;
  const { signal } = activeRequest;
  const button = $('#export-order');
  button.disabled = true;
  $('#export-note').textContent = 'Готовим CSV…';
  try {
    await downloadCsv(order.route, order.text, signal, order.choice?.offer_id);
    if (!signal.aborted) $('#export-note').textContent = 'Файл готов.';
  } catch (error) {
    if (!signal.aborted) $('#export-note').textContent = error.message;
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
};
