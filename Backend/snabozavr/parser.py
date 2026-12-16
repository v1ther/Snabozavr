"""Словарь предметной области общий для заявки и названий из каталога."""

import re
from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Request:
    quantity: Decimal
    unit: str
    required: dict[str, str]
    replacement: dict[str, str]


UNITS = {
    "kg": r"кг|килограмм\w*|кило|kg",
    "g": r"г|гр|грамм\w*|g",
    "l": r"л|литр\w*|l",
    "ml": r"мл|миллилитр\w*|ml",
    "pcs": r"шт|штук\w*|(?:(?:курин|перепелин)\w*\s+)?(?:яиц|яйца|яйцо)",
}
MEASURE = re.compile(
    r"(?<![\w.])([+-]?\d+(?:\.\d+)?)\s*("
    + "|".join(f"(?P<{key}>{pattern})" for key, pattern in UNITS.items())
    + r")\b"
)
PERMISSION = re.compile(
    r"\b(?:можно|разреша\w+|разрешен\w*|допуска\w+|допустим\w*|подойд[еу]т|"
    r"в крайнем случае|на замену|как замену|замена на|либо|или)\b"
)
BAN = re.compile(
    r"\b(?:без замен\w*|без аналог\w*|нельзя|не (?:можно|допустим\w*|допуска\w*|разреш\w*|подойд\w*)|запрещ\w*)\b"
)

# Значения одного признака взаимоисключающие. Замена меняет только названные признаки.
RULES = {
    "вид": {
        "курица": r"кур(?:иц|ин|а\b|\b)",
        "индейка": r"инд(?:ей|юш)",
        "перепел": r"перепел",
        "утка": r"утк|утин",
        "говядина": r"говяж|говяд",
        "свинина": r"свин",
        "рыба": r"рыб|лосос|форел|треск|судак",
    },
    "часть": {
        "грудка": r"груд",
        "бедро": r"бедр",
        "голень": r"голен",
        "крыло": r"крыл",
    },
    "разделка": {"филе": r"филе", "фарш": r"фарш"},
    "состояние": {
        "охлаждённое": r"охл(?:аж|\b)",
        "замороженное": r"зам(?:ор|\b)|свежезам|морожен",
        "свежее": r"свеж",
        "консервы": r"консерв",
        "сушёное": r"сушен",
    },
    "обработка": {
        "ультрапастеризация": r"ультра[ -]?паст|ультр\b|у/?п\b|uht",
        "пастеризация": r"паст(?:ер|\b)",
        "стерилизация": r"стерилиз",
        "топлёное": r"топлен",
        "сгущённое": r"сгущ",
        "сухое": r"сух",
        "сырое": r"сыр[оа]",
    },
    "лактоза": {"без лактозы": r"без[ -]?лактоз"},
    "основа": {
        "коровье": r"коров|молочн",
        "козье": r"козь",
        "овсяное": r"овсян",
        "соевое": r"соев",
        "миндальное": r"миндал",
        "кокосовое": r"кокос",
        "растительное": r"растител",
    },
    "зерно": {
        "пшеница": r"пшен",
        "рожь": r"ржан",
        "рис": r"рисов",
        "гречиха": r"греч",
        "кукуруза": r"кукуруз",
        "нут": r"нутов",
    },
    "сорт": {
        "высший": r"высш|в\s*/\s*с|вс\b",
        "первый": r"перв|1[- ]?(?:й |го )?с",
        "второй": r"втор|2[- ]?(?:й |го )?с",
    },
    "помол": {"цельнозерновая": r"цельнозерн"},
    "томат": {
        "сливка": r"слив(?:к|овид)",
        "круглый": r"кругл",
        "черри": r"черри",
        "розовый": r"розов",
    },
    "нарезка": {"резаные": r"(?:на)?резан"},
    "сыр": {
        "моцарелла": r"мо[цз]+арел",
        "сулугуни": r"сулуг",
        "пармезан": r"пармез",
        "чеддер": r"чед",
        "гауда": r"гауд",
    },
    "форма": {
        "для пиццы": r"пицц",
        "в рассоле": r"рассол",
        "питьевые": r"питьев",
        "для взбивания": r"взбив",
    },
    "масло": {
        "подсолнечное": r"подсолн|подсол\b",
        "оливковое": r"олив",
        "рапсовое": r"рапс",
        "льняное": r"льнян",
    },
    "очистка": {"рафинированное": r"раф", "нерафинированное": r"нераф"},
    "рис": {
        "круглый": r"кругл",
        "длинный": r"длин",
        "басмати": r"басмат",
        "жасмин": r"жасмин",
        "бурый": r"бурый",
    },
    "пропаривание": {"пропаренный": r"пропар", "непропаренный": r"непропар"},
    "фасовка": {
        "монолит": r"монолит",
        "блок": r"блок",
        "мешок": r"меш",
        "лоток": r"лот(?:ок|к)",
        "ящик": r"ящик",
        "короб": r"короб",
    },
}


SCOPES = {
    "томат": {"томаты"},
    "рис": {"рис"},
    "сорт": {"мука"},
    "зерно": {"мука"},
    "обработка": {"молоко", "сливки", "масло"},
}


