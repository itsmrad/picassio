set -ex
export OUT=$PWD/walk
mkdir -p $OUT
F=$HOME/.cache/picassio/bin/ffmpeg
mk() { $F -v error -y -f lavfi -i "gradients=s=1280x720:c0=${2}:c1=${3}:d=${4}:r=30:speed=0.02" -f lavfi -i "aevalsrc='0.15*sin(2*PI*${5}*t)*lt(mod(t,1),0.3)':d=${4}:s=48000" -vf "drawtext=text='${1}':fontsize=110:fontcolor=white:x=(w-tw)/2:y=(h-th)/2,format=yuv420p" -shortest "$OUT/${1}.mp4"; }
mk Intro 0x1f3a5f 0xc96f3b 12 330
mk Garden 0x14532d 0x7dd3fc 8 440
cd apps/server
env PORT=18791 APP_URL=http://localhost:18791 DATA_DIR=../web/node_modules/.walk DATABASE_URL= S3_BUCKET= LOG_LEVEL=warn \
  FAL_KEY=stand-in ANTHROPIC_API_KEY=stand-in \
  node --import tsx --import ../web/e2e/zz-stand-in.ts --import ../web/e2e/stand-in-model.ts src/main.ts > $OUT/server.log 2>&1 &
server=$!
for i in $(seq 60); do curl -sf localhost:18791/api/health >/dev/null && break; sleep 1; done
(cd ../web && npx playwright test -c e2e/zz.config.ts) 2>&1 | tee $OUT/walk.log || true
$HOME/.cache/picassio/bin/ffprobe -v error -show_entries stream=codec_name,width,height:format=duration $OUT/out.mp4 | tee $OUT/ffprobe.txt || true
set +e
bash ../web/e2e/zz-connect.sh 2>&1 | tee $OUT/connect.log
kill $server
