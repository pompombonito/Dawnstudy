"""Dawnstudy desktop handoff routes; Google login stays in the normal browser."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from desktop_handoff import DesktopHandoffs, HandoffError


class Start(BaseModel):
    challenge: str = Field(pattern=r"^[0-9a-f]{64}$")


class Approval(BaseModel):
    request_id: str = Field(pattern=r"^[0-9a-f]{64}$")


class Redeem(Approval):
    verifier: str = Field(pattern=r"^[0-9a-f]{64}$")


def create_desktop_router(authenticated_user, find_user, auth_response, storage_error, storage_http_error, is_allowed_email):
    router = APIRouter(prefix="/api/auth/desktop", tags=["desktop-auth"])
    handoffs = DesktopHandoffs()
    headers = {"Cache-Control": "no-store", "Pragma": "no-cache"}

    def fail(exc):
        raise HTTPException(exc.status, exc.detail, headers=headers) from exc

    @router.post("/start")
    def start(body: Start):
        try:
            key = handoffs.start(body.challenge)
            return JSONResponse({"request_id": key, "expires_in": handoffs.ttl}, headers=headers)
        except HandoffError as exc:
            fail(exc)

    @router.post("/approve")
    def approve(body: Approval, user=Depends(authenticated_user)):
        try:
            handoffs.approve(body.request_id, user["user_id"])
            return JSONResponse({"approved": True}, headers=headers)
        except HandoffError as exc:
            fail(exc)

    @router.post("/redeem")
    def redeem(body: Redeem):
        try:
            user_id = handoffs.redeem(body.request_id, body.verifier)
            if user_id is None:
                return JSONResponse({"status": "pending"}, status_code=202, headers=headers)
            user = find_user(user_id)
            if not user or not is_allowed_email(user.get("email", "")):
                raise HTTPException(401, "Account unavailable. Sign in again.", headers=headers)
            return JSONResponse(auth_response(user), headers=headers)
        except HandoffError as exc:
            fail(exc)
        except storage_error as exc:
            raise storage_http_error(exc) from exc

    return router
