from collections import Counter
from typing import Literal

from fastapi import HTTPException
from fastapi_offline import FastAPIOffline
from pydantic import BaseModel, Field

from .cart import ClarificationNeeded, NoCart, optimize, prepare
from .catalog import load_catalog
from .chat import Sessions
from .matching import Quote, select
from .parser import Request, parse
from .tariffs import TARIFFS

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
    try:
        request = parse(body.text)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    return comparison(body.text, request)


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


class ChatRequest(CompareRequest):
    session_id: str | None = None


class ChatResult(Comparison):
    session_id: str


class ChatClarification(BaseModel):
    status: Literal["clarification"] = "clarification"
    explanation: str
    session_id: str | None


@app.post("/api/v1/chat", summary="Подобрать товар или изменить количество в диалоге")
def chat(body: ChatRequest) -> ChatResult | ChatClarification:
    try:
        session_id, request = sessions.update(body.session_id, body.text)
    except ValueError as exc:
        return ChatClarification(session_id=body.session_id, explanation=str(exc))
    result = comparison(body.text, request)
    return ChatResult(session_id=session_id, **result.model_dump())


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
    goods_rub: float | None = None
    delivery_rub: float | None = None
    total_rub: float | None = None


@app.post("/api/v1/cart", summary="Найти самую дешёвую полную корзину с доставкой")
def cart(body: CartRequest) -> CartResponse:
    try:
        lines = prepare(body.text, catalog)
        selected = optimize(lines)
    except ClarificationNeeded as exc:
        return CartResponse(status="clarification", explanation=str(exc))
    except NoCart as exc:
        return CartResponse(status="no_match", explanation=str(exc))

    items = []
    goods = Counter()
    for line, quote in zip(lines, selected, strict=True):
        goods[quote.offer.supplier_id] += quote.total_rub
        items.append(
            CartItem(
                text=line.text,
                status=line.options.status,
                **Recommendation.from_quote(quote).model_dump(),
            )
        )
    suppliers = []
    for supplier, amount in sorted(goods.items()):
        delivery = TARIFFS[supplier].delivery
        suppliers.append(
            SupplierTotal(
                supplier_id=supplier,
                goods_rub=amount,
                delivery_rub=delivery,
                total_rub=amount + delivery,
            )
        )
    fees = sum(TARIFFS[s].delivery for s in goods)
    return CartResponse(
        status="ok",
        explanation="Минимальная стоимость всех позиций с доставкой.",
        items=items,
        suppliers=suppliers,
        goods_rub=goods.total(),
        delivery_rub=fees,
        total_rub=goods.total() + fees,
    )
