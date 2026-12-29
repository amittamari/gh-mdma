# Offline mode

Offline mode keeps the last **fifty** projects on the device.
Edits are sent when the connection is back.
If two people changed the same line, the latest edit wins.

## Goals

- Open a project without a connection
- Never lose an edit

| Metric | Today | Target |
|---|---|---|
| Time to open | 4.2 s | 1 s |
| Lost edits | 0.3% | 0% |

## Rollout

We start with paying customers in April.

```js
const rollout = { stage: "customers", percent: 5 };
enable("offline-mode", rollout);
```

> [!TIP]
> Turn the flag off to go back. Nothing has to be deployed.
