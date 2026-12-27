# Higgsfield deep dive (web, checked 27 Dec 2026)

Picassio research. No Higgsfield account, no generation, no connected Higgsfield tools. Vendor pages prove claims, not quality. **[2nd]** = third-party. **[unverified]** = not on a primary source. Prompt fragments below are original wording for Picassio, not copied from Higgsfield.

---

## 1. What Higgsfield is

Higgsfield ([higgsfield.ai](https://higgsfield.ai/)) is a hosted creative suite: image, video and audio generation plus named studios. Homepage as of this check: Seedance 2.5, Muse 2, Nano Banana 3, Kling 4.5, Happy Wan (up to 45 s), Higgsfield MCP for Claude. Native models: Soul (images), Popcorn (storyboard frames), DoP / “Higgsfield Standard” (image-to-video presets), Cinema Studio, Genjutsu (motion transfer / object swap). Partner models sit in the same picker ([enterprise models](https://higgsfield-enterprise-help.higgsfield.app/docs/ai-models), [tools](https://higgsfield-enterprise-help.higgsfield.app/docs/tools-creative-workflow)).

Studios that matter for Picassio: **Cinema Studio**, **Camera Controls / DoP**, **Visual Effects**, **Canvas**, **Editing Room**, **Marketing Studio**, **Ads Studio**, **Soul ID / Elements**, **MCP / CLI / API**.

---

## 2. Camera-motion presets and how they map to models

### Two libraries, two contracts

**A. Camera Controls / DoP** ([camera-controls](https://higgsfield.ai/camera-controls), [DoP help](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-use-dop))

- Image-to-video. Needs a keyframe. Text-only is refused.
- Each preset is a **motion blueprint**. Official help: the preset defines camera logic; the prompt describes the scene. Duration 3 or 5 s. Seed and steps in Advanced.
- Categories: Effects, Basic Camera Control, Epic Camera Control, Catch the Pulse, New/Trending. **Mix** stacks presets in one generation.
- Model shown as Higgsfield Standard. DoP is proprietary and not a public BYOK model.
- MCP can browse and run the same image-to-video preset catalog ([MCP help](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp.md)). Free/unlimited gens **do not** apply to presets.

**B. Cinema Studio 4.0** ([4.0 guide](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide), [product](https://higgsfield.ai/cinematic-video-generator), [help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio))

- Prompt + Director’s Panel. Moves are `#` chips. Official 4.0 copy: stack several; they run in order. 4.0 guide: **one movement per shot**. Treat stacking as vendor-inconsistent.
- Named on the product page: Snorricam, Robot arm, Tilt up/down, Rack focus, POV, Pan left/right, Crane up/down, Side tracking, Pedestal up/down, Handheld, Tracking, Drone orbit, Dolly zoom, Aerial pullback, Static, Bullet time, Whip pan, Slow zoom in/out, Arc left/right, Truck left/right, Dolly in/out, Slider left/right, Crush zoom, Helicopter shot.
- Launch post: 30+ presets vs 9 in 3.5 ([4.0 launch](https://higgsfield.ai/blog/cinema-studio-4-0)). Full 4.0 list is not published as a table **[unverified beyond named examples]**.
- 3.5 used **Camera MoveSet styles** (10, cinematographer-inspired) as a project-wide register, not a per-shot path ([help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio)).
- 3.0 speed ramps: Linear, Auto, Flash In, Flash Out, Slow-mo, Bullet Time, Impact, Ramp Up.
- Tempo: Auto / Chaotic / Dynamic / Calm / Single shot. A 4.0 cinematic guide (via [2nd] Aliteq, 27 Dec 2026) reports Auto splitting short clips into cuts; Single shot keeps one take. **[2nd]**
- Other models (Seedance named) can run inside Cinema Studio; panel, cast and grade stay ([product FAQ](https://higgsfield.ai/cinematic-video-generator)). How much of the Director’s Panel still applies on a non-native engine is **[unverified]**.

### Camera Controls names (gallery, 27 Dec 2026)

Fetched from [camera-controls](https://higgsfield.ai/camera-controls). Page title says 50+. Unique names seen: Eyes In, Static, Pan Left, Aerial Pullback, Timelapse Glam, Arc Left, Zoom Out, Tilt up, Dolly In, Super Dolly In, Low Shutter, Timelapse Human, Timelapse Landscape, Dolly Right, Head Tracking, Dolly Out, Bullet Time, Crane Up, Handheld, Dolly Zoom Out, Crash Zoom Out, Object POV, Zoom In, General, Whip Pan, Hyperlapse, Flying Cam Transition, Dolly Left, Rapid Zoom Out, Hero Cam, Jib up, Rapid Zoom In, Jib Down, Fisheye, Crane Down, Car Grip, Buckle Up, Tilt Down, Overhead, Lazy Susan, Crash Zoom In, Dolly Zoom In, Through Object Out, 3D Rotation, Through Object In, Glam, Wiggle, Focus Change, Super Dolly Out, 360 Orbit, Arc Right, Snorricam, Incline, Car Chasing, Dutch Angle, YoYo Zoom, Eating Zoom, FPV Drone, Mouth In, Double Dolly, Robo Arm, Pan Right, BTS, Road Rush, Crane Over The Head. **[2nd]** Aliteq counted 65 tiles on 2 Dec 2026 ([list](https://aliteq.com/higgsfield-camera-moves)). Tile-to-DoP mapping is inferred from DoP help, not confirmed per tile **[unverified]**.

### Prompt mapping (what Picassio should copy as a *pattern*)

DoP: preset owns the path; prompt owns subject, action, light. Cinema Studio: settings own optics; prompt owns scene; move is a chip **or** named in text. Enterprise help: order subject/action, setting/light, camera, mood; specific verbs (dolly in, crane up, arc right) beat vague ones ([models](https://higgsfield-enterprise-help.higgsfield.app/docs/ai-models)).

Public video APIs have no DoP-style motion blueprint. Picassio must compile a preset into: (1) a prompt fragment with speed, path, and end framing, (2) optional first/last frame, (3) a Ken Burns fallback when the model ignores camera language.

---

## 3. Character consistency: Soul ID, Cast, Elements

| Layer | What it is | Limits |
|---|---|---|
| **Soul ID** | Train on 20–80 recent photos of one person. Paid plan. Minutes. Face applied across Soul family. | “Clearly the same person,” not pixel-identical. One person. **Not exportable.** Free plan cannot train or generate with it. ([Soul ID help](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-create-and-use-a-soul-id-character), updated 11 Nov 2026) |
| **Elements** | Saved Character / Location / Prop from one or more images or a video. `@` tag in prompt. Multi-character scenes. Soul ID auto-appears as an Element. | A single reference still drifts across many separate gens; Element reuse is the intended fix. ([consistent shots](https://higgsfield.ai/blog/consistent-characters-locations), 4 Nov 2026) |
| **Soul Cast / AI Cast** | Menu-built fictional actor: genre, era, archetype, body, outfit. Save to Elements. | Invented people, not a real likeness. ([Cast help via Cinema Studio](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio), [Soul Cast](https://higgsfield.ai/blog/soul-cast-ai-filmmaking)) |
| **Seedance @refs** | `@character` / `@style` / `@motion` / `@audio` inside one clip. | Cross-clip: save an Element. ([Seedance help](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-use-seedance)) |
| **Cinema 4.0 refs** | Up to 50 refs per generation in the app. API: 30 images, 10 videos, 10 audio, max 50. | ([4.0 guide](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide)) |

Soul ID photo rules (official): varied angles and expressions, no sunglasses/heavy shadow/crop, at least one full-height shot, photos from the last 4–5 months, one subject per photo, consent required.

Older competitor notes listed 5+ vs 20–80 photos. Current help is **20 or more, up to 80**. Use that.

---

## 4. Cinema / Canvas / Editing Room

**Cinema Studio versions** ([help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio)): 2.0 Hero Frame First (sensor, lens, focal length, aperture, stacked moves, start/end frames); 2.5 Soul Cast + colorgrade; 3.0 physics, 9 refs, native audio; 3.5 Claude AI Director (drafts shots, never generates), project Elements, collab; 4.0 Director’s Panel, 50 refs, extend/edit.

4.0 optics ([guide](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide)): bodies Modern / 35mm Film / 8mm Film / DV Camcorder; lenses Clean Sharp, Anamorphic, Vintage Anamorphic, Warm Vintage, Halation Vintage; aperture f/1.4, f/4, f/11. Genre: General, Action, Epic, Drama, Comedy, Horror, Noir. Era: 1960s–2020s. Emotion wheel: Hope, Anger, Joy, Trust, Fear, Surprise, Sadness, Disgust, tagged `@character`. Lighting: Silhouette, Practicals, Window, Overhead fall, Contre jour, Soft cross, or manual color/brightness/diffusion/angle. 50+ color templates.

**Spec conflict:** 4.0 guide (27 Oct 2026) says clips up to **30 s**, web **1080p**, API **480p/720p**. Product page ([cinematic-video-generator](https://higgsfield.ai/cinematic-video-generator)) claims **native 4K** and **up to one minute**. Prefer the dated guide until a later primary source reconciles this.

Credit table in the 4.0 guide (16:9, native audio, checked 24 Oct 2026): 10 s = 30 / 70 / 160 credits at 480p / 720p / 1080p; 30 s = 90 / 210 / 480. Dollar estimates used a stale $49 / 1,000-credit Plus rate.

**Canvas** ([help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-canvas)): node board. Prompt → image → video → edit. Every model as a node. Parallel compare, templates, live collab. Building is free; credits on generate. Unlimited does **not** apply in Canvas ([pricing.md](https://higgsfield.ai/pricing.md)).

**Editing Room** ([blog](https://higgsfield.ai/blog/higgsfield-editing-room), 21 Nov 2026): upload up to 10 min, auto shot-split. Tools: Swap person (Genjutsu, 2–30 s, multi-shot), Change angle, Change location (multi-shot), Move camera (dolly/pan/orbit on a static shot), Relight, Edit with prompt (brush). Angle / Move / Relight: 2–15 s, one shot. Output 480/720/1080p. Compare/split preview. MCP access “rolling out gradually.”

Standalone **Video Relight** and **Color Palette** ([blog](https://higgsfield.ai/blog/video-relight-color-palette-higgsfield), 20 Aug 2026): same six light presets; 15 s clip listed at 135 credits each.

**Supercomputer** ([intro](https://higgsfield.ai/supercomputer-intro)): chat agent that picks models and presets. Unlimited does not apply.

---

## 5. Effects presets

[Visual Effects](https://higgsfield.ai/effects): one-photo recipes. Names on the gallery include Floating fall, High flip, Burning man, Scrapbook collage, Comic, Frozen in motion, Particles, Studio slide, Incline, Act natural, Clones, Earth zoom, Cutout, Melting, Architecture wave, Eyes in, Street colossus, Vanish, Moonwalk, Tracking, LSD, Blue depth, Wild ride, World morphing, Stop world, Bullet time, Infinite clones, Superstar, Smash and grab, Lidar transition, Fallen angel, Fairytale castle.

[2nd] Aliteq, 27 Dec 2026: 87 effect pages (54 VFX + 33 Mixed Media). VFX default 720p 9:16. Credits on Generate, signed out: about 15–120 for VFX, 160 for Mixed Media ([list](https://aliteq.com/higgsfield-effects-list)). Earth zoom 25 credits, Melting 49, Lidar 31.5 on those pages. Treat credit numbers as **[2nd]** unless re-read on the vendor page.

Effects are mostly **subject/world gags**, not camera grammar. Picassio should ship a small set of reproducible looks (orbit, earth-scale pull, freeze, melt, clone) and skip trend names.

---

## 6. Ads / marketing studio

**Marketing Studio** ([help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-marketing-studio-to-create-video-ads), [blog](https://higgsfield.ai/blog/new-marketing-studio-higgsfield), 18 Aug 2026): template-first. Categories: Product shot, Motion, UGC, TikTok, Ads, Posters, Marketplace. Inputs: product image, URL (brand scrape), UGC reference-ad recreate, or free prompt. Blog: **1,500+** templates. UGC: Faceless / Talking Head / Silent, up to 15 s. Motion: Hypermotion, 2D Product Motion, Mixed Media, Motion Design. Posters editable in Higgsfield Layers. Marketplace copy disclaims official partnerships.

**Ads Studio** ([help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-ads-studio)): chat agent + brand kit (site scrape or manual). Styles include Micro drama, Cinematic story, Cartoon story, Meta image ads. Same avatar across ads. Ad Multiplier. Meta Ads account connect. Default **Generate without asking**. Long video ads “up to about an hour.”

MCP exposes Marketing Studio, Ads Studio `/microdrama-ads` and Ad multiplier ([MCP help](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp.md)).

---

## 7. Multi-model access

Enterprise help (24 Jul 2026) groups: Soul / Soul Cinema; Popcorn; Nano Banana / Pro; GPT Image; Seedream; Recraft; FLUX; DoP; Seedance; Kling (incl. Motion Control); Wan (first/last frame); Grok Imagine; Sora; Veo; MiniMax Hailuo ([models](https://higgsfield-enterprise-help.higgsfield.app/docs/ai-models)). Homepage now also pushes Muse 2, Happy Wan, Kling 4.5, Nano Banana 3, Seedance 2.5.

Plan gating ([pricing.md](https://higgsfield.ai/pricing.md), 27 Dec 2026): Starter = selected models, Seedance 2.0 Fast & Mini. Plus/Ultra = all models & features, all Seedance. Free = selected models, **0 credits**.

Picassio BYOK can call Kling, Seedance, Wan, Veo, Hailuo, Nano Banana, GPT Image, FLUX, Seedream on the providers’ own APIs. It cannot call Soul, DoP, Cinema Studio native, Genjutsu, or Soul ID except through Higgsfield’s paid API, which is a different product from BYOK.

---

## 8. Pricing (US, [pricing.md](https://higgsfield.ai/pricing.md), last updated 27 Dec 2026)

| Plan | Credits / mo | Monthly | Annual |
|---|---|---|---|
| Free | 0 | $0 | $0 |
| Starter | 270 | $19 | $19/mo billed yearly |
| Plus | 1,200 | $47 first month, then $59 | $30/mo ($360/yr) |
| Ultra 3k / 6k / 9k | 3,000–9,000 | $79→$129 / $150→$250 / $225→$375 | $45 / $80 / $115 per mo |
| Team 2–9 seats | 1,000 / seat | $55 (list $79) | $45 |
| Scale 5–15 | 2,500 / seat | $119.99 (list $215) | $80 |

Credits: no rollover; expire each cycle. Annual credits refresh every 30 days. “Unlimited” is **per model, often 7 days, concurrency-capped**, and only on web + MCP in Claude/Cowork/ChatGPT. Not CLI, Canvas, or Supercomputer. Unlimited speed may drop in high traffic. Prices exclude VAT; other regions differ.

**API** is separate: prepaid USD, min top-up widely reported as $5 **[unverified on the pricing page fetch]**; spend stops at zero; failed requests refunded; funds expire after one year ([API blog](https://higgsfield.ai/blog/higgsfield-api), 16 Sep 2026). Live sale page ([open.higgsfield.ai/pricing](https://open.higgsfield.ai/pricing), Christmas sale to 1 Jan 2027 00:00 UTC): Happy Wan from $0.023/s sale ($0.050 regular); Kling 4.5 Preview from $0.034/s; Seedance 2.5 from $0.082/s; Seedance 2.6 from $0.185/s. Concurrency: 2 default; 10 at ≥$25 added in 28 days; 20 at ≥$100; 40 at ≥$1,000.

Web app plan does **not** pay for API usage.

---

## 9. Public API / MCP / CLI

- **API:** [docs.higgsfield.ai](https://docs.higgsfield.ai/docs). Auth `Authorization: Key ${HF_API_KEY_ID}:${HF_API_KEY_SECRET}`. Async: `request_id`, poll `status_url`, optional webhook. Example endpoints: `https://api.higgsfield.ai/higgsfield/genjutsu/motion-transfer/v1.0`, `.../higgsfield-ai/soul/v2/standard`. Cinema Studio 4.0: `higgsfield/cinema-studio/4.0` ([4.0 guide](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide)). Python/TS SDKs. Output URLs kept ≥7 days. Console for keys. **Do not scrape keys; none used here.**
- **MCP:** `https://mcp.higgsfield.ai/mcp`, OAuth, user’s plan credits. Most tools; Mangaka and Face Swap web-only. Developer Terms apply.
- **CLI:** for Claude Code / Cursor / Codex. Credits always; no Unlimited.

Picassio should treat Higgsfield API/MCP as an optional extra provider, not the core. BYOK to first-party model APIs avoids Higgsfield credit markup, Soul lock-in, and their billing UX.

---

## 10. Complaints (Reddit, X, reviews, billing)

Trustpilot [higgsfield.ai](https://www.trustpilot.com/review/higgsfield.ai): search snippet 27 Dec 2026 showed **4.0 / 5, 6,445 reviews**, 62% five-star, 19% one-star. Praise: realism, character tools, UI. Complaints: prompt ignore, extra motion, consistency.

[2nd] [videoengine.ai](https://videoengine.ai/pain/higgsfield/) (checked 27 Dec 2026): 699 public complaints, 2 Jan–24 Dec 2026; 73% about money; 88% of posts are Trustpilot ≤3 stars. Consistency quotes: Soul ID drift, “face not found” on non-human characters, faces changing after a trained Soul character.

**Billing / cancel (primary user posts):**

- Trial converted to $49; refund refused as “renewal” ([r/generativeAI](https://www.reddit.com/r/generativeAI/comments/1wu6lac/higgsfield_charged_me_49_right_after_the_3day/), 30 Sep 2026).
- ~1,670 DKK over four months after believed cancel; no confirmation email; refund refused ([r/generativeAI](https://www.reddit.com/r/generativeAI/comments/1xp5g6h/warning_i_paid_over_1670_dkk_for_higgsfield/), 6 Nov 2026).
- Charged $108 annual after written cancel confirmation ([r/HiggsfieldAI](https://www.reddit.com/r/HiggsfieldAI/comments/1q4mcpv/higgsfield_charged_me_after_confirmed/), 5 Jan 2026). Post notes it was AI-rewritten.
- Cancel buried; later under Organization → Manage Account; some users needed an email request ([r/generativeAI](https://www.reddit.com/r/generativeAI/comments/1u1guf8/impossible_to_cancel_this_subscription/), Jun–Aug 2026).
- Starter: upgrade popups; cancel wording read as immediate credit loss. A reply said access continued to period end ([r/generativeAI](https://www.reddit.com/r/generativeAI/comments/1ti8536/bad_experience_with_higgsfield/), May 2026). Official pricing.md now says monthly credits last the subscription period. UX still confuses people.

**Unlimited / X / BBB:**

- Feb 2026: X account suspended; backlash over “unlimited” that was model-limited; users paying more than buying models direct ([No Film School](https://nofilmschool.com/ai-video), 11 Feb 2026). Also [The Register](https://theregister.com/software/2026/02/06/ai-video-startup-boasts-it-ended-jobs-gets-backlash/5059063) via existing competitor notes.
- Unlimited queue stalls; refunds tight ([r/HiggsfieldAI](https://www.reddit.com/r/HiggsfieldAI/comments/1s8qmxi/got_burned_by_higgsfields_unlimited_plan/), 31 Mar 2026; [WaveSpeed 2nd](https://wavespeed.ai/blog/ai-guides/higgsfield-problems-unlimited-refunds-credits/), 22 Nov 2026).
- [BBB](https://www.bbb.org/us/ca/san-francisco/profile/artificial-intelligence/higgsfield-inc-1116-977987/complaints?page=1): Oct 2026 Unlimited Seedance 2.5 stuck in Processing; Oct 2026 annual “rollover” vs expired bundle credits; support citing terms that subscription credits do not roll over.

Quality complaints that repeat: faces/outfits drift across shots; fight scenes swap characters; same prompt succeeds then fails; credits spent on misses.

---

## 11. Picassio preset library (original)

Compile each preset to: `prompt_fragment` + `models` + `fallback`. One camera preset per clip unless the user asks to chain. Always state speed, path, and end frame. Distinguish dolly (camera travels, parallax) from zoom (lens only, camera locked).

**Model families (public APIs Picassio can BYOK):**

- `VID-CAM`: Kling, Seedance, Wan, Veo, Sora, Hailuo. Honour named camera verbs unevenly; retry once, then fallback.
- `VID-WEAK`: older/fast/mini variants. Prefer fallback for anything beyond pan/zoom/static.
- `IMG`: Nano Banana, GPT Image, FLUX, Seedream. Lighting/lens/look only.
- `STILL`: timeline Ken Burns. Always available.

Fallback keyframes: `t` seconds, `scale` (1 = fit), `x,y` pan as fraction of overflow (−1..1), optional `rot` degrees. Linear unless noted.

### Camera moves

| id | label | look | prompt fragment | models | still fallback |
|---|---|---|---|---|---|
| `cam.static` | Locked-off | Tripod, no drift | `locked tripod, horizon level, no camera travel, no zoom, hold the frame` | VID-CAM | scale 1.00, x 0, y 0 for full duration |
| `cam.push` | Slow push-in | Camera walks toward subject; bg widens | `slow dolly-in, camera body moves closer at constant speed, no optical zoom, stop when the subject fills the middle third` | VID-CAM | 0s scale 1.00 → 4s scale 1.22, x 0, y 0 |
| `cam.pull` | Slow pull-out | Subject shrinks; room appears | `slow dolly-out, camera retreats, no zoom, end on a wider view of the location` | VID-CAM | 0s scale 1.22 → 4s scale 1.00 |
| `cam.push_hard` | Hard push | Faster, shorter travel | `brisk dolly-in, arrive and hold, no zoom` | VID-CAM | 0s 1.00 → 1.2s 1.35, hold |
| `cam.pan_l` | Pan left | Head turns left, body fixed | `tripod pan left, constant speed, horizon level, no dolly` | VID-CAM | scale 1.15, x +0.35 → −0.35 |
| `cam.pan_r` | Pan right | Head turns right | `tripod pan right, constant speed, horizon level, no dolly` | VID-CAM | scale 1.15, x −0.35 → +0.35 |
| `cam.tilt_up` | Tilt up | Lens rises, feet stay | `tilt up from the subject’s hands to the face, tripod, no crane` | VID-CAM | scale 1.2, y +0.3 → −0.3 |
| `cam.tilt_dn` | Tilt down | Lens drops | `tilt down from the skyline to the street, tripod, no crane` | VID-CAM | scale 1.2, y −0.3 → +0.3 |
| `cam.truck_l` | Truck left | Whole camera slides left | `lateral truck left, camera body slides, subject stays framed, parallax in the background` | VID-CAM; VID-WEAK weak | scale 1.18, x +0.4 → −0.15 (fake parallax: slower bg if two layers) |
| `cam.truck_r` | Truck right | Slide right | `lateral truck right, camera body slides, keep subject size, background parallax` | VID-CAM | scale 1.18, x −0.4 → +0.15 |
| `cam.arc_l` | Arc left | Curved path, one side | `arc left around the subject, constant radius, one direction, subject stays centered` | VID-CAM | scale 1.12; x 0.2→−0.2 with rot −4→+4 (poor orbit fake) |
| `cam.orbit` | Full orbit | Circle the subject | `slow 360 orbit, constant radius, subject locked in center, camera not the subject spinning` | VID-CAM; often fails | cannot fake a true orbit; fallback: slow pan + 1.08 scale, label as “orbit unavailable” |
| `cam.crane_up` | Crane up | Rise and reveal | `crane up, camera rises vertically, start tight on the subject, end showing the surrounding space` | VID-CAM | scale 1.25→1.00, y +0.25→−0.2 |
| `cam.crane_dn` | Crane down | Descend onto subject | `crane down, start high, settle at eye level on the subject` | VID-CAM | scale 1.00→1.25, y −0.2→+0.15 |
| `cam.crash_in` | Crash zoom in | Sudden lens punch | `sudden optical crash-zoom onto the face, camera body stays put, no dolly` | VID-CAM | 0s 1.00, 0.25s 1.55, hold (ease-in) |
| `cam.whip` | Whip pan | Blurred snap to new framing | `fast whip-pan to the right with motion blur, land and hold` | VID-CAM | 0–0.2s x −0.5→+0.5, scale 1.2, optional blur |
| `cam.handheld` | Handheld | Small organic sway | `handheld camera, small shoulder sway, operator breathing, no big moves` | VID-CAM | scale 1.06; x/y noise ±0.02 at 2–4 Hz |
| `cam.track` | Side track | Follow beside walker | `side tracking shot, match the subject’s pace, constant distance, profile view` | VID-CAM | scale 1.15; slow x drift opposite walk |
| `cam.dolly_zoom` | Dolly zoom | Face size holds, bg warps | `dolly-zoom: camera pulls back while lens zooms in so the face stays the same size and the background stretches` | VID-CAM; rare | cannot fake perspective warp; fallback: slow push labeled as approximation |
| `cam.overhead` | Overhead | Top-down follow | `overhead camera looking straight down, follow the subject’s path` | VID-CAM | scale 1.1; pan along subject if known |
| `cam.fpv` | FPV fly-through | Fast first-person path | `first-person fly-through, continuous forward path through the space, no cuts` | VID-CAM | scale 1.00→1.40, slight y bob; not a real fly-through |
| `cam.snorri` | Body-rig face | Face locked, world shakes | `camera fixed in front of the face, face stays centered, background jolts with footsteps` | VID-CAM | scale 1.2 on face crop; bg layer shakes more than face if segmented **[needs mask]** |
| `cam.rack` | Rack focus | Sharp plane jumps | `rack focus from the foreground object to the person behind, camera locked` | VID-CAM; IMG cannot | no true DoF on a flat still; fallback: none, or blur overlay on a painted mask |

### Lighting (apply on still or as video prompt prefix)

| id | label | look | prompt fragment | models | still fallback |
|---|---|---|---|---|---|
| `lit.window` | Window key | Soft side daylight | `single large window camera-left, soft daylight, gentle falloff, no extra lamps` | IMG, VID-CAM | grade: lift left side, cool fill; no geometry change |
| `lit.practicals` | Practicals | Motivated lamps in frame | `lit only by lamps and screens already in the room, warm pools, dark corners` | IMG, VID-CAM | vignette + warm highlights |
| `lit.contre` | Back rim | Source behind subject | `hard backlight behind the subject, bright rim on hair and shoulders, face slightly underexposed` | IMG, VID-CAM | edge glow; darken face 10% |
| `lit.silhouette` | Silhouette | Shape on bright field | `subject as a dark silhouette against a bright background, interior detail lost` | IMG, VID-CAM | crush subject to black, keep bg |
| `lit.overhead` | Overhead fall | Top light, eye sockets | `overhead source, light falling on the crown, shadows under brow and chin` | IMG, VID-CAM | top gradient, darken lower face |
| `lit.cross` | Soft cross | Key + fill, studio | `two soft sources at 45 degrees, even skin, low contrast, studio` | IMG, VID-CAM | flatten contrast, lift shadows |
| `lit.split` | Hard split | Half face lit | `hard light from camera-right, left half of the face in shadow, sharp terminator` | IMG, VID-CAM | linear gradient mask |
| `lit.golden` | Golden hour | Low warm sun | `low sun behind-left, long shadows, warm highlights, cool shade` | IMG, VID-CAM | warm grade + long shadow overlay if mask |

### Lens / body

| id | label | look | prompt fragment | models | still fallback |
|---|---|---|---|---|---|
| `lens.clean50` | Clean 50 | Neutral, sharp | `50mm spherical lens, clean glass, natural perspective, moderate sharpness` | IMG, VID-CAM | none (identity) |
| `lens.anam` | Anamorphic | Oval bokeh, stretch flares | `anamorphic lens, oval bokeh, horizontal flare streaks, slight edge squeeze` | IMG, VID-CAM | horizontal flare overlay; 1.05 x-scale |
| `lens.vintage` | Warm vintage | Soft, warm, low contrast | `vintage spherical glass, warm cast, gentle softness, lifted blacks` | IMG, VID-CAM | warm LUT, slight blur |
| `lens.halation` | Halation | Glow around highlights | `film halation, red-orange glow bleeding from highlights, 35mm` | IMG, VID-CAM | highlight bloom |
| `lens.fish` | Fisheye | Curved edges | `fisheye lens, barrel distortion, curved horizon, wide field` | IMG, VID-CAM | barrel distort filter |
| `lens.f14` | Wide open | Shallow focus | `aperture wide open, shallow depth of field, background melted, subject eyes sharp` | IMG, VID-CAM | bg blur if mask |
| `lens.f11` | Deep focus | Everything sharp | `deep focus, small aperture, foreground and background both sharp` | IMG, VID-CAM | none |
| `lens.8mm` | 8mm body | Gate weave, heavy grain | `8mm film camera, heavy grain, gate weave, soft corners, faded color` | IMG, VID-CAM | grain + weave jitter + vignette |
| `lens.dv` | DV camcorder | Early digital video | `DV camcorder, slight interlace softness, consumer auto-exposure, late-90s video` | IMG, VID-CAM | mild chroma noise, crushed blacks |

### Effects (reproducible subset)

| id | label | look | prompt fragment | models | still fallback |
|---|---|---|---|---|---|
| `fx.freeze` | Freeze orbit | Action stops; camera keeps moving | `action frozen mid-move, camera continues a slow arc, debris hangs in air` | VID-CAM | hold frame; slow arc fake as pan |
| `fx.earth` | Scale dive | Orbit to street | `camera starts high above the city and dives in one continuous move to street level` | VID-CAM | scale 1.6→1.0, y −0.4→0.2 |
| `fx.through` | Through object | Pass through a foreground hole | `camera pushes through the foreground opening into the next space, continuous` | VID-CAM | scale 1.0→1.5 toward a chosen point |
| `fx.lowshutter` | Low shutter | Streaked motion | `slow shutter, subject motion smears, lights streak, camera steadier than the subject` | VID-CAM | directional blur on moving mask |
| `fx.dutch` | Dutch tilt | Canted horizon | `dutch angle, horizon tilted 15 degrees, uneasy framing, camera otherwise still` | IMG, VID-CAM | rot 15°, scale 1.12 to fill |
| `fx.timelapse` | Time crush | Sky and crowds rush | `timelapse, clouds and people speed up, camera locked` | VID-CAM | none on a still; skip or slideshow |
| `fx.hyper` | Moving timelapse | Travel + time | `hyperlapse, camera travels forward while time is compressed` | VID-CAM | scale 1.0→1.3 plus sped-up if video exists |
| `fx.grain35` | 35mm grain | Fine grain, gentle weave | `35mm film grain, mild weave, natural skin, no plastic sharpening` | IMG, VID-CAM | grain overlay |
| `fx.meltdown` | Melt gag | Subject liquefies | `subject slowly melts downward into a glossy pool, clothes stretch, camera locked` | VID-CAM | none; generative only |
| `fx.clone` | Clones | Repeated figure | `three identical copies of the subject in the same frame, same wardrobe, camera locked` | IMG, VID-CAM | composite if cutouts exist |

**Count:** 23 camera + 8 lighting + 9 lens + 10 effects = **50** presets.

Prompt assembly: `{character lock} {action} {location lock} {lighting fragment} {lens fragment} {camera fragment}`. Keep lighting/lens/camera identical across a scene; change only action and angle.

---

## 12. Character / reference consistency workflow (BYOK)

Soul ID cannot be reproduced. Closest public path is **reference images + locked sheets + first/last frames**.

1. **Consent.** Real person: written likeness permission. Invented: generate, do not train on scraped faces.
2. **Sheet.** One image: front full-body + face close-up, plain mid-grey ground, same wardrobe. Optional 3/4 and profile as extra refs. Note moles, hair, outfit in a text lock reused every shot.
3. **Location plate.** Empty wide establishing still: layout, light direction, 3–4 checkable props. No people.
4. **Props.** Isolated product/wardrobe stills if they must survive cuts.
5. **Store as Elements.** Picassio objects: `character`, `location`, `prop`, each with images + lock text + `@id`.
6. **Per shot.** Attach the same character + location refs. Prompt: lock text, then action, then camera preset. Prefer image-to-video from a still that already matches the sheet.
7. **Chain.** Last frame of clip N becomes first frame of clip N+1 when the model supports it (Wan is the family Higgsfield flags for this).
8. **Multi-character.** Separate Elements; name both in the prompt; never one blended ref.
9. **QA.** After each gen, compare face, wardrobe, light side, and location props to the plates. Fail → regenerate that shot only. Do not “fix” by rewriting the lock.
10. **Video models.** Seedance/Kling reference modes when the user’s key supports them. If the API only takes a start image, bake identity into that still first (Nano Banana / GPT Image / FLUX with the sheet as reference).
11. **Do not promise Soul-level lock.** Public refs drift. Show the user the sheet and the fail cases.

---

## 13. Adopt / avoid / Higgsfield-only

**Adopt:** named presets compiled per model; hero-still then animate; Elements with lock text; one camera move per shot; cost on the button; draft at low res; `#` or chip UI for moves; lighting/lens as structured fields; last-frame chaining; timeline fallback when the model ignores the move.

**Avoid:** “unlimited”; buried cancel; credits that vanish on cancel; Generate-without-asking for paid video; copying their prompt text or preset names as trademarks in marketing; wrapping Higgsfield as the only backend; claiming 4K/60 s without checking the live product; unconsented likeness; studio sprawl.

**Only inside their product (not BYOK):** DoP motion blueprints and Mix; Soul / Soul Cinema / Soul ID weights; Cinema Studio native engine, emotion wheel, era regrade, AI Cast; Genjutsu swap/transfer; one-tap VFX recipes; Marketing Studio’s 1,500 templates and URL scrape; Ads Studio agent + Meta connect; Canvas hosted nodes; Editing Room v2v stack; Supercomputer; their Unlimited quotas; non-exportable Soul ID.

**Reproducible with public APIs + Picassio timeline:** prompt-compiled camera/light/lens; reference Elements; Ken Burns/parallax fallbacks; simple ad templates; relight-as-regenerate; node-or-timeline chaining; MCP of *our* tools.

---

## Sources

Primary: [home](https://higgsfield.ai/), [camera-controls](https://higgsfield.ai/camera-controls), [effects](https://higgsfield.ai/effects), [Cinema 4.0 product](https://higgsfield.ai/cinematic-video-generator), [4.0 guide](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide), [4.0 launch](https://higgsfield.ai/blog/cinema-studio-4-0), [Cinema help](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio), [DoP](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-use-dop), [Soul ID](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-create-and-use-a-soul-id-character), [Elements](https://higgsfield.ai/blog/consistent-characters-locations), [Canvas](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-canvas), [Editing Room](https://higgsfield.ai/blog/higgsfield-editing-room), [Relight](https://higgsfield.ai/blog/video-relight-color-palette-higgsfield), [Marketing Studio](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-marketing-studio-to-create-video-ads), [Ads Studio](https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-ads-studio), [pricing.md](https://higgsfield.ai/pricing.md), [API docs](https://docs.higgsfield.ai/docs), [API pricing](https://open.higgsfield.ai/pricing), [MCP](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp.md), [enterprise models](https://higgsfield-enterprise-help.higgsfield.app/docs/ai-models).

Secondary / complaints: Aliteq camera and effects lists (affiliate), videoengine.ai complaint index, Trustpilot snippet, Reddit threads linked above, BBB, No Film School, WaveSpeed.

Not done: hands-on generation, live credit-button reads, full 4.0 move list, per-model camera-verb evals.
