export const demoRequest = 'Нужно 750 г сливочного масла 82,5%';
export const product = 'Сливочное масло 82,5%';
export const requestedGrams = 750;

export const offers = [
  { supplier: 'Молочный двор', grams: 180, price: 189 },
  { supplier: 'Фермерская артель', grams: 1000, price: 920 }
];

export function gramsFromRequest(text) {
  const match = /^нужно\s+(\d{1,6})\s*г\s+сливочного\s+масла\s+82[,.]5\s*%[.!?]?$/iu.exec(text.trim());
  const grams = match ? Number(match[1]) : 0;
  return grams > 0 && grams <= 100000 ? grams : 0;
}

export function requestFor(grams) {
  return 'Нужно ' + grams + ' г сливочного масла 82,5%';
}
export function compareOffers(grams = requestedGrams) {
  return offers.map(offer => {
    const count = Math.ceil(grams / offer.grams);
    return {
      ...offer, count,
      total: count * offer.price,
      surplus: count * offer.grams - grams
    };
  }).sort((a, b) => a.total - b.total || a.surplus - b.surplus);
}
