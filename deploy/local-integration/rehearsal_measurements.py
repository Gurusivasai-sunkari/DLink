"""Synthetic client-side accounting. Production event schema is never changed for observability."""
from __future__ import annotations
from collections import Counter
import math
import time

MESSAGE_EVENT = 'community:message'


def percentiles(values):
    if not values:
        return {'status':'NOT MEASURED','samples':0,'p50':None,'p95':None,'p99':None}
    ordered=sorted(values)
    return {'status':'MEASURED','samples':len(ordered),**{
        f'p{p}':ordered[max(0,math.ceil(len(ordered)*p/100)-1)] for p in (50,95,99)}}


class RequestAccounting:
    def __init__(self):
        self.attempted=0
        self.counts=Counter()
        self.latencies=[]
        self.by_operation={}

    def begin(self):
        self.attempted+=1
        return time.monotonic()

    def finish(self, started, operation, *, status=None, code=None, failure=None):
        elapsed=(time.monotonic()-started)*1000
        self.latencies.append(elapsed)
        self.by_operation.setdefault(operation,[]).append(elapsed)
        if failure:
            category=failure
        elif status is not None and 200<=status<300:
            category='success'
        elif status==503:
            category={'FEED_CAPACITY_BUSY':'intentional_overload_503',
                      'DATABASE_CAPACITY_BUSY':'intentional_overload_503',
                      'DATABASE_UNAVAILABLE':'database_unavailable_503',
                      'MEDIA_STORAGE_UNAVAILABLE':'storage_unavailable_503',
                      'IMAGE_PROCESSING_BUSY':'image_processing_busy_503'}.get(code,'unclassified_503')
        elif status==500: category='unexpected_http_500'
        elif status==429: category='rate_limit_429'
        elif status in (401,403): category='authorization_denial'
        else: category='other_unsuccessful_http'
        self.counts[category]+=1
        return elapsed

    def summary(self):
        unsuccessful=self.attempted-self.counts['success']
        return {'attempted':self.attempted,'successful':self.counts['success'],
                'unsuccessful':unsuccessful,'total_failure_rate':unsuccessful/self.attempted if self.attempted else None,
                'counts':{name:self.counts[name] for name in (
                    'success','intentional_overload_503','database_unavailable_503','image_processing_busy_503',
                    'storage_unavailable_503','unclassified_503','unexpected_http_500','rate_limit_429','client_timeout','connection_failure',
                    'cancelled_request','authorization_denial','other_unsuccessful_http')},
                'http_ms':percentiles(self.latencies),
                'operations_ms':{name:percentiles(v) for name,v in self.by_operation.items()}}


class DeliveryLedger:
    def __init__(self):
        self.submitted=0
        self.acknowledged=0
        self.pending=[]
        self.messages={}
        self.tracking={}
        self.delivered=set()
        self.duplicates=0
        self.unauthorized=0
        self.latencies=[]
        self.ack_latencies=[]

    def submit(self, tracking, room, recipients, *, started=None):
        self.submitted+=1
        if tracking not in self.tracking:
            self.tracking[tracking]={'room':room,'recipients':set(recipients),
                                     'started':time.monotonic() if started is None else started}

    def acknowledge(self, tracking, message_id, *, ended=None):
        self.acknowledged+=1
        meta=self.tracking[tracking]
        self.ack_latencies.append(((time.monotonic() if ended is None else ended)-meta['started'])*1000)
        self.bind_persisted(tracking,message_id)

    def bind_persisted(self, tracking, message_id):
        self.messages.setdefault(message_id,self.tracking[tracking])
        pending,self.pending=self.pending,[]
        for recipient,payload,arrived in pending:
            self.observe(recipient,payload,arrived=arrived)

    def observe(self, recipient, payload, *, arrived=None):
        required={'id','communityId','isAnonymous','author','text','createdAt'}
        if not isinstance(payload,dict) or not required.issubset(payload):
            raise AssertionError('Production chat payload contract is invalid.')
        if payload['isAnonymous'] and (payload['author'] is not None or {'authorId','userId'} & payload.keys()):
            raise AssertionError('Anonymous broadcast exposes an author.')
        arrived=time.monotonic() if arrived is None else arrived
        meta=self.messages.get(payload['id'])
        if meta is None:
            if len(self.pending)>=10000:
                raise AssertionError('Pending-event safety bound exceeded.')
            self.pending.append((recipient,payload,arrived))
            return
        if payload['communityId']!=meta['room'] or recipient not in meta['recipients']:
            self.unauthorized+=1
            return
        key=(payload['id'],recipient)
        if key in self.delivered:
            self.duplicates+=1
            return
        self.delivered.add(key)
        self.latencies.append((arrived-meta['started'])*1000)

    def summary(self, *, persisted=None):
        expected=sum(len(meta['recipients']) for meta in self.messages.values())
        return {'event':MESSAGE_EVENT,'messages_submitted':self.submitted,
                'messages_acknowledged':self.acknowledged,'persisted_messages':persisted,
                'expected_deliveries':expected,'actual_deliveries':len(self.delivered),
                'missing_deliveries':expected-len(self.delivered),'duplicate_deliveries':self.duplicates,
                'unauthorized_deliveries':self.unauthorized,'unmatched_buffered_events':len(self.pending),
                'http_ack_ms':percentiles(self.ack_latencies),'delivery_ms':percentiles(self.latencies)}
