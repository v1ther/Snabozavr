"""Выгрузка рассчитанных предложений для русской локали Excel."""

import csv
from decimal import Decimal
from io import StringIO

from .cart import CartTotals
from .matching import Quote

COLUMNS = [
    "Поставщик",
    "Товар",
    "offer_id",
    "Фасовка",
    "Упаковок",
    "Фактическое количество",
    "Единица",
    "Стоимость товаров, ₽",
]


def number(value: Decimal) -> str:
    return format(value, "f").replace(".", ",")


def order_csv(quotes: tuple[Quote, ...], totals: CartTotals | None = None) -> bytes:
    output = StringIO(newline="")
    columns = (
        COLUMNS
        if totals is None
        else ["Тип строки", *COLUMNS, "Доставка, ₽", "Итого, ₽"]
    )
    writer = csv.DictWriter(output, fieldnames=columns, delimiter=";")
    writer.writeheader()
    for quote in quotes:
        offer = quote.offer
        row = {
            "Поставщик": offer.supplier_id,
            "Товар": offer.name,
            "offer_id": offer.offer_id,
            "Фасовка": number(offer.pack_quantity),
            "Упаковок": quote.packs,
            "Фактическое количество": number(quote.quantity),
            "Единица": offer.base_unit,
            "Стоимость товаров, ₽": number(quote.total_rub),
        }
        if totals is not None:
            row["Тип строки"] = "Товар"
        writer.writerow(row)
    if totals is not None:
        for supplier, fee in sorted(totals.delivery.items()):
            writer.writerow(
                {"Тип строки": "Доставка", "Поставщик": supplier, "Доставка, ₽": fee}
            )
        writer.writerow({"Тип строки": "Итого", "Итого, ₽": number(totals.total_rub)})
    return output.getvalue().encode("utf-8-sig")
