"""Evaluation harness routes (/api/evals)."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select

from ..models import eval_runs
from ..schemas import StrictModel
from ..services.auth import PartnerIdentity, require_partner
from ..services.eval_runner import EvalRunRecord, run_evaluation_suite

router = APIRouter(prefix="/api/evals", tags=["evals"])


class EvalHistoryResponse(StrictModel):
    latest: EvalRunRecord | None
    history: list[EvalRunRecord]


@router.get("", response_model=EvalHistoryResponse)
async def list_evals(request: Request, limit: int = Query(10, ge=1, le=50)):
    async with request.app.state.engine.connect() as conn:
        rows = (
            await conn.execute(
                select(eval_runs)
                .order_by(eval_runs.c.created_at.desc(), eval_runs.c.id.desc())
                .limit(limit)
            )
        ).mappings().all()
    history = [EvalRunRecord.model_validate(dict(r)) for r in rows]
    return EvalHistoryResponse(latest=history[0] if history else None, history=history)


@router.post("/run", response_model=EvalRunRecord)
async def trigger_eval_run(
    request: Request,
    partner: PartnerIdentity = Depends(require_partner),
):
    triggered_by = f"{partner.name} <{partner.email}>"
    try:
        return await run_evaluation_suite(request.app.state.engine, triggered_by)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Evaluation harness failed to execute on the backend.",
        ) from None
