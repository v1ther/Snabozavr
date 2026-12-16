import unittest

from httpx import ASGITransport, AsyncClient

from snabozavr.api import app


class ApiTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        )
        self.addAsyncCleanup(self.client.aclose)

    async def post(self, route, text, **fields):
        response = await self.client.post(
            f"/api/v1/{route}", json={"text": text, **fields}
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()


class ChatTests(ApiTest):
    async def test_recalculate_butter(self):
        first = await self.post("chat", "750 г масла 82,5%")
        key = first["session_id"]
        self.assertTrue(key)
        self.assertEqual(first["recommendation"]["offer_id"], "P022")
        self.assertEqual(first["recommendation"]["total_rub"], 920)
        self.assertEqual(first["alternative"]["surplus"], 0.15)
        second = await self.post("chat", "А давай 900 г", session_id=key)
        self.assertEqual(second["session_id"], key)
        self.assertEqual(second["required"]["жирность"], "82.5")
        self.assertEqual(second["requested_quantity"], 0.9)
        best = second["recommendation"]
        self.assertEqual(
            (best["offer_id"], best["total_rub"], best["surplus"]), ("P022", 920, 0.1)
        )
        self.assertEqual(second["alternative"]["offer_id"], "P021")
        self.assertEqual(second["alternative"]["surplus"], 0)
        third = await self.post("chat", "180 г", session_id=key)
        self.assertEqual(third["recommendation"]["offer_id"], "P021")
        self.assertIsNone(third["alternative"])

    async def test_recalculation_can_be_replayed_as_a_full_order(self):
        cases = [
            ("750 г масла 82,5%", "А давай 0,9 кг"),
            ("45 куриных яиц С1", "60 шт"),
            ("5 кг филе куриной грудки охлаждённого, можно замороженное", "25 кг"),
        ]
        for text, change in cases:
            with self.subTest(text=text):
                first = await self.post("chat", text)
                updated = await self.post(
                    "chat", change, session_id=first["session_id"]
                )
                self.assertEqual(updated["text"], change)
                repeated = await self.post("compare", updated["request_text"])
                for key in (
                    "required",
                    "replacement",
                    "requested_quantity",
                    "unit",
                    "recommendation",
                    "alternative",
                ):
                    self.assertEqual(repeated[key], updated[key])

    async def test_no_history_or_unknown_session(self):
        for fields in ({}, {"session_id": "unknown"}):
            reply = await self.post("chat", "А давай 900 г", **fields)
            self.assertEqual(reply["status"], "clarification")
            self.assertIn("полную заявку", reply["explanation"])

    async def test_isolation_and_rejected_changes(self):
        a = await self.post("chat", "750 г масла 82,5%")
        b = await self.post("chat", "1 кг масла 72,5%")
        self.assertNotEqual(a["session_id"], b["session_id"])
        for text in (
            "900 г или 1 кг",
            "900 г и 72,5%",
            "2 л",
            "3 упаковки",
            "900 г вместо 200",
            "1 кг бананов",
        ):
            reply = await self.post("chat", text, session_id=a["session_id"])
            self.assertEqual(reply["status"], "clarification", text)
        first = await self.post(
            "chat", "давай 900 г вместо 750", session_id=a["session_id"]
        )
        second = await self.post("chat", "900 г", session_id=b["session_id"])
        self.assertEqual(first["recommendation"]["offer_id"], "P022")
        self.assertEqual(second["recommendation"]["offer_id"], "P024")

    async def test_replacement_and_fresh_request(self):
        first = await self.post(
            "chat", "5 кг филе куриной грудки охлаждённого, можно замороженное"
        )
        self.assertEqual(first["status"], "exact")
        key = first["session_id"]
        updated = await self.post("chat", "25 кг", session_id=key)
        self.assertEqual(updated["status"], "analog")
        self.assertEqual(updated["recommendation"]["offer_id"], "P063")
        fresh = await self.post("chat", "12 л молока 3,2% паст.", session_id=key)
        self.assertEqual(fresh["replacement"], {})
        self.assertNotIn("часть", fresh["required"])
        self.assertEqual(fresh["recommendation"]["offer_id"], "P012")
        again = await self.post("chat", "5000 мл", session_id=key)
        self.assertEqual(again["recommendation"]["offer_id"], "P011")


class CartTests(ApiTest):
    async def test_global_minimum(self):
        result = await self.post(
            "cart", "12 л пастеризованного молока 3,2% и 45 куриных яиц С1"
        )
        self.assertEqual(result["status"], "ok")
        self.assertEqual(
            [
                (
                    i["offer_id"],
                    i["supplier_id"],
                    i["packs"],
                    i["quantity"],
                    i["total_rub"],
                )
                for i in result["items"]
            ],
            [("P011", "S3", 12, 12, 1140), ("P043", "S3", 1, 90, 840)],
        )
        self.assertEqual(
            result["suppliers"],
            [
                {
                    "supplier_id": "S3",
                    "goods_rub": 1980,
                    "delivery_rub": 0,
                    "total_rub": 1980,
                }
            ],
        )
        self.assertEqual(result["total_rub"], 1980)

    async def test_clarify_each_incomplete_item(self):
        result = await self.post("cart", "Нужно молоко и яйца")
        self.assertEqual(result["status"], "clarification")
        for word in ("молоко", "яйца", "количество", "единицу"):
            self.assertIn(word, result["explanation"])
        self.assertEqual(result["items"], [])
        result = await self.post("cart", "1 кг масла 82,5% и яйца")
        self.assertEqual(result["status"], "clarification")
        self.assertIsNone(result["total_rub"])

    async def test_commas_between_items_and_properties(self):
        result = await self.post(
            "cart", "Молоко пастеризованное 3,2%, 12 л, яйца С1, 45 шт"
        )
        self.assertEqual(result["total_rub"], 1980)
        incomplete = await self.post("cart", "1 л оливкового масла, бананы")
        self.assertEqual(incomplete["status"], "clarification")
        self.assertIn("бананы", incomplete["explanation"])

    async def test_no_partial_order(self):
        for text, reasons in [
            ("10 яиц С0 и 1 л оливкового масла", ("S4", "130", "1000")),
            ("2 л безлактозного молока и 750 г масла 82,5%", ("молока",)),
            (
                "1 л оливкового масла и 50 кг филе грудки курицы охл.",
                ("остаток", "грудки"),
            ),
            ("11 л оливкового масла и 10 л оливкового масла", ("остаток", "P095")),
        ]:
            result = await self.post("cart", text)
            self.assertEqual(result["status"], "no_match", text)
            self.assertEqual(result["items"], [])
            self.assertEqual(result["suppliers"], [])
            self.assertIsNone(result["total_rub"])
            for reason in reasons:
                self.assertIn(reason, result["explanation"])

    async def test_delivery_once_per_supplier(self):
        # Две строки по 520 ₽ вместе проходят минимум S4 в 1000 ₽.
        result = await self.post("cart", "40 яиц С0, 40 яиц C0; 3 л сливок 20%")
        self.assertEqual(result["goods_rub"], 1040 + 870)
        self.assertEqual(result["delivery_rub"], 300 + 350)
        self.assertEqual(result["total_rub"], 2560)
        self.assertEqual(
            {s["supplier_id"]: s["total_rub"] for s in result["suppliers"]},
            {"S2": 1220, "S4": 1340},
        )

    async def test_shared_stock_changes_combination(self):
        # По отдельности обе строки вмещаются в 12 пачек P022, вместе нет.
        result = await self.post("cart", "10 кг масла 82,5%\n4 кг масла 82,5%")
        self.assertEqual([i["offer_id"] for i in result["items"]], ["P022", "P023"])
        self.assertEqual(result["total_rub"], 9200 + 3840 + 200)

    async def test_replacement_level_before_delivery(self):
        chicken = "филе куриной грудки охлаждённое"
        for kg, status, offer in [(5, "exact", "P062"), (25, "analog", "P063")]:
            result = await self.post(
                "cart", f"{kg} кг {chicken}, можно замороженное и 1 л масла оливкового"
            )
            item = result["items"][0]
            self.assertEqual((item["status"], item["offer_id"]), (status, offer))
        result = await self.post("cart", f"25 кг {chicken} и 1 л оливкового масла")
        self.assertEqual(result["status"], "no_match")
