"""Run against the local frontend on port 3000 with Playwright and Chromium."""
import csv
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def exercise(page):
    page.goto("http://127.0.0.1:3000")
    page.locator(".entry").click()
    page.locator(".home-card[data-view=purchase]").click()
    alternative = page.get_by_role("button", name="Меньше излишка", exact=True)
    cheaper = page.get_by_role("button", name="Дешевле", exact=True)

    def calculate(text):
        page.locator("#request").fill(text)
        page.locator("#purchase button[type=submit]").click()
        expect(page.locator("#receipt")).to_be_visible()

    def invoice(offer, total, surplus):
        expect(page.locator("#invoice-lines")).to_contain_text(offer)
        expect(page.locator("#invoice-lines div").last).to_contain_text(surplus)
        expect(page.locator("#total")).to_contain_text(str(total))
        expect(page.locator(".pack-card").filter(has_text="Выбрано")).to_contain_text(offer)

    def download(offer, total, grams):
        with page.expect_download() as file, page.expect_request("**/compare/export.csv") as request:
            page.locator("#export-order").click()
        payload = request.value.post_data_json
        assert payload["offer_id"] == offer and str(grams) in payload["text"]
        with Path(file.value.path()).open(encoding="utf-8-sig", newline="") as stream:
            row, = csv.DictReader(stream, delimiter=";")
        assert row["offer_id"] == offer and row["Стоимость товаров, ₽"] == str(total)

    calculate("750 г масла 82,5%")
    invoice("P022", 920, "250 г")
    page.locator("#save-order").click()
    alternative.click()
    invoice("P021", 945, "150 г")
    for value in ("S4", "180 г", "5 шт."):
        expect(page.locator("#invoice-lines")).to_contain_text(value)
    page.locator("#copy-order").click()
    clipboard = page.evaluate("navigator.clipboard.readText()")
    assert all(value in clipboard for value in ("P021", "S4", "5 × 180 г", "945"))
    page.locator("#save-order").click()
    records = json.loads(page.evaluate("localStorage.getItem('snabozavr.orders.v2')"))
    assert [(r["items"][0]["offer_id"], r["total"]) for r in records] == [("P021", 945), ("P022", 920)]
    page.locator("#xray summary").click()
    with page.expect_response("**/api/v1/compare"):
        page.locator('[data-weight="700"]').click()
    invoice("P021", 945, "150 г")
    download("P021", 945, 750)
    cheaper.click()
    invoice("P022", 920, "250 г")
    alternative.click()
    calculate("А давай 900 г")
    invoice("P022", 920, "100 г")
    alternative.click()
    invoice("P021", 945, "0 г")
    download("P021", 945, 900)
    calculate("1 кг масла 82,5%")
    expect(page.locator("#offer-switch")).to_be_hidden()
    expect(page.locator("#invoice-lines")).to_contain_text("P022")


if __name__ == "__main__":
    from shutil import which
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=which("chromium"))
        context = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
        exercise(context.new_page())
        browser.close()
