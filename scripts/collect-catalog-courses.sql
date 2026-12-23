-- The 200 undergraduate courses with the most students in UNT's grade records of three spring
-- semesters. It needs the grade records of docs/data.md in the database and makes the course list:
--
--   docker compose exec -T db psql -U planner -At < scripts/collect-catalog-courses.sql \
--     > scripts/collect-catalog-courses.txt
with renamed (old, code) as (
  -- Courses that UNT lists under a new code since then, with the same number and title. The students of
  -- both codes count together. The API reads the same pairs from renamed-courses.json.
  values ('BUSI 3660', 'MGMT 3660'),
         ('BUSI 4940', 'MGMT 4940'),
         ('BUSI 5190', 'MGMT 5190'),
         ('CEXM 3800', 'ICON 3800'),
         ('FINA 2770', 'FIPL 2770'),
         ('HMGT 1450', 'NUTR 1450'),
         ('HMGT 2460', 'NUTR 2460'),
         ('MATH 3680', 'STAT 3680'),
         ('MATH 4650', 'STAT 4650'),
         ('OPSM 4810', 'PRCH 4810')
)
select coalesce(code, course_code)
from distribution
join grade_count on grade_count.distribution_id = distribution.id
left join renamed on old = course_code
where period in ('2023 Spring', '2024 Spring', '2025 Spring')
  and course_code ~ '^[A-Z]+ [1-4][0-9]{3}[A-Z]?$'
group by 1
order by sum(count) desc, coalesce(code, course_code) collate "C"
limit 200;
