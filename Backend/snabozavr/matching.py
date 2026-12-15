"""Подбор без доступа к тексту заявки и без изменения остатков."""

from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from .parser import Request


@dataclass(frozen=True)
class Offer:
    offer_id: str
    supplier_id: str
    name: str
    base_unit: str
    pack_quantity: Decimal
    pack_price_rub: Decimal
    stock_packs: int
    attributes: dict[str, str]


@dataclass(frozen=True)
class Quote:
    offer: Offer
    packs: int
    quantity: Decimal
    surplus: Decimal
    total_rub: Decimal


@dataclass(frozen=True)
class Result:
    status: Literal["exact", "analog", "no_match"]
    explanation: str
    best: Quote | None = None
    alternative: Quote | None = None


def calculate(offer: Offer, quantity: Decimal) -> Quote | None:
    whole, remainder = divmod(quantity, offer.pack_quantity)
    packs = int(whole) + bool(remainder)
    if packs > offer.stock_packs:
        return None
    actual = offer.pack_quantity * packs
    return Quote(offer, packs, actual, actual - quantity, offer.pack_price_rub * packs)


def select(request: Request, catalog: list[Offer]) -> Result:
    required = request.required
    if "товар" not in required:
        return Result("no_match", "Не удалось определить товар по заявке.")
    levels = [required]
    if request.replacement:
        levels.append(required | request.replacement)

    insufficient = False
    wrong_unit = False
    for level, criteria in enumerate(levels):
        quotes = []
        for offer in catalog:
            if not criteria.items() <= offer.attributes.items():
                continue
            if offer.base_unit != request.unit:
                wrong_unit = True
                continue
            quote = calculate(offer, request.quantity)
            if quote is None:
                insufficient = True
            else:
                quotes.append(quote)
        if not quotes:
            continue

        best = min(quotes, key=lambda q: (q.total_rub, q.offer.offer_id))
        alternative = min(
            (q for q in quotes if q.surplus < best.surplus),
            key=lambda q: (q.surplus, q.total_rub, q.offer.offer_id),
            default=None,
        )
        reason = "Точное совпадение."
        if level:
            changes = ", ".join(
                f"{k} — {v}" for k, v in criteria.items() if required.get(k) != v
            )
            reason = f"Точного варианта с достаточным остатком нет. Разрешённая замена ({changes})."
        return Result(
            "analog" if level else "exact",
            f"{reason} Минимальная сумма за целые упаковки — "
            f"{best.packs} × {best.offer.pack_price_rub} ₽ = {best.total_rub} ₽.",
            best,
            alternative,
        )

    if insufficient:
        return Result(
            "no_match", "Недостаточный остаток у каждого подходящего предложения."
        )
    if wrong_unit:
        return Result("no_match", "Единица заявки несовместима с фасовкой товара.")
    return Result(
        "no_match", "В каталоге нет товара со всеми требуемыми характеристиками."
    )
