"""Consumer semantics with fakes: commit only after success/DLT, retry with backoff, DLT with error header."""
from types import SimpleNamespace

import pytest
from kafka import TopicPartition

from app import kafka_bus, kafka_consumer as kc
from app.analysis import InvoiceNotFound


def record(value=b'{"eventId":"evt-1","data":{"id":7}}', offset=3, partition=1, key=b"7"):
    return SimpleNamespace(topic="invoice.created", partition=partition, offset=offset, value=value, key=key, headers=[])


class Harness:
    def __init__(self, analyze_failures=0, exc=RuntimeError("MCP call failed: down"), dlt_fails=False):
        self.events, self.sleeps, self.dlt = [], [], []
        self.failures, self.exc, self.dlt_fails = analyze_failures, exc, dlt_fails

    def analyze(self, invoice_id):
        self.events.append(f"analyze:{invoice_id}")
        if self.failures > 0:
            self.failures -= 1
            raise self.exc
        return {"invoice_id": invoice_id}

    def publish(self, result, source_id):
        self.events.append(f"publish:{result['invoice_id']}:{source_id}")

    def send_dlt(self, rec, error, attempts):
        if self.dlt_fails:
            raise ConnectionError("kafka down")
        self.dlt.append((rec.offset, error, attempts))
        self.events.append("dlt")

    def processor(self, **kw):
        return kc.RecordProcessor(self.analyze, self.publish, self.send_dlt, sleep=self.sleeps.append, **kw)


def test_success_publishes_with_source_event_id():
    h = Harness()
    assert h.processor().process(record()) == "published"
    assert h.events == ["analyze:7", "publish:7:evt-1"]


def test_transient_failures_are_retried_with_exponential_backoff():
    h = Harness(analyze_failures=3)
    assert h.processor().process(record()) == "published"
    assert h.sleeps == [4, 8, 16] and h.dlt == []


def test_invoice_not_visible_yet_is_transient():
    h = Harness(analyze_failures=1, exc=InvoiceNotFound("not yet"))
    assert h.processor().process(record()) == "published"


def test_exhausted_retries_go_to_dlt_with_error():
    h = Harness(analyze_failures=99)
    assert h.processor().process(record()) == "dlt"
    assert h.sleeps == [4, 8, 16, 30]  # 5 attempts, 4 waits (~1 min), capped at 30s
    assert len(h.dlt) == 1 and "MCP call failed" in h.dlt[0][1] and h.dlt[0][2] == 5
    assert not any(e.startswith("publish") for e in h.events)


def test_backoff_is_capped():
    assert [kc.backoff_seconds(a) for a in range(1, 8)] == [4, 8, 16, 30, 30, 30, 30]


@pytest.mark.parametrize("value", [b"not json", b"{}", b'{"data":{"id":"abc"}}', b'{"data":{"id":-4}}', None])
def test_malformed_goes_straight_to_dlt_without_retry(value):
    h = Harness()
    assert h.processor().process(record(value=value)) == "dlt"
    assert h.events == ["dlt"] and h.sleeps == []


def test_dlt_failure_propagates_so_caller_does_not_commit():
    h = Harness(analyze_failures=99, dlt_fails=True)
    with pytest.raises(ConnectionError):
        h.processor().process(record())


def test_already_published_source_event_is_skipped():
    h = Harness()
    p = h.processor()
    assert p.process(record()) == "published"
    assert p.process(record(offset=4)) == "skipped"
    assert h.events.count("analyze:7") == 1


def test_missing_event_id_falls_back_to_record_coordinates():
    assert kc.parse_record(b'{"data":{"id":7}}', "invoice.created", 2, 9) == (7, "invoice.created:2:9")


def test_shutdown_during_retry_raises_interrupted_not_dlt():
    h = Harness(analyze_failures=99)
    with pytest.raises(kc.Interrupted):
        h.processor(should_stop=lambda: True).process(record())
    assert h.dlt == []


# ---------- poll/commit loop ----------

