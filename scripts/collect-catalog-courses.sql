-- The 200 undergraduate courses with the most students in UNT's grade records of three spring
-- semesters. It needs the grade records of docs/data.md in the database and makes the course list:
--
--   docker compose exec -T db psql -U planner -At < scripts/collect-catalog-courses.sql \
--     > scripts/collect-catalog-courses.txt
select course_code
from distribution
join grade_count on grade_count.distribution_id = distribution.id
where period in ('2023 Spring', '2024 Spring', '2025 Spring')
  and course_code ~ '^[A-Z]+ [1-4][0-9]{3}[A-Z]?$'
group by course_code
order by sum(count) desc, course_code collate "C"
limit 200;
