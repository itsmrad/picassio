#!/usr/bin/env bash
# Edits one video file. Needs curl and jq. PICASSIO_URL chooses another server.
#   PICASSIO_KEY=pcs_live_... ./quickstart.sh holiday.mp4
set -euo pipefail
API="${PICASSIO_URL:-http://localhost:8787}/api/v1"
FILE=$1

call() { # call METHOD PATH [JSON]
  curl --fail-with-body --silent --show-error --request "$1" "$API$2" \
    --header "Authorization: Bearer $PICASSIO_KEY" \
    ${3:+--header "Content-Type: application/json" --data "$3"}
}

# 1. Create a project.
PROJECT=$(call POST /projects '{"name":"My first video"}' | jq -r .id)

# 2. Upload the file in parts.
SIZE=$(wc -c <"$FILE" | tr -d ' ')
DETAILS=$(jq -n --arg name "$(basename "$FILE")" --arg project "$PROJECT" --argjson size "$SIZE" \
  '{name: $name, mime: "video/mp4", sizeBytes: $size, projectId: $project}')
UPLOAD=$(call POST /assets "$DETAILS")
ASSET=$(jq -r .asset.id <<<"$UPLOAD")
PART=$(jq -r .partBytes <<<"$UPLOAD")
for ((OFFSET = 0; OFFSET < SIZE; OFFSET += PART)); do
  dd if="$FILE" bs="$PART" skip="$((OFFSET / PART))" count=1 status=none |
    curl --fail-with-body --silent --show-error \
      --request PUT "$API/assets/$ASSET/upload?offset=$OFFSET" \
      --header "Authorization: Bearer $PICASSIO_KEY" \
      --header "Content-Type: application/octet-stream" --data-binary @- >/dev/null
done
call POST "/assets/$ASSET/upload/finish" >/dev/null

# 3. Wait until it is ready.
until READY=$(call GET "/assets/$ASSET") && [ "$(jq -r .status <<<"$READY")" = ready ]; do
  [ "$(jq -r .status <<<"$READY")" != failed ] || { jq -r .error <<<"$READY" >&2; exit 1; }
  sleep 1
done

# 4. Put it on the timeline with a title. All operations happen, or none.
call POST "/projects/$PROJECT/commits" "$(jq '{
  label: "First cut",
  ops: [
    {type: "asset.add", asset: {id, kind, name, durationMs, width, height, hasAudio}},
    {type: "clip.add", trackId: "trk_main",
      clip: {type: "video", id: "clip_1", assetId: .id, startMs: 0, durationMs: .durationMs}},
    {type: "clip.add", trackId: "trk_overlay",
      clip: {type: "text", id: "clip_2", text: "Hello", startMs: 0,
        durationMs: ([2000, .durationMs] | min)}}
  ]
}' <<<"$READY")" | jq '{revision}'

echo "Project: $PROJECT"
