import re
from typing import Literal
from fastapi import APIRouter, Depends, Request
from pydantic import Field, field_validator
from ..schemas import StrictModel
from ..services.auth import (
    PartnerIdentity,
    issue_partner_token,
    require_partner,
    verify_passcode,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class LoginRequest(StrictModel):
    partner_name: str = Field(min_length=2, max_length=100)
    partner_email: str = Field(min_length=3, max_length=254)
    passcode: str = Field(min_length=1, max_length=200)

    @field_validator("partner_name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Partner name must be at least 2 characters")
        return cleaned

    @field_validator("partner_email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = value.strip()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Valid partner email is required")
        return cleaned


class LoginResponse(StrictModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    partner: PartnerIdentity


@router.post("/login", response_model=LoginResponse)
async def login(body: LoginRequest, request: Request):
    settings = request.app.state.settings
    verify_passcode(body.passcode, settings)
    token, expires_in = issue_partner_token(body.partner_name, body.partner_email, settings)
    return LoginResponse(
        access_token=token,
        expires_in=expires_in,
        partner=PartnerIdentity(name=body.partner_name, email=body.partner_email),
    )


@router.get("/me", response_model=PartnerIdentity)
async def me(partner: PartnerIdentity = Depends(require_partner)):
    return partner
