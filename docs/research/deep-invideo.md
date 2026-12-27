# InVideo AI as an editing experience (Dec 2026)

Research date: 27 Dec 2026. No login, no generation, no spend. UI reconstructed from official help (`help.invideo.io`, last updated Nov–Dec 2026), product news, walkthroughs, Reddit, Trustpilot, and third-party reviews. Claims not seen in a primary source are marked **unverified**.

InVideo currently ships **two editing products** on one site:

1. **Classic invideo AI** (still documented; third-party guides say it sits behind an “Older versions” button). Prompt → one-shot video → Theatre mode → **Magic Box** + Script / Media / Music / Settings panels. Scene-slot editor, not a real NLE.
2. **Agent Two + invideo Editor** (default as of late 2026). Conversational agent, multi-model generation, then a Premiere-like multitrack timeline. Manual timeline edits and exports are free; agent work, generation, transcripts, and paid stock cost credits.

Sources for the split: [script help](https://help.invideo.io/invideo-ai/how-can-i-create-a-video-using-my-script), [filmmaking start](https://help.invideo.io/guides/get-started-with-ai-filmmaking), [Editor launch](https://invideo.io/news/introducing-invideo-editor/), [Professional's Toolkit, Nov 2026](https://professionalstoolkit.com/articles/invideo-ai-text-to-video) (**unverified** on the “Older versions” button; not in official help).

---

## 1. Brief / prompt screen and options

**Classic.** Home prompt box. `+` attaches images, videos, or audio ([upload help](https://help.invideo.io/invideo-ai/how-can-i-upload-images-and-videos)). Workflows (Explainer, Script to Video, promo/ad, Shopify, TikTok Shop) open a settings panel. Documented fields, from invideo’s own blogs (2025; still the classic form):

| Option | Typical range / choices |
|---|---|
| Length | Explainer 3–10 min; promo 15–120 s |
| Platform | Instagram, YouTube, TikTok, LinkedIn, site |
| Topic + description | Description is appended to the generation prompt |
| Background music | Mood text; music preference |
| Language | 50+ |
| Subtitles | On/off + style |
| Watermark text | Optional |
| Media type | Stock vs generative; “only generated clips” recommended for promos |
| Voice actors | Gender, accent, extra speakers |
| Pace | Fast / slower on some ad workflows |

Sources: [explainer blog](https://invideo.io/blog/create-explainer-videos-with-ai/), [promo blog](https://invideo.io/blog/how-to-make-promo-video/), [Black Friday ads](https://invideo.io/blog/how-to-make-best-black-friday-ads/).

**Use my script:** paste script → set media type, music, subtitle style, language → **Proceed** ([help](https://help.invideo.io/invideo-ai/how-can-i-create-a-video-using-my-script)). Or put `Create a video using exactly this script:` in any prompt.

**Voice preview is blocked before generate.** Help: “You cannot play a voice before you generate the video.” ([voice help](https://help.invideo.io/invideo-ai/how-can-i-add-or-change-the-voice-of-the-voiceover)).

**Agent Two prompt page.** Agent mode is selected by default. Type a script, concept, or scene. Workflows such as Explainer / Script to Video run as a **conversation**; the agent chats while it builds and does not one-shot the video ([script help](https://help.invideo.io/invideo-ai/how-can-i-create-a-video-using-my-script), [getting started](https://help.invideo.io/guides/get-started-with-ai-filmmaking)). Third-party guides (Dec 2026) also describe **Autopilot** as a one-shot mode in the Agent Two dropdown ([the64th](https://the64th.com/invideo-ai-prompts/), [sekin](https://sekin.in/how-to-use-the-new-invideo-ai-video-generator/)). **Unverified** in official help.

Agent Two extras on the brief: Lite / Pro / Ultra intelligence; generation permission toggle; uploads of video, PDF, script, YouTube, Drive folders ([Multi-Input](https://invideo.io/news/introducing-multi-input-intelligence-invideo-agent-two/)); `/sketch` composition drawings; Context + Briefs memory ([Agent Intelligence](https://invideo.io/news/introducing-agent-intelligence-invideo-agent-two/)).

**Timeline Editor** is a separate start: “Timeline Editor” under the prompt box creates a blank timeline ([getting started](https://help.invideo.io/getting-started/how-to-get-started-with-invideo-editor)).

---

## 2. How a script and scenes are produced

**Classic one-shot.** Proceed generates the whole video. Help does **not** document a mandatory script-review gate before media is made. After generation, the Script panel is the source of truth: chapters contain sentences; each sentence is a **segment** with a media keyword. Gray lines mark segment boundaries ([delete media](https://help.invideo.io/invideo-ai/how-can-i-delete-media-from-my-video)). The AI picks stock or generates media from those keywords. If a clip is shorter than its sentence, it **loops** ([looping](https://help.invideo.io/invideo-ai/how-can-i-stop-my-video-from-looping)). Duration of the video is changed by adding/deleting chapters, not by dragging a timeline ([duration](https://help.invideo.io/invideo-ai/how-can-i-change-the-duration-of-my-video)).

**Agent Two.** Recommended (vendor FAQ, not a forced UI gate): upload the full script, ask the agent to review it against the models, break it into a numbered shot list, lock character/location sheets, storyboard, then generate video ([script review FAQ](https://invideo.io/faq/can-ai-check-your-script-for-problems-before-you-use/), [storyboard FAQ](https://invideo.io/faq/how-do-you-generate-a-storyboard-from-a-script-using-ai/)). Vision is a separate storyboard tool: Boards / Looks / Angles; extract a frame and send it to video ([Vision help](https://help.invideo.io/models/creating-storyboards-with-invideo)). Workflows (Casting, Storyboarding, Production Design, etc.) ask questions and wait for the user to pick options ([Workflows](https://invideo.io/news/introducing-workflows-invideo-agent-two/)).

Joseph Martin (sponsored, Aug 2026) describes Agent Two reading a script, building a context document, generating location refs and keyframes, then video. The agent auto-approved a regenerated keyframe without asking; he recommends **Always ask before generating** ([YouTube](https://www.youtube.com/watch?v=2FuCE0TNQW4)).

---

## 3. Editing command box: what works and what fails

Classic videos open in **Theatre mode**. **Edit & Download** reveals the Magic Box under the player ([subtitles](https://help.invideo.io/invideo-ai/how-can-to-add-remove-and-change-the-position-size-of-subtitles)).

### Documented commands that work (official help)

| Intent | Example command | Source |
|---|---|---|
| Replace scene media | `Replace the media in scene 2 with _____` / `Change the 2nd media to _____` | [replace media](https://help.invideo.io/invideo-ai/how-can-i-replace-the-media-in-my-video-with-another-media-or-my-own) |
| Aspect ratio | `Change the aspect ratio to Landscape` / `Portrait` / `16:9` / `9:16` | [aspect](https://help.invideo.io/invideo-ai/how-can-i-change-the-aspect-ratio-of-my-video) — **regenerates the video** |
| Pace | `Make the pace of the video slower` (less media) / `faster` (more media) | [pace](https://help.invideo.io/invideo-ai/how-to-make-the-pace-of-my-video-slower-or-faster) |
| Captions on/off | `Add subtitles` / `Remove subtitles` | [subtitles](https://help.invideo.io/invideo-ai/how-can-to-add-remove-and-change-the-position-size-of-subtitles) |
| Caption position/size | `Change the subtitle position to 30% from the top`; `Make subtitles 70` | same |
| Caption style | karaoke, Hormozi, word-by-word, comic, etc. | [style](https://help.invideo.io/invideo-ai/how-to-change-the-style-of-my-subtitles) |
| Caption color | color **names**; hex and box opacity “do not always work” | same |
| Voice | `Change the narrator to a female American Young Kid's voice`; per-speaker | [accent](https://help.invideo.io/invideo-ai/how-to-change-the-accent-once-the-video-is-generated) |
| Voice speed | `Change the voiceover speed to 1.50` | [speed](https://help.invideo.io/invideo-ai/how-do-i-adjust-the-speed-of-the-voiceover-in-my-video) |
| Mute VO / music | `Mute the voiceover`; `Mute the background music` | [VO](https://help.invideo.io/invideo-ai/how-do-i-remove-the-voiceover-from-my-video), [music](https://help.invideo.io/invideo-ai/how-do-i-remove-the-music-from-my-video) |
| Music mood | `Change the music to be more upbeat and energetic` | [music edit](https://help.invideo.io/invideo-ai/how-to-change-or-edit-the-background-music) |
| Gaps | `Remove all (gap) from the video` | [gaps](https://help.invideo.io/invideo-ai/how-can-i-add-a-delay-to-the-voiceover) |
| Clone voice | tell Magic Box to use cloned voice | [clone](https://help.invideo.io/avatars/how-do-i-apply-my-cloned-voice-to-an-existing-video) |

### Documented failures / limits

- **Cannot mute voiceover in only one part of the video.** Use Script gaps instead ([VO help](https://help.invideo.io/invideo-ai/how-do-i-remove-the-voiceover-from-my-video)).
- **Hex colors and text-box opacity** often fail; use color names ([style help](https://help.invideo.io/invideo-ai/how-to-change-the-style-of-my-subtitles)).
- **Avatar cannot be changed after generate**; clothing and emotion are not controllable ([avatar](https://help.invideo.io/avatars/how-can-i-change-the-avatar-after-my-video-is-created), [clothing](https://help.invideo.io/avatars/can-i-change-the-avatar-s-clothing), [emotions](https://help.invideo.io/avatars/can-i-control-the-avatar-s-emotions)).
- **InVideo support (Trustpilot reply, Feb 2026):** Magic Box is “designed for simple, straightforward edits like ‘add subtitles,’ ‘change background music’…” Timestamps, multi-change commands, and precise audio/character placement are **not** in scope; use the manual panels ([Trustpilot invideo.io](https://au.trustpilot.com/review/invideo.io), Weona Lampkin 3 Feb 2026 + official reply).
- Users report the opposite of the requested edit (scale smaller → larger) and “edit done” when nothing changed (same review).
- Third-party: “make it better” is too broad; name scene, element, and what to keep ([iTechGuides](https://www.itechguides.com/how-to-create-and-edit-a-video-from-scratch-using-invideo-ai-2026-guide/)).
- Luma (competitor, 8 Nov 2026) claims ~25% of complex Magic Box commands fail and that a VO change can also swap footage ([Luma](https://lumalabs.ai/news/invideo-limitations)). **Unverified**; no method published. Luma also says invideo has no multitrack timeline — that is **outdated** after Editor (1 Sep 2026) for the new product, but still roughly true of classic invideo AI.

**Agent Two / Editor commands** are freer: “cut this down to 60 seconds”, “clean up the silences”, “match the color on these two shots”, “Lower the background music during the dialogue” ([agent edit](https://help.invideo.io/ai-agents/how-to-ask-ai-agents-to-edit-your-timeline), [Editor intro](https://help.invideo.io/getting-started/introducing-invideo-editor)). Help tells users to name length, clips, and what must stay the same. Moe Lueker (sponsored, Oct 2026): one job per prompt works; the first-cut agent still left three repeated lines ([review](https://moelueker.com/blog/invideo-editor-review), [YouTube](https://www.youtube.com/watch?v=UWjJhNaxe_U)).

---

## 4. Timeline and scene editor: what a user can touch by hand

### Classic invideo AI (panels, not a real timeline)

After Edit & Download, **Edit** opens Script, Media, Music, Settings.

**Script (hand):** edit sentence text; right-click split / merge / add / delete segment / add gap; chapter ⋯ duplicate / add before / after / delete; on-screen text box + style; per-sentence speaker dropdown; voice speed; `(gap: Xs)` pauses. Reset undoes unsaved script edits ([script](https://help.invideo.io/invideo-ai/how-can-i-edit-the-script), [split](https://help.invideo.io/invideo-ai/how-can-i-split-a-line-add-a-new-line-or-merge-2-lines-in-my-script), [chapters](https://help.invideo.io/invideo-ai/how-can-i-add-duplicate-and-delete-chapters-in-my-video), [on-screen text](https://help.invideo.io/invideo-ai/how-can-i-add-edit-or-delete-text-shown-on-my-video)).

**Media (hand):** select a clip; shuffle stock (circular arrow); search stock; pick generative library; upload own; Media properties: trim from/to, duration (uncheck auto-trim), zoom, rotate, X/Y position, uploaded-clip volume; Audio & SFX: upload / stock / generate, restore default. Delete offers blank, AI fill, or delete-with-script ([replace](https://help.invideo.io/invideo-ai/how-can-i-replace-the-media-in-my-video-with-another-media-or-my-own), [trim](https://help.invideo.io/invideo-ai/how-can-i-adjust-the-media-starting-point), [duration](https://help.invideo.io/invideo-ai/how-can-i-change-the-media-duration), [SFX](https://help.invideo.io/invideo-ai/how-can-i-edit-or-replace-the-existing-audio-in-a-media-file-or-add-custom-sfx)).

**Music (hand):** per-chapter track; YouTube library / Storyblocks; upload MP3; loop, trim from, fade in/out, volume, mute chapter ([music](https://help.invideo.io/invideo-ai/how-to-change-or-edit-the-background-music)).

**Settings (hand):** music volume slider, VO master volume, subtitle preset, text preset (Dramatic / Plain / Minimal / Corporate) ([text preset](https://help.invideo.io/invideo-ai/how-to-change-the-chapter-text-style)).

What classic **cannot** do by hand: layer clips, keyframes, frame-accurate blade cuts, independent audio tracks. Luma’s “scene-slot” description matches the help articles.

### invideo Editor / Slate (real NLE)

Hand tools documented: multitrack V1/V2, A1/A2; trim, blade, drag, snap, duplicate; lock tracks; protected tracks; markers; Inspector; keyframes (opacity, position, zoom, anchor, rotation) with Bezier easing; crop keyframes; effect keyframes; Audio workspace mixer, solo/mute, buses, LUTs, color wheels, curves, qualifier, scopes; audio FX (compressor, EQ, de-esser, ducker, limiter, click remover, pitch, reverb, voice clarity); Simple vs Professional layout ([timeline](https://help.invideo.io/editor/how-to-use-the-timeline-in-invideo-editor), [clips](https://help.invideo.io/editor/how-to-edit-clips-in-invideo-timeline), [mix/color](https://help.invideo.io/editor/how-to-mix-audio-and-adjust-color-in-invideo-editor)).

Slate (4 Aug 2026) is the Agent Two editor: blade, transform, audio, LUTs, supers, source monitor, asset bins, 4 audio layers, “effectively unlimited” video layers, Premiere/Resolve shortcut sets, marker-driven notes ([Slate](https://invideo.io/news/introducing-slate-invideo-agent-two/)).

Agent edits land as normal clips the user can grab, trim, or undo ([Editor launch](https://invideo.io/news/introducing-invideo-editor/)).

---

## 5. Stock versus generated media swaps

Classic, four swap paths ([replace media](https://help.invideo.io/invideo-ai/how-can-i-replace-the-media-in-my-video-with-another-media-or-my-own)):

1. Magic Box description.
2. **Generate new media:** Text to clip (choose length) or Text to image. Costs credits; longer clips cost more. Preview, then replace.
3. **Shuffle / search stock.** History of previously shown stock. Filter libraries. Images vs videos.
4. **Upload** png/jpg/webp/mp4/mov/webm.

Per keyword: **Switch to stock** vs **Switch to generative** (generative uses credits) ([add media](https://help.invideo.io/invideo-ai/how-can-i-add-more-media-between-existing-clips)). New generative chapters cost credits; stock chapters save credits ([duration](https://help.invideo.io/invideo-ai/how-can-i-change-the-duration-of-my-video)). Remix an existing generated still/clip with text instructions; cost depends on length ([Remix](https://help.invideo.io/invideo-ai/how-can-ai-generated-visuals-be-modified)). Previously generated media can be reused from the Generative media tab ([reuse](https://help.invideo.io/invideo-ai/how-can-i-use-my-previously-generated-media)).

If generative credits run out mid-create, a paywall offers more credits **or** finish with stock ([paywall](https://help.invideo.io/credits-and-plans/why-am-i-being-asked-to-pay-extra-when-i-already-have-a-subscription)).

Agent Two **Stock** (5 Aug 2026): agent searches 16M+ Shutterstock/iStock/etc. and places clips + music; vendor claim that stock is cheaper than generating what already exists ([Stock](https://invideo.io/news/introducing-stock-invideo-agent-two/)). Paid iStock uses a license allowance; extra iStock can trigger a download paywall (same paywall help). Editor: ask the agent to generate missing B-roll or search stock and drop it on the timeline ([Editor launch](https://invideo.io/news/introducing-invideo-editor/)).

---

## 6. Voice, music, and caption editing

**Voice.** Pick at prompt or workflow Voice Actors. After generate: Magic Box for narrator or Speaker N; Script dropdown per sentence/chapter; speed in Magic Box or Script. Multiple speakers: add in Settings, assign per line ([multi VO](https://help.invideo.io/invideo-ai/how-can-i-add-multiple-voiceovers-in-the-video)). Named voices are accent/language labels, not a searchable celebrity catalog ([voice list](https://help.invideo.io/invideo-ai/how-can-i-add-or-change-the-voice-of-the-voiceover)). Clone + avatar exist. Casting workflow generates a voice per character into Context ([Workflows](https://invideo.io/news/introducing-workflows-invideo-agent-two/)). Editor: dubbing with lip sync claimed at launch ([Editor launch](https://invideo.io/news/introducing-invideo-editor/)).

**Music.** Prompt mood, Magic Box mood/volume/mute, Music panel per chapter, Music properties (loop, trim, fades). Upload MP3 only. Agentic Sound Design (25 Sep 2026): describe mood; agent finds or generates SFX/music and lays a layered bed; user mixes by hand ([sound design](https://invideo.io/news/introducing-agentic-sound-design-invideo-editor/), [guide](https://help.invideo.io/guides/how-to-add-ai-sound-design-to-a-video-in-invideo-editor)). Lueker: 27 ElevenLabs SFX on one intro; music as a separate agent.

**Captions.** Classic: mostly Magic Box + Settings preset; SRT download after export ([SRT](https://help.invideo.io/invideo-ai/how-can-i-download-the-subtitles)). Editor: `invideo_subtitles` word-by-word model with style, font, color, TikTok/Instagram safe zones; confirm credit cost then generate ([subtitles model](https://help.invideo.io/models/adding-word-by-word-captions-with-invideo-subtitles)). Dynamic Text is motion graphics, not captions ([dynamic text](https://help.invideo.io/models/adding-dynamic-text-to-your-videos)). Trustpilot (Dec 2026): missing Chinese characters, captions overlapping headlines ([Trustpilot ai.invideo.io](https://www.trustpilot.com/review/ai.invideo.io)).

---

## 7. Agents and multi-model features

- **Agent Two** plans, generates, and edits. Modes Lite / Pro / Ultra. Default permission: **Always allow** ([credits agents](https://help.invideo.io/credits-and-plans/how-credits-are-charged-when-using-ai-agents)).
- **Auto model routing** across Veo, Kling, Seedance, Recraft, Nano Banana, GPT-Image-2; click a generation to see prompt + attachments; user can name a model or run several in parallel ([FAQ](https://invideo.io/faq/can-ai-automatically-select-the-best-model-for-each/)). Homepage **Agents & models** + settings icon shows cost for current settings ([models help](https://help.invideo.io/getting-started/agents-models-on-invideo)).
- **Expert Agents:** named crew (DOP, storyboard, etc.) that message each other; human multiplayer ([Expert Agents](https://invideo.io/news/introducing-expert-agents-invideo-agent-two/)). Help: each agent works on **its own branch, and branches do not merge** ([multi-agent](https://help.invideo.io/ai-agents/how-to-use-multiple-ai-agents-in-an-invideo-project)).
- **Notebooks:** hand-tune one generation across ~200 models; pages; thread IDs (`14.2`); edit-on-the-frame ([Notebooks](https://invideo.io/news/introducing-notebooks-invideo-agent-two/)).
- Jobs continue if the tab is closed ([jobs](https://help.invideo.io/ai-agents/will-an-assigned-agent-job-continue-if-i-close-the-browser-tab)).
- **MCP / CLI** (30 Sep 2026): Claude, ChatGPT, Cursor drive the same timeline. Outside agents edit free; pay for generation, transcripts, paid stock. Dry run + `max_credits` ([credits](https://help.invideo.io/account/credits)).
- Agentic Extend (6 Oct 2026): extend a shot up to 30 s; regenerate a selected section in place ([Extend](https://invideo.io/news/introducing-agentic-extend-invideo-editor/)).

---

## 8. Regenerate-one-part flows

**Classic:** replace one scene’s media (Magic Box or Media panel); Remix one generated asset; generate a new clip and swap it in; change one chapter’s music; edit one script sentence (then save — media keywords may refresh). Aspect-ratio change **regenerates the whole video**. Pace change adds or removes media across the video. Users still report full-video regenerations when instructions fail ([r/videography](https://www.reddit.com/r/videography/comments/1tor62z/invideo_ai_review_poor_results_and_experience/)).

**Agent Two:** revise one scene in chat (darker, new angle, regenerate a section) without rebuilding the film ([r/generativeAI micro-drama](https://www.reddit.com/r/generativeAI/comments/1vqlja4/i_spent_the_last_few_weeks_creating_ai/)). Notebook: regenerate one shot by hand. Extend: regenerate a selected section in place. Lueker: enlarge one B-roll card without touching the rest of the edit.

---

## 9. Versioning / undo

**Classic:** undo/redo icons in the bottom panel after leaving Theatre mode ([undo](https://help.invideo.io/invideo-ai/how-can-i-undo-or-redo-my-edits)). Script panel **Reset** for unsaved script edits. No documented branches or named versions.

**Editor:** Cmd/Ctrl+Z; **checkpoints**; named **tags**; **branches** for alternate cuts; restore keeps a backup of the state you left ([undo after AI](https://help.invideo.io/editor/can-i-return-to-an-earlier-timeline-state-after-an-ai-edit), [branch vs tag](https://help.invideo.io/editor/what-is-the-difference-between-a-branch-a-version-tag-and-history), [try another cut](https://help.invideo.io/editor/how-do-i-try-an-alternative-cut-without-losing-the-version-i-like)). Review share: preview-only, timecode comments ([share](https://help.invideo.io/projects-and-exports/how-to-share-a-timeline-for-review-in-invideo-editor)). Launch post also claims session replay ([Editor launch](https://invideo.io/news/introducing-invideo-editor/)).

---

## 10. Cost shown before generation

| Surface | What the user sees |
|---|---|
| Video generator | After prompt + generate, credit count from balance; dropdown **Learn more** = breakdown + model | [cost before](https://help.invideo.io/credits-and-plans/where-can-i-see-the-credits-calculated-for-my-video-media-before-creating-it) |
| Agents & models | Settings icon before generate: cost for model, resolution, duration | [models](https://help.invideo.io/getting-started/agents-models-on-invideo) |
| Agent Two | Default **Always allow** — generates without asking. Optional: ask before videos, or always ask. Approve popup: prompt, model, duration, aspect ratio; user can edit those before confirm | [agent credits](https://help.invideo.io/credits-and-plans/how-credits-are-charged-when-using-ai-agents) |
| After the fact | `···` on a message = credits for that exchange; Project usage for the project | same |
| Outside agent / MCP | Dry run, tell the user, wait for yes if ≥1 credit; `max_credits` cap; idempotency key | [credits](https://help.invideo.io/account/credits) |
| Subtitles model | Confirm credit cost, then generate | [subtitles](https://help.invideo.io/models/adding-word-by-word-captions-with-invideo-subtitles) |

Edits and exports on Editor are free. Agent Two **reasoning** also costs credits, even with no new media ([Editor free?](https://help.invideo.io/credits-and-plans/is-invideo-editor-free-and-which-actions-use-credits)). Unused plan credits do not roll over ([plans](https://help.invideo.io/credits-and-plans/invideo-plans-and-credits-everything-you-need-to-know)). Pricing page (fetched 27 Dec 2026): Starter 400 credits / $20 mo; Plus 2,000 / $60; Max 5,000 / $150; Seedance 2.6 ~59 credits / 5 s at 720p ([pricing](https://invideo.io/pricing/)). Lueker (sponsored): ~2,000 credits for one YouTube intro, half of it generated video.

Vendor FAQ: prompt-first review; ~3 generations per usable shot; one 3-min episode kept 41 of 164 clips ([prompt-first](https://invideo.io/faq/what-is-a-prompt-first-review-workflow-for-ai-video/)).

---

## 11. Export

**Classic:** Edit & Download → export; files in **You**; SRT beside Download. Preview defaults to reduced resolution ([preview quality](https://help.invideo.io/invideo-ai/how-can-i-change-the-video-quality-of-my-preview)). Download itself does not use credits.

**Editor:** Export → H.264 MP4 (range, resolution, frame rate, quality, loudness target); audio WAV/AAC/Opus; PNG still; editable project for Premiere Pro, Final Cut Pro, or DaVinci Resolve (OTIO) ([export](https://help.invideo.io/projects-and-exports/how-to-export-video-audio-or-a-png-still-from-invideo-editor)). Import FCP7 XML or OTIO ([Editor intro](https://help.invideo.io/getting-started/introducing-invideo-editor)). Agent Two modes export 1080p; Pro/Ultra can upscale ([agent credits](https://help.invideo.io/credits-and-plans/how-credits-are-charged-when-using-ai-agents)).

Free-plan watermark and 4K-on-paid are widely reported by third parties ([genmedialab](https://www.genmedialab.com/tools/invideo/), [Trustpilot](https://au.trustpilot.com/review/invideo.io)). Official help pages fetched here do **not** spell out the free watermark. **Unverified** against a primary help article in this pass. Trustpilot: free users hit a paywall at download.

---

## 12. Ten interaction details that make it good

1. **Brief is a form, not only a chat.** Length, platform, stock vs generative, voice, captions, and music are explicit before the first render (classic workflows).
2. **Exact-script path.** “Use my script” and “Create a video using exactly this script” keep legal/brand wording.
3. **Theatre → Edit & Download.** Watch first, then edit. Magic Box sits under the player.
4. **Scene = sentence + media keyword.** Script edits, gaps, and media swaps share one structure.
5. **Four swap paths for one clip:** command, generate, shuffle/search stock, upload. Shuffle is one click.
6. **Hand controls for the things language is bad at:** trim from, zoom, X/Y, music fades, per-chapter mute, caption size.
7. **Stock fallback when credits run out,** instead of a dead end.
8. **Agent edits become real clips** on a timeline the user can blade and undo (Editor / Slate).
9. **Approve popup** shows prompt, model, duration, aspect ratio, and lets the user change them before spend (when Ask is on).
10. **Checkpoints, branches, and NLE export** so an AI pass is not a locked render. Review comments by timecode.

---

## 13. Ten most repeated complaints, and what Picassio should do

| # | Complaint | Evidence | Picassio behaviour |
|---|---|---|---|
| 1 | Credits burn on failed or unwanted generations; refunds refused | [videoengine 81 Trustpilot complaints, 20 Dec 2026](https://videoengine.ai/pain/invideo/); [r/videography May 2026](https://www.reddit.com/r/videography/comments/1tor62z/invideo_ai_review_poor_results_and_experience/); [r/videography Jan 2026](https://www.reddit.com/r/videography/comments/1qpvs9f/invideo_ai_review_i_am_no_longer_a_customer_and/) | Show cost **before** every paid job. Default to ask-before-generate. Do not charge for jobs that error or produce empty output. Keep a per-project ledger. |
| 2 | Agent generates without asking; regenerates approved shots | [r/videography comment, Agent One rogue regen](https://www.reddit.com/r/videography/comments/1tor62z/invideo_ai_review_poor_results_and_experience/); [r/AI_Agents, turn off auto generate](https://www.reddit.com/r/AI_Agents/comments/1whv52t/my_honest_experience_with_invideo_things_i_wish_i/); [Joseph Martin](https://www.youtube.com/watch?v=2FuCE0TNQW4); official default is Always allow | Default **Ask before generating**. Never regenerate a locked/approved clip unless the user asks. Cap spend per turn. |
| 3 | Hidden credit deductions on edits | [r/VideoEditing Oct 2025](https://www.reddit.com/r/VideoEditing/comments/1okj9eb/invideoai_what_a_scam_read_this_before_you_sign_up/) | Timeline trims, caption restyles, and stock swaps cost **zero**. Only new model calls cost money, and only after confirm. |
| 4 | Instructions ignored; uploaded footage unused or repeated | [r/videography](https://www.reddit.com/r/videography/comments/1tor62z/invideo_ai_review_poor_results_and_experience/); [Trustpilot 15 Apr 2026](https://videoengine.ai/pain/invideo/) | Treat user footage and shot lists as constraints. Detect duplicate consecutive clips and refuse to ship that cut. Show which source each scene used. |
| 5 | Magic Box / agent claims success but the edit did not happen, or did the opposite | [Trustpilot Weona Lampkin + support reply](https://au.trustpilot.com/review/invideo.io) | After every command, diff the timeline and report what actually changed. If nothing changed, say so. Never report success without a visible delta. |
| 6 | Complex or timestamped commands fail; user must hunt through panels | Same support reply; Magic Box cannot mute VO in one section | Command box handles scoped edits. Anything it cannot do opens the matching inspector control, pre-filled, instead of failing silently. |
| 7 | One change regenerates unrelated parts (VO change swaps footage) | Luma claim **unverified**; classic aspect-ratio change regenerates the video ([help](https://help.invideo.io/invideo-ai/how-can-i-change-the-aspect-ratio-of-my-video)); user reports of neighbour-scene drift | Edits are scoped. Changing voice, captions, or music must not replace picture. Aspect-ratio change reflows layout; it does not rebuild scenes. |
| 8 | Credit cost and remaining balance are hard to see while working | [Joseph Martin](https://www.youtube.com/watch?v=2FuCE0TNQW4); [r/Reviews Jun 2026](https://www.reddit.com/r/Reviews/comments/1u3hmhi/invideo_ai_scam_alert/) | Persistent balance + last-job cost in the editor chrome. Per-message cost. Estimate before Autopilot-style full renders. |
| 9 | Character / continuity drift; lipsync; captions wrong | [Trustpilot 28 Feb 2026](https://videoengine.ai/pain/invideo/); [Trustpilot Agent Two 8 Aug 2026](https://videoengine.ai/pain/invideo/); [LinkedIn continuity](https://es.linkedin.com/posts/waldermartinez_hola-invideo-solamente-quiero-decirles-activity-7496490512489574400-QF6i) | Lock character/location refs in project context. Flag continuity breaks before the next generate. Captions are editable text, not a burned overlay. |
| 10 | First draft looks good; revision is slow, glitchy, or one-action-at-a-time | [Trustpilot 8 Mar 2026 queues](https://videoengine.ai/pain/invideo/); [Trustpilot 28 Feb 2026](https://videoengine.ai/pain/invideo/); Lueker still had to blade leftover repeats | First cut is a draft on a real timeline. User can edit by hand while jobs run. Agent writes a short “what I did / what I am unsure about” report. |

---

## 14. Design decisions this implies for Picassio

1. **Two speeds, one project.** Fast one-shot draft for simple explainers; conversational agent for anything with a script, refs, or revisions. Both land on the same timeline.
2. **Script and scene plan are free and reviewable before any paid media.** Text is the cheap gate.
3. **Command box + inspector, not command box alone.** Language for “replace scene 2”; hands for trim, gain, caption position.
4. **Scoped, reversible edits.** One intent → one object. Undo, checkpoints, and a branch for “try another cut.”
5. **Ask-before-spend is the default.** Approve card: prompt, model, duration, aspect, credit cost. Locked shots stay locked.
6. **Stock and upload are first-class swaps,** not a downgrade path after credits die.
7. **Show the bill in the editor,** not on a separate usage page.
8. **Agent output is clips, not a baked MP4.** Export MP4 and, later, an NLE project if the timeline is real.

---

## Method notes

- Official help dump: [https://help.invideo.io/llms-full.txt](https://help.invideo.io/llms-full.txt) and [llms.txt](https://help.invideo.io/llms.txt).
- Did not sign in, so live prompt-page layout, Autopilot label, and free-plan watermark were not observed directly.
- X/Twitter: official Agent Two launch posts found via mirrors; few independent user threads surfaced in search.
- Sponsored reviews (Joseph Martin, Moe Lueker) are useful for UI steps and credit anecdotes, weaker as independent quality scores.
- Luma’s limitation piece is competitor marketing; used only where it matches help or user reports.
