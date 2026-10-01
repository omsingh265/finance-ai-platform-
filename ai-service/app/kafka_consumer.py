"""Background consumer: invoice.created -> analyze -> publish invoice.analyzed. Must never crash the API.

Delivery guarantees
- Offsets are committed MANUALLY, only after a message is fully handled: analysis published, or the record
  was sent to `invoice.created.DLT`. A crash or restart in between means redelivery, never loss.
- Transient failures (MCP down, invoice row not visible yet, publish failure) are retried with exponential
  backoff (5 attempts, waits 4/8/16/30s ~ 1 minute). While waiting, the partitions are paused and poll() keeps being called so the
  group never exceeds max_poll_interval_ms.
- Permanent failures (malformed JSON/envelope) and exhausted retries go to the DLT with the error in a header.
  If even the DLT publish fails the offset is NOT committed: we seek back and try the record again.
- Redelivery is harmless: invoice.analyzed uses a deterministic eventId derived from the source event id
  (audit-service dedupes on it) and an in-process set skips source events already published.
- `auto_offset_reset=earliest` only applies to a brand-new group or lost offsets. Since commits are explicit
  and failures end up in the DLT, a replay cannot happen unless the group's offsets were deleted.
"""
import asyncio
import json
import logging
import threading
import time
from collections import OrderedDict
from typing import Callable

from kafka import ConsumerRebalanceListener, KafkaConsumer, TopicPartition
from kafka.structs import OffsetAndMetadata

from app import analysis, kafka_bus
from app.analysis import InvoiceNotFound

log = logging.getLogger(__name__)
TOPIC = "invoice.created"
DLT_TOPIC = "invoice.created.DLT"
GROUP_ID = "ai-service"
MAX_ATTEMPTS = 5
BACKOFF_BASE_SECONDS = 4
BACKOFF_CAP_SECONDS = 30
ANALYZE_TIMEOUT_SECONDS = 120

_stop = threading.Event()
_thread: threading.Thread | None = None
_app_loop: asyncio.AbstractEventLoop | None = None
status = {"connected": False, "last_error": None}


class Interrupted(Exception):
    """Shutdown requested while a record was being retried: leave it uncommitted for the next start."""


class PermanentError(Exception):
    """The record can never be processed (bad payload): send to the DLT without retrying."""


def parse_record(value: bytes | None, topic: str, partition: int, offset: int) -> tuple[int, str]:
    """-> (invoice_id, source_event_id). Raises PermanentError for unusable payloads."""
    try:
        envelope = json.loads(value or b"")
        invoice_id = int(envelope["data"]["id"])
    except (ValueError, KeyError, TypeError) as exc:
        raise PermanentError(f"malformed {topic} message: {type(exc).__name__}") from exc
    if invoice_id <= 0:
        raise PermanentError("invalid invoice id")
    event_id = envelope.get("eventId")
    # Fallback id is stable across redeliveries of the same record.
    return invoice_id, str(event_id) if event_id else f"{topic}:{partition}:{offset}"


def backoff_seconds(attempt: int) -> float:
    return min(BACKOFF_BASE_SECONDS * 2 ** (attempt - 1), BACKOFF_CAP_SECONDS)


class RecordProcessor:
    """Handles ONE record. Returns "published", "skipped" or "dlt"; raises if the DLT publish itself fails or
    shutdown interrupts a retry (the caller then must not commit). All I/O is injected (unit-testable)."""

    def __init__(self, analyze: Callable[[int], dict], publish: Callable[[dict, str], None],
                 send_dlt: Callable[[object, str, int], None], sleep: Callable[[float], None] = time.sleep,
                 max_attempts: int = MAX_ATTEMPTS, seen_limit: int = 2000,
                 should_stop: Callable[[], bool] = lambda: False):
        self.analyze, self.publish, self.send_dlt, self.sleep = analyze, publish, send_dlt, sleep
        self.should_stop = should_stop
        self.max_attempts = max_attempts
        self._seen: OrderedDict[str, None] = OrderedDict()
        self._seen_limit = seen_limit

    def _remember(self, source_id: str) -> None:
        self._seen[source_id] = None
        while len(self._seen) > self._seen_limit:
            self._seen.popitem(last=False)

    def process(self, record) -> str:
        try:
            invoice_id, source_id = parse_record(record.value, record.topic, record.partition, record.offset)
        except PermanentError as exc:
            log.warning("%s at %s-%s@%s -> DLT", exc, record.topic, record.partition, record.offset)
            self.send_dlt(record, str(exc), 0)
            return "dlt"
        if source_id in self._seen:
            log.info("Source event %s already analyzed; skipping", source_id)
            return "skipped"

        last_error = "unknown"
        for attempt in range(1, self.max_attempts + 1):
            try:
                self.publish(self.analyze(invoice_id), source_id)
                self._remember(source_id)
                return "published"
            except Exception as exc:  # transient until proven otherwise
                last_error = f"{type(exc).__name__}: {exc}"[:500]
                log.warning("Analysis of invoice %s failed (attempt %d/%d): %s", invoice_id, attempt,
                            self.max_attempts, last_error)
                if attempt < self.max_attempts:
                    self.sleep(backoff_seconds(attempt))
                    if self.should_stop():
                        raise Interrupted() from exc
        self.send_dlt(record, last_error, self.max_attempts)
        return "dlt"


# ---------- wiring to Kafka ----------

def _run_on_app_loop(coro):
    """The MCP session lives on the app's event loop; run analysis there and wait from this thread."""
    if _app_loop is None:
        coro.close()
        raise RuntimeError("application event loop not available")
    return asyncio.run_coroutine_threadsafe(coro, _app_loop).result(timeout=ANALYZE_TIMEOUT_SECONDS)


