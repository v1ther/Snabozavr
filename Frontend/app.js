import { compareOffers, demoRequest, gramsFromRequest, offers, product } from './catalog.js';

const requestField = document.querySelector('#request');
const receipt = document.querySelector('#receipt');
const feedback = document.querySelector('#feedback');
const formatRubles = amount => new Intl.NumberFormat('ru-RU').format(amount) + ' ₽';
const formatPack = grams => grams === 1000 ? '1 кг' : grams + ' г';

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
  row.append(label, textElement('span', formatRubles(price), 'row-price'));
  return row;
}

document.querySelector('#catalog-items').replaceChildren(...offers.map(offer =>
  priceRow(offer.supplier, 'Фасовка ' + formatPack(offer.grams) + ' · цена за пачку', offer.price, 'catalog-row')
));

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

function clearResult() {
  receipt.hidden = true;
  feedback.hidden = true;
  requestField.removeAttribute('aria-invalid');
  requestField.setAttribute('aria-describedby', 'demo-hint');
}

function renderReceipt(grams) {
  const prices = compareOffers(grams);
  const choice = prices[0];
  const details = [
    ['Поставщик', choice.supplier],
    ['По заявке', grams + ' г'],
    ['Фасовка', formatPack(choice.grams)],
    ['Число упаковок', choice.count + ' шт.'],
    ['Сверх заявки', choice.surplus + ' г']
  ];
  document.querySelector('#receipt-product').textContent = product;
  document.querySelector('#total').textContent = formatRubles(choice.total);
  document.querySelector('#invoice-lines').replaceChildren(...details.map(([label, value]) => {
    const line = document.createElement('div');
    line.append(textElement('dt', label), textElement('dd', value));
    return line;
  }));
  document.querySelector('#comparison').replaceChildren(...prices.map(offer => {
    const selected = offer === choice;
    const detail = (selected ? 'Выбрано · ' : '') + formatRubles(offer.price) + ' за пачку · сверх заявки ' + offer.surplus + ' г';
    return priceRow(offer.count + ' × ' + formatPack(offer.grams), detail, offer.total,
      selected ? 'comparison-row chosen' : 'comparison-row');
  }));
  receipt.dispatchEvent(new CustomEvent('calculated', { detail: { grams, choice } }));
  receipt.hidden = false;
  receipt.focus({ preventScroll: true });
  receipt.scrollIntoView({ block: 'start' });
}

requestField.value = demoRequest;
requestField.addEventListener('input', clearResult);
document.querySelector('#restore').addEventListener('click', () => {
  clearResult();
  requestField.value = demoRequest;
  requestField.focus();
});
document.querySelector('#order-form').addEventListener('submit', event => {
  event.preventDefault();
  clearResult();
  const grams = gramsFromRequest(requestField.value);
  if (!grams) {
    document.querySelector('#error-message').textContent = 'Демокаталог поддерживает сливочное масло 82,5%. Пример заявки — «' + demoRequest + '».';
    feedback.hidden = false;
    requestField.setAttribute('aria-invalid', 'true');
    requestField.setAttribute('aria-describedby', 'error-message demo-hint');
    requestField.focus();
    return;
  }
  renderReceipt(grams);
});
document.querySelector('#print').addEventListener('click', () => window.print());
