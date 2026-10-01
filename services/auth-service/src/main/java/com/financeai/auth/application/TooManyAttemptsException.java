package com.financeai.auth.application;

public class TooManyAttemptsException extends RuntimeException {
    public TooManyAttemptsException() {
        super("Too many failed login attempts");
    }
}
