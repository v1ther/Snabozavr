import { calculate, downloadCsv } from './api.js';
import { loadCatalog, packs, quantity, requestFor, rubles } from './catalog.js';

const $ = selector => document.querySelector(selector);
const form = $('#order-form');
const requestField = $('#request');
const receipt = $('#receipt');
const feedback = $('#feedback');
const hint = $('#request-hint').textContent;
const submit = form.querySelector('[type=submit]');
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

// Native dialogs handle focus containment, Escape, and focus restoration.
for (const trigger of document.querySelectorAll('[data-open]')) {
  trigger.addEventListener('click', () => document.getElementById(trigger.dataset.open).showModal());
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  dialog.querySelector('.dialog-purchase')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

$('#catalog').addEventListener('toggle', async () => {
  if (!$('#catalog').open) return;
  const list = $('#catalog-items');
  list.textContent = 'Загружаем каталог…';
  try {
    const offers = await loadCatalog();
    list.replaceChildren(...offers.map(offer => priceRow(
      offer.name, offer.supplier_id + ' · ' + offer.offer_id + ' · в наличии ' + offer.stock_packs + ' уп.',
      offer.pack_price_rub, 'catalog-row'
    )));
  } catch {
    list.textContent = 'Каталог недоступен. Закройте окно и попробуйте ещё раз.';
  }
});

function busy(loading) {
  form.setAttribute('aria-busy', String(loading));
  submit.disabled = loading;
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

function showMessage(message) {
  $('#error-message').textContent = message;
  feedback.hidden = false;
  requestField.setAttribute('aria-invalid', 'true');
  requestField.setAttribute('aria-describedby', 'error-message demo-hint');
  requestField.focus();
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

function itemDetails(item) {
  return selection(item) + ' · ' + packs(item) + ' · факт ' + quantity(item.quantity, item.unit)
    + ' · сверх заявки ' + quantity(item.surplus, item.unit);
}

function renderSingle(result) {
  const { recommendation: choice, alternative } = result;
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
  $('#comparison').replaceChildren(...[choice, alternative].filter(Boolean).map(item => {
    const selected = item === choice;
    const title = (selected ? 'Выбрано' : 'Меньше излишек') + ' · ' + selection(item);
    const detail = packs(item) + ' по ' + rubles(item.pack_price_rub) + ' · сверх заявки ' + quantity(item.surplus, item.unit);
    return priceRow(title, detail, item.total_rub, selected ? 'comparison-row chosen' : 'comparison-row');
  }));
  $('#trade-off').hidden = !alternative;
  if (alternative) {
    $('#trade-off').textContent = 'Излишек меньше на ' + quantity(alternative.surplus_reduction, result.unit)
      + (alternative.extra_rub ? ' за доплату ' + rubles(alternative.extra_rub) : ' без доплаты') + '.';
  }
  $('#explanation').textContent = result.explanation;
}

function renderCart(result) {
  $('#receipt-product').textContent = 'Корзина с доставкой';
  invoice([
    ['Поставщики', result.suppliers.map(s => s.supplier_id).join(', ')],
    ['Товары', rubles(result.goods_rub)],
    ['Доставка', rubles(result.delivery_rub)]
  ]);
  $('#comparison-title').textContent = 'Позиции корзины';
  $('#comparison').replaceChildren(...result.items.map(item => priceRow(
    item.name, (item.status === 'analog' ? 'Замена · ' : '') + itemDetails(item),
    item.total_rub, 'comparison-row'
  )));
  $('#trade-off').hidden = true;
  $('#cart-total').replaceChildren(...result.suppliers.map(supplier => priceRow(
    supplier.supplier_id, 'Товары ' + rubles(supplier.goods_rub) + ' · доставка ' + rubles(supplier.delivery_rub),
    supplier.total_rub, 'comparison-row'
  )));
  $('#why-not').hidden = !result.why_not;
  $('#why-not p').textContent = result.why_not?.explanation || '';
}

function renderReceipt(route, text, result) {
  order = { route, text, result };
  const basket = route === 'cart';
  $('#total').textContent = rubles(result.total_rub ?? result.recommendation.total_rub);
  $('#shipping').hidden = !basket;
  $('#shipping').open = basket;
  $('#xray').hidden = basket;
  if (basket) renderCart(result);
  else renderSingle(result);
  receipt.dispatchEvent(new CustomEvent('calculated', { detail: order }));
  receipt.hidden = false;
  if (!$('#purchase').hidden) {
    receipt.focus({ preventScroll: true });
    receipt.scrollIntoView({ block: 'start' });
  }
}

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

requestField.value = requestFor(750);
requestField.addEventListener('input', clearResult);
mode.addEventListener('change', resetConversation);
$('#new-dialog').onclick = () => startDraft('');
$('#restore').onclick = () => startDraft(requestFor(750));
form.addEventListener('submit', async event => {
  event.preventDefault();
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
  try {
    const result = basket ? await calculate('cart', text, signal) : await single(text, signal);
    if (signal.aborted) return;
    if (result.status === 'clarification' || result.status === 'no_match') {
      const needsProduct = result.status === 'no_match' && !basket && !result.required?.товар;
      showMessage(result.explanation + (needsProduct ? ' Укажите товар, количество и единицу измерения.' : ''));
      return;
    }
    renderReceipt(basket ? 'cart' : 'compare', result.request_text || text, result);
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
    await downloadCsv(order.route, order.text, signal);
    if (!signal.aborted) $('#export-note').textContent = 'Файл готов.';
  } catch (error) {
    if (!signal.aborted) $('#export-note').textContent = error.message;
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
};