def _analyze(invoice_id: int) -> dict:
    try:
        return _run_on_app_loop(analysis.analyze_invoice(invoice_id))
    except InvoiceNotFound:
        raise  # may just not be visible yet: retried like any transient error


def _publish(result: dict, source_id: str) -> None:
    analysis.publish_analysis(result, source_id, attempts=1)


def _send_dlt(record, error: str, attempts: int) -> None:
    headers = list(record.headers or []) + [
        ("x-error", error.encode()[:1000]),
        ("x-original-topic", record.topic.encode()),
        ("x-original-partition", str(record.partition).encode()),
        ("x-original-offset", str(record.offset).encode()),
        ("x-attempts", str(attempts).encode()),
    ]
    kafka_bus.send_sync(DLT_TOPIC, record.key, record.value if record.value is not None else b"", headers)
    log.error("Record %s-%s@%s sent to %s: %s", record.topic, record.partition, record.offset, DLT_TOPIC, error[:200])


class _Listener(ConsumerRebalanceListener):
    """Commit whatever is already handled before partitions are taken away."""

    def __init__(self, committer: "OffsetCommitter"):
        self.committer = committer

    def on_partitions_revoked(self, revoked):
        self.committer.flush()

    def on_partitions_assigned(self, assigned):
        log.info("Assigned partitions: %s", sorted(tp.partition for tp in assigned))


class OffsetCommitter:
    """Commits offset+1 for a handled record; keeps it pending if the commit fails, so it is retried."""

    def __init__(self, consumer):
        self.consumer = consumer
        self.pending: dict[TopicPartition, int] = {}

    def done(self, record) -> None:
        self.pending[TopicPartition(record.topic, record.partition)] = record.offset + 1
        self.flush()

    def flush(self) -> None:
        if not self.pending:
            return
        offsets = {tp: OffsetAndMetadata(off, "", -1) for tp, off in self.pending.items()}
        try:
            self.consumer.commit(offsets)
            self.pending.clear()
        except Exception as exc:
            log.warning("Offset commit failed (kept pending): %s", type(exc).__name__)


def _wait_alive(consumer, seconds: float) -> None:
    """Sleep without letting the consumer exceed max_poll_interval_ms: pause, keep polling, resume."""
    deadline = time.monotonic() + seconds
    assigned = list(consumer.assignment())
    consumer.pause(*assigned)
    try:
        while not _stop.is_set() and time.monotonic() < deadline:
            consumer.poll(timeout_ms=int(min(1000, max(1, (deadline - time.monotonic()) * 1000))))
    finally:
        still = [tp for tp in assigned if tp in consumer.assignment()]
        if still:
            consumer.resume(*still)


def _new_consumer() -> KafkaConsumer:
    from app.config import settings

    return KafkaConsumer(
        bootstrap_servers=settings.kafka_bootstrap_servers,
        group_id=GROUP_ID,
        auto_offset_reset="earliest",  # see module docstring
        enable_auto_commit=False,
        max_poll_records=1,
        max_poll_interval_ms=300_000,
    )


def consume_forever(consumer, processor: RecordProcessor) -> None:
    """Poll/handle/commit loop for one connected consumer. Returns when stopped; raises on connection errors."""
    committer = OffsetCommitter(consumer)
    consumer.subscribe([TOPIC], listener=_Listener(committer))
    while not _stop.is_set():
        batches = consumer.poll(timeout_ms=1000, max_records=1)
        committer.flush()  # retry any commit that failed earlier
        for tp, records in batches.items():
            for record in records:
                try:
                    processor.process(record)
                except Interrupted:
                    return
                except Exception:
                    # Could not even write to the DLT: do not commit, rewind and try this record again.
                    log.exception("Record %s-%s@%s unhandled; will retry", tp.topic, tp.partition, record.offset)
                    consumer.seek(tp, record.offset)
                    _stop.wait(5)
                    break
                committer.done(record)
    committer.flush()


def _run_forever() -> None:
    backoff = 2
    processor = RecordProcessor(_analyze, _publish, _send_dlt, sleep=lambda s: None, should_stop=_stop.is_set)
    while not _stop.is_set():
        consumer = None
        try:
            consumer = _new_consumer()
            # While retrying, keep the consumer alive by polling instead of sleeping.
            processor.sleep = lambda seconds, c=consumer: _wait_alive(c, seconds)
            status.update(connected=True, last_error=None)
            backoff = 2
            log.info("Kafka consumer started for %s", TOPIC)
            consume_forever(consumer, processor)
        except Exception as exc:
            status.update(connected=False, last_error=type(exc).__name__)
            log.warning("Kafka consumer error (retry in %ss): %s", backoff, exc)
            _stop.wait(backoff)
            backoff = min(backoff * 2, 30)
        finally:
            status["connected"] = False
            if consumer is not None:
                try:
                    consumer.close()  # leaves the group; pending commits were flushed by consume_forever
                except Exception:
                    log.debug("consumer close failed", exc_info=True)


def start(loop: asyncio.AbstractEventLoop | None = None) -> None:
    global _thread, _app_loop
    _app_loop = loop or asyncio.get_running_loop()
    _stop.clear()
    _thread = threading.Thread(target=_run_forever, name="kafka-invoice-created", daemon=True)
    _thread.start()


def stop(timeout: float = 15) -> None:
    """Stop the loop, wait for the thread (closes the consumer) and close the shared producer."""
    _stop.set()
    if _thread is not None:
        _thread.join(timeout)
    kafka_bus.close()
