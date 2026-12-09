import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import ContractorBrief, Email, RoleCode


class RegisterIn(BaseModel):
    email: Email
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    pd_consent: bool


class LoginIn(BaseModel):
    email: Email
    password: str = Field(min_length=1, max_length=128)


class MeOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone: str | None
    role: RoleCode
    contractor: ContractorBrief | None
    notify_in_bot: bool
    must_change_password: bool
    pd_consent_at: datetime | None
    pd_policy_version: str | None


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: MeOut


class MePatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    notify_in_bot: bool | None = None
    pd_consent: bool | None = None


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
