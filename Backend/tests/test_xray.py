from test_chat_cart import ApiTest


class XrayTests(ApiTest):
    async def trial(self, text, amount, unit="kg"):
        return await self.post("xray/compare", text, trial_quantity=amount, unit=unit)

    async def test_catalog_quotes(self):
        for text, amount, unit, expected in [
            ("750 г масла 82,5%", 0.9, "kg", [
                ("P022", 1, 920, 0.1), ("P021", 5, 945, 0), ("P023", 2, 960, 0.1)
            ]),
            ("500 мл пастеризованного молока 3,2%", 12, "l", [
                ("P012", 2, 1056, 0), ("P011", 12, 1140, 0)
            ]),
            ("45 куриных яиц С1", 51, "pcs", [
                ("P042", 2, 600, 9), ("P041", 6, 660, 9), ("P043", 1, 840, 39)
            ]),
            ("1 кг масла 72,5%", 2, "kg", [("P024", 2, 1420, 0)]),
        ]:
            with self.subTest(text=text):
                trial = await self.trial(text, amount, unit)
                self.assertEqual((trial["unit"], trial["status"]), (unit, "exact"))
                quotes = [trial["recommendation"], *trial["alternatives"]]
                self.assertEqual(
                    [(q["offer_id"], q["packs"], q["total_rub"], q["surplus"]) for q in quotes],
                    expected,
                )

    async def test_stock_and_explicit_substitution(self):
        text = "5 кг филе куриной грудки охлаждённого"
        missing = await self.trial(text, 25)
        self.assertEqual(missing["status"], "no_match")
        self.assertIn("остаток", missing["explanation"])
        self.assertIsNone(missing["recommendation"])
        self.assertEqual(missing["alternatives"], [])
        permitted = text + ", можно замороженное"
        self.assertEqual((await self.trial(permitted, 5))["status"], "exact")
        analog = await self.trial(permitted, 25)
        self.assertEqual((analog["status"], analog["recommendation"]["offer_id"]), ("analog", "P063"))

    async def test_alternatives_respect_milk_processing_and_stock(self):
        text = "500 мл пастеризованного молока 3,2%, можно ультрапастеризованное"
        exact = await self.trial(text, 12, "l")
        self.assertEqual(exact["status"], "exact")
        self.assertEqual(exact["recommendation"]["offer_id"], "P012")
        self.assertEqual([q["offer_id"] for q in exact["alternatives"]], ["P011"])

        analog = await self.trial(text, 40, "l")
        self.assertEqual(analog["status"], "analog")
        self.assertEqual(analog["recommendation"]["offer_id"], "P013")
        self.assertEqual(analog["alternatives"], [])

        missing = await self.trial(text, 41, "l")
        self.assertEqual(missing["status"], "no_match")
        self.assertIn("остаток", missing["explanation"])
        self.assertIsNone(missing["recommendation"])
        self.assertEqual(missing["alternatives"], [])

    async def test_validation(self):
        for text, amount, unit in [
            ("45 куриных яиц С1", 2.5, "pcs"),
            ("1 кг масла", 0, "kg"),
            ("1 кг масла", -1, "kg"),
            ("1 кг масла и 2 л молока", 1, "kg"),
            ("яйца", 10, "pcs"),
            ("750 г масла", 1, "l"),
            ("750 г масла", 1, "g"),
            ("750 г масла", 1, None),
        ]:
            with self.subTest(text=text, amount=amount, unit=unit):
                payload = {"text": text, "trial_quantity": amount}
                if unit is not None:
                    payload["unit"] = unit
                response = await self.client.post("/api/v1/xray/compare", json=payload)
                self.assertEqual(response.status_code, 422)

    async def test_nonfinite_quantity(self):
        response = await self.client.post(
            "/api/v1/xray/compare",
            content='{"text":"1 кг масла","trial_quantity":1e999,"unit":"kg"}'.encode(),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 422)

    async def test_agrees_with_compare(self):
        for text, source, target, amount, unit in [
            ("750 г сливочного масла 82,5%", "750 г", "900 г", 0.9, "kg"),
            ("12 л молока 3,2%, пастеризованного, не ультрапастеризованного", "12 л", "6 л", 6, "l"),
            ("5 кг филе куриной грудки охлаждённого, можно замороженное", "5 кг", "25 кг", 25, "kg"),
        ]:
            with self.subTest(text=text):
                ordinary = await self.post("compare", text.replace(source, target))
                trial = await self.trial(text, amount, unit)
                self.assertEqual(trial["status"], ordinary["status"])
                self.assertEqual(trial["recommendation"], ordinary["recommendation"])

    async def test_trial_leaves_chat_and_stock_untouched(self):
        text = "750 г масла 82,5%"
        first = await self.post("chat", text)
        one = await self.trial(text, 12)
        self.assertEqual(one, await self.trial(text, 12))
        revised = await self.post("chat", "900 г вместо 750 г", session_id=first["session_id"])
        self.assertEqual(revised["recommendation"]["surplus"], 0.1)
