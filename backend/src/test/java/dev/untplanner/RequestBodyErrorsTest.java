package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static dev.untplanner.HttpContractTest.BROWSER_HEADERS;
import static java.util.stream.Collectors.joining;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.argumentSet;

/** Each rejected body gets a fixed detail naming the field, with the usual problem headers. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class RequestBodyErrorsTest {
    private static final String PREFERENCES = """
            {"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,"minimizeGaps":true,\
            "fewerDays":false,"fewerTransfers":false,"shorterDays":false,"preferredInstructors":[],\
            "pinned":[],"excluded":[],"blocked":[]}""";
    private static final String GENERATE = """
            {"term":"fixture","courses":["ZZ 1"],"limit":5,"preferences":%s}""".formatted(PREFERENCES);
    private static final String PREVIEW = """
            {"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",\
            "times":[{"day":1,"start":600,"end":660,"zone":1}]}],"options":[[1]]}],"limit":5,\
            "preferences":%s}""".formatted(PREFERENCES);
    private static final Map<String,String> BODIES = Map.of("generate", GENERATE, "preview", PREVIEW);
    private static final String NOT_JSON = "The request body is not valid JSON.";
    private static final String NOT_OBJECT = "The request body must be a single JSON object.";
    private static final String PARSER_LIMIT = "The request body exceeds a JSON parser limit.";
    private static final String PREFERENCE_FIELDS = "travelMinutes, earliest, latest, openOnly, minimizeGaps, "
            + "fewerDays, fewerTransfers, shorterDays, preferredInstructors, pinned, excluded, blocked";
    @LocalServerPort int port;

    /** Replaces the only occurrence of {@code from}, so that a case cannot silently test the valid body. */
    private static String with(String body, String from, String to) {
        assertThat(body.indexOf(from)).as("one occurrence of %s", from)
                .isNotNegative().isEqualTo(body.lastIndexOf(from));
        return body.replace(from, to);
    }

    /** Adds a member before the first one of the body's object. */
    private static String first(String body, String member) {
        return "{" + member + "," + body.substring(1);
    }

    private static String list(int count, String format) {
        return IntStream.range(0, count).mapToObj(format::formatted).collect(joining(",", "[", "]"));
    }

    /** Arrays nested {@code depth} deep. */
    private static String nested(int depth) {
        return "[".repeat(depth) + "]".repeat(depth);
    }

    /** A member twice, as {@code "name":1,"name":2}. */
    private static String twice(String name) {
        return "\"" + name + "\":1,\"" + name + "\":2";
    }

    /** Body edits that both endpoints reject alike: their preferences, limit and framing. */
    private static List<String[]> sharedCases() {
        String blocked = "\"blocked\":[]";
        return List.of(
                new String[]{"preferences missing", ",\"preferences\":" + PREFERENCES, "", "preferences is required"},
                new String[]{"preferences null", PREFERENCES, "null", "preferences is required"},
                new String[]{"preferences empty", PREFERENCES, "{}", "preferences.travelMinutes is required"},
                new String[]{"preferences an array", PREFERENCES, "[]", "preferences must be an object"},
                new String[]{"limit missing", "\"limit\":5,", "", "limit is required"},
                new String[]{"limit null", "\"limit\":5", "\"limit\":null", "limit is required"},
                new String[]{"limit text", "\"limit\":5", "\"limit\":\"private\"", "limit must be an integer"},
                new String[]{"limit boolean", "\"limit\":5", "\"limit\":true", "limit must be an integer"},
                new String[]{"limit fractional", "\"limit\":5", "\"limit\":5.25", "limit must be an integer"},
                new String[]{"limit above range", "\"limit\":5", "\"limit\":21", "limit must be between 1 and 20"},
                new String[]{"limit below range", "\"limit\":5", "\"limit\":0", "limit must be between 1 and 20"},
                new String[]{"limit beyond int", "\"limit\":5", "\"limit\":2147483648",
                        "limit must be between 1 and 20"},
                new String[]{"boolean missing", "\"openOnly\":true,", "", "preferences.openOnly is required"},
                new String[]{"boolean null", "\"openOnly\":true", "\"openOnly\":null", "preferences.openOnly is required"},
                new String[]{"boolean text", "\"openOnly\":true", "\"openOnly\":\"private\"",
                        "preferences.openOnly must be true or false"},
                new String[]{"boolean array", "\"openOnly\":true", "\"openOnly\":[]",
                        "preferences.openOnly must be true or false"},
                new String[]{"minutes null", "540", "null", "preferences.earliest is required"},
                new String[]{"fractional minutes", "540", "539.5", "preferences.earliest must be an integer"},
                new String[]{"minutes with exponent", "540", "5.4e2", "preferences.earliest must be an integer"},
                new String[]{"minutes above range", "1020", "1441", "preferences.latest must be between 1 and 1440"},
                new String[]{"travel below range", "\"travelMinutes\":20", "\"travelMinutes\":-1",
                        "preferences.travelMinutes must be between 0 and 180"},
                new String[]{"window reversed", "540", "1300", "preferences.earliest must be before latest"},
                new String[]{"list missing", "\"pinned\":[],", "", "preferences.pinned is required"},
                new String[]{"list as text", "\"pinned\":[]", "\"pinned\":\"private\"",
                        "preferences.pinned must be an array"},
                new String[]{"class number not digits", "\"pinned\":[]", "\"pinned\":[\"private\"]",
                        "An entry in preferences.pinned must be a class number of 1 to 8 digits"},
                new String[]{"class number null", "\"excluded\":[]", "\"excluded\":[null]",
                        "An entry in preferences.excluded must not be null"},
                new String[]{"too many pins", "\"pinned\":[]", "\"pinned\":" + list(49, "\"%d\""),
                        "preferences.pinned must have at most 48 entries"},
                new String[]{"instructor blank", "\"preferredInstructors\":[]", "\"preferredInstructors\":[\" \"]",
                        "An entry in preferences.preferredInstructors must not be blank"},
                new String[]{"instructor too long", "\"preferredInstructors\":[]",
                        "\"preferredInstructors\":[\"private" + "x".repeat(123) + "\"]",
                        "An entry in preferences.preferredInstructors must be at most 129 characters"},
                new String[]{"block null", blocked, "\"blocked\":[null]", "preferences.blocked[0] must not be null"},
                new String[]{"block an array", blocked, "\"blocked\":[[1]]", "preferences.blocked[0] must be an object"},
                new String[]{"block field missing", blocked, "\"blocked\":[{\"day\":1,\"end\":700}]",
                        "preferences.blocked[0].start is required"},
                new String[]{"block fractional minutes", blocked, "\"blocked\":[{\"day\":1,\"start\":1.5,\"end\":700}]",
                        "preferences.blocked[0].start must be an integer"},
                new String[]{"block day out of range", blocked, "\"blocked\":[{\"day\":8,\"start\":600,\"end\":700}]",
                        "preferences.blocked[0].day must be between 1 and 7"},
                new String[]{"block reversed", blocked,
                        "\"blocked\":[{\"day\":1,\"start\":600,\"end\":700},{\"day\":1,\"start\":700,\"end\":600}]",
                        "preferences.blocked[1].start must be before end"},
                new String[]{"too many blocks", blocked,
                        "\"blocked\":" + list(31, "{\"day\":1,\"start\":%d,\"end\":1000}"),
                        "preferences.blocked must have at most 30 entries"},
                new String[]{"unknown preference", "\"openOnly\":true", "\"openOnly\":true,\"privateName\":\"private\"",
                        "preferences has an unknown field. Known fields: " + PREFERENCE_FIELDS + "."},
                new String[]{"unknown block field", blocked,
                        "\"blocked\":[{\"day\":1,\"start\":600,\"end\":700,\"privateName\":1}]",
                        "preferences.blocked[0] has an unknown field. Known fields: day, start, end."},
                new String[]{"repeated field", "\"limit\":5", "\"limit\":5,\"limit\":7", "limit is repeated"},
                new String[]{"repeated preference", "\"openOnly\":true", "\"openOnly\":true,\"openOnly\":false",
                        "preferences.openOnly is repeated"},
                new String[]{"repeated block field", blocked, "\"blocked\":[{\"day\":1,\"day\":2,\"start\":1,\"end\":2}]",
                        "preferences.blocked[0].day is repeated"},
                new String[]{"repeated unknown preference", "\"openOnly\":true",
                        "\"openOnly\":true," + twice("privateName"),
                        "preferences has an unknown field. Known fields: " + PREFERENCE_FIELDS + "."},
                new String[]{"repeated unknown preference after the last", blocked,
                        blocked + "," + twice("privateName"),
                        "preferences has an unknown field. Known fields: " + PREFERENCE_FIELDS + "."},
                new String[]{"repeated markup in preferences", "\"openOnly\":true",
                        "\"openOnly\":true," + twice("<b>private</b>"),
                        "preferences has an unknown field. Known fields: " + PREFERENCE_FIELDS + "."},
                new String[]{"repeated preference in an unknown one", "\"openOnly\":true",
                        "\"openOnly\":true,\"privateField\":{" + twice("openOnly") + "}",
                        "preferences has an unknown field. Known fields: " + PREFERENCE_FIELDS + "."},
                new String[]{"class number after repeats", "\"pinned\":[]", "\"pinned\":[\"1\",\"1\",\"1\",[]]",
                        "An entry in preferences.pinned must be a string"},
                new String[]{"excluded number after repeats", "\"excluded\":[]", "\"excluded\":[\"1\",\"1\",{}]",
                        "An entry in preferences.excluded must be a string"},
                new String[]{"instructor after repeats", "\"preferredInstructors\":[]",
                        "\"preferredInstructors\":[\"private\",\"private\",{}]",
                        "An entry in preferences.preferredInstructors must be a string"},
                new String[]{"class number a boolean", "\"pinned\":[]", "\"pinned\":[true]",
                        "An entry in preferences.pinned must be a string"},
                new String[]{"limit empty text", "\"limit\":5", "\"limit\":\"\"", "limit must be an integer"},
                new String[]{"limit blank text", "\"limit\":5", "\"limit\":\" \"", "limit must be an integer"},
                new String[]{"limit null text", "\"limit\":5", "\"limit\":\"null\"", "limit must be an integer"},
                new String[]{"boolean empty text", "\"openOnly\":true", "\"openOnly\":\"\"",
                        "preferences.openOnly must be true or false"},
                new String[]{"boolean blank text", "\"openOnly\":true", "\"openOnly\":\"  \"",
                        "preferences.openOnly must be true or false"},
                new String[]{"block day empty text", blocked, "\"blocked\":[{\"day\":\"\",\"start\":600,\"end\":700}]",
                        "preferences.blocked[0].day must be an integer"},
                new String[]{"limit of 1,000 digits", "\"limit\":5", "\"limit\":" + "9".repeat(1000),
                        "limit must be between 1 and 20"},
                new String[]{"limit of 1,001 digits", "\"limit\":5", "\"limit\":" + "9".repeat(1001), PARSER_LIMIT},
                new String[]{"fraction of 1,001 digits", "\"limit\":5",
                        "\"limit\":" + "9".repeat(500) + "." + "9".repeat(501), PARSER_LIMIT},
                new String[]{"long preference number", "\"travelMinutes\":20", "\"travelMinutes\":" + "9".repeat(2000),
                        PARSER_LIMIT},
                new String[]{"deep unknown preference", "\"openOnly\":true",
                        "\"openOnly\":true,\"privateField\":" + nested(600), PARSER_LIMIT},
                new String[]{"syntax error", "\"limit\":5", "\"limit\":", NOT_JSON},
                new String[]{"unquoted text", "\"limit\":5", "\"limit\":private", NOT_JSON});
    }

    static Stream<Arguments> rejectedBodies() {
        var cases = new ArrayList<Arguments>();
        for (var route : List.of("generate", "preview")) {
            String body = BODIES.get(route);
            for (var c : sharedCases()) {
                cases.add(argumentSet(route + ": " + c[0], route, with(body, c[1], c[2]), c[3]));
            }
            String knownRoot = route.equals("generate") ? "term, courses, optional, preferences, limit"
                    : "groups, preferences, limit";
            String unknownName = "private" + "\\u0000".repeat(20) + "x".repeat(300);
            String unknownRoot = "The request body has an unknown field. Known fields: " + knownRoot + ".";
            for (var c : new String[][]{
                    {"unknown field", first(body, "\"privateName\":\"private-value\""), unknownRoot},
                    {"long unknown field name", first(body, "\"" + unknownName + "\":1"), unknownRoot},
                    {"repeated unknown field", first(body, twice("privateName")), unknownRoot},
                    {"repeated markup name", first(body, twice("<b>private</b>")), unknownRoot},
                    {"repeated control character name", first(body, twice("private\\u0001")), unknownRoot},
                    {"repeated long name", first(body, twice("private" + "x".repeat(40))), unknownRoot},
                    {"repeated field in an unknown one", first(body, "\"privateField\":{" + twice("privateKey") + "}"),
                            unknownRoot},
                    {"repeated known name in an unknown field",
                            first(body, "\"privateField\":{" + twice("limit") + "}"), unknownRoot},
                    {"name of 50,000 bytes", first(body, "\"private" + "x".repeat(49_993) + "\":1"), unknownRoot},
                    {"name of 50,001 bytes", first(body, "\"private" + "x".repeat(49_994) + "\":1"), PARSER_LIMIT},
                    {"nested 500 deep", first(body, "\"privateField\":" + nested(499)), unknownRoot},
                    {"nested 501 deep", first(body, "\"privateField\":" + nested(500)), PARSER_LIMIT},
                    {"trailing object", body + "{}", NOT_OBJECT},
                    {"trailing number", body + " 7", NOT_OBJECT},
                    {"trailing text", body + " private", NOT_JSON},
                    {"truncated", body.substring(0, body.length() - 1), NOT_JSON},
                    {"empty", "", NOT_OBJECT},
                    {"blank", " \n", NOT_OBJECT},
                    {"null", "null", NOT_OBJECT},
                    {"array", "[" + body + "]", NOT_OBJECT},
                    {"text", "\"private\"", NOT_OBJECT},
                    {"two problems", with(with(body, "\"limit\":5", "\"limit\":50"), "1020", "2000"),
                            "limit must be between 1 and 20"}}) {
                cases.add(argumentSet(route + ": " + c[0], route, c[1], c[2]));
            }
        }
        String courses = "[\"ZZ 1\"]";
        for (var c : new String[][]{
                {"term missing", "\"term\":\"fixture\",", "", "term is required"},
                {"term null", "\"fixture\"", "null", "term is required"},
                {"term blank", "\"fixture\"", "\" \"", "term must not be blank"},
                {"term too long", "\"fixture\"", "\"private" + "t".repeat(58) + "\"", "term must be at most 64 characters"},
                {"term an array", "\"fixture\"", "[\"private\"]", "term must be a string"},
                {"term an object", "\"fixture\"", "{\"private\":1}", "term must be a string"},
                {"courses missing", "\"courses\":" + courses + ",", "", "courses is required"},
                {"courses empty", courses, "[]", "courses must have 1 to 10 entries"},
                {"too many courses", courses, list(11, "\"ZZ %d\""), "courses must have 1 to 10 entries"},
                {"course null", courses, "[null]", "courses[0] must not be null"},
                {"course blank", courses, "[\"ZZ 1\",\"\"]", "courses[1] must not be blank"},
                {"course too long", courses, "[\"private" + "c".repeat(26) + "\"]",
                        "courses[0] must be at most 32 characters"},
                {"course an object", courses, "[{}]", "courses[0] must be a string"},
                {"courses as text", courses, "\"private\"", "courses must be an array"},
                {"term a boolean", "\"fixture\"", "true", "term must be a string"},
                {"course a boolean", courses, "[true]", "courses[0] must be a string"},
                {"course after repeats", courses, "[\"ZZ 1\",\"ZZ 1\",[]]", "courses[2] must be a string"},
                {"optional as text", "\"limit\":5", "\"optional\":\"private\",\"limit\":5", "optional must be an array"},
                {"optional null entry", "\"limit\":5", "\"optional\":[null],\"limit\":5", "optional[0] must not be null"},
                {"optional control character", "\"limit\":5", "\"optional\":[\"private\\t\"],\"limit\":5",
                        "optional[0] must not contain control characters"},
                {"too many optional", "\"limit\":5", "\"optional\":" + list(11, "\"ZZ %d\"") + ",\"limit\":5",
                        "optional must have at most 10 entries"}}) {
            cases.add(argumentSet("generate: " + c[0], "generate", with(GENERATE, c[1], c[2]), c[3]));
        }
        String group = PREVIEW.substring(PREVIEW.indexOf("{\"slots\""), PREVIEW.indexOf("],\"limit\""));
        String slot = group.substring(group.indexOf("{\"id\""), group.indexOf("],\"options\""));
        String time = "{\"day\":1,\"start\":600,\"end\":660,\"zone\":1}";
        String slots = "\"slots\":[" + slot + "],";
        String unknownTime = "groups[0].slots[0].times[0] has an unknown field. "
                + "Known fields: day, start, end, zone, from, to.";
        for (var c : new String[][]{
                {"groups missing", "\"groups\":[" + group + "],", "", "groups is required"},
                {"groups empty", "[" + group + "]", "[]", "groups must have 1 to 10 entries"},
                {"too many groups", "[" + group + "]", "[" + String.join(",", Collections.nCopies(11, group)) + "]",
                        "groups must have 1 to 10 entries"},
                {"group null", "[" + group + "]", "[null]", "groups[0] must not be null"},
                {"group optional text", "[[1]]", "[[1]],\"optional\":\"private\"",
                        "groups[0].optional must be true or false"},
                {"group optional empty text", "[[1]]", "[[1]],\"optional\":\"\"",
                        "groups[0].optional must be true or false"},
                {"unknown group field", "[[1]]", "[[1]],\"privateName\":1",
                        "groups[0] has an unknown field. Known fields: slots, options, optional."},
                {"slots missing", slots, "", "groups[0].slots is required"},
                {"slots empty", slots, "\"slots\":[],", "groups[0].slots must have 1 to 150 entries"},
                {"options missing", ",\"options\":[[1]]", "", "groups[0].options is required"},
                {"option empty", "[[1]]", "[[]]", "groups[0].options[0] must have 1 to 6 entries"},
                {"option a number", "[[1]]", "[1]", "groups[0].options[0] must be an array"},
                {"option entry null", "[[1]]", "[[1,null]]", "groups[0].options[0][1] must not be null"},
                {"option entry fractional", "[[1]]", "[[1.5]]", "groups[0].options[0][0] must be an integer"},
                {"option entry beyond int", "[[1]]", "[[99999999999]]", "groups[0].options[0][0] is out of range"},
                {"option entry empty text", "[[1]]", "[[\"\"]]", "groups[0].options[0][0] must be an integer"},
                {"option entry null text", "[[1]]", "[[\"null\"]]", "groups[0].options[0][0] must not be null"},
                {"option entry of 2,000 digits", "[[1]]", "[[" + "9".repeat(2000) + "]]", PARSER_LIMIT},
                {"slot id missing", "\"id\":1,", "", "groups[0].slots[0].id is required"},
                {"slot id out of range", "\"id\":1,", "\"id\":1501,", "groups[0].slots[0].id must be between 1 and 1500"},
                {"slot flag null", "\"open\":true", "\"open\":null", "groups[0].slots[0].open is required"},
                {"slot flag missing", "\"preferred\":false,", "", "groups[0].slots[0].preferred is required"},
                {"timing unknown value", "\"scheduled\"", "\"private\"",
                        "groups[0].slots[0].timing must be scheduled, unknown or async"},
                {"timing missing", "\"timing\":\"scheduled\",", "", "groups[0].slots[0].timing is required"},
                {"timing a boolean", "\"scheduled\"", "false", "groups[0].slots[0].timing must be a string"},
                {"times missing", ",\"times\":[" + time + "]", "", "groups[0].slots[0].times is required"},
                {"too many times", "[" + time + "]", list(31, "{\"day\":1,\"start\":%d,\"end\":700,\"zone\":1}"),
                        "groups[0].slots[0].times must have at most 30 entries"},
                {"unknown slot field", "\"id\":1,", "\"id\":1,\"privateName\":1,",
                        "groups[0].slots[0] has an unknown field. Known fields: id, open, preferred, timing, times."},
                {"day out of range", "\"day\":1", "\"day\":0", "groups[0].slots[0].times[0].day must be between 1 and 7"},
                {"zone missing", ",\"zone\":1", "", "groups[0].slots[0].times[0].zone is required"},
                {"zone out of range", "\"zone\":1", "\"zone\":101",
                        "groups[0].slots[0].times[0].zone must be between 0 and 100"},
                {"fractional offset", "\"zone\":1", "\"zone\":1,\"from\":1.5,\"to\":3",
                        "groups[0].slots[0].times[0].from must be an integer"},
                {"offset out of range", "\"zone\":1", "\"zone\":1,\"from\":0,\"to\":401",
                        "groups[0].slots[0].times[0].to must be between 0 and 400"},
                {"offset empty text", "\"zone\":1", "\"zone\":1,\"from\":\"\",\"to\":3",
                        "groups[0].slots[0].times[0].from must be an integer"},
                {"offset blank text", "\"zone\":1", "\"zone\":1,\"from\":0,\"to\":\" \"",
                        "groups[0].slots[0].times[0].to must be an integer"},
                {"repeated time field", "\"zone\":1", "\"zone\":1,\"zone\":2", "groups[0].slots[0].times[0].zone is repeated"},
                {"unknown time field", "\"zone\":1", "\"zone\":1,\"privateName\":1", unknownTime},
                {"repeated unknown time field", "\"zone\":1", "\"zone\":1," + twice("privateName"), unknownTime}}) {
            cases.add(argumentSet("preview: " + c[0], "preview", with(PREVIEW, c[1], c[2]), c[3]));
        }
        return cases.stream();
    }

    private HttpResponse<String> post(String route, String body) throws Exception {
        return post(route, body, "application/json");
    }

    private HttpResponse<String> post(String route, String body, String type) throws Exception {
        return post(route, HttpRequest.BodyPublishers.ofString(body), type);
    }

    /** Posts without a Content-Type header if {@code type} is null. */
    private HttpResponse<String> post(String route, HttpRequest.BodyPublisher body, String type) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/" + route);
        var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5)).POST(body);
        if (type != null) request.header("Content-Type", type);
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    /** A problem response carries the browser headers and must not be cached. */
    private static void assertProblemHeaders(HttpResponse<String> result) {
        assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/problem+json"));
        BROWSER_HEADERS.forEach((name, value) -> assertThat(result.headers().allValues(name)).containsExactly(value));
        assertThat(result.headers().allValues("Cache-Control")).containsExactly("no-store");
    }

    @ParameterizedTest
    @MethodSource("rejectedBodies")
    void namesTheFieldWithoutRepeatingValues(String route, String body, String detail) throws Exception {
        var result = post(route, body);
        assertThat(result.statusCode()).isEqualTo(400);
        assertThat(result.body()).isEqualTo("{\"title\":\"Bad Request\",\"status\":400,\"detail\":\"" + detail + "\"}")
                .doesNotContain("private", "<b>", "Exception", "5.25", "539.5", "5.4e2", "2147483648", "99999999999");
        assertProblemHeaders(result);
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void logsNoRejectedValues(CapturedOutput output) throws Exception {
        for (var body : new String[]{first(PREVIEW, "\"privateName\":\"private-value\""),
                with(PREVIEW, "540", "539.5"), with(PREVIEW, "\"limit\":5", "\"limit\":\"private-limit\""),
                with(GENERATE, "\"fixture\"", "\"private" + "t".repeat(64) + "\""),
                with(PREVIEW, "\"limit\":5", "\"limit\":5,\"limit\":2147483648"),
                first(GENERATE, twice("privateName")), first(PREVIEW, twice("<b>private</b>")),
                first(GENERATE, "\"privateField\":{" + twice("privateKey") + "}"),
                with(GENERATE, "\"openOnly\":true", "\"openOnly\":true," + twice("privateName")),
                with(PREVIEW, "\"zone\":1", "\"zone\":1," + twice("private\\u0001"))}) {
            assertThat(post(body.startsWith("{\"groups\"") ? "preview" : "generate", body).statusCode()).isEqualTo(400);
        }
        assertThat(output).doesNotContain("private", "<b>", "539.5", "2147483648");
    }

    /**
     * An unsupported or missing Content-Type gets a fixed detail, and one that cannot be parsed,
     * such as one naming an unknown charset, another. Spring's own detail repeats a parsed type.
     */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void unsupportedMediaTypeIsNotRepeated(CapturedOutput output) throws Exception {
        String unsupported = "Send the request body with Content-Type application/json.";
        String unparsed = "The Content-Type header could not be parsed. "
                + "Send application/json, optionally with charset=UTF-8.";
        for (var c : new String[][]{{"text/private-value", unsupported},
                {"application/x-private;charset=UTF-8", unsupported}, {null, unsupported},
                {"application/json;charset=x-private", unparsed}, {"text/plain;charset=private-x", unparsed},
                {"application/json;charset=\"\"", unparsed}, {"private-value", unparsed}}) {
            var result = post("generate", GENERATE, c[0]);
            assertThat(result.statusCode()).isEqualTo(415);
            assertThat(result.body()).isEqualTo("{\"title\":\"Unsupported Media Type\",\"status\":415,"
                    + "\"detail\":\"" + c[1] + "\"}");
            assertThat(result.headers().allValues("Accept")).containsExactly("application/json, application/*+json");
            assertProblemHeaders(result);
        }
        assertThat(output).doesNotContain("private");
    }

    /** Bytes that the declared charset cannot decode are not valid JSON, unlike the same body encoded well. */
    @ParameterizedTest
    @ValueSource(strings = {"generate", "preview"})
    void undecodableBodyIsNotJson(String route) throws Exception {
        String type = "application/json;charset=UTF-32";
        byte[] bytes = BODIES.get(route).getBytes(Charset.forName("UTF-32BE"));
        var valid = post(route, HttpRequest.BodyPublishers.ofByteArray(bytes), type);
        var utf8 = post(route, BODIES.get(route));
        assertThat(valid.statusCode()).isNotEqualTo(400).isEqualTo(utf8.statusCode());
        assertThat(valid.body()).isEqualTo(utf8.body());
        // The closing brace becomes a code unit beyond Unicode.
        ByteBuffer.wrap(bytes).putInt(bytes.length - 4, 0x7fffffff);
        var result = post(route, HttpRequest.BodyPublishers.ofByteArray(bytes), type);
        assertThat(result.statusCode()).isEqualTo(400);
        assertThat(result.body()).isEqualTo("{\"title\":\"Bad Request\",\"status\":400,\"detail\":\"" + NOT_JSON + "\"}");
        assertProblemHeaders(result);
    }

    /**
     * The field name limit counts bytes in UTF-8 and UTF-16 code units in other charsets, so a
     * character outside the Basic Multilingual Plane counts twice, as the API reference states.
     */
    @ParameterizedTest
    @CsvSource({"UTF-8, \u00e9, 25000", "UTF-16, \u00e9, 50000", "UTF-32, \u00e9, 50000",
            "UTF-32, \uD83D\uDE00, 25000", "ISO-8859-1, \u00e9, 50000"})
    void limitsFieldNamesPerCharset(String charset, String character, int most) throws Exception {
        String unknown = "The request body has an unknown field. Known fields: groups, preferences, limit.";
        for (int count : new int[]{most, most + 1}) {
            byte[] bytes = first(PREVIEW, "\"" + character.repeat(count) + "\":1").getBytes(Charset.forName(charset));
            var result = post("preview", HttpRequest.BodyPublishers.ofByteArray(bytes),
                    "application/json;charset=" + charset);
            assertThat(result.statusCode()).isEqualTo(400);
            assertThat(result.body()).isEqualTo("{\"title\":\"Bad Request\",\"status\":400,\"detail\":\""
                    + (count == most ? unknown : PARSER_LIMIT) + "\"}");
        }
    }

    /**
     * Integers and booleans sent as JSON strings, integers sent as booleans and numbers sent as
     * strings are converted, and the string "null" is null for the offsets and a group's
     * optional, as the API reference states. The slot is closed, so whether open seats are
     * required decides whether a plan exists.
     */
    @Test
    void convertsScalarsAsDocumented() throws Exception {
        String closed = with(PREVIEW, "\"open\":true", "\"open\":false");
        String strict = with(with(with(closed, "\"openOnly\":true", "\"openOnly\":false"),
                "\"pinned\":[]", "\"pinned\":[\"1\"]"), "\"fewerDays\":false", "\"fewerDays\":true");
        String lenient = closed;
        for (var edit : new String[][]{{"\"openOnly\":true", "\"openOnly\":0"}, {"\"limit\":5", "\"limit\":\"5\""},
                {"[[1]]", "[[\"1\"]],\"optional\":\"false\""}, {"\"pinned\":[]", "\"pinned\":[1]"},
                {"\"fewerDays\":false", "\"fewerDays\":2"},
                {"\"zone\":1", "\"zone\":1,\"from\":\"null\",\"to\":\"null\""}}) {
            lenient = with(lenient, edit[0], edit[1]);
        }
        var expected = post("preview", strict);
        assertThat(expected.statusCode()).isEqualTo(200);
        assertThat(expected.body()).contains("\"classes\"", "\"days\":75").doesNotContain("omitted");
        assertThat(post("preview", lenient).body()).isEqualTo(expected.body());
        assertThat(post("preview", with(strict, "[[1]]", "[[1]],\"optional\":\"null\"")).body())
                .isEqualTo(expected.body());
        var openOnly = post("preview", closed);
        assertThat(openOnly.body()).contains("because of sections that are not open");
        assertThat(post("preview", with(closed, "\"openOnly\":true", "\"openOnly\":\"true\"")).body())
                .isEqualTo(openOnly.body());
    }
}
