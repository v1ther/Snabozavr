import json
import subprocess
import sys
import unittest
from dataclasses import replace
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

from httpx import ASGITransport, AsyncClient

from snabozavr.api import app
from snabozavr.catalog import CATALOG, load_catalog
from snabozavr.cli import batch
from snabozavr.matching import calculate, select
from snabozavr.parser import parse

CAT = load_catalog()
CHICKEN = "Филе куриной грудки охлаждённое"


def match(text):
    return select(parse(text), CAT)


class CompareAPI(unittest.IsolatedAsyncioTestCase):
    async def post(self, text):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            return await client.post("/api/v1/compare", json={"text": text})

    async def test_butter(self):
        text = "750 г сливочного масла 82,5%"
        response = await self.post(text)
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual((result["text"], result["status"]), (text, "exact"))
        best, other = result["recommendation"], result["alternative"]
        self.assertEqual(
            (best["offer_id"], best["supplier_id"], best["unit"]), ("P022", "S5", "kg")
        )
        self.assertEqual(
            (best["packs"], best["pack_quantity"], best["quantity"]), (1, 1, 1)
        )
        self.assertEqual((best["total_rub"], best["surplus"]), (920, 0.25))
        self.assertEqual(
            (other["offer_id"], other["packs"], other["pack_quantity"]),
            ("P021", 5, 0.18),
        )
        self.assertEqual((other["total_rub"], other["surplus"]), (945, 0.15))
        self.assertEqual((other["extra_rub"], other["surplus_reduction"]), (25, 0.1))

    async def test_milk_processing(self):
        for text, status, offer, price in [
            ("12 л молока 3,2%, пастеризованного, не ультрапастеризованного", "exact", "P012", 1056),
            ("12 л ультрапастеризованного молока 3,2%", "exact", "P013", 1092),
            ("31 л пастеризованного молока 3,2%, можно ультрапастеризованное", "analog", "P013", 2821),
        ]:
            with self.subTest(text=text):
                result = (await self.post(text)).json()
                best = result["recommendation"]
                self.assertEqual((result["status"], best["offer_id"], best["total_rub"]), (status, offer, price))

    async def test_unclear_negation(self):
        response = await self.post("12 л молока 3,2%, не ультрапастеризованного")
        self.assertEqual(response.status_code, 422)
        self.assertIn("Уточните", response.json()["detail"])

    async def test_no_match_reason(self):
        for text, reason in [
            (CHICKEN + " 50 кг", "остаток"),
            ("молоко без лактозы 2 л", "характеристик"),
        ]:
            result = (await self.post(text)).json()
            self.assertEqual(result["status"], "no_match")
            self.assertIn(reason, result["explanation"])
            self.assertIsNone(result["recommendation"])
            self.assertIsNone(result["alternative"])

    async def test_invalid_amount(self):
        for text in ("рис", "рис -1 кг", "рис 0 кг", "1 кг риса и 2 л молока"):
            self.assertEqual((await self.post(text)).status_code, 422)


