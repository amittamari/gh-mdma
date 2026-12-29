# Offline mode

Offline mode keeps the last ten projects on the device.
Edits are sent when the connection is back.

## Goals

- Open a project without a connection
- Never lose an edit
- Support every file type

| Metric | Today | Target |
|---|---|---|
| Time to open | 4.2 s | 2 s |
| Lost edits | 0.3% | 0.1% |

## Rollout

We start with internal teams in March.

```js
const rollout = { stage: "internal", percent: 100 };
enable("offline-mode", rollout);
```
