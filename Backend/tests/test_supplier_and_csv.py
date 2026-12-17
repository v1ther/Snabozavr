import codecs
import csv
import unittest
from io import StringIO

from httpx import ASGITransport, AsyncClient

from snabozavr.api import app

CONTROL = "12 л пастеризованного молока 3,2% и 45 куриных яиц С1"
BUTTER = "750 г сливочного масла 82,5%"


class ApiCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test/api/v1/"
        )
        self.addAsyncCleanup(self.client.aclose)


class SupplierComparisonTests(ApiCase):
    async def cart(self, text):
        response = await self.client.post("cart", json={"text": text})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def test_only_eggs_changed_and_s1_minimum_not_met(self):
        result = await self.cart(CONTROL)
        self.assertEqual(result["total_rub"], 1980)
        self.assertEqual([row["offer_id"] for row in result["items"]], ["P011", "P043"])
        swap = result["why_not"]
        self.assertEqual(swap["line_number"], 2)
        self.assertEqual(
            (swap["selected_offer_id"], swap["alternative_offer_id"]), ("P043", "P041")
        )
        self.assertEqual(
            (swap["selected_goods_rub"], swap["alternative_goods_rub"]), (840, 550)
        )
        self.assertEqual(swap["reason"], "minimum_not_met")
        self.assertIn("Остальные позиции не менялись", swap["explanation"])
        self.assertIsNone(swap["total_rub"])
        self.assertIsNone(swap["difference_rub"])
        suppliers = {row["supplier_id"]: row for row in swap["affected_suppliers"]}
        self.assertEqual(suppliers["S3"]["goods_rub"], 1140)
        self.assertEqual(
            suppliers["S1"],
            {
                "supplier_id": "S1",
                "goods_rub": 550,
                "minimum_rub": 600,
                "shortfall_rub": 50,
                "delivery_rub": 200,
            },
        )

    async def test_minimum_of_supplier_losing_an_item(self):
        result = await self.cart("2 л молока 2,5% и 750 г масла 82,5%")
        swap = result["why_not"]
        self.assertEqual(swap["alternative_supplier_id"], "S5")
        self.assertEqual(swap["reason"], "minimum_not_met")
        checks = {row["supplier_id"]: row for row in swap["affected_suppliers"]}
        self.assertEqual(checks["S1"]["goods_rub"], 164)
        self.assertEqual(checks["S1"]["shortfall_rub"], 436)

    async def test_more_expensive_with_delivery(self):
        result = await self.cart(
            "12 л молока пастеризованного 3,2% и 1 л оливкового масла"
        )
        swap = result["why_not"]
        self.assertEqual(result["total_rub"], 1890)
        self.assertEqual(swap["alternative_offer_id"], "P012")
        self.assertEqual(swap["reason"], "higher_total")
        self.assertEqual(swap["total_rub"], 1056 + 300 + 750)
        self.assertEqual(swap["difference_rub"], 216)
        self.assertEqual([s["supplier_id"] for s in swap["affected_suppliers"]], ["S4"])

    async def test_shared_stock_is_checked_before_comparing_prices(self):
        result = await self.cart("10 кг масла 82,5% и 4 кг масла 82,5%")
        swap = result["why_not"]
        self.assertEqual(swap["alternative_offer_id"], "P022")
        self.assertEqual(swap["reason"], "insufficient_stock")
        self.assertIsNone(swap["difference_rub"])

    async def test_no_cheaper_supplier(self):
        result = await self.cart("1 л оливкового масла и 750 г сливочного масла 82,5%")
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["total_rub"], 750 + 920)
        self.assertIsNone(result["why_not"])


