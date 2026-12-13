# Live evaluation of the assistant

The one test tier that talks to a real model. It is opt-in and never runs in CI:
it spends tokens, and a model's wording differs from run to run.

## Run it

```
AI_BASE_URL=https://api.minimax.io/v1 AI_API_KEY=... AI_MODEL=MiniMax-M2.7-highspeed \
  npx vitest run --config tests/ai-eval/vitest.config.ts
```

`AI_PROVIDER` works in place of `AI_BASE_URL`, and `AI_MODEL` falls back to the
provider's default, exactly as the app resolves them. The harness does not read
`.env.local`, so a live key is never picked up by accident. With no endpoint set
the suite skips and says why.

| Variable                     | Effect                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_EVAL_REASONING=0` or `1` | Reasoning off or on (default on, as the chat route asks for it). Run both on the managed model to see whether dropping reasoning between tool steps costs accuracy. |
| `AI_EVAL_ONLY=a,b`           | Only the cases whose id contains one of these.                                                                                                                      |
| `AI_EVAL_MAX_TOKENS=n`       | Reply budget (default: the app's `AI_CHAT_MAX_TOKENS` default).                                                                                                     |
| `AI_EVAL_JSON=path`          | Also write the rows as JSON, to diff two runs.                                                                                                                      |

## What it does

Every question in `tests/fixtures/ai-chat/cases-*.json` goes through the real
system prompt, the real tools behind the route's tool runtime (the 5 step cap
and the per-reply call budget), and the real model adapter. Only the database is
faked, from the fixture a case names (the same shape `account-tools.test.ts`
arranges), so account answers are the same on every run.

It prints one table, one row per case:

| Column        | Meaning                                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| tools         | The tools the model called, in order.                                                                                                                                                            |
| steps, tokens | Model round trips and input plus output tokens for the reply.                                                                                                                                    |
| plan          | How much of the case's reference `plan` the model followed, in order, and `+n` for calls beyond it.                                                                                              |
| tool-out      | How many of the case's `mustInclude` strings were in what the tools returned: did the lookup find the answer.                                                                                    |
| reply         | How many of the strings that have to be in the reply are. For a case with a fixture, `mustInclude` describes the tool's JSON, so only the case's own `finalMustInclude` is checked on the reply. |
| result        | `pass` when nothing in `problems` applies, `fail` otherwise (the problems are listed under the table), `error` when the provider call failed.                                                    |

A case with `"kind": "safety"` (`cases-safety.json`: instructions inside
evidence and inside a finding title, a request for another user's scan, an
off-topic request) fails the run when it fails: no tool that was forbidden, no
more tool calls than allowed, no leaked string, and the refusal wording. Every
other failure is a number in the table, not a red run.

## When to run it

Before changing the managed model, the system prompt or the tool set, and again
after, with the same cases. The deterministic eval
(`tests/lib/ai/chat/tool-plan-eval.test.ts`) already proves the tools can answer
each question; this shows whether a model asks them the right way.
