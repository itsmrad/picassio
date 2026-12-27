# Feature matrix

P0 essential MVP · P1 production essentials · P2 competitive · P3 differentiators. Complexity S/M/L is an estimate. Proposed approaches and acceptance criteria are design proposals. Competitor references link to sources; details and caveats in [competitors.md](competitors.md). OSS licences are verified only where linked there; **check the rest before adopting** (FFmpeg builds can be LGPL or GPL).

| Feature | User problem | Competitor reference | Proposed approach | Open-source option | Dependencies | Complexity | Priority | Acceptance criterion |
|---|---|---|---|---|---|---|---|---|
| Single project document + operation log | Agent and manual edits diverge | [InVideo][iv] | Versioned timeline schema; UI and agent emit the same typed ops | OpenTimelineIO as interchange | none | L | P0 | Replaying the op log from empty reproduces the current timeline byte-for-byte |
| Multitrack timeline (video, audio, text) | Chat alone can't make precise fixes | [InVideo][iv], [no-timeline VBASE][vb] | Trim, split, move, ripple, snap, mute | OpenCut (MIT) as reference | project schema | L | P0 | A user trims, splits and moves a clip and the preview matches |
| Real-time preview | Must see edits without rendering | [InVideo][iv] | Browser compositor, proxy media | HyperFrames; WebCodecs (platform) | timeline | L | P0 | A 60 s, 3-track 1080p project plays without dropped audio on a reference laptop |
| Undo / redo | Fear of breaking the edit | [InVideo][ivcp] | Inverse ops | — | op log | M | P0 | Undo after any op restores the exact prior state |
| Checkpoint per agent job + one-click revert | AI changes too much at once | [InVideo][ivcp] | Snapshot before each agent turn | — | op log | S | P0 | Reverting a 20-op agent turn takes one click and restores the prior state |
| Chat agent with timeline tools | Manual editing is slow | [InVideo][ivag], [OpenChatCut][occ] | LLM calls typed ops only; no free-form state writes | OpenChatCut tool design (AGPL: ideas only) | op log, LLM | L | P0 | "Remove the second clip and fade the music out" yields the expected ops |
| Change summary and diff | Can't tell what the AI did | [VBASE][vb] | List ops in plain words; highlight touched clips | — | op log | S | P0 | Every agent turn lists each changed clip and jumps to it |
| Select or point as context | "That part" is ambiguous in text | [VBASE][vb], [InVideo sketch][ividx] | Send selection, playhead time and optional box on frame | — | agent | M | P0 | "Make this shorter" with a clip selected changes only that clip |
| Media upload and library | Own footage and reuse | [InVideo][iv] | Content-hashed assets, proxies, metadata | FFmpeg | storage | M | P0 | An uploaded MP4, WAV and PNG are each draggable to the timeline |
| Image generation | Need visuals | [Higgsfield][hfh] | One provider adapter; result saved as asset | — | adapter, keys | S | P0 | A prompt produces a library asset with prompt, model and cost recorded |
| Video generation (text / image to video) | Need missing shots | [InVideo][iv], [Higgsfield][hfh] | Async jobs with placeholder clip | — | adapter, job queue | M | P0 | Job survives a browser reload and fills its placeholder |
| Voiceover and music generation | Need audio | [ElevenLabs][el] | TTS first, then music where terms permit | Kokoro / Piper (check licences) | adapter; [terms][elt] | M | P0 | Generated speech lands on an audio track at the playhead |
| BYOK with encrypted key vault | Markups, lock-in | [VBASE uses own sub][vb]; [InVideo has no keys][ivapi] | Per-user provider keys, server-side encrypted, never sent to agent context | — | secrets store | M | P0 | A generation bills the user's key and the key never appears in logs or responses |
| Pre-run cost estimate + spend cap | Surprise bills | [InVideo dry run][ivcost], [complaints][tp] | `estimate` per adapter; approval above threshold; per-turn cap | — | price table | M | P0 | No paid call runs above the approved amount; estimate shown first |
| Cost ledger; failures not billed by us | Paying for garbage | [complaints][tp], [ElevenLabs][sco] | Per-job record of estimate, actual, status; release our hold on failure | — | job queue | M | P0 | Every job shows actual cost; a failed job debits zero platform credit |
| Job queue: retry, cancel, idempotency | Hung or double-charged jobs | [InVideo][ivcost], [OpusClip][opus] | Persistent queue with idempotency key | BullMQ or DB-backed queue | DB | M | P0 | Retrying a timed-out request creates one provider job |
| MP4 export (16:9, 9:16, 1:1) | Publish the result | [InVideo][ivex] | Server render from project document | FFmpeg / HyperFrames | render worker | L | P0 | Exported frames at 5 sampled times match the preview; no watermark |
| Auto captions with styles | Sound-off viewing | [CapCut][cc], [InVideo][iv] | Local STT, word timings, editable text clips | whisper.cpp / faster-whisper | STT | M | P0 | A 60 s clip gets word-timed, editable captions |
| Auth, project save, private by default | Lost work, leaks | [Leonardo public default][leo] | Autosave; per-user isolation | — | DB, storage | M | P0 | Another user cannot fetch a project or asset URL |
| Model picker with capability labels | Too many models; unsupported controls | [InVideo][iv], [Higgsfield][hfh] | Registry: inputs, durations, price, rights per model; "auto" default | — | adapters | M | P1 | UI disables options the chosen model doesn't support |
| Edit by transcript | Scrubbing talking-head footage | [Descript][ds] | Delete words = ripple cut | whisper.cpp | captions | M | P1 | Deleting a sentence removes matching A/V |
| Silence / filler / retake removal | Tedious cleanup | [InVideo][iv], [MakeMyClip][mmc] | Propose cuts, user accepts | auto-editor (check licence), ffmpeg silencedetect | STT | S | P1 | Proposed cuts are listed and individually rejectable |
| Auto reframe | One video, many ratios | [InVideo][iv] | Subject tracking to crop keyframes | MediaPipe | keyframes | M | P1 | 16:9 talking head stays framed in 9:16 |
| Keyframes, transitions, text styles | Basic polish | [InVideo][iv] | Position, scale, opacity, volume keyframes | HyperFrames / GSAP (check licence) | compositor | M | P1 | An opacity fade previews and exports identically |
| Audio mix: volume, ducking, loudness | Music drowns speech | [InVideo][iv] | Auto-duck; loudness target on export | FFmpeg loudnorm | audio tracks | M | P1 | Export measures within ±1 LU of target |
| Regenerate one clip keeping variants | One bad shot forces redo | [complaints][tp], [VBASE versions][vb] | Takes stack on a clip | — | generation | S | P1 | Regenerating a clip leaves all others untouched and keeps the old take |
| Image edit: inpaint, remove background, upscale | Fix small flaws | [Higgsfield][hfh] | Adapter ops producing new versions | rembg, Real-ESRGAN (check weights) | adapters | M | P1 | Background removal yields a transparent PNG |
| Stock media search | Generation is slow/costly for B-roll | [InVideo][iva2] | Pexels/Pixabay adapters; store licence per asset | — | third-party terms | S | P1 | Each stock asset shows source and licence |
| Creator style profile | Re-explaining style every time | [Higgsfield Moodboard][hfg], [InVideo playbooks][iva2] | Editable document: voice, palette, fonts, caption style, pacing, do/don't | — | agent | M | P1 | A new project with a profile applies its caption style and voice without being told |
| Character / product / voice elements | Identity drift between shots | [Higgsfield Soul ID][hfg] | Named reference sets passed to models; consent attestation | — | model support | M | P1 | The same element can be attached to two shots and its references are sent both times |
| Voice cloning with consent | Own-voice narration | [ElevenLabs][el] | Provider clone; recorded consent | — | provider | S | P1 | Cloning is blocked without a consent record |
| Provenance: metadata, C2PA, labels | Legal disclosure | [EU Art. 50][eu] | Store model/prompt per asset; sign exports | c2pa-rs | render, cert | M | P1 | An export with AI assets passes C2PA validation |
| Moderation and likeness rules | Abuse, bans without reasons | [Higgsfield][reg] | Pre-check prompts/uploads; show reason and appeal | — | provider filters | M | P1 | A blocked request states which rule fired and is not charged |
| Full project export and delete | Lock-in, lapsed-plan lockout | [OpusClip][opus], [CapCut terms][cc] | Download project + assets any time | OTIO | storage | S | P1 | A free or lapsed account can download everything |
| NLE export (Premiere/FCP/Resolve) | Finish in pro tools | [InVideo][ivex] | OTIO / FCPXML | OpenTimelineIO | schema | M | P2 | Resolve opens the export with cuts and tracks intact |
| Brief to storyboard to draft | Blank-page start | [InVideo][ivag] | Editable shot list with per-shot cost before generating | — | agent | M | P2 | User approves a shot list and total price before any video job |
| Shot controls (camera, lens, emotion, era) | Prompt engineering | [Higgsfield Cinema Studio][hfc] | Structured fields compiled per model | — | model registry | M | P2 | Each field visibly changes the compiled prompt; unsupported ones are hidden |
| Multi-agent creative engine | One agent too slow/shallow | [InVideo parallel agents][ivmulti] | Director + specialists; isolated branches; shared brief | — | branches, budgets | L | P2 | Two agents edit in parallel without overwriting each other and stay under one budget |
| Branches with merge / per-change accept | Compare versions, combine results | [InVideo: no merge][ivmulti] | Three-way merge on stable clip IDs; conflicts shown | — | op log | L | P3 | Non-overlapping branch edits merge automatically |
| Reference video to reusable recipe | "Make it like this one" | [InVideo][iv], [VBASE][vb] | Extract cut rhythm, caption and framing style into editable recipe | PySceneDetect | analysis, profile | L | P2 | Output average shot length within 20% of the reference |
| Semantic footage search | Finding the take | [InVideo][iv] | Transcript + frame embeddings | CLIP-family (check weights) | indexing | M | P2 | "Where I hold the mug" returns the right moment in top 3 |
| Long to short clips | Repurposing | [OpusClip][opus] | Recipe on top of transcript | — | STT, reframe | M | P2 | A 20 min video yields 5 editable captioned drafts |
| Review links with frame comments, agent-actionable | Feedback in other tools | [InVideo][iv] | Signed link; comment → agent task | — | sharing | M | P2 | A timestamped comment can be applied by the agent with a diff |
| Public MCP server / CLI / API | Use from own agent | [InVideo][ivapi], [Higgsfield][hfm], [Descript][ds] | Expose the same typed ops with scoped tokens | MCP SDK | op log, auth | M | P2 | An external agent edits a project and the UI reflects it live |
| Stem separation | Remix, clean audio | [Suno][suno] | Split into tracks | Demucs (check weights) | GPU | S | P2 | A song yields vocal and instrumental tracks on the timeline |
| Dubbing and lip sync | Reach other languages | [InVideo][iv] | Transcript → translate → TTS → lip sync adapter | — | providers | L | P2 | A clip is re-voiced in a second language with captions |
| Real-time multiplayer | Team editing | [InVideo][iv] | CRDT/ordered ops with presence | Yjs | op log | L | P2 | Two users edit concurrently and converge |
| Point-at-frame region edit of video | Fix one object, not the shot | [Higgsfield Editing Room][hfh], [Runway][rw] | Video-to-video adapter with mask | — | provider | M | P3 | Edited region changes; clip duration and audio unchanged |
| Profile learns from corrections | AI repeats rejected choices | none seen (not exhaustively checked) | Propose profile rule after repeated manual fix; user approves | — | op log, profile | M | P3 | Changing caption style twice prompts a rule; accepted rules apply next project |
| Agent self-review before delivery | Cropped faces, silent clips | [InVideo][ivllms] | Sample frames and audio; lint timeline | FFmpeg | vision model | M | P3 | Silent, black or off-canvas content is flagged before export |
| Code-based motion graphics | Editable titles, charts | [HyperFrames][hyp] | HTML clip type with exposed parameters | HyperFrames (Apache-2.0) | render worker | M | P3 | Agent creates a lower-third whose text the user edits without regeneration |
| Local / self-hosted model backend | Cost, privacy | [ComfyUI][comfy] | Adapter to user's endpoint | ComfyUI (GPL: call over network) | adapters | M | P3 | A user-supplied endpoint generates an asset at zero platform cost |

