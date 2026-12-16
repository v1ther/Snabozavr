"""Совместный подбор предложений с учётом остатков и тарифов."""

import re
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal

from .matching import Candidates, Offer, Quote, candidates
from .parser import UnclearNegation, BAN, MEASURE, PERMISSION, normalize, parse, product, properties
from .tariffs import TARIFFS


class ClarificationNeeded(ValueError):
    pass


class NoCart(ValueError):
    pass


@dataclass(frozen=True)
class Line:
    text: str
    options: Candidates


def split_lines(text: str) -> list[str]:
    lines = []
    for part in re.split(r"\bи\b|[;\n+]", text, flags=re.IGNORECASE):
        # Запятая может отделять количество, жирность или разрешённую замену.
        current = ""
        for fragment in re.split(r"(?<!\d),|,(?!\d)", part):
            fragment = fragment.strip()
            if not fragment:
                continue
            left, right = normalize(current), normalize(fragment)
            kind = product(left)
            has_amount = MEASURE.search(left)
            if (
                current
                and not (PERMISSION.match(right) or BAN.match(right))
                and (
                    (kind and product(right))
                    or (has_amount and MEASURE.search(right))
                    or (
                        kind
                        and has_amount
                        and not properties(right, kind)
                        and not re.fullmatch(r"\d+(?:\.\d+)?\s*%?", right)
                    )
                )
            ):
                lines.append(current)
                current = ""
            current = f"{current}, {fragment}" if current else fragment
        if current:
            lines.append(current)
    return lines


def prepare(text: str, catalog: list[Offer]) -> list[Line]:
    lines = []
    unclear = []
    missing = []
    for part in split_lines(text):
        try:
            request = parse(part)
        except UnclearNegation as exc:
            raise ClarificationNeeded(f"«{part}». {exc}") from exc
        except ValueError:
            unclear.append(f"«{part}»")
            continue
        options = candidates(request, catalog)
        if not options.quotes:
            missing.append(f"«{part}» — {options.explanation}")
        lines.append(Line(part, options))
    if unclear or not lines:
        raise ClarificationNeeded(
            "Уточните количество и единицу для каждой позиции"
            + (" — " + ", ".join(unclear) if unclear else "")
            + "."
        )
    if missing:
        raise NoCart(" ".join(missing))
    return lines


def optimize(lines: list[Line]) -> tuple[Quote, ...]:
    """Сравниваем полные суммы. Для равных итогов используем ID в порядке строк."""
    # Нижняя граница для оставшихся строк не включает доставку.
    lower = [Decimal(0)] * (len(lines) + 1)
    last_use = {}
    for i in reversed(range(len(lines))):
        quotes = lines[i].options.quotes
        lower[i] = lower[i + 1] + min(q.total_rub for q in quotes)
        for quote in quotes:
            last_use.setdefault(quote.offer.offer_id, i)

    used = Counter()
    goods = {}
    chosen = []
    best = None
    best_total = None
    shortages = set()
    minimum_error = None
    seen = {}

    def search(i: int, total: Decimal):
        nonlocal best, best_total, minimum_error
        # Обход по ID гарантирует, что при равной цене первый вариант выигрывает.
        if best_total is not None and total + lower[i] >= best_total:
            return
        if i == len(lines):
            failures = [
                f"{supplier} — товары на {amount} ₽ при минимуме {TARIFFS[supplier].minimum} ₽"
                for supplier, amount in goods.items()
                if amount < TARIFFS[supplier].minimum
            ]
            if failures:
                minimum_error = minimum_error or ", ".join(failures)
                return
            best, best_total = tuple(chosen), total
            return

        # Будущие строки зависят только от ещё нужных остатков и достижения
        # минимумов. Из эквивалентных состояний достаточно самого дешёвого.
        state = (
            i,
            frozenset((key, n) for key, n in used.items() if n and last_use[key] >= i),
            frozenset(
                (s, min(value, TARIFFS[s].minimum)) for s, value in goods.items()
            ),
        )
        if state in seen and seen[state] <= total:
            return
        seen[state] = total

        for quote in sorted(lines[i].options.quotes, key=lambda q: q.offer.offer_id):
            offer = quote.offer
            key, supplier = offer.offer_id, offer.supplier_id
            if used[key] + quote.packs > offer.stock_packs:
                shortages.add(f"{key} (доступно {offer.stock_packs} уп.)")
                continue
            previous = goods.get(supplier)
            delivery = TARIFFS[supplier].delivery if previous is None else 0
            goods[supplier] = (previous or 0) + quote.total_rub
            used[key] += quote.packs
            chosen.append(quote)
            search(i + 1, total + quote.total_rub + delivery)
            chosen.pop()
            used[key] -= quote.packs
            if previous is None:
                del goods[supplier]
            else:
                goods[supplier] = previous

    search(0, Decimal(0))
    if best is not None:
        return best
    if minimum_error:
        raise NoCart(
            "Ни одна комбинация не проходит минимумы. Например, " + minimum_error + "."
        )
    raise NoCart(
        "Недостаточный общий остаток по предложениям "
        + ", ".join(sorted(shortages))
        + "."
    )


@dataclass(frozen=True)
class CartTotals:
    """Суммы по поставщикам для фиксированного набора предложений."""

    goods: dict[str, Decimal]
    delivery: dict[str, int]

    @classmethod
    def from_quotes(cls, quotes: tuple[Quote, ...]) -> "CartTotals":
        goods = {}
        for quote in quotes:
            supplier = quote.offer.supplier_id
            goods[supplier] = goods.get(supplier, 0) + quote.total_rub
        return cls(goods, {s: TARIFFS[s].delivery for s in goods})

    @property
    def goods_rub(self) -> Decimal:
        return sum(self.goods.values(), Decimal(0))

    @property
    def delivery_rub(self) -> int:
        return sum(self.delivery.values())

    @property
    def total_rub(self) -> Decimal:
        return self.goods_rub + self.delivery_rub
