"""Reads the shopper from the login token the users service signed."""

from dataclasses import dataclass

import jwt
from fastapi import Request

from app.errors import ApiError

ISSUER = "octobazaar-users"


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str
    token: str


def current_user(request: Request) -> CurrentUser:
    header = request.headers.get("authorization", "")
    token = ""
    if header.startswith("Bearer "):
        # "Bearer " with nothing after it carries no token, so it counts as none.
        token = header.removeprefix("Bearer ").strip()
    if not token:
        raise ApiError(401, "Log in first")

    try:
        claims = jwt.decode(
            token,
            request.app.state.settings.jwt_secret,
            algorithms=["HS256"],
            issuer=ISSUER,
            options={"require": ["sub", "exp"]},
        )
    except jwt.PyJWTError:
        raise ApiError(401, "Your login has expired or is not valid, log in again")

    return CurrentUser(id=str(claims["sub"]), email=claims.get("email", ""), token=token)
