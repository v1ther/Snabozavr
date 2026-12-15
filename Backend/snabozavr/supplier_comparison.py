"""Проверка одной замены в уже выбранной корзине без повторной оптимизации."""

from dataclasses import dataclass
from typing import Literal

from .cart import CartTotals, Line
from .matching import Quote
from .tariffs import TARIFFS


@dataclass(frozen=True)
class SupplierCheck:
    supplier_id: str
    goods_rub: float
    minimum_rub: int
    shortfall_rub: float
    delivery_rub: int


@dataclass(frozen=True)
class SupplierComparison:
    line_number: int
    selected_offer_id: str
    alternative_offer_id: str
    alternative_supplier_id: str
    selected_goods_rub: float
    alternative_goods_rub: float
    affected_suppliers: list[SupplierCheck]
    reason: Literal[
        "minimum_not_met", "higher_total", "insufficient_stock", "equal_total"
    ]
    explanation: str
    total_rub: float | None
    difference_rub: float | None


def explain_swap(
    lines: list[Line], selected: tuple[Quote, ...], totals: CartTotals
) -> SupplierComparison | None:
    # Показываем наибольшую экономию на одной строке до учёта доставки.
    cheaper = (
        (index, option)
        for index, line in enumerate(lines)
        for option in line.options.quotes
        if option.offer.supplier_id != selected[index].offer.supplier_id
        and option.total_rub < selected[index].total_rub
    )
    choice = min(
        cheaper,
        key=lambda pair: (
            pair[1].total_rub - selected[pair[0]].total_rub,
            pair[0],
            pair[1].offer.offer_id,
        ),
        default=None,
    )
    if choice is None:
        return None

    index, alternative = choice
    current = selected[index]
    offer = alternative.offer
    changed = selected[:index] + (alternative,) + selected[index + 1 :]
    revised = CartTotals.from_quotes(changed)
    checks = []
    failures = []
    for supplier in sorted({current.offer.supplier_id, offer.supplier_id}):
        if supplier not in revised.goods:
            continue  # Поставщик выбыл, его минимум и доставка больше не действуют.
        amount = revised.goods[supplier]
        minimum = TARIFFS[supplier].minimum
        missing = max(0, minimum - amount)
        checks.append(
            SupplierCheck(
                supplier,
                float(amount),
                minimum,
                float(missing),
                revised.delivery[supplier],
            )
        )
        if missing:
            failures.append(
                f"У {supplier} товаров на {amount} ₽, минимум {minimum} ₽, не хватает {missing} ₽."
            )

    # Только у добавленного предложения может возникнуть нехватка остатка.
    packs = sum(q.packs for q in changed if q.offer.offer_id == offer.offer_id)
    total = difference = None
    if packs > offer.stock_packs:
        reason = "insufficient_stock"
        detail = f"Для всех строк нужно {packs} уп. {offer.offer_id}, доступно {offer.stock_packs}."
    elif failures:
        reason = "minimum_not_met"
        detail = " ".join(failures)
    else:
        delta = revised.total_rub - totals.total_rub
        if delta < 0:
            # Такой результат противоречит оптимуму. Не приписываем ему причину.
            return None
        total, difference = float(revised.total_rub), float(delta)
        if delta > 0:
            reason = "higher_total"
            detail = (
                f"С доставкой получилось бы {revised.total_rub} ₽, на {delta} ₽ дороже."
            )
        else:
            reason = "equal_total"
            detail = "Итог с доставкой одинаковый. Выбран меньший offer_id."

    return SupplierComparison(
        line_number=index + 1,
        selected_offer_id=current.offer.offer_id,
        alternative_offer_id=offer.offer_id,
        alternative_supplier_id=offer.supplier_id,
        selected_goods_rub=float(current.total_rub),
        alternative_goods_rub=float(alternative.total_rub),
        affected_suppliers=checks,
        reason=reason,
        explanation=(
            f"Проверили замену {current.offer.offer_id} у {current.offer.supplier_id} "
            f"на {offer.offer_id} у {offer.supplier_id}. Остальные позиции не менялись. {detail}"
        ),
        total_rub=total,
        difference_rub=difference,
    )
