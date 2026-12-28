# What a 3D film costs with a key of your own

Worked out on 2026-12-28 for "make a funny 3d story reel": 40 seconds, about 40 shots. **No film was
made for this and no model was asked.** The texts are measured. The tokens are their bytes divided by
three, and the number of steps and the length of the answers are assumed. Expect the real price to
differ, and measure it when a key may be used.

| Words of the model, per film | With the cache | Without | The most, in the price a person agrees to |
|---|---|---|---|
| Claude Opus 5.6 | $1.39 | $7.89 | $2.50 |
| Claude Sonnet 5.6 | $0.69 | $3.95 | $1.50 |
| Claude Haiku 5.5 | $0.04 | $0.20 | none needed, it stays below $0.50 |

The price in the chat also counts the voices, when a voice service is connected. One sum, the number on
the button, is then the most for all of it. Without a single repair a film takes about half the steps and costs about half.

## What was counted

| Text | Bytes |
|---|---|
| Instructions | 4,153 |
| 32 tools | 39,716 |
| `scene_kit` | 16,039 |
| A way of telling | 1,902 to 6,261 |
| A finished film of 36 to 41 shots | 11,800 to 15,200 |

A sheet of `scene_look` holds 8 shots and is about 2,160 tokens, so 40 shots are 5 sheets.

Assumed: 30 steps with repairs. Together they read 1,736,000 tokens from the cache, write 94,000 to
it, and answer with 28,500. The conversation ends at about 94,000 tokens. Without the cache the same
steps send 1,830,000 tokens at the full price.

Prices of the provider on that day, for a million tokens:

| | Input | Written to the cache | Read from it | Output |
|---|---|---|---|---|
| Opus 5.6 | $4 | $5 | $0.20 | $20 |
| Sonnet 5.6 | $2 | $2.50 | $0.10 | $10 |
| Haiku 5.5, up to 100,000 tokens | $0.10 | $0.125 | $0.01 | $0.50 |
| Haiku 5.5, longer | $0.50 | $0.625 | $0.05 | $2.50 |

## Which model

- **A key of Anthropic or OpenRouter:** Haiku 5.5 stays the default. It is measured for edits
  ([editing-agent.md](editing-agent.md)) and a film on it costs a few cents. Nobody has measured how good
  its films are. For films we suggest Sonnet 5.6, at half the price of Opus.
- **A Claude Code subscription:** the usual model of the plan, or Opus for whole films. Nothing is
  paid for each film, but it uses up the plan.
