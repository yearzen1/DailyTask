# 设置项参考

> 类型：参考
> 状态：稳定
> 适用版本：v0.1.9+
> 相关：reference/i18n.md、reference/data-model.md

设置存在 `settings` 表，key/value，value 为 JSON。

---

| 设置 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `theme` | `system / light / dark` | `system` | 主题 |
| `language` | `system / zh-CN / en` | `system` | 语言；system 按 `navigator.language` 解析 |
| `gridZoom` | number 14–44 | 32 | 网格缩放 |
| `autoSettleMissed` | boolean | true | 过去空白投影为 missed |
| `dayStartHour` | 0–23 | 4 | 本地时间 00:00–12:00 到点进入当天，12:01–23:59 到点提前进入次日 |
| `dayStartMinute` | 0–59 | 0 | 起始分钟，旧设置沿用整点。设为 04:30 时，04:29 仍算前一天 |
| `alwaysOnTop` | boolean | true | 挂件置顶 |
| `autoLaunch` | boolean | false | 开机自启（安装版） |
| `navOrder` | string[] | `[]` | 侧栏顺序；空 = 默认 |
| `difficultyOrder` | string[] 或 null | `null` | 跨类型的任务 ID 顺序，从易到难。首次启动时按现有类型顺序初始化 |
| `todoDifficultyOrder` | string[] 或 null | `null` | 待办 ID 顺序，从易到难。首次加载按截止日期初始化 |
| `difficultyLevels` / `todoDifficultyLevels` | ID 到等级的映射 | `{}` | 任务、待办各自的等级，1 到 5，缺失或无效时按 3 处理 |
| `todaySort` | `type / difficulty` | `type` | 今日任务排序 |
| `widgetSort` | `type / difficulty` | `type` | 挂件任务排序，独立于今日 |
| `manageColumnWidths` | number[5] | `[24, 16, 16, 18, 26]` | 任务管理列宽，百分比，和 100 |


## 约束

- 坏值回退默认，不阻塞启动
- `autoLaunch` 以系统状态为准，settings 只是缓存
- `navOrder` 启动优先读库，localStorage 只做首屏缓存
- `manageColumnWidths` 长度必须为 5；旧版本存下的 6 段会先丢掉「类型」列再等比缩放；和偏离 100 超过 0.5 时等比缩放，越界回退默认
- 导出 / 导入包含全部设置
- `rotationGroups` 已不再属于设置项；旧数据在启动时迁移为循环类型，旧导出文件里出现该键时忽略
