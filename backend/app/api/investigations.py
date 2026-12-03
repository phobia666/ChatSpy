"""User-scoped investigations routes protected by authentication middleware."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.api.auth import UserPublic, get_current_user
from app.core.db import get_database

router = APIRouter(prefix="/investigations", tags=["Investigations"])

# In-memory per-user investigation store: {username: {investigation_id: dict}}
_IN_MEMORY_INVESTIGATIONS: dict[str, dict[str, dict[str, Any]]] = {}


class InvestigationPayload(BaseModel):
    id: str = Field(..., min_length=1)
    incident_id: str = Field(..., min_length=1)
    title: str
    analyst: str
    is_mine: bool = True
    status: str = "in_progress"
    question_count: int = 0
    last_activity: str
    questions: list[dict[str, Any]] = Field(default_factory=list)


def _get_collection():
    db = get_database()
    if db is not None:
        return db["user_investigations"]
    return None


@router.get("")
async def list_user_investigations(
    current_user: UserPublic = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """Return only investigations belonging to the authenticated user."""
    col = _get_collection()
    if col is not None:
        docs = list(col.find({"owner": current_user.username}, {"_id": 0, "owner": 0}))
        return sorted(docs, key=lambda d: d.get("last_activity", ""), reverse=True)

    user_map = _IN_MEMORY_INVESTIGATIONS.get(current_user.username, {})
    return sorted(user_map.values(), key=lambda d: d.get("last_activity", ""), reverse=True)


@router.post("")
async def save_user_investigation(
    payload: InvestigationPayload,
    current_user: UserPublic = Depends(get_current_user),
) -> dict[str, Any]:
    """Create or update an investigation scoped strictly to the authenticated user."""
    doc = payload.model_dump()
    doc["analyst"] = current_user.username
    doc["is_mine"] = True

    col = _get_collection()
    if col is not None:
        stored = {**doc, "owner": current_user.username}
        col.replace_one({"owner": current_user.username, "id": payload.id}, stored, upsert=True)
    else:
        user_map = _IN_MEMORY_INVESTIGATIONS.setdefault(current_user.username, {})
        user_map[payload.id] = doc

    return doc


@router.delete("/{investigation_id}")
async def delete_user_investigation(
    investigation_id: str,
    current_user: UserPublic = Depends(get_current_user),
) -> dict[str, str]:
    """Delete a single investigation belonging to the authenticated user."""
    col = _get_collection()
    if col is not None:
        col.delete_one({"owner": current_user.username, "id": investigation_id})
    else:
        user_map = _IN_MEMORY_INVESTIGATIONS.get(current_user.username)
        if user_map is not None:
            user_map.pop(investigation_id, None)
    return {"status": "deleted", "id": investigation_id}


@router.delete("")
async def clear_user_investigations(
    current_user: UserPublic = Depends(get_current_user),
) -> dict[str, str]:
    """Clear all investigations belonging to the authenticated user."""
    col = _get_collection()
    if col is not None:
        col.delete_many({"owner": current_user.username})
    else:
        _IN_MEMORY_INVESTIGATIONS[current_user.username] = {}
    return {"status": "cleared"}