class Matching(unittest.TestCase):
    def test_rounding_and_stock_boundary(self):
        offer = next(o for o in CAT if o.offer_id == "P021")
        self.assertEqual(calculate(offer, Decimal("0.54")).packs, 3)
        self.assertEqual(calculate(offer, Decimal("0.541")).packs, 4)
        self.assertEqual(calculate(offer, Decimal("7.2")).packs, 40)
        self.assertIsNone(calculate(offer, Decimal("7.201")))

    def test_no_pooling_or_implicit_substitution(self):
        # Охлаждённой грудки суммарно 36 кг, но по отдельности лишь 16 и 20.
        for suffix in ("", ", без замены", ", нельзя замороженное", ", можно аналог"):
            self.assertEqual(match(CHICKEN + " 25 кг" + suffix).status, "no_match")

    def test_explicit_substitution(self):
        result = match(CHICKEN + " 25 кг, можно замороженное")
        self.assertEqual(
            (result.status, result.best.offer.offer_id), ("analog", "P063")
        )
        self.assertEqual(
            match("25 кг филе бедра курицы охл., можно замороженное").status, "no_match"
        )
        self.assertEqual(
            match("филе грудки индейки охл. 2 кг, можно замороженное").status,
            "no_match",
        )
        self.assertEqual(match("молоко паст. 10% 3 л, допустимо 2,5%").status, "analog")

    def test_exact_before_cheaper_analog(self):
        result = match(CHICKEN + " 5 кг, можно замороженное")
        self.assertEqual((result.status, result.best.offer.offer_id), ("exact", "P062"))
        self.assertIsNone(result.alternative)

    def test_alternative_cannot_use_different_level(self):
        # Замороженная грудка даёт ровно 15 кг, охлаждённой в этом тесте есть только 16 кг.
        offers = [o for o in CAT if o.offer_id in {"P061", "P063"}]
        result = select(parse(CHICKEN + " 15 кг, можно замороженное"), offers)
        self.assertEqual(result.best.surplus, 1)
        self.assertIsNone(result.alternative)

    def test_ties_and_minimal_surplus(self):
        base = next(o for o in CAT if o.offer_id == "P022")

        def variant(key, size, price):
            return replace(
                base,
                offer_id=key,
                pack_quantity=Decimal(size),
                pack_price_rub=Decimal(price),
            )

        offers = [
            variant("B", "0.9", 500),
            variant("A", "1", 500),
            variant("F", "0.75", 700),
            variant("E", "0.75", 600),
            variant("D", "0.75", 600),
        ]
        result = select(parse("750 г масла сливочного 82.5%"), offers)
        self.assertEqual(result.best.offer.offer_id, "A")
        self.assertEqual(result.alternative.offer.offer_id, "D")

    def test_synonyms_and_conversions(self):
        for first, second in [
            ("молоко паст. 3,2% 1500 мл", "1.5 л пастеризованного молока 3.2"),
            ("яйцо кур. C1 45шт", "45 куриных яиц С1"),
            ("помидоры сливка 1250 г", "1,25 кг томатов сливовидных"),
            ("мука пшен. в/с 9 кг", "9кг пшеничной муки высшего сорта"),
        ]:
            self.assertEqual(parse(first), parse(second))
            self.assertEqual(match(first).status, "exact")

    def test_incompatible_units_and_types(self):
        for text in (
            "молоко 1 кг",
            "рис 1 л",
            "яйца 1 кг",
            "масло сливочное 1 л",
            "мука гречневая 1 кг",
            "филе рыбы 2 кг",
            "молоко сгущённое 3 л",
            "сливки 10% 2 л",
            "молоко козье 2 л",
        ):
            with self.subTest(text=text):
                self.assertEqual(match(text).status, "no_match")


class BatchCLI(unittest.TestCase):
    def test_cli_contract_and_independence(self):
        rows = [
            {"request_id": "x", "text": "50 кг филе куриной грудки замороженного"},
            {"request_id": "y", "text": "50 кг филе куриной грудки замороженного"},
            {"request_id": "z", "text": "500 мл сливок 10%"},
        ]
        with TemporaryDirectory() as directory:
            source = Path(directory) / "input.json"
            target = Path(directory) / "output.json"
            source.write_text(json.dumps(rows), encoding="utf-8")
            subprocess.run(
                [sys.executable, "-m", "snabozavr.cli", source, target], check=True
            )
            data = json.loads(target.read_text(encoding="utf-8"))
        self.assertEqual([row["request_id"] for row in data], ["x", "y", "z"])
        for row in data[:2]:
            self.assertEqual(
                set(row),
                {
                    "request_id",
                    "status",
                    "offer_id",
                    "packs",
                    "quantity",
                    "unit",
                    "total_rub",
                },
            )
            self.assertEqual(row["status"], "exact")
            self.assertIs(type(row["packs"]), int)
            self.assertEqual((row["quantity"], row["total_rub"]), (50, 15000))
        self.assertEqual(
            data[2],
            {
                "request_id": "z",
                "status": "no_match",
                "unit": "l",
                "quantity": None,
                "packs": None,
                "total_rub": None,
                "offer_id": None,
            },
        )

    def test_duplicate_rejected(self):
        with self.assertRaises(ValueError):
            batch([{"request_id": "same", "text": "1 кг риса"}] * 2)

    def test_submission_reproducible(self):
        rows = json.loads(
            CATALOG.with_name("examples.json").read_text(encoding="utf-8")
        )
        self.assertEqual(len(rows), 24)
        self.assertEqual(
            batch(rows), json.loads(Path("submission.json").read_text(encoding="utf-8"))
        )