[iv]: https://invideo.io/news/introducing-invideo-editor/
[ivcp]: https://help.invideo.io/editor/can-i-return-to-an-earlier-timeline-state-after-an-ai-edit
[ivag]: https://help.invideo.io/ai-agents/how-agent-two-works-with-invideo-editor
[ivmulti]: https://help.invideo.io/ai-agents/how-to-use-multiple-ai-agents-in-an-invideo-project
[ivex]: https://help.invideo.io/projects-and-exports/how-to-export-video-audio-or-a-png-still-from-invideo-editor
[ividx]: https://help.invideo.io/en/
[ivapi]: https://docs.invideo.io/api.md
[ivcost]: https://docs.invideo.io/how-to/cost-before-you-spend.md
[ivllms]: https://docs.invideo.io/llms.txt
[iva2]: https://invideo.io/agent-two/
[tp]: https://www.trustpilot.com/review/ai.invideo.io
[vb]: https://vbase.studio/
[hfh]: https://higgsfield.ai/
[hfm]: https://higgsfield.ai/mcp
[hfc]: https://higgsfield.ai/blog/cinema-studio-4-0
[hfg]: https://higgsfield.ai/blog/keep-characters-consistent-ai-animated-series
[reg]: https://theregister.com/software/2026/02/06/ai-video-startup-boasts-it-ended-jobs-gets-backlash/5059063
[occ]: https://github.com/0xsline/OpenChatCut
[mmc]: https://github.com/MakeMyClip/editor
[el]: https://elevenlabs.io/pricing
[elt]: https://elevenlabs.io/elevenapi-terms
[sco]: https://www.scopeful.org/blog/elevenlabs-pricing-review
[opus]: https://www.trustpilot.com/review/opus.pro?page=6
[cc]: https://www.veed.io/learn/capcut-review
[leo]: https://aibirdview.com/blog/leonardo-ai-review
[ds]: https://docs.descriptapi.com/
[suno]: https://suno.com/pricing
[rw]: https://www.usagepricing.com/blueprint/runway
[eu]: https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content
[hyp]: https://github.com/heygen-com/hyperframes
[comfy]: https://github.com/Comfy-Org/ComfyUI
