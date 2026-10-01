package com.financeai.auth.infrastructure.web;

import com.financeai.auth.application.TooManyAttemptsException;
import io.jsonwebtoken.JwtException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Generic bodies on purpose: nothing here says whether an email exists or why a token failed. */
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler({AuthenticationException.class, JwtException.class, IllegalArgumentException.class})
    public ProblemDetail unauthorized() {
        return problem(HttpStatus.UNAUTHORIZED, "Invalid credentials");
    }

    @ExceptionHandler(TooManyAttemptsException.class)
    public ProblemDetail tooManyAttempts() {
        return problem(HttpStatus.TOO_MANY_REQUESTS, "Too many failed attempts, try again later");
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    public ProblemDetail badRequest() {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request");
    }

    private static ProblemDetail problem(HttpStatus status, String detail) {
        return ProblemDetail.forStatusAndDetail(status, detail);
    }
}
