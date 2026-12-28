import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager

import socketio
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, OperationalError
from botocore.exceptions import BotoCoreError, ClientError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import admin, auth, communities, events, fun_zone, media, posts, reports, study, users
from app.core.config import get_settings
from app.core.metrics import runtime_metrics
from app.database.session import check_database_readiness, get_pool_stats, get_session_factory, reset_engine_cache
from app.integrations.realtime.socketio_server import (
    graceful_shutdown_socketio,
    set_socketio_event_loop,
    sio,
    start_realtime_control_listener,
    stop_realtime_control_listener,
)
from app.integrations.redis_client import check_redis_readiness, close_redis_clients
from app.integrations.storage.registry import get_media_storage
from app.integrations.storage.s3_compatible import close_s3_clients
from app.moderation.pipeline import moderation_pipeline
from app.services.feed_admission import HeavyFeedAdmissionMiddleware

logger = logging.getLogger("dlink")


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    app_instance.state.shutting_down = False
    set_socketio_event_loop(asyncio.get_running_loop())
    # Privileged provisioning is operator-only. Startup never queries or mutates accounts.
    try:
        try:
            start_realtime_control_listener()
        except Exception as exc:
            raise RuntimeError(f"Realtime startup failed ({type(exc).__name__}).") from None
        # Warm up ML moderation once per worker outside test runs so the first student
        # write request never pays the joblib cold-load penalty.
        if get_settings().environment.strip().lower() != "test":
            import anyio

            try:
                await anyio.to_thread.run_sync(moderation_pipeline.warmup)
            except Exception as exc:
                logger.warning("ML moderation startup warmup skipped (%s)", type(exc).__name__)
        yield
    finally:
        app_instance.state.shutting_down = True
        try:
            await asyncio.wait_for(stop_realtime_control_listener(), timeout=2.0)
        except Exception as exc:
            logger.warning("Realtime control shutdown failed (%s)", type(exc).__name__)
            pass
        try:
            await asyncio.wait_for(graceful_shutdown_socketio(), timeout=5.0)
        except Exception as exc:
            logger.warning("Socket shutdown failed (%s)", type(exc).__name__)
            pass
        try:
            await asyncio.wait_for(close_redis_clients(), timeout=2.0)
        except Exception as exc:
            logger.warning("Redis shutdown failed (%s)", type(exc).__name__)
            pass
        try:
            close_s3_clients()
        finally:
            set_socketio_event_loop(None)
            try:
                print(json.dumps({"event": "shutdown_resource_summary", "pool": get_pool_stats(initialize=False)}))
            finally:
                reset_engine_cache()


