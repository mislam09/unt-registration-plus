INSERT INTO source VALUES ('fixture', 'Fixture', 'synthetic', NULL),
                          ('past', 'Historical test fixture', 'external', 'https://example.org/');
INSERT INTO import_batch (id,source_id,checksum,collected_on,record_count)
    OVERRIDING SYSTEM VALUE VALUES
    (-1,'fixture',repeat('a',64),current_date,2),(-2,'past',repeat('b',64),current_date,1);
INSERT INTO term VALUES ('fixture','Sample',current_date,current_date+90,-1);
INSERT INTO course VALUES ('ZZ 1','ZZ','1'), ('ZZ 2','ZZ','2');
INSERT INTO offering VALUES ('fixture','ZZ 1','Logic',3),('fixture','ZZ 2','Geometry',4);
INSERT INTO section VALUES
    ('fixture','ZZ 1','200','001','Lecture','Hybrid','Open',1,20,'scheduled'),
    ('fixture','ZZ 1','201','301','Lab','In person','Open',1,20,'scheduled'),
    ('fixture','ZZ 2','202','001','Lecture','In person','Closed',0,20,'scheduled');
INSERT INTO option_member VALUES ('fixture','ZZ 1',1,'200'), ('fixture','ZZ 1',1,'201'),
                                ('fixture','ZZ 2',1,'202');
INSERT INTO meeting VALUES
    ('fixture','200',1,600,650,'Denton',NULL),('fixture','200',2,800,850,'Discovery Park','X'),
    ('fixture','201',3,660,720,'Denton','Y'), ('fixture','202',1,600,700,'Denton','Z');
INSERT INTO instructor VALUES ('test:1','Alex Test'), ('test:2','Pat Test');
INSERT INTO section_instructor VALUES ('fixture','200','test:1'), ('fixture','200','test:2');
INSERT INTO distribution OVERRIDING SYSTEM VALUE VALUES
    (-1,-2,'2017 Fall','ZZ 1','001','1','Example','Historical');
INSERT INTO grade_count VALUES (-1,'A',10),(-1,'W',2);