class FakeConsumer:
    def __init__(self, batches, commit_fails=0):
        self.batches, self.commits, self.seeks, self.log = list(batches), [], [], []
        self.commit_fails = commit_fails

    def subscribe(self, topics, listener=None):
        self.listener = listener

    def poll(self, timeout_ms=0, max_records=None):
        if not self.batches:
            kc._stop.set()
            return {}
        return self.batches.pop(0)

    def commit(self, offsets):
        if self.commit_fails:
            self.commit_fails -= 1
            raise RuntimeError("commit failed")
        self.commits.append({(tp.topic, tp.partition): om.offset for tp, om in offsets.items()})

    def seek(self, tp, offset):
        self.seeks.append((tp.partition, offset))


@pytest.fixture(autouse=True)
def reset_stop():
    kc._stop.clear()
    yield
    kc._stop.clear()


def batch(*records):
    return {TopicPartition(r.topic, r.partition): [r] for r in records}


def test_offset_committed_only_after_handling():
    h = Harness()
    consumer = FakeConsumer([batch(record(offset=5))])
    order = []
    orig_commit = consumer.commit
    consumer.commit = lambda offsets: (order.append(list(h.events)), orig_commit(offsets))
    kc.consume_forever(consumer, h.processor())
    assert consumer.commits == [{("invoice.created", 1): 6}]  # offset + 1
    assert order == [["analyze:7", "publish:7:evt-1"]]  # publish happened BEFORE the commit


def test_poison_message_is_committed_after_dlt():
    h = Harness()
    consumer = FakeConsumer([batch(record(value=b"garbage", offset=8))])
    kc.consume_forever(consumer, h.processor())
    assert h.dlt and consumer.commits == [{("invoice.created", 1): 9}]


def test_dlt_failure_means_no_commit_and_seek_back(monkeypatch):
    monkeypatch.setattr(kc._stop, "wait", lambda t=None: False)
    h = Harness(analyze_failures=99, dlt_fails=True)
    consumer = FakeConsumer([batch(record(offset=11))])
    kc.consume_forever(consumer, h.processor())
    assert consumer.commits == [] and consumer.seeks == [(1, 11)]


def test_failed_commit_is_kept_pending_and_retried_on_next_poll():
    h = Harness()
    consumer = FakeConsumer([batch(record(offset=1)), {}], commit_fails=1)
    kc.consume_forever(consumer, h.processor())
    assert consumer.commits == [{("invoice.created", 1): 2}]


def test_revoke_listener_flushes_pending_commits():
    consumer = FakeConsumer([])
    committer = kc.OffsetCommitter(consumer)
    committer.pending[TopicPartition("invoice.created", 0)] = 42
    kc._Listener(committer).on_partitions_revoked([TopicPartition("invoice.created", 0)])
    assert consumer.commits == [{("invoice.created", 0): 42}] and committer.pending == {}


def test_dlt_record_keeps_original_and_adds_headers(monkeypatch):
    sent = {}
    monkeypatch.setattr(kafka_bus, "send_sync", lambda topic, key, value, headers=None, timeout=10: sent.update(
        topic=topic, key=key, value=value, headers=dict(headers)))
    kc._send_dlt(record(value=b"garbage", offset=9), "boom", 5)
    assert sent["topic"] == "invoice.created.DLT" and sent["value"] == b"garbage" and sent["key"] == b"7"
    assert sent["headers"]["x-error"] == b"boom" and sent["headers"]["x-original-offset"] == b"9"
    assert sent["headers"]["x-attempts"] == b"5"


def test_wait_alive_pauses_and_polls_then_resumes(monkeypatch):
    tp = TopicPartition("invoice.created", 0)
    calls = []

    class C:
        def assignment(self): return {tp}
        def pause(self, *a): calls.append(("pause", a))
        def resume(self, *a): calls.append(("resume", a))
        def poll(self, timeout_ms=0):
            calls.append(("poll",))
            return {}

    kc._wait_alive(C(), 0.05)
    assert calls[0] == ("pause", (tp,)) and ("poll",) in calls and calls[-1] == ("resume", (tp,))
