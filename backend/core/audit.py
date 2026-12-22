import logging

from .models import AuditLog

logger = logging.getLogger("scoutai.audit")


def client_ip(request):
    """The connecting address as Django sees it.

    Behind the production reverse proxy this is the proxy's address unless the proxy
    is configured to pass the real one; X-Forwarded-For is not trusted here because
    clients can forge it.
    """
    if request is None:
        return None
    return request.META.get("REMOTE_ADDR") or None


def record_audit_event(*, action, actor=None, organization=None, target=None, metadata=None, request=None):
    """Write one AuditLog row and a matching log line.

    `target` is any model instance; its class name and primary key are stored.
    Never pass secrets, tokens or customer personal data in `metadata`.
    """
    entry = AuditLog.objects.create(
        action=action,
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        organization=organization,
        target_type=type(target).__name__ if target is not None else "",
        target_id=str(target.pk) if target is not None else "",
        metadata=metadata or {},
        ip_address=client_ip(request),
    )
    logger.info(
        "audit action=%s actor=%s organization=%s target=%s:%s",
        action,
        entry.actor_id,
        entry.organization_id,
        entry.target_type,
        entry.target_id,
    )
    return entry
