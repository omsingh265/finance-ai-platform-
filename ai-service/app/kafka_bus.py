"""Shared KafkaProducer (one per process). A failed producer is closed, under the lock, before a new one is built,
so failures never leak sender threads or sockets."""
import logging
import threading

from kafka import KafkaProducer

from app.config import settings

log = logging.getLogger(__name__)

_producer: KafkaProducer | None = None
_lock = threading.Lock()


def _build() -> KafkaProducer:
    return KafkaProducer(
        bootstrap_servers=settings.kafka_bootstrap_servers,
        acks="all",
        retries=3,
        request_timeout_ms=10000,
        max_block_ms=5000,
    )


def get_producer() -> KafkaProducer:
    global _producer
    with _lock:
        if _producer is None:
            _producer = _build()
        return _producer


def reset_producer(failed: KafkaProducer | None = None) -> None:
    """Close and forget the producer. If `failed` is given, only when it is still the current one."""
    global _producer
    with _lock:
        if _producer is None or (failed is not None and _producer is not failed):
            return
        old, _producer = _producer, None
        try:
            old.close(timeout=2)
        except Exception:
            log.debug("closing failed producer raised", exc_info=True)


def send_sync(topic: str, key: bytes | None, value: bytes, headers: list[tuple[str, bytes]] | None = None,
              timeout: float = 10) -> None:
    """Send one record and wait for the broker ack. Raises on failure (after dropping the producer)."""
    producer = get_producer()
    try:
        producer.send(topic, key=key, value=value, headers=headers or []).get(timeout=timeout)
    except Exception:
        reset_producer(producer)
        raise


def close() -> None:
    global _producer
    with _lock:
        old, _producer = _producer, None
    if old is not None:
        try:
            old.flush(timeout=5)
            old.close(timeout=5)
        except Exception:
            log.debug("producer close failed", exc_info=True)
