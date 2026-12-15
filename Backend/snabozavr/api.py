from typing import Literal

from fastapi import HTTPException
from fastapi_offline import FastAPIOffline
from pydantic import BaseModel, Field

from .catalog import load_catalog
from .matching import Quote, select
from .parser import parse

app = FastAPIOffline(title="Снабозавр", version="1.0")
catalog = load_catalog()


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
        text=body.text,
        requested_quantity=request.quantity,
        unit=request.unit,
        required=request.required,
        replacement=request.replacement,
        status=result.status,
        explanation=result.explanation,
        recommendation=Recommendation.from_quote(best) if best else None,
        alternative=alternative,
    )
