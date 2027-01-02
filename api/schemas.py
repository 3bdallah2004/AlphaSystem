from pydantic import BaseModel, ConfigDict, Field
from pydantic import field_validator


class AuthProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(max_length=80)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("display_name cannot be blank")
        return value


class PasswordLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class PasswordRecovery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=64)
    recovery_code: str = Field(min_length=1, max_length=64)
    new_password: str = Field(min_length=1, max_length=256)


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class CaseCreate(BaseModel):
    case_text: str = Field(min_length=20)

    @field_validator("case_text")
    @classmethod
    def validate_case_text(cls, value):
        if len(value.strip()) < 20:
            raise ValueError("case_text must contain at least 20 non-whitespace characters")
        return value


class CasePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_name: str | None = None
    case_number: str | None = None
    case_type: str | None = None
    location: str | None = None
    date: str | None = None
    case_text: str | None = None
    latitude: float | None = None
    longitude: float | None = None

    @field_validator("case_text")
    @classmethod
    def validate_optional_case_text(cls, value):
        if value is not None and len(value.strip()) < 20:
            raise ValueError("case_text must contain at least 20 non-whitespace characters")
        return value