def create_fastapi_app() -> FastAPI:
    settings = get_settings()
    is_prod = settings.is_production

    app = FastAPI(
        title="DLink SRM AP API",
        version="1.0.0",
        description="Python FastAPI backend for DLink (SRM AP digital campus platform).",
        lifespan=lifespan,
        debug=False,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

    @app.middleware("http")
    async def security_and_logging_middleware(request: Request, call_next):
        started = time.monotonic()
        request.state.req_started_monotonic = started
        runtime_metrics.inc_in_flight()
        try:
            response = await call_next(request)
        except Exception as exc:
            # Exception text/SQL parameters can contain credentials or private user content.
            logger.error("Unhandled request failure (%s) on %s", type(exc).__name__, request.method)
            response = JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={"error": "Internal server error."},
            )
        finally:
            runtime_metrics.dec_in_flight()
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
        # Respect any Cache-Control set by a route (e.g. media); default to no-store.
        response.headers.setdefault("Cache-Control", "no-store")
        if is_prod:
            response.headers["Strict-Transport-Security"] = (
                "max-age=63072000; includeSubDomains"
            )
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; frame-ancestors 'none'"
            )
        elapsed_ms = round((time.monotonic() - started) * 1000, 1)
        route_obj = request.scope.get("route")
        route_path = getattr(route_obj, "path", None) or request.url.path
        route_key = f"{request.method} {route_path}"
        error_code = response.headers.get("X-DLink-Error-Code")
        runtime_metrics.record_request(
            response.status_code,
            elapsed_ms,
            route_key=route_key,
            error_code=error_code,
        )
        if settings.environment != "test" and (
            not is_prod or response.status_code >= 400 or elapsed_ms >= 500.0
        ):
            print(
                json.dumps(
                    {
                        "method": request.method,
                        "path": request.url.path,
                        "status": response.status_code,
                        "ms": elapsed_ms,
                    }
                )
            )
        return response

    # Register CORSMiddleware AFTER security_and_logging_middleware so CORS is outermost
    # and attaches Access-Control-Allow-Origin even on 500 error responses.
    app.add_middleware(
        HeavyFeedAdmissionMiddleware,
        gate_provider=lambda: posts._HEAVY_FEED_SEMAPHORE,
        wait_provider=lambda: posts._HEAVY_FEED_WAIT_SECONDS,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.frontend_url],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
        expose_headers=["Retry-After", "X-DLink-Error-Code"],
        max_age=600,
    )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(_req: Request, exc: StarletteHTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.detail, "detail": exc.detail},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_req: Request, exc: RequestValidationError):
        # Strip "input"/"ctx" so submitted values (e.g. passwords) are never echoed back.
        safe_errors = [
            {"loc": list(err.get("loc", [])), "msg": err.get("msg"), "type": err.get("type")}
            for err in exc.errors()
        ]
        parts: list[str] = []
        for err in safe_errors:
            loc = [str(x) for x in err["loc"] if x != "body"]
            field = ".".join(loc)
            msg = str(err.get("msg") or "Invalid value").removeprefix("Value error, ")
            parts.append(f"{field}: {msg}" if field else msg)
        summary = "; ".join(parts) if parts else "Invalid request payload."
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error": summary, "detail": safe_errors},
        )

    @app.exception_handler(IntegrityError)
    async def integrity_exception_handler(_req: Request, _exc: IntegrityError):
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={"error": "Duplicate record violates unique constraint."},
        )

    @app.exception_handler(OperationalError)
    async def operational_exception_handler(req: Request, exc: OperationalError):
        orig = getattr(exc, "orig", None)
        sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        logger.warning(
            "Database OperationalError on %s %s (orig=%s sqlstate=%s)",
            req.method,
            req.url.path,
            type(orig).__name__ if orig is not None else "unknown",
            sqlstate or "none",
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"error": "Database is currently unreachable."},
            headers={"Retry-After": "1", "X-DLink-Error-Code": "DATABASE_UNAVAILABLE"},
        )

    @app.exception_handler(BotoCoreError)
    @app.exception_handler(ClientError)
    async def storage_exception_handler(_req: Request, exc: Exception):
        logger.warning("Media storage operation unavailable (%s)", type(exc).__name__)
        return JSONResponse(status_code=503, content={"error": "Media storage is temporarily unavailable."},
                            headers={"Retry-After": "3", "X-DLink-Error-Code": "MEDIA_STORAGE_UNAVAILABLE"})

    @app.get("/api/health/live", tags=["System"])
    async def liveness_check():
        return {"ok": True, "service": "dlink-fastapi-backend"}

    if not is_prod:
        @app.get("/api/health/metrics", tags=["System"])
        async def metrics_check():
            import anyio

            limiter = anyio.to_thread.current_default_thread_limiter()
            stats = limiter.statistics()
            from app.services.feed_cache import get_fragment_cache_stats, get_global_for_you_pool_stats

            return {
                "runtime": runtime_metrics.snapshot(),
                "pool": get_pool_stats(),
                "cache": {
                    "fragments": get_fragment_cache_stats(),
                    "forYouPool": get_global_for_you_pool_stats(),
                },
                "threads": {
                    "borrowed": stats.borrowed_tokens,
                    "total": stats.total_tokens,
                    "tasksWaiting": stats.tasks_waiting,
                },
            }

    @app.get("/api/health/ready", tags=["System"])
    def readiness_check(request: Request):
        if getattr(request.app.state, "shutting_down", False):
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"ok": False, "service": "dlink-fastapi-backend", "status": "shutting_down"},
                headers={"Retry-After": "1", "X-DLink-Error-Code": "SERVER_SHUTTING_DOWN"},
            )
        database = check_database_readiness()
        if database == "schema_incompatible":
            return JSONResponse(
                status_code=503,
                content={"ok": False, "service": "dlink-fastapi-backend", "database": "connected", "schema": "incompatible"},
                headers={"Retry-After": "1", "X-DLink-Error-Code": "SCHEMA_INCOMPATIBLE"},
            )
        if database != "connected":
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"ok": False, "service": "dlink-fastapi-backend", "database": database},
                headers={"Retry-After": "1", "X-DLink-Error-Code": "DATABASE_UNAVAILABLE"},
            )
        redis_required = settings.realtime_manager == "redis" or settings.rate_limit_backend == "redis"
        if redis_required:
            redis_status = check_redis_readiness()
            if redis_status != "connected":
                return JSONResponse(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    content={
                        "ok": False,
                        "service": "dlink-fastapi-backend",
                        "database": database,
                        "redis": redis_status,
                    },
                )
            return {
                "ok": True,
                "service": "dlink-fastapi-backend",
                "database": database,
                "redis": redis_status,
                "schema": "compatible",
            }
        return {"ok": True, "service": "dlink-fastapi-backend", "database": database, "schema": "compatible"}

    @app.get("/api/health", tags=["System"])
    def health_check():
        database = check_database_readiness()
        if is_prod:
            return {
                "ok": True,
                "service": "dlink-fastapi-backend",
                "database": database,
            }
        storage = get_media_storage()
        return {
            "ok": True,
            "service": "dlink-fastapi-backend",
            "campus": "SRM AP",
            "database": database,
            "storage": storage.provider_name if storage.is_configured() else "not_configured",
            "videoStreamEnabled": settings.video_stream_enabled,
        }

    app.include_router(auth.router)
    app.include_router(users.router)
    app.include_router(posts.router)
    app.include_router(communities.router)
    app.include_router(study.router)
    app.include_router(events.router)
    app.include_router(fun_zone.router)
    app.include_router(media.router)
    app.include_router(reports.router)
    app.include_router(admin.router)

    return app


fastapi_app = create_fastapi_app()
app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)
