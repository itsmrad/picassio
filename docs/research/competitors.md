# Competitor research (web, checked 27 Dec 2026)

**How to read this**
- Links sit next to claims. **[2nd]** = third-party blog or review, often competitor-written. **[unverified]** = not confirmed on a primary source. Vendor pages prove what is *claimed*, not that it works; nothing was tested hands-on.
- "Why it works", "Adopt / Improve / Avoid" are our judgement, not facts.
- Reddit blocks our search tool, so no Reddit thread was read. User complaints come from press, Trustpilot/Capterra summaries and blogs. Trustpilot pages themselves failed bot verification.
- Blocked: invideo.io/pricing (403), leonardo.ai/pricing (403).

---

## 1. InVideo (deepest: editing)

Three surfaces: **Agent Two** (creative agent), **Editor** (NLE, launched 1 Sep 2026), **Studio** (legacy text-to-video) ([news](https://invideo.io/news/introducing-invideo-editor/), [home](https://invideo.io/)).

### Editing experience
- Browser multitrack NLE with Edit, Color and Audio rooms; linked selection, markers, captions, crop, text, Premiere-style shortcuts; Bezier keyframes; motion-graphics library; mixer with buses/faders/effects; wheels, curves, qualifier, LUTs, waveform scope ([news](https://invideo.io/news/introducing-invideo-editor/)).
- Simple and Professional layouts; sketch or draw on a frame to show the agent the composition ([help index](https://help.invideo.io/en/)).
- **Assistant editor** watches footage first, then: base cut from raw takes (flubs/fillers removed, A/V on separate layers, flags script lines never shot), multicam sync and speaker switching, semantic footage search, match a reference video's pacing, generate or stock-search missing B-roll, silence removal, take swaps, chapters, subtitles, lip-synced dubbing. Output is ordinary clips on the timeline ([news](https://invideo.io/news/introducing-invideo-editor/)).
- Instruction pattern they teach: task + clips/section + what to preserve ([help](https://help.invideo.io/ai-agents/how-to-ask-ai-agents-to-edit-your-timeline)).
- **Safety net:** undo, automatic checkpoints (leaving a state backs it up), branches, tags ([checkpoints](https://help.invideo.io/editor/can-i-return-to-an-earlier-timeline-state-after-an-ai-edit), [news](https://invideo.io/news/introducing-invideo-editor/)).
- **Multi-agent:** parallel agents, each on its own branch, sharing one brief and messaging each other. **Branches do not merge** ([help](https://help.invideo.io/ai-agents/how-to-use-multiple-ai-agents-in-an-invideo-project)).
- **Agent Two:** Lite / Pro / Ultra quality-cost tiers; can be set to ask before generating; exports 1080p, upscale in Pro/Ultra only ([credits help](https://help.invideo.io/credits-and-plans/how-credits-are-charged-when-using-ai-agents), [edit help](https://help.invideo.io/ai-agents/how-to-ask-ai-agents-to-edit-your-timeline)). Also Playbooks (standing rules), Notebooks (direct model work, hand back to agent), Slate (in-agent editor), Context/memory ([Agent Two](https://invideo.io/agent-two/)).

### Rest of product
- **Workflow:** brief/script/references or raw footage → storyboard → generate/assemble → refine by chat or hand → export ([help](https://help.invideo.io/ai-agents/how-agent-two-works-with-invideo-editor)).
- **Models:** "200+" in the launch post vs "400+" in the site footer: Seedance 2.6, Kling 4.5, Veo 3.1, Nano Banana, GPT Image, ElevenLabs, Lyria, Topaz and more ([news](https://invideo.io/news/introducing-invideo-editor/), [home](https://invideo.io/)).
- **Assets:** 16M stock clips/images/music (iStock, Shutterstock etc.) ([Agent Two](https://invideo.io/agent-two/)); Google Drive import; voice clone and AI twin ([help index](https://help.invideo.io/en/)).
- **Personalization:** project context, playbooks, reference extraction, character consistency ([home](https://invideo.io/), [Agent Two](https://invideo.io/agent-two/)).
- **Export:** MP4, audio-only (WAV/AAC/Opus), PNG still, editable Premiere/FCP/Resolve (OTIO) project ([help](https://help.invideo.io/projects-and-exports/how-to-export-video-audio-or-a-png-still-from-invideo-editor)); imports Premiere/Resolve projects ([news](https://invideo.io/news/introducing-invideo-editor/)).
- **Collaboration:** live cursors, review links with frame-accurate comments the agent can act on, session replay; team features on Team/Enterprise only ([news](https://invideo.io/news/introducing-invideo-editor/)).
- **API/SDK:** MCP server and CLI for Claude, ChatGPT, Codex, Cursor etc. **No API keys by design**; device sign-in for servers ([api](https://docs.invideo.io/api.md)). Paid calls support `dry_run`, `max_credits`, `idempotency_key` ([cost doc](https://docs.invideo.io/how-to/cost-before-you-spend.md)).
- **Pricing:** manual editor free and unlimited; outside agents edit free and pay only generation/transcripts/paid stock ([news](https://invideo.io/news/introducing-invideo-editor/), [help](https://help.invideo.io/ai-agents/how-agent-two-works-with-invideo-editor)). Monthly credits: Basic 190, Pro 1,000, Ultra 3,000 and multiples, Team 1,600/seat; no rollover; top-ups last 12 months ([billing](https://invideo.io/help/billing/how-do-credits-work/)). Dollar prices **[unverified]**: ~$9 Basic / $30 Pro monthly per one [2nd] review; other reviews list older plan names ([valmera](https://valmera.io/blog/invideo-review), [youraisoft](https://youraisoft.com/invideo-ai-review/)).
- **Limitations / complaints [2nd]:** credits burned on failed or wrong output, paying again to fix the AI's mistakes, small edits treated as new generation, estimate near zero but 74 credits charged, refunds refused, auto-recharge on by default ([Trustpilot](https://www.trustpilot.com/review/ai.invideo.io), [Capterra](https://capterra.com/p/180680/InVideo/reviews/)). Many may predate the new Editor **[unverified]**.
- **Why it works:** free real NLE as the funnel; agent output is editable clips; meets users inside their own agent.
- **Adopt:** ordinary clips as agent output; checkpoint per agent job; dry-run + spend cap + idempotency; outside-agent access; OTIO export; comment-to-agent.
- **Improve:** mergeable agent branches (or per-clip accept/reject); itemised cost *and* refund on failure; BYOK.
- **Avoid:** pro grading/DAW breadth in MVP; surface sprawl (Editor, Agent, Studio, Notebooks, Slate); opaque per-reply charges.

## 2. Higgsfield (deepest: creative capability)

- **Core:** image, video, audio generation plus "studios": Cinema, Marketing, Ads, Drama Ads, Playable Ads, AI Series, Shorts, Faceless, Explainer, Lipsync, Mixed Media, Popcorn, Canvas, Mangaka, Genjutsu, Isekai; Soul image models and Soul ID; Supercomputer agent; Editing Room; plugins for Adobe, Resolve, Figma, Blender ([home](https://higgsfield.ai/), [pricing nav](https://higgsfield.ai/pricing)).
- **Cinema Studio 4.0** ([blog](https://higgsfield.ai/blog/cinema-studio-4-0)): up to 30 s per generation; up to 50 reference images; 30+ camera moves; 4 camera types; 5 lenses; genre, era, tempo controls; 8+ emotion wheel; 50+ colour presets; forward/backward extend.
- **Identity and style:** Soul ID = reusable character from reference photos (required photo count conflicts, 5+ vs 20–80) ([guide](https://higgsfield.ai/blog/keep-characters-consistent-ai-animated-series), [2nd](https://voyager.so/blog/higgsfield-ai-review)); Moodboard = style from a reference set ([same guide](https://higgsfield.ai/blog/keep-characters-consistent-ai-animated-series)).
- **Editing:** Editing Room changes angle, light and camera of existing video ([home](https://higgsfield.ai/)); Genjutsu edits elements of footage **[2nd]** ([voyager](https://voyager.so/blog/higgsfield-ai-review)). No evidence of a full multitrack NLE **[unverified]**.
- **Workflow:** pick preset/studio → add references/identity → set film controls → generate → recreate/extend/edit; "Recreate" on community work ([home](https://higgsfield.ai/)). **Timeline:** Canvas is node-based, reusable workflows **[2nd]** ([voyager](https://voyager.so/blog/higgsfield-ai-review), [canvas](https://higgsfield.ai/canvas)).
- **Agent:** hosted MCP, CLI (`@higgsfield/cli`) and companion skills for Claude/ChatGPT/Claude Code ([MCP](https://higgsfield.ai/mcp), [CLI](https://higgsfield.ai/cli)).
- **Models:** own (Soul) plus Seedance, Kling, Veo, Wan, Grok Imagine, MiniMax, Nano Banana, GPT Image etc. ([home](https://higgsfield.ai/)).
- **Assets/collab:** elements, favourites, projects, community; Team (2–9 seats) and Scale (5–15) plans ([pricing.md](https://higgsfield.ai/pricing.md)). **Export:** clip/image download; NLE handoff via plugins ([home](https://higgsfield.ai/)).
- **Pricing** ([pricing.md](https://higgsfield.ai/pricing.md), US): Free 0 credits; Starter $19/mo, 270; Plus $59 ($30 annual), 1,200; Ultra $129–375 ($45–115 annual), 3k–9k; Team $55/seat, Scale $119.99/seat. Time-limited and per-model "unlimited"; unlimited applies on web and MCP, not CLI/Canvas/Supercomputer.
- **Limitations / complaints:** alleged bait-and-switch "unlimited" followed by bans, review astroturfing, predatory billing, explicit marketing; boast about ending creative jobs caused backlash ([The Register](https://theregister.com/software/2026/02/06/ai-video-startup-boasts-it-ended-jobs-gets-backlash/5059063)). X account suspended Feb 2026 ([report](https://piunikaweb.com/2026/02/11/higgsfield-ai-ceo-speaks-up-after-x-account-suspension-negative-pr/)). Slow unlimited queue, refunds only within 7 days with zero credits used **[2nd, competitor]** ([WaveSpeed](https://wavespeed.ai/blog/ai-guides/higgsfield-problems-unlimited-refunds-credits/)).
- **Why it works:** newest models on day one; presets turn film language into buttons; identity reuse; social "recreate" loop.
- **Adopt:** shot controls as structured fields (camera, lens, emotion, era) compiled per model; identity/style objects; recipe = reusable, re-runnable preset; MCP + CLI + skills.
- **Improve:** results land on an editable timeline; say which controls each model really honours.
- **Avoid:** "unlimited", countdown sales, studio sprawl, unconsented likeness.

## 3. VBASE (vbase.studio)
- Mac app: drop clips, tell "Vee" what you want; **no timeline**; runs on your installed Claude Code or Codex, no API key; point or box on the video to request a change; every change is a new version; templates and copy-a-reference-video ([site](https://vbase.studio/)).
- Scope: Reels, podcast clips, launch and talking-head videos. Vendor calls the edit an "early preview"; auto-posting and results are "coming" ([site](https://vbase.studio/)).
- Pricing: $60/mo, $9 for waitlist; AI usage on your own account ([site](https://vbase.studio/)). Assets, export formats, collaboration, API: not documented **[unverified]**. No reviews found.
- **Why it works:** reuses a subscription users already pay for; one-prompt promise.
- **Adopt:** point-at-frame feedback, versions, reference-as-template. **Improve:** same plus a timeline, cross-platform. **Avoid:** chat-only correction; assuming a consumer Claude/ChatGPT subscription may legally power our backend **[unverified, check provider terms]**.

## 4. Suno
- Song generation, stems, custom models, own voice; **Studio** DAW with MIDI, effects, automation, user-designed plugins ([pricing](https://suno.com/pricing)). Studio 2.0 (Aug 2026) added chat bar **[2nd]** ([innFactory](https://innfactory.ai/en/ai-models/suno/)).
- Pricing: Free 50 credits/day, no downloads or commercial rights; Pro $10 ($8 annual), 2,500, 20 downloads; Premier $30 ($24), 10,000, 60, Studio; Platinum $120 ($100), 15,000 + visuals, 120 ([pricing](https://suno.com/pricing)).
- Studio exports are exempt from download caps ([Studio](https://suno.com/studio-welcome), via search). Caps tied to the Warner settlement; pre-v6 models removed Sep 2026 **[2nd]** ([replayed](https://replayedstudio.com/blog/suno-download-limits-2026/), [songcreator](https://songcreator.pro/blog/suno-vs-udio)). No official public API found **[unverified]** ([2nd](https://unifically.com/blogs/suno-studio)).
- Collaboration: not researched. **Why:** finished song from one line. **Adopt:** section-level regenerate, stems into timeline. **Avoid:** retroactive download caps, deleting models users depend on. Don't build on Suno as a provider.

## 5. ElevenLabs (ElevenCreative)
- TTS, voice clone/design, STT, dubbing, SFX, music, isolator, image and video, Studio timeline ([pricing](https://elevenlabs.io/pricing)); **Flows** node canvas priced like standalone tools ([Flows](https://elevenlabs.io/flows)).
- Studio: long-form audio/video timeline with narration, music, SFX, captions **[2nd]** ([review](https://www.genmedialab.com/reviews/elevencreative-review/)).
- Pricing: Free 10k credits; Starter $6, 30k; Creator $22, 121k; Pro $99, 600k; Scale $299, 1.8M; Business $990, 6M ([pricing](https://elevenlabs.io/pricing)). Full API.
- **Terms risk:** API terms bar reselling/redistributing Music API access to third parties unless authorised reseller ([API terms](https://elevenlabs.io/elevenapi-terms), via search; legal check needed). Music rights vary by plan ([music terms](https://elevenlabs.io/eleven-music-model-specific-terms)).
- Complaints **[2nd]**: reruns and glitched takes billed, quote ≠ charge, steep tier jumps ([Scopeful](https://www.scopeful.org/blog/elevenlabs-pricing-review), [aitoolblaze](https://aitoolblaze.com/blog/elevenlabs-review-2026)).
- **Why:** voice quality and API. **Adopt:** best first BYOK audio provider; per-line regenerate. **Avoid:** billing failed takes.

## 6. Leonardo.ai
- Image/video creation with partner models; API also covers music, SFX, dialogue ([API docs](https://docs.leonardo.ai/llms.txt)). Blueprints and Realtime Canvas: not verified.
- Pricing **[2nd]**: free ~150 tokens/day; ~$12/$30/$60; API billed separately ([soku](https://soku.ai/alternatives/leonardo-ai/pricing), [genativity](https://genativity.com/guides/leonardo-pricing)).
- Complaints **[2nd]**: premium/video models drain a month of tokens in days; free images public by default ([aibirdview](https://aibirdview.com/blog/leonardo-ai-review)).
- Timeline, agent, collaboration: none found **[unverified]**. **Adopt:** show cost per generation before running. **Avoid:** public-by-default.

## 7. Others

| Product | What matters (features, pricing, API) | Complaints / limits | Adopt / avoid |
|---|---|---|---|
| **CapCut** | Mass-market timeline, captions, AI effects; Pro ~$19.99/mo, AI credits **[2nd]** ([AllAble](https://www.allable.ai/blog/capcut-pricing/)) | June 2025 terms grant broad perpetual licence incl. faces/voices; features moved behind paywall **[2nd]** ([VEED](https://www.veed.io/learn/capcut-review)) | Adopt: captions/templates speed. Avoid: content-licence grab |
| **Descript** | Transcript editing + Underlord agent; API, CLI, MCP ([docs](https://docs.descriptapi.com/)); media minutes + AI credits, ~$24–65/mo **[2nd]** ([review](https://javisreview.com/review/descript-review-2026/)) | Agent chat and each tool billed; same ask costs differently **[2nd]** ([review](https://createsocial.ai/blog/descript-review)) | Adopt: edit by transcript. Avoid: two meters, billing chat |
| **Runway** | Gen-4.5, Aleph video-to-video; developer API ~$0.12/s and $0.28/s **[2nd]** ([usagepricing](https://www.usagepricing.com/blueprint/runway)) | "Unlimited" retired/throttled, app credits ≠ API credits **[2nd]** ([themusic.tech](https://themusic.tech/company/runway)) | Adopt: in-video editing. Avoid: split wallets |
| **OpusClip** | Long→shorts, scoring; API/MCP on upper tiers; ~$29/mo ($14.50 annual) **[2nd]** ([eesel](https://eesel.ai/blog/opusclip-pricing)) | Charged by source minutes; hung jobs; projects locked after lapse **[2nd]** ([Trustpilot](https://www.trustpilot.com/review/opus.pro?page=6)) | Adopt: auto-clip recipe. Avoid: locking projects |
| **Captions / Mirage** | Mobile-first talking-head AI edit, avatars; ~$25/mo **[2nd]** ([eesel](https://www.eesel.ai/blog/captions-ai)) | Credits drain on lip sync/eye contact; bugs **[2nd]** ([Capterra](https://www.capterra.com/p/10014909/Captions/reviews/)) | Adopt: one-tap captions/eye contact. Avoid: forced migrations |
| **Google Flow** | Veo/Omni, Scenebuilder, agent, characters; 50 free credits/day; paid from $4.99; agent chat free, media charged **[2nd]** ([review](https://professionalstoolkit.com/articles/google-flow-review), [pricing](https://wavespeed.ai/blog/cost-and-billing/google-flow-pricing-2026/)) | Model retirements (5 Dec 2026) **[unverified]** | Adopt: free agent reasoning. Improve: real timeline |
| **Google Vids** | Workspace collaborative video, avatars, Veo, recording ([product](https://workspace.google.com/products/vids/), [updates](https://workspaceupdates.googleblog.com/search/label/Google%20Vids)) | Limits vary by plan/region | Adopt: slides→video, co-editing |
| **Adobe Firefly** | Browser editor beta: timeline + transcript + partner models **[2nd]** ([Quest](https://queststudio.io/blog/adobe-firefly-video-editor)); $9.99–199.99; video billed per second ([2nd](https://magichour.ai/blog/adobe-firefly-pricing)) | Credits don't roll over **[2nd]** | Adopt: generate into a timeline gap. Note: provenance/licensing is its brand |
| **Canva** | AI 2.0 (16 Apr 2026, research preview): agentic multi-tool, connectors, scheduled tasks ([BusinessWorld](https://bworldonline.com/technology/2026/04/17/743632/canva-ai-2-0-brings-agentic-automation-features-to-power-end-to-end-design-process/)) | Video timeline depth not researched | Adopt: brand kit + templates |
| **HeyGen** | Avatars, translation, Video Agent ~$2/min API **[2nd]** ([G2](https://www.g2.com/articles/heygen-api-pricing)) | Credit rates conflict across sources | Use as avatar provider |
| **HeyGen HyperFrames** | Apache-2.0 HTML→MP4 (headless Chrome + FFmpeg), agent skills, free desktop Studio ([site](https://www.heygen.com/hyperframes), [repo](https://github.com/heygen-com/hyperframes), [docs](https://hyperframes.heygen.com/introduction)) | HTML timing model, not an NLE | **Top candidate for motion graphics/titles** |

## 8. Open source

| Project | Licence / state (GitHub API, 27 Dec) | Use |
|---|---|---|
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | MIT; being rewritten (Editor API, MCP, headless "coming"); [classic](https://github.com/OpenCut-app/opencut-classic) is **archived** | Reference UI; don't depend yet |
| [OpenChatCut](https://github.com/0xsline/OpenChatCut) | **AGPL-3.0**; agent + multitrack + MCP, built on Remotion | Closest OSS analogue; study, don't copy code |
| [Palmier Pro](https://github.com/palmier-io/palmier-pro) | GPL-3.0 up to v0.7.6, **now proprietary**; macOS only | Study |
| [CutVoke](https://github.com/frankShan001/CutVoke), [MakeMyClip](https://github.com/MakeMyClip/editor) | MIT; small (76 / 142 stars) | MCP tool design, silence/retake removal |
| [Remotion](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) | Source-available; free only for individuals, ≤3-employee companies, non-profits; else company licence | Licence decision before adopting |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Render/motion graphics |
| [MLT](https://github.com/mltframework/mlt) / [ComfyUI](https://github.com/Comfy-Org/ComfyUI) / [etro](https://github.com/etro-js/etro) | LGPL-2.1 / GPL-3.0 / GPL-3.0 | MLT render engine; ComfyUI as optional external backend |

## 9. Cross-cutting
- **Table stakes now:** agent that edits a real timeline, multi-model picker, MCP/CLI ([InVideo](https://invideo.io/news/introducing-invideo-editor/), [Descript](https://docs.descriptapi.com/), [Higgsfield](https://higgsfield.ai/mcp), [OpenChatCut](https://github.com/0xsline/OpenChatCut)). "Agent + timeline" alone does not differentiate.
- **Shared pain:** credit opacity and paying for failures (sections 1, 2, 5).
- **Compliance:** EU AI Act Art. 50 transparency duties apply from 2 Aug 2026 ([Commission](https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content)); C2PA is the likely metadata route ([IPTC](https://iptc.org/?p=9208)).
- **BYOK:** none of the major hosted products above advertised it in what we read; not exhaustively checked **[unverified]**.
