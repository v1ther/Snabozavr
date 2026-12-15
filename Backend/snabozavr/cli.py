import argparse
import json
from pathlib import Path

from .catalog import load_catalog
from .matching import select
from .parser import parse


def batch(rows: list[dict]) -> list[dict]:
    if not isinstance(rows, list):
        raise TypeError("Ожидается массив заявок.")
    catalog = load_catalog()
    seen = set()
    output = []
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict) or not isinstance(row.get("text"), str):
            raise TypeError(f"Запись {index}: нужен текст заявки.")
        key = row.get("request_id")
        if not isinstance(key, str) or not key or key in seen:
            raise ValueError(
                f"Запись {index}: отсутствующий, неверный или повторный request_id."
            )
        seen.add(key)
        try:
            request = parse(row["text"])
        except ValueError as exc:
            raise ValueError(f"{key}: {exc}") from exc
        result = select(request, catalog)
        best = result.best
        output.append(
            {
                "request_id": key,
                "status": result.status,
                "offer_id": best.offer.offer_id if best else None,
                "packs": best.packs if best else None,
                "quantity": float(best.quantity) if best else None,
                "unit": request.unit,
                "total_rub": float(best.total_rub) if best else None,
            }
        )
    return output


def main():
    parser = argparse.ArgumentParser(description="Снабозавр — пакетный подбор")
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("Нужен отдельный файл результата.")
    try:
        rows = json.loads(args.source.read_text(encoding="utf-8"))
        data = json.dumps(batch(rows), ensure_ascii=False, indent=2)
        args.output.write_text(data + "\n", encoding="utf-8")
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
