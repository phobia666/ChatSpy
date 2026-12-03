"""Authentication routes and bearer-token middleware for user sessions."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.db import get_database

router = APIRouter(prefix="/auth", tags=["Auth"])

# In-memory user fallback when MONGODB_URI is not configured
_IN_MEMORY_USERS: dict[str, dict[str, Any]] = {}


class AuthCredentials(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    password: str = Field(..., min_length=4, max_length=128)


class UserPublic(BaseModel):
    username: str
    created_at: float


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic


def _hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt_bytes = salt or os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, 100_000)
    return f"{base64.b64encode(salt_bytes).decode()}${base64.b64encode(dk).decode()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        salt_b64, dk_b64 = stored.split("$", 1)
        salt_bytes = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, 100_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_access_token(username: str) -> str:
    payload = {
        "sub": username,
        "iat": int(time.time()),
        "exp": int(time.time()) + settings.AUTH_TOKEN_TTL_SECONDS,
    }
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(
        settings.AUTH_SECRET.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{payload_b64}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        payload_b64, sig_b64 = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token format",
        ) from exc

    expected_sig = hmac.new(
        settings.AUTH_SECRET.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(_b64url_decode(sig_b64), expected_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token signature",
        )

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token payload",
        ) from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired, please log in again",
        )
    return payload


def _get_users_collection():
    db = get_database()
    if db is not None:
        return db["users"]
    return None


def _find_user(username: str) -> Optional[dict[str, Any]]:
    col = _get_users_collection()
    if col is not None:
        return col.find_one({"username": username})
    return _IN_MEMORY_USERS.get(username)


def _save_user(doc: dict[str, Any]) -> None:
    col = _get_users_collection()
    if col is not None:
        col.replace_one({"username": doc["username"]}, doc, upsert=True)
    else:
        _IN_MEMORY_USERS[doc["username"]] = doc


async def get_current_user(authorization: Optional[str] = Header(default=None)) -> UserPublic:
    """FastAPI route middleware/dependency enforcing a valid Bearer session token."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    token = authorization.split(" ", 1)[1].strip()
    payload = decode_access_token(token)
    username = str(payload.get("sub", "")).strip()
    user_doc = _find_user(username)
    if not user_doc:
        # Allow valid signed tokens across in-memory restarts by returning the token subject
        return UserPublic(username=username, created_at=float(payload.get("iat", time.time())))
    return UserPublic(username=user_doc["username"], created_at=float(user_doc["created_at"]))


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(creds: AuthCredentials) -> AuthResponse:
    username = creds.username.strip().lower()
    if not username:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Username is required")
    if _find_user(username) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already exists")

    now = time.time()
    doc = {
        "username": username,
        "password_hash": _hash_password(creds.password),
        "created_at": now,
    }
    _save_user(doc)
    token = create_access_token(username)
    return AuthResponse(access_token=token, user=UserPublic(username=username, created_at=now))


@router.post("/login", response_model=AuthResponse)
async def login(creds: AuthCredentials) -> AuthResponse:
    username = creds.username.strip().lower()
    user_doc = _find_user(username)
    if not user_doc or not _verify_password(creds.password, user_doc["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )
    token = create_access_token(username)
    return AuthResponse(
        access_token=token,
        user=UserPublic(username=username, created_at=float(user_doc["created_at"])),
    )


@router.get("/me", response_model=UserPublic)
async def me(current_user: UserPublic = Depends(get_current_user)) -> UserPublic:
    return current_user


@router.post("/logout")
async def logout() -> dict[str, str]:
    return {"status": "ok"}
