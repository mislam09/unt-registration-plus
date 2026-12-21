package dev.untplanner;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.ElementKind;
import jakarta.validation.Path;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.ObjectError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.core.JsonParser;
import tools.jackson.core.exc.InputCoercionException;
import tools.jackson.core.exc.StreamConstraintsException;
import tools.jackson.core.exc.StreamReadException;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.cfg.CoercionAction;
import tools.jackson.databind.cfg.CoercionInputShape;
import tools.jackson.databind.deser.DeserializationProblemHandler;
import tools.jackson.databind.exc.InvalidNullException;
import tools.jackson.databind.exc.MismatchedInputException;
import tools.jackson.databind.exc.UnrecognizedPropertyException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.type.LogicalType;

import java.lang.annotation.Annotation;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Explains why a JSON request body was rejected. Details name the field by its path, such as
 * {@code preferences.blocked[0].start}, and never repeat a submitted value or an unknown field
 * name. This replaces Spring Boot's default problem-details handler, at the same order, and
 * keeps its responses for every other exception, including failed validation of query parameters.
 */
@RestControllerAdvice
@Order(0)
class RequestBodyErrors extends ResponseEntityExceptionHandler implements JsonMapperBuilderCustomizer {
    private static final String NOT_JSON = "The request body is not valid JSON.";
    private static final String NOT_OBJECT = "The request body must be a single JSON object.";
    private static final String PARSER_LIMIT = "The request body exceeds a JSON parser limit.";
    /** Spring's details, kept for failures that none of the cases below describe. */
    private static final String UNREADABLE = "Failed to read request", INVALID = "Invalid request content.";
    private static final String DUPLICATE = "Duplicate Object property \"";
    private static final Pattern NAME = Pattern.compile("[A-Za-z][A-Za-z0-9]{0,31}");

