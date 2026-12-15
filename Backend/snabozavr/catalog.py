import json
from decimal import Decimal
from pathlib import Path

from .matching import Offer
from .parser import normalize, properties

CATALOG = (
    Path(__file__).resolve().parents[2] / "autosnab_hackathon_participants/catalog.json"
)


def load_catalog() -> list[Offer]:
    offers = []
    for row in json.loads(CATALOG.read_text(encoding="utf-8"), parse_float=Decimal):
        attrs = properties(normalize(row["name"]))
        offers.append(
            Offer(
                row["offer_id"],
                row["supplier_id"],
                row["name"],
                row["base_unit"],
                Decimal(row["pack_quantity"]),
                Decimal(row["pack_price_rub"]),
                row["stock_packs"],
                attrs,
            )
        )
    return offers
