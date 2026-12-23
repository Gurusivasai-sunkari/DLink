from types import SimpleNamespace
import pytest
from app.core.config import get_settings
from app.middleware.rate_limit import _extract_client_ip


def test_only_explicit_proxy_peers_can_supply_forwarded_addresses(monkeypatch):
    monkeypatch.setenv('TRUST_PROXY_HEADERS','true')
    monkeypatch.setenv('TRUSTED_PROXY_CIDRS','10.7.0.2/32')
    monkeypatch.setenv('TRUSTED_PROXY_HOPS','1')
    get_settings.cache_clear()
    try:
        request=lambda peer,xff:SimpleNamespace(client=SimpleNamespace(host=peer),headers={'x-forwarded-for':xff})
        assert _extract_client_ip(request('198.51.100.1','192.0.2.1'))=='198.51.100.1'
        assert _extract_client_ip(request('10.7.0.2','spoof, 192.0.2.1'))=='192.0.2.1'
        assert _extract_client_ip(request('10.7.0.2','spoof, 192.0.2.2'))=='192.0.2.2'
    finally: get_settings.cache_clear()


def test_unrestricted_proxy_trust_is_rejected(monkeypatch):
    monkeypatch.setenv('TRUSTED_PROXY_CIDRS','0.0.0.0/0')
    get_settings.cache_clear()
    try:
        with pytest.raises(ValueError,match='Unrestricted'): get_settings()
    finally: get_settings.cache_clear()
