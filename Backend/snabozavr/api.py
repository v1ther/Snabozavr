from dataclasses import replace
from decimal import Decimal
from math import isfinite
from typing import Literal

from fastapi import HTTPException, Response
from fastapi import Request as HTTPRequest
from fastapi_offline import FastAPIOffline
from pydantic import BaseModel, Field, field_validator

from .cart import CartTotals, ClarificationNeeded, Line, NoCart, optimize, prepare, split_lines
from .catalog import load_catalog
from .chat import Sessions
from .export import order_csv
from .matching import MatchStatus, Quote, candidates, price_order, select
from .parser import Request, parse
from .supplier_comparison import SupplierComparison, explain_swap

app = FastAPIOffline(title="Снабозавр", version="1.0")
catalog = load_catalog()
sessions = Sessions()


class CompareRequest(BaseModel):
    text: str = Field(
        min_length=1, max_length=2000, examples=["750 г сливочного масла 82,5%"]
    )


class Recommendation(BaseModel):
    offer_id: str
    name: str
    supplier_id: str
    pack_quantity: float
    pack_price_rub: float
    stock_packs: int
    packs: int
    quantity: float
    unit: str
    surplus: float
    total_rub: float

    @classmethod
    def from_quote(cls, quote: Quote):
        offer = quote.offer
        return cls(
            offer_id=offer.offer_id,
            name=offer.name,
            supplier_id=offer.supplier_id,
            pack_quantity=offer.pack_quantity,
            pack_price_rub=offer.pack_price_rub,
            stock_packs=offer.stock_packs,
            packs=quote.packs,
            quantity=quote.quantity,
            unit=offer.base_unit,
            surplus=quote.surplus,
            total_rub=quote.total_rub,
        )


class Alternative(Recommendation):
    extra_rub: float
    surplus_reduction: float


class Comparison(BaseModel):
    text: str
    requested_quantity: float
    unit: str
    required: dict[str, str]
    replacement: dict[str, str]
    status: Literal["exact", "analog", "no_match"]
    explanation: str
    recommendation: Recommendation | None
    alternative: Alternative | None


@app.post("/api/v1/compare", summary="Сравнить предложения для одной заявки")
def compare(body: CompareRequest) -> Comparison:
    return comparison(body.text, parse_request(body.text))


def parse_request(text: str) -> Request:
    try:
        return parse(text)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def comparison(text: str, request: Request) -> Comparison:
    result = select(request, catalog)
    best, other = result.best, result.alternative
    alternative = None
    if best and other:
        alternative = Alternative(
            **Recommendation.from_quote(other).model_dump(),
            extra_rub=other.total_rub - best.total_rub,
            surplus_reduction=best.surplus - other.surplus,
        )
    return Comparison(
        text=text,
        requested_quantity=request.quantity,
        unit=request.unit,
        required=request.required,
        replacement=request.replacement,
        status=result.status,
        explanation=result.explanation,
        recommendation=Recommendation.from_quote(best) if best else None,
        alternative=alternative,
    )


BaseUnit = Literal["kg", "l", "pcs"]


class XrayRequest(CompareRequest, extra="forbid"):
    unit: BaseUnit = Field(description="Базовая единица исходной позиции")
    trial_quantity: Decimal = Field(
        gt=0, max_digits=18, allow_inf_nan=False, examples=[0.9],
        description="Пробное количество в базовой единице заявки (кг, л или шт.).",
    )

    @field_validator("trial_quantity", mode="before", json_schema_input_type=int | float)
    @classmethod
    def validate_number(cls, value):
        if type(value) not in (int, float) or (isinstance(value, float) and not isfinite(value)):
            raise HTTPException(422, "Передайте конечное положительное число в trial_quantity.")
        return value


class XrayResult(BaseModel):
    text: str
    trial_quantity: float
    unit: BaseUnit
    status: MatchStatus
    explanation: str
    recommendation: Recommendation | None
    alternatives: list[Recommendation]


@app.post("/api/v1/xray/compare", summary="Пробный подбор одной позиции без доставки")
def xray_compare(body: XrayRequest) -> XrayResult:
    if len(split_lines(body.text)) != 1:
        raise HTTPException(422, "Для пробного пересчёта передайте одну позицию.")
    original = parse_request(body.text)
    if "товар" not in original.required:
        raise HTTPException(422, "Уточните товар в исходной позиции.")
    if body.unit != original.unit:
        raise HTTPException(422, f"Для этой позиции передайте unit={original.unit}.")
    if original.unit == "pcs" and body.trial_quantity != body.trial_quantity.to_integral_value():
        raise HTTPException(422, "Укажите целое число штук.")
    trial = replace(original, quantity=body.trial_quantity)
    options = candidates(trial, catalog)
    offers = [
        Recommendation.from_quote(quote)
        for quote in sorted(options.quotes, key=price_order)
    ]
    return XrayResult(
        text=body.text,
        trial_quantity=trial.quantity,
        unit=trial.unit,
        status=options.status,
        explanation=options.explanation,
        recommendation=offers[0] if offers else None,
        alternatives=offers[1:],
    )


class ChatRequest(CompareRequest):
    session_id: str | None = None


class ChatResult(Comparison):
    session_id: str
    request_text: str = Field(description="Полная заявка для повтора и экспорта")