    /**
     * A missing or null value for a primitive field otherwise fails with the same exception
     * type as a value of the wrong type. This tells them apart. An empty or blank string for an
     * integer or boolean would otherwise count as null, and a boolean for a text field as text.
     */
    @Override
    public void customize(JsonMapper.Builder builder) {
        builder.addHandler(new DeserializationProblemHandler() {
            @Override
            public Object handleNullForPrimitives(DeserializationContext context, Class<?> type, JsonParser parser,
                                                  ValueDeserializer<?> deserializer, String message) {
                throw InvalidNullException.from(context, null, context.constructType(type));
            }
        });
        for (var type : List.of(LogicalType.Integer, LogicalType.Boolean)) {
            builder.withCoercionConfig(type, config -> config.setCoercion(CoercionInputShape.EmptyString,
                    CoercionAction.Fail));
        }
        builder.withCoercionConfig(LogicalType.Textual, config -> config.setCoercion(CoercionInputShape.Boolean,
                CoercionAction.Fail));
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(HttpMessageNotReadableException ex,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        return handleExceptionInternal(ex, ProblemDetail.forStatusAndDetail(status, describe(ex)),
                headers, status, request);
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(MethodArgumentNotValidException ex,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        if (!ex.getParameter().hasParameterAnnotation(RequestBody.class)) {
            return super.handleMethodArgumentNotValid(ex, headers, status, request);
        }
        // Validation reports violations in no particular order, so the detail that sorts first is used.
        String detail = ex.getBindingResult().getAllErrors().stream().map(RequestBodyErrors::describe)
                .sorted().findFirst().orElse(INVALID);
        return handleExceptionInternal(ex, ProblemDetail.forStatusAndDetail(status, detail), headers, status, request);
    }

    static String describe(HttpMessageNotReadableException ex) {
        // Spring reports a missing body, or JSON null, without a cause.
        if (ex.getCause() == null) return NOT_OBJECT;
        if (!(ex.getCause() instanceof JacksonException error)) return UNREADABLE;
        // Raised for a long number or name, or deep nesting, with a path that may stop short of it.
        if (error instanceof StreamConstraintsException) return PARSER_LIMIT;
        var refs = error.getPath();
        if (error instanceof UnrecognizedPropertyException unknown) {
            String parent = path(refs, Math.max(0, refs.size() - 1));
            if (parent == null) return UNREADABLE;
            String known = unknown.getKnownPropertyIds().stream().map(String::valueOf)
                    .filter(name -> NAME.matcher(name).matches()).collect(Collectors.joining(", "));
            return subject(parent) + " has an unknown field. Known fields: " + known + ".";
        }
        String path = path(refs, refs.size());
        if (path == null) return UNREADABLE;
        if (error instanceof StreamReadException && !(error instanceof InputCoercionException)) {
            // Jackson reports a repeated member as a plain parse error, distinguished only by its message.
            String message = error.getOriginalMessage();
            if (message == null || !message.startsWith(DUPLICATE) || !message.endsWith("\"")) return NOT_JSON;
            String name = message.substring(DUPLICATE.length(), message.length() - 1);
            if (!NAME.matcher(name).matches()) return subject(path) + " has a repeated field";
            return (path.isEmpty() ? name : path + "." + name) + " is repeated";
        }
        if (path.isEmpty()) return NOT_OBJECT;
        var last = refs.getLast();
        // Set entries have no index.
        String subject = last.from() instanceof Set<?> ? "An entry in " + path : path;
        boolean element = last.getPropertyName() == null;
        return switch (error) {
            case InvalidNullException e -> subject + (element ? " must not be null" : " is required");
            case InputCoercionException e -> {
                String range = range(last.from(), last.getPropertyName());
                yield subject + (range == null ? " is out of range" : " must be " + range);
            }
            case MismatchedInputException e -> subject + " must be " + kind(e.getTargetType());
            default -> UNREADABLE;
        };
    }

    /** Describes a failed constraint of a request body. */
    static String describe(ObjectError error) {
        ConstraintViolation<?> violation;
        try {
            violation = error.unwrap(ConstraintViolation.class);
        } catch (IllegalArgumentException notValidation) {
            return INVALID;
        }
        var nodes = new ArrayList<Path.Node>();
        violation.getPropertyPath().forEach(nodes::add);
        Annotation constraint = violation.getConstraintDescriptor().getAnnotation();
        String template = violation.getMessageTemplate();
        // Messages set on the records are plain text. Default ones are keys in braces.
        boolean custom = !template.startsWith("{");
        // A cross-field assertion describes its object, and its message starts with a field name.
        if (constraint instanceof AssertTrue) {
            String parent = path(nodes, true);
            if (!custom) return subject(parent) + " is invalid";
            return parent.isEmpty() ? template : parent + "." + template;
        }
        var leaf = nodes.getLast();
        boolean element = leaf.getKind() == ElementKind.CONTAINER_ELEMENT;
        // Set entries have no index.
        String path = path(nodes, false);
        String subject = element && leaf.getIndex() == null ? "An entry in " + path : subject(path);
        if (custom) return subject + " " + template;
        Object value = violation.getInvalidValue();
        String rule = switch (constraint) {
            case NotNull n -> element ? "must not be null" : "is required";
            case NotBlank n when value == null -> element ? "must not be null" : "is required";
            case NotBlank n -> "must not be blank";
            case Size size when value instanceof CharSequence -> size.min() == 0
                    ? "must be at most " + size.max() + " characters"
                    : "must be " + size.min() + " to " + size.max() + " characters";
            case Size size -> size.max() == Integer.MAX_VALUE ? "must have at least " + size.min() + " entries"
                    : size.min() == 0 ? "must have at most " + size.max() + " entries"
                    : "must have " + size.min() + " to " + size.max() + " entries";
            case Min min -> bounded(violation.getLeafBean(), leaf.getName(), "must be at least " + min.value());
            case Max max -> bounded(violation.getLeafBean(), leaf.getName(), "must be at most " + max.value());
            default -> "is invalid";
        };
        return subject + " " + rule;
    }

    private static String subject(String path) {
        return path.isEmpty() ? "The request body" : path;
    }

    private static String kind(Class<?> type) {
        if (type == int.class || type == Integer.class) return "an integer";
        if (type == boolean.class || type == Boolean.class) return "true or false";
        if (type != null && CharSequence.class.isAssignableFrom(type)) return "a string";
        if (type != null && (Collection.class.isAssignableFrom(type) || type.isArray())) return "an array";
        return "an object";
    }

    private static String bounded(Object bean, String property, String fallback) {
        String range = range(bean, property);
        return range == null ? fallback : "must be " + range;
    }

    /** The {@code @Min} and {@code @Max} of a record component, as "between 1 and 20". */
    private static String range(Object from, String property) {
        if (from == null || property == null) return null;
        Class<?> type = from instanceof Class<?> c ? c : from.getClass();
        try {
            var field = type.getDeclaredField(property);
            Min min = field.getAnnotation(Min.class);
            Max max = field.getAnnotation(Max.class);
            return min == null || max == null ? null : "between " + min.value() + " and " + max.value();
        } catch (NoSuchFieldException e) {
            return null;
        }
    }

    /**
     * The path of the first {@code count} references, such as {@code groups[0].slots}, or null
     * if a property name is not a plain identifier, so that no submitted text is repeated. A Set
     * reports how many entries it holds so far rather than an entry's position, so its entries
     * get no index, and the path is null if one is not the last reference.
     */
    private static String path(List<JacksonException.Reference> refs, int count) {
        var path = new StringBuilder();
        for (int i = 0; i < count; i++) {
            var ref = refs.get(i);
            String name = ref.getPropertyName();
            if (name != null) {
                if (!NAME.matcher(name).matches()) return null;
                if (!path.isEmpty()) path.append('.');
                path.append(name);
            } else if (ref.from() instanceof Set<?>) {
                if (i < count - 1) return null;
            } else if (ref.getIndex() >= 0) {
                path.append('[').append(ref.getIndex()).append(']');
            } else {
                return null;
            }
        }
        return path.toString();
    }

    /** The path of validation nodes. Container elements add their index, which Set entries lack. */
    private static String path(List<Path.Node> nodes, boolean withoutLeafName) {
        var path = new StringBuilder();
        for (int i = 0; i < nodes.size(); i++) {
            var node = nodes.get(i);
            if (node.getIndex() != null) path.append('[').append(node.getIndex()).append(']');
            if (node.getKind() == ElementKind.PROPERTY && !(withoutLeafName && i == nodes.size() - 1)) {
                if (!path.isEmpty()) path.append('.');
                path.append(node.getName());
            }
        }
        return path.toString();
    }
}
