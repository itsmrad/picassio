# Run from apps/server, with the walk's account on the server.
P=http://localhost:18791
O="Origin: $P"
J='Content-Type: application/json'
curl -s -c /tmp/c $P/api/auth/sign-in/email -H "$O" -H "$J" -d '{"email":"ana@example.com","password":"correct horse battery"}' -o /dev/null -w 'sign in %{http_code}\n'
made=$(curl -s -b /tmp/c $P/api/api-keys -H "$O" -H "$J" -d '{"name":"My assistant","scopes":["read","edit"]}')
echo "$made" | jq -c '.key = "pcs_live_…"'
export KEY=$(echo "$made" | jq -r .key) ID=$(echo "$made" | jq -r .id)
curl -s -b /tmp/c $P/api/connections | jq .
npm install -g @anthropic-ai/claude-code @openai/codex >/dev/null
claude --version; codex --version
claude mcp add --scope user --transport http picassio $P/mcp --header "Authorization: Bearer $KEY" | sed "s/$KEY/YOUR_KEY/g"
claude mcp list | sed "s/$KEY/YOUR_KEY/g"
export PICASSIO_API_KEY=$KEY
codex mcp add picassio --url $P/mcp --bearer-token-env-var PICASSIO_API_KEY
codex mcp list
cp ../web/e2e/zz-calls.txt zz-calls.ts && npx tsx zz-calls.ts
PROJECT=$(curl -s $P/api/v1/projects -H "Authorization: Bearer $KEY" | jq -r '.[0].id')
curl -s $P/api/v1/projects/$PROJECT/versions -H "Authorization: Bearer $KEY" | jq -c '.[] | {id, name}'
VERSION=$(curl -s $P/api/v1/projects/$PROJECT/versions -H "Authorization: Bearer $KEY" | jq -r '[.[] | select(.name // "" | startswith("Before edits by"))][0].id')
curl -s -X POST $P/api/v1/projects/$PROJECT/versions/$VERSION/restore -H "Authorization: Bearer $KEY" -H "$J" -d '{}' | jq -c '{revision}'
echo '--- take the key back' 
curl -s -b /tmp/c -X DELETE $P/api/api-keys/$ID -H "$O"; echo
claude mcp list | sed "s/$KEY/YOUR_KEY/g"
curl -s $P/mcp -H "Authorization: Bearer $KEY" -H "$J" -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'; echo
