-- 007_task_type_cycle.sql · 循环类型日程
-- 非空任务类型为循环类型（叶子），JSON 形如 { anchor, versions: [{ effectiveFrom, days }] }。

ALTER TABLE task_types ADD COLUMN cycle_schedule TEXT;
