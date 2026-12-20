package dev.untplanner;

import org.apache.tomcat.util.http.InvalidParameterException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Tomcat parses the query string when a handler first reads a parameter and rejects malformed
 * encoding or more than server.tomcat.max-parameter-count parameters with an exception whose
 * message repeats a parameter's name and value. Left unhandled, it is logged with that message.
 */
@RestControllerAdvice
class ParameterErrors {
    @ExceptionHandler(InvalidParameterException.class)
    ProblemDetail invalid() {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST,
                "Query parameters must be UTF-8 percent-encoded, at most 1,000 in all.");
    }
}
