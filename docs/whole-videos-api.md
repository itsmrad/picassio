# A whole video through the API

Your program sends a topic, a person reads the script, and you get a video file. A video that is being
made is called a **run**. In the app, this is [Make a whole video](whole-videos.md).

This **costs money**. You need a [key for Anthropic](keys-and-limits.md#keys-for-ai-providers), and an API
key with the `read`, `edit`, `generate`, and `export` scopes. Set `API`, `AUTH`, and `PROJECT` as in
[your first API call](api.md).

## 1. Ask what it costs

```sh
cat > brief.json <<EOF
{"projectId":"$PROJECT","brief":"Why rivers bend, for curious adults","durationMs":60000,"voice":"none"}
EOF
curl -s $API/runs/estimate -H "$AUTH" -H 'Content-Type: application/json' -d @brief.json \
  | jq '{lowUsd, highUsd, minutes, budgetUsd, leastUsd}'
```

Nothing is made or charged. `budgetUsd` is the most the run may spend. To change it, put `budgetUsd` in
the brief. Below `leastUsd` the run is refused.

`"voice":"none"` leaves out the narrator. Without it, a narrator speaks, which needs a key for a voice
service. `/docs/api` on your server lists every field.

## 2. Start

```sh
RUN=$(curl -s $API/runs -H "$AUTH" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: rivers-1' -d @brief.json | jq -r .id)
```

Choose a new `Idempotency-Key` for each video. If no answer comes, send the same request with the same
key: you get the same run, and pay once.

## 3. Wait

```sh
wait_for_run() {
  while curl -s $API/runs/$RUN -H "$AUTH" > run.json; [ "$(jq -r .status run.json)" = active ]; do sleep 5; done
  jq '{status, message, pausedBy, spentUsd}' run.json
}
wait_for_run
```

| `status` | What to do |
|---|---|
| `active` | Wait |
| `review` | Read the script, then continue (step 4) |
| `paused` | A spending limit was reached, or your balance at a provider is empty. `pausedBy` says which. For `run_limit`, continue with a higher `budgetUsd`. For `no_credit`, add money at the provider, then continue |
| `failed` | `message` says why. Continue tries again and keeps finished steps |
| `cancelled` | Somebody stopped it. Continue goes on from there |
| `succeeded` | Export it (step 5) |

Instead of asking again and again, use the `run.waiting` and `run.finished` [webhooks](webhooks.md).

## 4. Read the script and continue

A run stops once for you to read the script. `"justMakeIt":true` in the brief leaves this out, unless the
script has a problem that a person should see.

```sh
jq -r '.plan.scenes[] | "\(.id)  \(.headline): \(.narration)"' run.json
```

To change it, send the whole plan back. Its `version` goes up with each change:

```sh
jq '.plan | .title = "Why rivers bend"' run.json > plan.json
curl -s -X PUT $API/runs/$RUN/plan -H "$AUTH" -H 'Content-Type: application/json' -d @plan.json > run.json
```

Continue with the version you read. If somebody has changed the script since, you get `409`. A run that
stopped before it had a script has no version, and this sends none:

```sh
curl -s $API/runs/$RUN/resume -H "$AUTH" -H 'Content-Type: application/json' \
  -d "$(jq -c '{version: .plan.version} | del(..|nulls)' run.json)" | jq '{status}'
wait_for_run
```

To stop, send `POST /runs/$RUN/cancel`. Finished steps are kept.

## 5. Export

The video is now an ordinary project. [Export it](export-and-agent.md#export), or
[edit it](api.md#3-edit) first.

Look at every scene before you publish: a model can be wrong.
