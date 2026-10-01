import pytest

from app import analysis, kafka_bus

RESULT = {"invoice_id": 12, "riskScore": 10, "riskLevel": "LOW", "flags": [],
          "compliance": {"passed": True, "issues": []}, "summary": "s", "model": "mock:rules"}


def test_event_id_is_deterministic_per_source_event():
    a = analysis.envelope(RESULT, "evt-1")
    b = analysis.envelope(RESULT, "evt-1")
    assert a["eventId"] == b["eventId"]  # redelivery => same id => audit dedupes
    assert a["eventId"] != analysis.envelope(RESULT, "evt-2")["eventId"]
    assert a["eventId"] != analysis.envelope({**RESULT, "invoice_id": 13}, "evt-1")["eventId"]
    assert a["actor"] == "ai-service" and a["entityId"] == "12" and a["eventType"] == "invoice.analyzed"


def test_manual_source_is_idempotent_unless_forced():
    assert analysis.manual_source(5) == "manual:5" == analysis.manual_source(5)
    forced = {analysis.manual_source(5, force=True) for _ in range(3)}
    assert len(forced) == 3
    ids = {analysis.event_id(5, s) for s in forced | {"manual:5"}}
    assert len(ids) == 4


class FakeFuture:
    def __init__(self, fail): self.fail = fail
    def get(self, timeout=None):
        if self.fail:
            raise TimeoutError("broker down")


class FakeProducer:
    instances = []

    def __init__(self, fail=False):
        self.fail, self.closed, self.sent = fail, False, []
        FakeProducer.instances.append(self)

    def send(self, topic, key=None, value=None, headers=None):
        self.sent.append((topic, key, value, headers))
        return FakeFuture(self.fail)

    def close(self, timeout=None): self.closed = True
    def flush(self, timeout=None): pass


@pytest.fixture
def bus(monkeypatch):
    FakeProducer.instances.clear()
    monkeypatch.setattr(kafka_bus, "_producer", None)
    modes = iter([True, False])  # first producer fails, the next one works
    monkeypatch.setattr(kafka_bus, "_build", lambda: FakeProducer(fail=next(modes)))
    yield
    monkeypatch.setattr(kafka_bus, "_producer", None)


def test_failed_producer_is_closed_before_replacement(bus):
    with pytest.raises(TimeoutError):
        kafka_bus.send_sync("t", b"k", b"v")
    first = FakeProducer.instances[0]
    assert first.closed  # no leaked threads/sockets
    kafka_bus.send_sync("t", b"k", b"v")
    assert len(FakeProducer.instances) == 2 and not FakeProducer.instances[1].closed


def test_publish_analysis_retries_on_a_fresh_producer(bus, monkeypatch):
    monkeypatch.setattr(analysis.time, "sleep", lambda s: None)
    analysis.publish_analysis(RESULT, "evt-1")
    assert FakeProducer.instances[0].closed and FakeProducer.instances[1].sent[0][0] == "invoice.analyzed"


def test_reset_only_closes_the_failed_instance(bus):
    kafka_bus._producer = FakeProducer()
    other = FakeProducer()
    kafka_bus.reset_producer(other)  # stale reference: current producer must survive
    assert not kafka_bus._producer.closed
    kafka_bus.reset_producer()
    assert kafka_bus._producer is None
