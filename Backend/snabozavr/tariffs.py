"""Минимальная сумма товаров и стоимость одной доставки в рублях из ТЗ."""

from typing import NamedTuple


class Tariff(NamedTuple):
    minimum: int
    delivery: int


TARIFFS = {
    "S1": Tariff(600, 200),
    "S2": Tariff(600, 350),
    "S3": Tariff(1000, 0),
    "S4": Tariff(1000, 300),
    "S5": Tariff(0, 0),
}
