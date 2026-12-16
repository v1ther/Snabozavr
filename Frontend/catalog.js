export function requestFor(grams) {
  return 'Нужно ' + grams + ' г сливочного масла 82,5%';
}

const numbers = new Intl.NumberFormat('ru-RU', { useGrouping: 'always', maximumFractionDigits: 6 });
export const rubles = amount => numbers.format(amount) + ' ₽';

export function quantity(value, unit) {
  if (unit === 'pcs') return numbers.format(value) + ' шт.';
  if (value < 1) return numbers.format(value * 1000) + (unit === 'kg' ? ' г' : ' мл');
  return numbers.format(value) + (unit === 'kg' ? ' кг' : ' л');
}

export const packs = item => item.packs + ' × ' + quantity(item.pack_quantity, item.unit);

let catalog;
export async function loadCatalog() {
  if (!catalog) {
    const response = await fetch('/catalog.json');
    if (!response.ok) throw new Error('Каталог недоступен.');
    catalog = await response.json();
  }
  return catalog;
}
