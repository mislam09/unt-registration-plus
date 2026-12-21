INSERT INTO source VALUES ('fixture', 'Fixture', 'synthetic', NULL),
                          ('past', 'Historical test fixture', 'external', 'https://example.org/'),
                          ('bench', 'Benchmark fixture', 'benchmark', NULL);
INSERT INTO import_batch (id,source_id,checksum,collected_on,record_count)
    OVERRIDING SYSTEM VALUE VALUES
    (-1,'fixture',repeat('a',64),current_date,2),(-2,'past',repeat('b',64),current_date,1),
    (-3,'bench',repeat('c',64),current_date,1);
INSERT INTO term VALUES ('fixture','Sample',current_date,current_date+90,-1),
                        ('later','Later sample',current_date+120,current_date+210,-1),
                        ('bench','Benchmark sample',current_date+240,current_date+330,-3);
INSERT INTO course VALUES ('ZZ 1','ZZ','1'), ('ZZ 2','ZZ','2');
INSERT INTO offering VALUES ('fixture','ZZ 1','Logic',3),('fixture','ZZ 2','Geometry',4),
                            ('later','ZZ 1','Logic',3),('later','ZZ 2','Logic sequel',3);
INSERT INTO section VALUES
    ('fixture','ZZ 1','200','001','Lecture','Hybrid','Open',1,20,'scheduled'),
    ('fixture','ZZ 1','201','301','Lab','In person','Open',1,20,'scheduled'),
    ('fixture','ZZ 2','202','001','Lecture','In person','Closed',0,20,'scheduled'),
    ('fixture','ZZ 2','203','002','Lecture','Web','Closed',0,20,'async'),
    ('later','ZZ 1','204','001','Lecture','In person','Open',3,20,'scheduled'),
    ('later','ZZ 2','202','002','Lecture','Web','Open',5,20,'scheduled');
INSERT INTO option_member VALUES ('fixture','ZZ 1',1,'200'), ('fixture','ZZ 1',1,'201'),
                                ('fixture','ZZ 2',1,'202'), ('fixture','ZZ 2',2,'203'),
                                ('later','ZZ 1',1,'204'), ('later','ZZ 2',1,'202');
INSERT INTO meeting VALUES
    ('fixture','200',1,600,650,'Denton',NULL),
    ('fixture','201',3,660,720,'Denton','Y'), ('fixture','202',1,600,700,'Denton','Z'),
    ('later','202',5,900,950,'Frisco','F'), ('later','204',1,600,650,'Denton','A'),
    ('later','204',3,600,650,NULL,NULL);
INSERT INTO meeting VALUES
    ('fixture','200',2,800,850,'Discovery Park','X',current_date+7,current_date+48);
INSERT INTO instructor VALUES ('test:1','Alex Test'), ('test:2','Pat Test'), ('test:3','Quinn Later');
INSERT INTO section_instructor VALUES ('fixture','200','test:1'), ('fixture','200','test:2'),
                                      ('later','202','test:3');
INSERT INTO distribution OVERRIDING SYSTEM VALUE VALUES
    (-1,-2,'2017 Fall','ZZ 1','001','1','Example','Historical'),
    (-2,-1,'2019 Fall','ZZ 1','001','1','Synthetic','Historical'),
    (-3,-2,'2017 Fall','ZZ 2','001','1','Example','Historical'),
    (-4,-2,'2017 Fall','ZZ 2','002','1','Example','Historical'),
    (-5,-2,'2017 Fall','ZZ 2','003','1','Another','Historical'),
    (-6,-2,'2018 Spring','ZZ 2','001','1','Example','Historical'),
    (-7,-2,'2017 Spring','ZZ 2','001','1','Example','Historical');
INSERT INTO grade_count VALUES (-1,'A',10),(-1,'W',2),(-2,'A',50),
                               (-3,'A',3),(-3,'B',4),(-4,'A',2),(-4,'F',1),(-5,'C',6),
                               (-6,'A',1),(-7,'B',2);
INSERT INTO grade_coverage VALUES (-2,'2017 Fall','ZZ 1','Historical','shown',1,12),
    (-2,'2017 Fall','ZZ 1','Historical','enrollment_mismatch',1,40),
    (-2,'2017 Fall','ZZ 1','Historical','small_group',1,NULL),
    (-1,'2019 Fall','ZZ 1','Historical','missing_instructor',2,70),
    (-2,'2018 Fall','ZZ 2','Historical','no_grades',2,NULL),
    (-2,'2018 Fall','ZZ 2','Historical','small_group',1,NULL);
