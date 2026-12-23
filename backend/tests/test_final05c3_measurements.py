import importlib.util
from pathlib import Path
import pytest

path=Path(__file__).resolve().parents[2]/'deploy/local-integration/rehearsal_measurements.py'
spec=importlib.util.spec_from_file_location('c3_measurements',path)
measure=importlib.util.module_from_spec(spec)
spec.loader.exec_module(measure)


def payload(message='server-id',room='room',anonymous=True):
    return dict(id=message,communityId=room,isAnonymous=anonymous,author=None,text='synthetic tracking',createdAt='synthetic-time')


def test_zero_samples_are_not_measured():
    assert measure.percentiles([])==dict(status='NOT MEASURED',samples=0,p50=None,p95=None,p99=None)
    assert measure.MESSAGE_EVENT=='community:message'


def test_delivery_before_http_ack_is_reconciled_by_server_id():
    ledger=measure.DeliveryLedger()
    ledger.submit('synthetic','room',{'a','b'},started=1)
    ledger.observe('a',payload(),arrived=1.01)
    ledger.observe('b',payload(),arrived=1.02)
    assert ledger.summary()['actual_deliveries']==0
    ledger.acknowledge('synthetic','server-id',ended=1.03)
    result=ledger.summary(persisted=1)
    assert result['actual_deliveries']==result['expected_deliveries']==2
    assert result['missing_deliveries']==0
    assert result['delivery_ms']['samples']==2
    assert result['delivery_ms']['p95']==pytest.approx(20)


def test_missing_duplicate_and_unauthorized_deliveries_are_distinct():
    ledger=measure.DeliveryLedger(); ledger.submit('synthetic','room',{'a','b'},started=1)
    ledger.acknowledge('synthetic','server-id',ended=1.01)
    ledger.observe('a',payload(),arrived=1.02)
    ledger.observe('a',payload(),arrived=1.03)
    ledger.observe('outsider',payload(),arrived=1.04)
    result=ledger.summary()
    assert (result['actual_deliveries'],result['missing_deliveries'],result['duplicate_deliveries'],result['unauthorized_deliveries'])==(1,1,1,1)


def test_anonymous_payload_never_needs_client_message_id():
    ledger=measure.DeliveryLedger()
    invalid=payload(); invalid['author']={'id':'private-author'}
    with pytest.raises(AssertionError,match='author'): ledger.observe('a',invalid)


def test_all_failures_including_controlled_503_are_counted():
    accounting=measure.RequestAccounting()
    for status,code,failure in [(200,None,None),(503,'FEED_CAPACITY_BUSY',None),(503,'DATABASE_UNAVAILABLE',None),
            (503,'IMAGE_PROCESSING_BUSY',None),(500,None,None),(429,None,None),(403,None,None),
            (None,None,'client_timeout'),(None,None,'connection_failure'),(None,None,'cancelled_request')]:
        accounting.finish(accounting.begin(),'synthetic',status=status,code=code,failure=failure)
    result=accounting.summary()
    assert result['attempted']==10 and result['unsuccessful']==9
    assert result['total_failure_rate']==.9
    assert result['counts']['intentional_overload_503']==1
    assert result['counts']['database_unavailable_503']==1
    assert result['counts']['image_processing_busy_503']==1
