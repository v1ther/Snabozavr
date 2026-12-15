"""История каждого диалога содержит только последнюю разобранную потребность."""

import re
from collections import OrderedDict
from dataclasses import replace
from secrets import token_urlsafe
from threading import Lock

from .parser import MEASURE, Request, normalize, parse

FULL_REQUEST = "Пришлите полную заявку с товаром, количеством и единицей измерения."
CLARIFY = (
    "Уточните изменение. Укажите одно новое количество с единицей или полную заявку."
)
PREFIX = re.compile(
    r"(?:(?:а|тогда|лучше|можно|пусть будет|давай(?:те)?|нужно|надо|хочу|теперь|пожалуйста|"
    r"пересчитай(?:те)?|измени(?:те)?|поменяй(?:те)?|количество|на|до)\b[\s,:]*)*"
)


def updated_request(text: str, previous: Request | None) -> Request:
    message = normalize(text).strip(" \n\t.!?")
    change, separator, old = message.partition(" вместо ")
    try:
        request = parse(change)
    except ValueError as exc:
        raise ValueError(CLARIFY if previous else FULL_REQUEST) from exc

    if "товар" in request.required:
        if separator or re.search(r"\bи\b|[;+\n]", change):
            raise ValueError(CLARIFY)
        return request

    if previous is None:
        raise ValueError(FULL_REQUEST)
    # Допускаем только явную правку количества. Не теряем незнакомые
    # характеристики и названия товаров, приняв их за такую правку.
    measure = MEASURE.search(change)
    if (
        request.unit != previous.unit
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
        if (original.quantity, original.unit) != (previous.quantity, previous.unit):
            raise ValueError(CLARIFY)
    return replace(previous, quantity=request.quantity)


class Sessions:
    def __init__(self, capacity: int = 1000):
        self._capacity = capacity
        self._requests: OrderedDict[str, Request] = OrderedDict()
        self._lock = Lock()

    def update(self, session_id: str | None, text: str) -> tuple[str, Request]:
        with self._lock:
            if session_id is not None and session_id not in self._requests:
                raise ValueError(
                    "Сессия не найдена. " + FULL_REQUEST + " Не передавайте session_id."
                )
            request = updated_request(
                text, self._requests[session_id] if session_id else None
            )
            key = session_id or token_urlsafe(24)
            self._requests[key] = request
            self._requests.move_to_end(key)
            if len(self._requests) > self._capacity:
                self._requests.popitem(last=False)
            return key, request