class CsvTests(ApiCase):
    async def download(self, route, text, **fields):
        response = await self.client.post(f"{route}/export.csv", json={"text": text, **fields})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.headers["content-type"].startswith("text/csv"))
        self.assertEqual(
            response.headers["content-disposition"],
            f'attachment; filename="snabozavr-{route}.csv"',
        )
        self.assertTrue(response.content.startswith(codecs.BOM_UTF8))
        stream = StringIO(response.content.decode("utf-8-sig"), newline="")
        return list(csv.DictReader(stream, delimiter=";"))

    async def test_selected_compare_offer(self):
        for grams in (750, 900):
            text = BUTTER.replace("750", str(grams))
            row, = await self.download("compare", text, offer_id="P021")
            self.assertEqual((row["offer_id"], row["Поставщик"], row["Упаковок"],
                              row["Стоимость товаров, ₽"]), ("P021", "S4", "5", "945"))

    async def test_invalid_selected_offer(self):
        for offer_id in ("P011", "missing"):
            response = await self.client.post("compare/export.csv", json={"text": BUTTER, "offer_id": offer_id})
            self.assertEqual(response.status_code, 422)
            self.assertIn("предложение недоступно", response.json()["detail"])

    async def test_single_main_recommendation_without_delivery(self):
        rows = await self.download("compare", BUTTER)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual((row["Поставщик"], row["offer_id"]), ("S5", "P022"))
        self.assertIn("Масло", row["Товар"])
        self.assertEqual(
            (
                row["Фасовка"],
                row["Упаковок"],
                row["Фактическое количество"],
                row["Единица"],
            ),
            ("1", "1", "1", "kg"),
        )
        self.assertEqual(row["Стоимость товаров, ₽"], "920")
        self.assertNotIn("Доставка, ₽", row)

    async def test_control_cart(self):
        rows = await self.download("cart", CONTROL)
        self.assertEqual(
            [r["Тип строки"] for r in rows], ["Товар", "Товар", "Доставка", "Итого"]
        )
        self.assertEqual(
            [
                (
                    r["offer_id"],
                    r["Упаковок"],
                    r["Фактическое количество"],
                    r["Стоимость товаров, ₽"],
                )
                for r in rows[:2]
            ],
            [("P011", "12", "12", "1140"), ("P043", "1", "90", "840")],
        )
        self.assertEqual((rows[2]["Поставщик"], rows[2]["Доставка, ₽"]), ("S3", "0"))
        self.assertEqual(rows[-1]["Итого, ₽"], "1980")

    async def test_delivery_once_per_supplier_including_repeated_offer(self):
        rows = await self.download("cart", "40 яиц С0, 40 яиц C0; 3 л сливок 20%")
        charges = [
            (row["Поставщик"], row["Доставка, ₽"]) for row in rows if row["Доставка, ₽"]
        ]
        self.assertCountEqual(charges, [("S4", "300"), ("S2", "350")])
        self.assertEqual(rows[-1]["Итого, ₽"], "2560")

    async def test_swagger_download_preserves_csv_bytes(self):
        for route, text in [("compare", BUTTER), ("cart", CONTROL)]:
            path = f"{route}/export.csv"
            binary = await self.client.post(
                path,
                json={"text": text},
                headers={"Accept": "application/octet-stream"},
            )
            csv_response = await self.client.post(
                path, json={"text": text}, headers={"Accept": "text/csv"}
            )
            self.assertEqual(binary.headers["content-type"], "application/octet-stream")
            self.assertEqual(binary.content, csv_response.content)
            self.assertTrue(binary.content.startswith(codecs.BOM_UTF8))

    async def test_invalid_orders_return_json_only(self):
        for route, text, reason in [
            ("cart", "1 л оливкового масла и 2 л молока без лактозы", "молока"),
            ("cart", "1 л масла оливкового и 10 яиц С0", "минимум"),
            ("cart", "Нужно молоко и яйца", "количество"),
            ("compare", "50 кг куриного филе грудки охлаждённого", "остаток"),
        ]:
            with self.subTest(text=text):
                response = await self.client.post(
                    f"{route}/export.csv", json={"text": text}
                )
                self.assertEqual(response.status_code, 422)
                self.assertIn("application/json", response.headers["content-type"])
                self.assertNotIn("content-disposition", response.headers)
                self.assertIn(reason, response.json()["detail"])

    async def test_reject_client_supplied_calculations(self):
        for route in ("cart", "compare"):
            response = await self.client.post(
                f"{route}/export.csv",
                json={
                    "text": BUTTER,
                    "total_rub": 1,
                    "packs": 3,
                    "supplier_id": "S1",
                },
            )
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("content-disposition", response.headers)
