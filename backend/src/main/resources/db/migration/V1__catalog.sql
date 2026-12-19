CREATE TABLE source (
    id text PRIMARY KEY,
    label text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('official', 'external', 'synthetic', 'benchmark')),
    url text
);

CREATE TABLE import_batch (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id text NOT NULL REFERENCES source,
    checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
    collected_on date NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT now(),
    record_count integer NOT NULL CHECK (record_count > 0),
    UNIQUE (source_id, checksum)
);

CREATE TABLE term (
    id text PRIMARY KEY,
    label text NOT NULL,
    starts date NOT NULL,
    ends date NOT NULL,
    batch_id bigint NOT NULL REFERENCES import_batch,
    CHECK (starts <= ends)
);

CREATE TABLE course (
    code text PRIMARY KEY,
    subject text NOT NULL,
    number text NOT NULL,
    CHECK (code = subject || ' ' || number),
    UNIQUE (subject, number)
);

CREATE TABLE offering (
    term_id text NOT NULL REFERENCES term ON DELETE CASCADE,
    course_code text NOT NULL REFERENCES course,
    title text NOT NULL,
    credits numeric(4,1) NOT NULL CHECK (credits BETWEEN 0 AND 30),
    description text NOT NULL DEFAULT '',
    prerequisites text NOT NULL DEFAULT '',
    corequisites text NOT NULL DEFAULT '',
    PRIMARY KEY (term_id, course_code)
);

CREATE TABLE instructor (
    id text PRIMARY KEY,
    name text NOT NULL
);

CREATE TABLE section (
    term_id text NOT NULL,
    course_code text NOT NULL,
    class_number text NOT NULL CHECK (class_number ~ '^[0-9]{1,8}$'),
    section_number text NOT NULL,
    component text NOT NULL,
    mode text NOT NULL,
    status text NOT NULL CHECK (status IN ('Open','Waitlist','Closed','Unknown')),
    seats integer CHECK (seats >= 0),
    capacity integer CHECK (capacity >= 0),
    timing text NOT NULL CHECK (timing IN ('scheduled','async','unknown')),
    CHECK (seats <= capacity),
    PRIMARY KEY (term_id, class_number),
    UNIQUE (term_id, course_code, class_number),
    FOREIGN KEY (term_id, course_code) REFERENCES offering ON DELETE CASCADE
);

CREATE TABLE section_instructor (
    term_id text NOT NULL,
    class_number text NOT NULL,
    instructor_id text NOT NULL REFERENCES instructor,
    PRIMARY KEY (term_id, class_number, instructor_id),
    FOREIGN KEY (term_id, class_number) REFERENCES section ON DELETE CASCADE
);

CREATE TABLE meeting (
    term_id text NOT NULL,
    class_number text NOT NULL,
    day smallint NOT NULL CHECK (day BETWEEN 1 AND 7),
    start_min smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
    end_min smallint NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
    campus text,
    room text,
    CHECK (start_min < end_min),
    PRIMARY KEY (term_id, class_number, day, start_min),
    FOREIGN KEY (term_id, class_number) REFERENCES section ON DELETE CASCADE
);

CREATE TABLE option_member (
    term_id text NOT NULL,
    course_code text NOT NULL,
    option_number integer NOT NULL CHECK (option_number > 0),
    class_number text NOT NULL,
    PRIMARY KEY (term_id, course_code, option_number, class_number),
    FOREIGN KEY (term_id, course_code, class_number)
        REFERENCES section (term_id, course_code, class_number) ON DELETE CASCADE
);

CREATE TABLE distribution (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id bigint NOT NULL REFERENCES import_batch,
    period text NOT NULL,
    course_code text NOT NULL REFERENCES course,
    section_number text NOT NULL,
    session text NOT NULL,
    instructor_label text NOT NULL,
    convention text NOT NULL,
    UNIQUE (batch_id, period, course_code, session, section_number)
);

CREATE INDEX distribution_course_period ON distribution (course_code, period);

CREATE TABLE grade_count (
    distribution_id bigint NOT NULL REFERENCES distribution ON DELETE CASCADE,
    grade text NOT NULL CHECK (grade ~ '^[A-Z]{1,5}$'),
    count integer NOT NULL CHECK (count > 0),
    PRIMARY KEY (distribution_id, grade)
);
