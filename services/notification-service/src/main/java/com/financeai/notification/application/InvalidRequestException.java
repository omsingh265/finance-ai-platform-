package com.financeai.notification.application;

/** The caller sent something unacceptable. The message is written by us, so it is safe to return (HTTP 400). */
public class InvalidRequestException extends RuntimeException {
    public InvalidRequestException(String message) {
        super(message);
    }
}