class ChatClarification(BaseModel):
    status: Literal["clarification"] = "clarification"
    explanation: str
    session_id: str | None


@app.post("/api/v1/chat", summary="Подобрать товар или изменить количество в диалоге")
def chat(body: ChatRequest) -> ChatResult | ChatClarification:
    try:
        session_id, order = sessions.update(body.session_id, body.text)
    except ValueError as exc:
        return ChatClarification(session_id=body.session_id, explanation=str(exc))
    result = comparison(body.text, order.request)
    return ChatResult(
        session_id=session_id, request_text=order.request_text, **result.model_dump()
    )


class CartRequest(BaseModel):
    text: str = Field(
        min_length=1,
        max_length=2000,
        examples=["12 л пастеризованного молока 3,2% и 45 куриных яиц С1"],
    )


class CartItem(Recommendation):
    text: str
    status: Literal["exact", "analog"]


class SupplierTotal(BaseModel):
    supplier_id: str
    goods_rub: float
    delivery_rub: float
    total_rub: float


class CartResponse(BaseModel):
    status: Literal["ok", "no_match", "clarification"]
    explanation: str
    items: list[CartItem] = Field(default_factory=list)
    suppliers: list[SupplierTotal] = Field(default_factory=list)
    why_not: SupplierComparison | None = None
    goods_rub: float | None = None
    delivery_rub: float | None = None
    total_rub: float | None = None


def plan_cart(text: str) -> tuple[list[Line], tuple[Quote, ...], CartTotals]:
    lines = prepare(text, catalog)
    selected = optimize(lines)
    return lines, selected, CartTotals.from_quotes(selected)


@app.post("/api/v1/cart", summary="Найти самую дешёвую полную корзину с доставкой")
def cart(body: CartRequest) -> CartResponse:
    try:
        lines, selected, totals = plan_cart(body.text)
    except ClarificationNeeded as exc:
        return CartResponse(status="clarification", explanation=str(exc))
    except NoCart as exc:
        return CartResponse(status="no_match", explanation=str(exc))

    items = []
    for line, quote in zip(lines, selected, strict=True):
        items.append(
            CartItem(
                text=line.text,
                status=line.options.status,
                **Recommendation.from_quote(quote).model_dump(),
            )
        )
    suppliers = []
    for supplier, amount in sorted(totals.goods.items()):
        delivery = totals.delivery[supplier]
        suppliers.append(
            SupplierTotal(
                supplier_id=supplier,
                goods_rub=amount,
                delivery_rub=delivery,
                total_rub=amount + delivery,
            )
        )
    return CartResponse(
        status="ok",
        explanation="Минимальная стоимость всех позиций с доставкой.",
        items=items,
        suppliers=suppliers,
        why_not=explain_swap(lines, selected, totals),
        goods_rub=totals.goods_rub,
        delivery_rub=totals.delivery_rub,
        total_rub=totals.total_rub,
    )


class CompareExportRequest(CompareRequest, extra="forbid"):
    offer_id: str | None = None


class CartExportRequest(CartRequest, extra="forbid"):
    pass


CSV_RESPONSES = {
    200: {
        "description": "Файл CSV в кодировке UTF-8 с BOM",
        # Swagger UI декодирует text/csv как текст и удаляет BOM при скачивании.
        # Первым предлагаем побайтовое скачивание того же CSV.
        "content": {
            "application/octet-stream": {
                "schema": {"type": "string", "format": "binary"}
            },
            "text/csv": {"schema": {"type": "string", "format": "binary"}},
        },
    },
    422: {
        "description": "Неверная заявка или невозможно подобрать полный заказ",
        "content": {
            "application/json": {"schema": {"type": "object", "required": ["detail"]}}
        },
    },
}


def download(request: HTTPRequest, content: bytes, filename: str) -> Response:
    binary = request.headers.get("accept", "").lower() == "application/octet-stream"
    return Response(
        content=content,
        media_type="application/octet-stream" if binary else "text/csv",
        headers={
            "Vary": "Accept",
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


@app.post(
    "/api/v1/compare/export.csv",
    summary="Скачать выбранное предложение",
    response_class=Response,
    responses=CSV_RESPONSES,
)
def export_compare(body: CompareExportRequest, request: HTTPRequest) -> Response:
    result = select(parse_request(body.text), catalog)
    if result.best is None:
        raise HTTPException(422, result.explanation)
    choice = result.best
    if body.offer_id is not None and body.offer_id != choice.offer.offer_id:
        choice = result.alternative
        if choice is None or choice.offer.offer_id != body.offer_id:
            raise HTTPException(422, "Выбранное предложение недоступно для этой заявки. Повторите подбор.")
    return download(request, order_csv((choice,)), "snabozavr-compare.csv")


@app.post(
    "/api/v1/cart/export.csv",
    summary="Скачать полную корзину с доставкой",
    response_class=Response,
    responses=CSV_RESPONSES,
)
def export_cart(body: CartExportRequest, request: HTTPRequest) -> Response:
    try:
        _, selected, totals = plan_cart(body.text)
    except (ClarificationNeeded, NoCart) as exc:
        raise HTTPException(422, str(exc)) from exc
    return download(request, order_csv(selected, totals), "snabozavr-cart.csv")
