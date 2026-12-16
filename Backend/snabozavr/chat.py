"""История каждого диалога содержит только последнюю разобранную потребность."""

import re
from collections import OrderedDict
from dataclasses import dataclass, replace
from secrets import token_urlsafe
from threading import Lock

from .parser import UnclearNegation, MEASURE, Request, normalize, parse

FULL_REQUEST = "Пришлите полную заявку с товаром, количеством и единицей измерения."
CLARIFY = (
    "Уточните изменение. Укажите одно новое количество с единицей или полную заявку."
)
PREFIX = re.compile(
    r"(?:(?:а|тогда|лучше|можно|пусть будет|давай(?:те)?|нужно|надо|хочу|теперь|пожалуйста|"
    r"пересчитай(?:те)?|измени(?:те)?|поменяй(?:те)?|количество|на|до)\b[\s,:]*)*"
)


@dataclass(frozen=True)
class ChatOrder:
    request: Request
    request_text: str


def updated_request(text: str, previous: ChatOrder | None) -> ChatOrder:
    message = normalize(text).strip(" \n\t.!?")
    change, separator, old = message.partition(" вместо ")
    try:
        request = parse(change)
    except UnclearNegation:
        raise
    except ValueError as exc:
        raise ValueError(CLARIFY if previous else FULL_REQUEST) from exc

    if "товар" in request.required:
        if separator or re.search(r"\bи\b|[;+\n]", change):
            raise ValueError(CLARIFY)
        return ChatOrder(request, text.strip())

    if previous is None:
        raise ValueError(FULL_REQUEST)
    # Допускаем только явную правку количества. Не теряем незнакомые
    # характеристики и названия товаров, приняв их за такую правку.
    measure = MEASURE.search(change)
    if (
        request.unit != previous.request.unit
        or not PREFIX.fullmatch(change[: measure.start()])
        or change[measure.end() :].strip(" ,.") not in ("", "пожалуйста")
    ):
        raise ValueError(CLARIFY)
    if separator:
        # «900 г вместо 750» — пропущенная единица совпадает с новой.
        if re.fullmatch(r"\d+(?:\.\d+)?", old):
            old += " " + measure[2]
        if not MEASURE.fullmatch(old):
            raise ValueError(CLARIFY)
        original = parse(old)
        if (original.quantity, original.unit) != (
            previous.request.quantity,
            previous.request.unit,
        ):
            raise ValueError(CLARIFY)
    # Экспорт и повтор принимают полную заявку. Для «45 куриных яиц»
    # сохраняем название товара, которое одновременно служит единицей.
    source = normalize(previous.request_text)
    old_measure = MEASURE.search(source)
    if request.unit == "pcs":
        resolved = (
            source[: old_measure.start(1)] + measure[1] + source[old_measure.end(1) :]
        )
    else:
        resolved = (
            source[: old_measure.start()] + measure[0] + source[old_measure.end() :]
        )
    return ChatOrder(replace(previous.request, quantity=request.quantity), resolved)


class Sessions:
    def __init__(self, capacity: int = 1000):
        self._capacity = capacity
        self._requests: OrderedDict[str, ChatOrder] = OrderedDict()
        self._lock = Lock()

    def update(self, session_id: str | None, text: str) -> tuple[str, ChatOrder]:
        with self._lock:
            if session_id is not None and session_id not in self._requests:
                raise ValueError(
                    "Сессия не найдена. " + FULL_REQUEST + " Не передавайте session_id."
                )
            order = updated_request(
                text, self._requests[session_id] if session_id else None
            )
            key = session_id or token_urlsafe(24)
            self._requests[key] = order
            self._requests.move_to_end(key)
            if len(self._requests) > self._capacity:
                self._requests.popitem(last=False)
            return key, order
