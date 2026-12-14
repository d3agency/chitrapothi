# Agent eval results

`npm run eval -- --record` appends one row per run. Each cell shows pass or fail, then import warnings (w), check_design findings (f) and the judge's rubric average (1 to 5). A task passes when the agent made exactly one file, every import reported zero warnings, check_design reports zero findings on every artboard, and the rubric average is at least 3.5. The JSON for each run is in `results/`.

| Date | Agent model | Judge | Passed | login-screen | settings-page | pricing-table | dashboard | mobile-onboarding | landing-hero | email | data-table | modal | empty-state |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-14 | claude-opus-5-5 | opus | 0/10 | ❌ 1w 0f 4 | ❌ 14w 0f 4.3 | ❌ 5w 0f 4.2 | ❌ 53w 0f 4.3 | ❌ 32w 0f 4.3 | ❌ 5w 0f 4.3 | ❌ 13w 0f 4.2 | ❌ 6w 0f 4.3 | ❌ 21w 0f 4 | ❌ 7w 0f 4.5 |