def normalize(text: str) -> str:
    text = text.lower().replace("ё", "е").replace("pcs", "шт").replace("c", "с")
    text = re.sub(r"(?<=\d),(?=\d)", ".", text)
    return re.sub(r"ультра[ -]+паст", "ультрапаст", text)


def product(text: str) -> str | None:
    def has(pattern: str) -> bool:
        return bool(re.search(r"\b(?:" + pattern + ")", text))

    if has(r"помидор|томат"):
        return "томаты"
    if has(r"яйц|яиц"):
        return "яйца"
    if has(r"мук[аиуеой]"):
        return "мука"
    if has(r"рис(?:а|у|ом)?\b"):
        return "рис"
    if has(r"сырн\w* продукт"):
        return "сырный продукт"
    if has(r"сыр(?:а|у|ы|ом)?\b|мо[цз]+арел|сулуг|гауд|пармез|чед"):
        return "сыр"
    if has(r"спред"):
        return "спред"
    if has(r"масл"):
        return "масло"
    if has(r"сливк|сливок"):
        return "сливки"
    if has(r"молок|овсян\w* напит|напит\w* овсян"):
        return "молоко"
    if has(r"филе|груд|бедр|куриц|индей|фарш"):
        return "мясо"
    return None


def properties(text: str, context: str | None = None) -> dict[str, str]:
    kind = product(text)
    if context == "томаты" and kind == "сливки":
        kind = None  # «можно сливку» относится к форме томатов
    result = {"товар": kind} if kind else {}
    group = kind or context
    for key, values in RULES.items():
        if key in SCOPES and group not in SCOPES[key]:
            continue
        for value, pattern in values.items():
            if re.search(r"\b(?:" + pattern + ")", text):
                result[key] = value
                break
    category = re.search(r"\b([сд])\s*([0-9овo])\b", text)
    if category and group == "яйца":
        result["категория"] = category[1] + category[2].replace("о", "0").replace(
            "o", "0"
        )
    fat = re.search(r"(?<![\d.])(\d+(?:\.\d+)?)\s*%", text)
    if not fat and group in ("молоко", "сливки", "масло"):
        fat = re.search(r"\b(\d{1,2}(?:\.\d+)?)\b(?!\s*[×хx])", MEASURE.sub(" ", text))
    if fat:
        result["жирность"] = format(Decimal(fat[1]).normalize(), "f")
    if group == "масло":
        if re.search(r"\bслив|\bкрестьян", text) or fat:
            result["основа"] = "коровье"
        elif "масло" in result or "очистка" in result:
            result["основа"] = "растительное"
    if kind in ("молоко", "сливки") and context is None:
        result.setdefault("основа", "коровье")
    return result


class UnclearNegation(ValueError):
    def __init__(self):
        super().__init__("Уточните требуемую характеристику и какие варианты допустимы на замену.")


def resolve_negation(main: str, alternate: str) -> str:
    if not re.search(r"\bне\b", main + " " + alternate):
        return main
    # Обрабатываем короткое отрицание известного способа обработки.
    # Положительное требование должно само исключать запрещённый вариант.
    if re.search(r"\bне\b", alternate):
        raise UnclearNegation()
    negative = re.compile(r"\bне\s+([\w/]+)(?=\s*(?:[,.;!?]|$))")
    excluded = [properties(m[1], product(main)).get("обработка") for m in negative.finditer(main)]
    positive = negative.sub(" ", main)
    allowed = properties(positive).get("обработка")
    substitute = properties(alternate, product(positive)).get("обработка", allowed)
    if (not allowed or not excluded or None in excluded or allowed in excluded
            or substitute in excluded or re.search(r"\bне\b", positive)):
        raise UnclearNegation()
    return positive


def parse(raw: str) -> Request:
    text = normalize(raw)
    measures = list(MEASURE.finditer(text))
    if len(measures) != 1:
        raise ValueError("Укажите одно количество с единицей массы, объёма или штук.")
    measure = measures[0]
    quantity = Decimal(measure[1])
    unit = next(key for key in UNITS if measure[key])
    if quantity <= 0 or len(measure[1]) > 18:
        raise ValueError("Нужно положительное количество длиной до 18 знаков.")
    if unit in ("g", "ml"):
        quantity /= 1000
        unit = {"g": "kg", "ml": "l"}[unit]

    ban = BAN.search(text)
    if ban and product(text[: ban.start()]):
        text = text[: ban.start()]
    permission = next(
        (m for m in PERMISSION.finditer(text) if product(text[: m.start()])), None
    )
    if permission:
        main, alternate = text[: permission.start()], text[permission.end() :]
    else:
        main, alternate = text, ""
    main = resolve_negation(main, alternate)
    required = properties(main)
    kind = required.get("товар")
    if kind == "масло":
        required.setdefault("основа", "коровье" if unit == "kg" else "растительное")
    if kind == "яйца" and "категория" in required:
        required.setdefault("вид", "курица")
    replacement = {}
    if alternate and not ban and not re.search(r"\bне\b", alternate):
        replacement = properties(alternate, kind)
    return Request(quantity, unit, required, replacement)
