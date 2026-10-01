package com.financeai.notification.application;

/** The request conflicts with the current state of the resource. Safe message, HTTP 409. */
public class ConflictException extends RuntimeException {
    public ConflictException(String message) {
        super(message);
    }
}
