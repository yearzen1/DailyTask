-- 008_align_name_periods.sql · 第一个名称段起点对齐任务最早打卡区间起点
-- 修复改过开始日期后名称段起点停留在未来/过去的旧数据；只移动第一段，后续改名段不变。

UPDATE task_name_periods
SET start_date = (
  SELECT MIN(i.start_date)
  FROM task_intervals i
  WHERE i.task_id = task_name_periods.task_id
)
WHERE id IN (
  SELECT first_period.id
  FROM task_name_periods first_period
  WHERE first_period.id = (
    SELECT p.id
    FROM task_name_periods p
    WHERE p.task_id = first_period.task_id
    ORDER BY p.start_date ASC, p.id ASC
    LIMIT 1
  )
)
AND EXISTS (
  SELECT 1
  FROM task_intervals i
  WHERE i.task_id = task_name_periods.task_id
)
AND (
  SELECT MIN(i.start_date)
  FROM task_intervals i
  WHERE i.task_id = task_name_periods.task_id
) <= COALESCE(end_date, '9999-12-31')
AND start_date <> (
  SELECT MIN(i.start_date)
  FROM task_intervals i
  WHERE i.task_id = task_name_periods.task_id
);
