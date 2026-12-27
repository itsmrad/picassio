# Creative swarm: making cheap models produce good videos

Research date: 2026-12-27. Every cited link was checked that day. I read the relevant results sections and tables, not every paper in full; the two reasoning studies in 5.2 were read only at abstract or summary level. Labels used below:

- **[M]** measured in the cited source. Most scores come from AI judges, often on small samples.
- **[C]** claimed by the source, with no numbers I could find.
- **[J]** my judgment. Thresholds marked [J] are starting values to tune, not findings.

## 0. Conclusion

1. **Most of the gain comes from the plan, the templates and the code checks, not from the number of agents.** Removing the planner cost Code2Video 40.9 of 79.0 quality points. Removing its critic cost 6.5 ([Code2Video, Tables 1-2](https://arxiv.org/abs/2510.01174)) [M].
2. **Smallest useful swarm:** one strong director, N cheap scene workers and one fresh-context reviewer. The orchestrator, validators and assembler are code.
3. **Workers fill template slots.** They do not write free layout, absolute times, colours or fonts.
4. **Up to about six short scenes, use one agent.** Splitting is slower there and adds seams.
5. **No source tests Picassio's exact case**, a strong director with cheap workers against one strong model at equal spend on template-based video. Section 7 lists that test first.

## 1. What was measured

### 1.1 Video and presentation systems

| System | Relevant result | Limits |
|---|---|---|
| [Code2Video](https://arxiv.org/abs/2510.01174) (planner, coder, critic) | GPT-4.1 alone 34.2, in the pipeline 79.0. Claude Opus 4.1 alone 37.8. Without planner 38.1, without layout anchors 69.2, without critic 72.5. Parallel scenes: 86.6 to 15.4 min | AI-judged. The pipeline used about 25x the tokens of the one-shot baseline, so this is not an equal-budget test |
| Same paper, human study | Opus 4.1 alone 51.2, pipeline 81.8. People punished brief overlaps that the AI judge missed | 8 volunteers per group |
| [EcoVid](https://arxiv.org/abs/2611.40472) (Nov 2026, harness for Remotion, HyperFrames, Manim) | Same model throughout. Layout defects on HyperFrames 18.2% to 6.8%, tokens 1,146K to 210K, cost $0.54 to $0.25. Defects fell on all six other models tested | 60 explainer topics. Its own layout probe measures the defects |
| Same paper, Manim, against multi-agent pipelines | EcoVid 2.8% defects at $0.21. Code2Video 13.3% at $0.39. TheoremExplainAgent 9.1% at $0.41 | A better harness beat per-scene agent pipelines on the same model |
| [TheoremExplainAgent](https://arxiv.org/abs/2502.19400) (planner, coder) | Agentless runs failed beyond 20 s; the agent reached 10 min. Full-video success rose from 0-7% with no retry to 73-81% after two and 91-96% after five. Adding documentation retrieval cut the last figure to 73-77% | Success means it rendered, not that it was good |
| [MovieAgent](https://arxiv.org/abs/2503.07314) | Multi-agent planning: 3.55 to 3.72, or 3.61 to 3.82 with step-by-step reasoning, out of 5 | Three films, few raters |
| [Hollywood Town / OmniAgent](https://arxiv.org/abs/2510.22431) | Flat 2.77, hierarchy 2.85, hierarchy plus shared context and bounded retries 3.02, out of 5 | Three prompts, 16 raters, standard deviations of 0.5-0.65. Suggestive only |
| [ViMax](https://arxiv.org/abs/2606.07649) | Fully parallel shots lost 8.7% consistency against dependency-aware scheduling, which took 405 s against 835 s serial | Generated footage, not motion graphics |
| [MAViS](https://arxiv.org/abs/2508.08487) | Without the voice-over shortener, only 56.5% of lines fitted their clip; with it, 100% | 20 one-minute prompts. Picassio can check this in code |
| [PPTAgent](https://arxiv.org/abs/2501.03936) | Success 95.0%; 78.8% without the content schema; 74.6% without the simplified HTML representation | Slides, not video |
| [Paper2Video](https://arxiv.org/abs/2510.05096) | Per-slide parallelism: 287 to 48 min. Visual layout search raised design only from 2.73 to 2.85 on GPT-4.1 | AI-judged |
| [Coda-DaVinci](https://arxiv.org/abs/2611.26595) (Nov 2026) | Removing independent review hurt consistency most | 33-task ablation, AI-judged |
| [StoryAgent](https://arxiv.org/abs/2411.04925) | The quantitative ablation I found tests its image-to-video module, not its agents | No evidence for agent count |

**Open-source practice:**

- **[HyperFrames](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/film.md)** says to build up to about six short scenes in one context: about 9 min for five scenes, against about 21 min split across sub-agents. Beyond that, give each worker two or three scenes and start them all at once. It labels these "measured facts" but publishes no method.
- **[OpenMontage](https://github.com/OpenMontageInc/OpenMontage/blob/main/skills/meta/reviewer.md)** validates each stage against a schema, requires a concrete fix for every critical finding, and stops after two revision rounds. I found no ablation in the files I read.

**Two leaderboards disagree about cheap models.** [HeyGen](https://www.heygen.com/research/introducing-code2video-benchmark) puts several open-weight models within 50 Elo of first. [Artificial Analysis](https://artificialanalysis.ai/articles/code2video-aa) puts them at least 483 behind. The second is one call with no tools: Claude Haiku 5.5 scored 1192 at $0.08 per task, Opus 5.5 1536 at $3.08. Judges, dates and settings differ, so Picassio needs its own numbers. All 27 models there rendered at least 96% of tasks, so **"it renders" is not a quality signal**.

### 1.2 When multi-agent beats single-agent

| Source | Finding |
|---|---|
| [Google/MIT scaling study](https://arxiv.org/abs/2512.08296) [M] | Central coordination gave +80.8% on parallel financial analysis. Every multi-agent design lost 39-70% on sequential planning. Independent agents amplified errors 17.2x, centrally checked ones 4.4x. Gains fade once a single agent passes about 45% success |
| [Anthropic, research system](https://www.anthropic.com/engineering/multi-agent-research-system) [M, internal] | +90.2% over one strong agent on breadth-first research, at about 15x the tokens of a chat. Token use alone explained 80% of the variance on BrowseComp |
| [Anthropic, when to use them](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them) | Typically 3-10x the tokens of a single agent. Use for context isolation, parallel work or conflicting specialisms |
| [Cognition, Apr 2026](https://cognition.ai/blog/multi-agents-working) | Works: one writer plus advisers, and reviewers with fresh context. Still sees little real adoption: swarms of parallel writers. A weak model was poor at knowing when to ask a stronger one |
| [MAST](https://arxiv.org/abs/2503.13657) [M] | Across 1,642 traces, 44.2% of failures were system design, 32.3% misalignment between agents, 23.5% verification |
| [Single or multi?](https://arxiv.org/abs/2505.18286) [M] | The multi-agent advantage shrinks as models improve |

**What this means for Picassio [J]:** scenes are parallel only after the script, style and continuity are fixed. Do the sequential part once, in one strong context. Fan out only the filling. Workers never negotiate with each other.

## 2. Roles

| Role | Runs as | Use when | Evidence |
|---|---|---|---|
| Orchestrator, router, budget | Code | Always | Central checking limits error spread |
| **Director** | Strongest allowed model, 1-2 calls | Always; in single mode the same agent also fills scenes | Planner ablation |
| **Scene worker** | Cheap model, 2-3 scenes each | More than about 6 scenes | HyperFrames timing |
| Validators | Code | Always, never dropped for budget | EcoVid |
| **Film reviewer** | Vision model, fresh context, 1 call | Swarm runs, or any final-quality run | Cognition, Coda-DaVinci |
| Assembler | Code | Always | A merge is deterministic |
| Chapter planner | Mid or strong model | Over about 40 scenes or 5 min [J] | Weak: Hollywood Town |
| Escalation writer | Strong model, one scene | Only when code says a scene failed | Section 4.4 |
| Researcher | Cheap model, read-only | Brief needs outside facts or long sources | Anthropic |

**Do not create** separate agents for typography, colour, motion, timing, captions or music. Those are Bible values, template defaults or code. Add one only if a benchmark shows a gain.

**Capture order [J]:** director + templates + validators first, then the film reviewer, then parallel workers. Parallel workers mainly buy time and a shorter context for each cheap model.

## 3. Creative Bible

### 3.1 Fields with evidence

[CANVAS](https://arxiv.org/abs/2604.13452) removed one memory type at a time on 20 stories, scored by an AI judge out of 5 [M]:

| Field | Effect of removing it |
|---|---|
| Character reference images | Face, clothing and body similarity fell 38-40% |
| Location ID and background reuse | Same-place consistency fell from 4.94 to 2.45 without grouping, 2.12 without reuse |
| Prop state | 4.73 to 3.76 |
| Look-ahead to later scenes | Prop consistency 4.73 to 3.55 |

- **Event order:** removing ViMax's event chain cut narrative faithfulness from 3.52 to 2.34 [M].
- **Portraits alone are not enough:** ViMax still lost 8.7% consistency when shots shared only portraits [M].
- **Not found:** any ablation of palette, type, voice or motion rules for motion graphics. Keep them because code can enforce them, not because a prompt field is proven.

### 3.2 Shape

```jsonc
{
  "version": 3,                       // immutable per run; a change makes a new version
  "core": {                           // every role; aim for <= 600 tokens [J]
    "message": "", "audience": "", "tone": ["", ""], "arc": "",
    "language": "en", "format": "1920x1080@30", "banned": [""]
  },
  "tokens": {                         // applied by code; workers see names only
    "color": {"bg": "", "fg": "", "accent": ""},
    "type": {"display": "", "body": ""},
    "motion": {"enter": "", "exit": "", "energy": "calm|medium|high"}
  },
  "entities": [{"id": "c1", "kind": "character|product|logo", "refs": ["assetId"], "look": "", "say_as": ""}],
  "locations": [{"id": "l1", "refs": ["assetId"], "look": ""}],
  "facts": [{"id": "f1", "text": "", "source": ""}],
  "glossary": [{"term": "", "never": [""]}],
  "ledger": [{"scene": "s07", "state": {"c1": "holding phone"}}],  // state at scene start
  "audio": {"voice_id": "", "wpm": 150, "music": ""}
}
```

### 3.3 Who receives what

| Role | Receives | Does not receive |
|---|---|---|
| Director | Brief, sources, template catalogue, brand kit | Render logs |
| Scene worker | `core`, token **names**, its scene specs, only the entities, locations and facts they cite, ledger rows for its scenes, one line on the scenes either side | Full script, other workers' output, hex values |
| Repair worker | One scene's JSON, its spec, exact validator findings | Film history |
| Film reviewer | Brief, `core`, rendered frames, transcript, shot list without rationale | Worker reasoning, validator history |
| Assembler (code) | Everything | - |

- Workers cannot edit the Bible. They return a `bible_issue`, and the director decides.
- **Slicing competes with caching.** Keep the shared block identical for all workers and slice only the tail (section 5.6).

## 4. Segmentation, contracts, repair

### 4.1 Three units, three jobs [J]

- **Scene:** unit of validation, repair and undo.
- **Segment:** 2-3 neighbouring scenes, the unit sent to a worker.
- **Chapter:** unit of planning and user approval.

Worker counts below assume a 5-minute video with about 38 scenes of 8 s.

| Strategy | Workers | Good | Bad | Use |
|---|---:|---|---|---|
| Per scene | 38 | Smallest context, cheapest repair | Most seams, repeated ideas, most overhead | Repair and escalation |
| 1 minute | 5 | Simple | Cuts through ideas; about 8 scenes per context | Baseline only |
| 2 minutes | 3 | Fewer seams | Heavy for a cheap model | Mid-tier models |
| 5 minutes | 1 | Best local coherence | No parallelism, long output | Strong single model |
| Chapter | 2-4 | Natural story joins | Uneven sizes; slowest chapter sets the time | Planning, not filling |
| **Dynamic** | 13-19 | Cuts at natural joins, bounded load | Needs a good scene list | **Default** |

**Why output size matters:** final answers for Artificial Analysis's short free-HTML videos ran about 4k-12k tokens each [M]. At eight comparable scenes a minute, free layout would need roughly 32k-96k tokens (my extrapolation). A template fill should need a few hundred per scene [J].

### 4.2 Dynamic rule

**Make scenes first.** One idea per scene, target 5-9 s, hard cap 12 s. HyperFrames gives about 19 words for 9 s and 26 words for 12 s, at 2.2 spoken words a second.

**Then pack them into segments:**

```text
LIMITS (cheap): 3 scenes, 30 s, 3k estimated output tokens
LIMITS (mid):   6 scenes, 60 s, 8k estimated output tokens     # all [J], tune

for each scene s in order:
  start a new segment if
    s starts a chapter, or
    adding s breaks a limit, or
    s changes location or template family and the segment already has 2+ scenes
  except: keep s with the previous scene when they share a continuity_group
          (match cut, object carried across, one build-up), unless a limit breaks
merge a one-scene segment into its smaller neighbour in the same chapter if limits allow
if a continuity_group breaks a limit: send that segment to the next model tier
```

Send all segments in one wave where rate limits allow. HyperFrames reports that a second wave nearly doubles the time. For generated footage, run shots that depend on an earlier frame after that frame exists. Independent branches can still run in parallel, as in ViMax.

### 4.3 Output contracts

**Director**
```jsonc
{ "bible": {}, "chapters": [{"id": "ch1", "goal": "", "scene_ids": ["s01"]}],
  "scenes": [{
    "id": "s01", "purpose": "hook|explain|prove|compare|cta", "takeaway": "one sentence",
    "vo": [{"id": "s01.p1", "text": ""}],            // phrases; code derives time from speech
    "template_candidates": ["stat_hero", "split_compare"],
    "entity_ids": [], "location_id": null, "fact_ids": [], "continuity_group": null,
    "must_show": [""], "transition_in": "cut|fade|match" }] }
```

**Scene worker**
```jsonc
{ "segment_id": "g03", "bible_version": 3,
  "scenes": [{ "scene_id": "s07", "template_id": "stat_hero",
    "slots": {"headline": "", "value": "", "caption": ""},
    "asset_requests": [{"slot": "bg", "query_or_prompt": "", "entity_ids": []}],
    "reveals": [{"slot": "value", "at": "s07.p2"}],  // phrase ID, never seconds
    "emphasis": "value" }],
  "bible_issue": null }
```

**Validator finding**
```jsonc
{ "code": "TEXT_OVERFLOW", "severity": "error|warn", "scene_id": "s07", "slot": "headline",
  "at_ms": 5200, "measured": 1240, "allowed": 1080, "fix_hint": "cut to <= 38 characters" }
```

**Film reviewer**
```jsonc
{ "verdict": "pass|revise",
  "findings": [{ "severity": "P0|P1|P2", "scene_id": "s07", "evidence": "frame or quote",
    "problem": "", "change": "exact change", "keep": "what must not change" }] }   // max 5; no overall score
```

**Assembler (code)** returns one undoable timeline transaction, a map from scene to clip IDs, and unresolved warnings.

### 4.4 Validators, before any AI reviewer

Order by cost and stop at the first failing tier.

1. **Contract:** schema; every ID exists; scenes owned by this worker; no missing or duplicate scenes; Bible version matches.
2. **Content:** character limits per slot; numbers and names match cited facts; required items present; banned words; repeated headlines or templates across neighbours.
3. **Timing:** speech fits; reveals resolve to real phrases; no gaps; reading time. HyperFrames' floor for three or more words is 0.75 x (0.5 s + 0.3 s per word).
4. **Geometry,** sampled at about 8 frames a second from the layout engine: overflow, overlap, off-canvas, caption-zone clash, small text (under 2.6% of the short side), contrast (4.5:1, or 3:1 for large text).
5. **Render:** missing fonts or media, blank frames, long frozen stretches, silence, loudness, final duration.

**Why geometry is code:** EcoVid's vision model on still frames caught 34.2% of layout defects and 11.5% of brief ones. Geometry at 8 Hz caught 94.1% and 86.0%, in 2.1 s instead of 14.5 s [M]. Its reference was the same geometry method at 15 Hz, which favours geometry. Picassio's canvas renderer already knows every box, so the check should be cheap. Font handling must follow [open-source.md](./open-source.md).

### 4.5 Repair loop

```text
per scene, at most 3 model calls:
  1. cheap draft
  2. code fixes what has one right answer (shrink to the minimum size, clamp, swap colour, snap time)
  3. cheap repair: one scene + exact findings only
  4. strong model rewrites that scene once
  5. fallback: plainest template with the spoken takeaway; flag it to the user

per film:
  one review -> patch only the named scenes -> rerun validators
  second review only if a P0 is still open; then ship with visible warnings
```

**Stop rules**
- Stop when there are no errors. Do not polish a passing scene.
- Escalate at once if a repair leaves the same error code or adds a new error.
- Keep the **best** version, not the last one.
- If over 25% of first drafts fail with the same code, pause: the template, Bible or prompt is wrong [J].
- Reserve budget before dispatch, and hold back enough for the final review and fallback.

**Evidence**
- EcoVid's defects fell from 31.2% to 5.8% in one repair round and then levelled off [M].
- In [visual-critic refinement](https://arxiv.org/abs/2604.05839), a 14B model gained 8.7% by the third cycle, and 17.8% when the best cycle was kept. Self-refinement without a critic gained 1.5% [M]. The same judge picked and scored the best, so 17.8% is optimistic.
- Fixing only the broken scope took 15.4 min and 30.8K tokens. Regenerating the section took 42.9 min and 49.8K (Code2Video) [M].
- **Two model tiers are enough to start.** Allowing more than two did not improve accuracy in [118 of 135 comparisons](https://arxiv.org/abs/2605.06350) [M; question-answering tasks, not video].
- Code decides when to escalate, because Cognition found weak models poor at it.

## 5. Techniques for small models

| # | Technique | Evidence | Use in Picassio |
|---|---|---|---|
| 5.1 | **Templates over free layout** | [AutoPresent](https://arxiv.org/abs/2501.00912): a helper library raised an 8B Llama from 1.3 to 33.5 overall, GPT-4o only from 55.1 to 58.0. Code2Video: a 6x6 anchor grid raised layout from 45.2 to 82.8, while letting the model choose positions gave 48.8 [M] | Typed slots, 2-3 candidates per scene, a grid only as the escape hatch |
| 5.2 | **Schema-constrained output** | [0.6-4B models](https://arxiv.org/abs/2609.23742): valid output rose from 79-93% to 100%, but wrong content remained [M]. On reasoning, [one study](https://arxiv.org/abs/2408.02442) found harm and [another](https://arxiv.org/abs/2501.10868) gains of up to 4% | Constrain the final fill. Let the director reason first. Always validate content too |
| 5.3 | **Few-shot** | [LayoutPrompter](https://arxiv.org/abs/2311.06495): similar examples matched real layouts better than random ones, though alignment and overlap were sometimes worse [M]. No small-model video evidence found | One good filled example per template; benchmark a second |
| 5.4 | **Decomposition** | Planner ablation; TheoremExplainAgent's 20 s limit without planning | Split into plan, fill, check. Do not split one scene across agents |
| 5.5 | **Best-of-n with a judge** | ViMax: 2 candidates scored 0.5571, 3 scored 0.5041, 4 scored 0.5194. CANVAS levelled off at 3 [M] | n=2, only for the hook, hero scenes and generated keyframes; validators filter first |
| 5.6 | **Cache-friendly prompts** | EcoVid: compacting history every 4 turns cost $0.28, every turn $0.32, never $0.31 [M] | Layout below |

**Judges are weak at taste.** HeyGen measured 75% agreement between vision models and people. Another study got 69.5% with a multi-criteria judge and 48.5% with a single score ([Table 1](https://arxiv.org/abs/2604.05839)) [M]. Compare pairs, swap the order, score separate criteria, and avoid a judge from the generator's model family. See [deep-evaluation.md](./deep-evaluation.md).

**Prompt layout, most stable first:**

```text
1. Tools and output schema     identical for all workers
2. Rules, template catalogue, one example each
3. Bible core and token names  --- cache breakpoint ---
4. Segment slice: scenes, cited entities, ledger, neighbour lines
5. Findings, for repair calls only
```

- No timestamps, run IDs or worker names above the breakpoint. Sort JSON keys.
- A changed schema can break the shared prefix, so use one schema per template family.
- **Warm the cache before fanning out.** On Claude, an entry is usable only after the first response starts, so send one worker, wait for its first token, then send the rest. The minimum is 512 tokens on Haiku 5.5 but 4,096 on Haiku 4.5 ([Anthropic docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)). It is 1,024 on GPT-5.6 and later ([OpenAI docs](https://developers.openai.com/api/docs/guides/prompt-caching)).

**Cost check,** using the rates in [providers.md](./providers.md) and assumed token counts for a 5-minute video:

| Item | Assumption | Cost |
|---|---|---:|
| Director, Opus 5.6 | 6k in, 8k out | $0.18 |
| 13 workers, Haiku 5.5 | 5k shared prefix, 1.5k own, 3k out each | $0.02 |
| Reviewer, Sonnet 5.6 | 5k in, 2k out | $0.03 |
| **LLM total** | no repairs | **about $0.24** |
| Voice, ElevenLabs v4 | about 4,000 characters | $0.32 |

Worker tokens are almost free here. Spend on the plan and the review. Reasoning tokens could raise all three LLM rows, so log real usage.

## 6. Automatic mode: single or swarm

Inputs: duration `D`, scene estimate `S = ceil(D / 8 s)`, budget `B`, and the writer model's tier. Set the tier from Picassio's own benchmark, not from the model's name. All thresholds are [J] except the six-scene one, which follows HyperFrames.

```text
if the request edits existing scenes:        SINGLE, touch only those scenes
elif S <= 6:                                 SINGLE
elif scenes are mostly one continuous build
     (over half share one continuity_group): SINGLE, strongest affordable model
elif tier == strong and S <= 15:             SINGLE + film reviewer
elif tier == cheap and no stronger director is allowed:
     S <= 15 -> SINGLE, scene by scene
     else    -> SWARM, and ask the user to approve the outline first
else:                                        SWARM: director + workers + reviewer
     if S > 40: add chapter planners

est = director + workers + review + 30% for repairs + media
if est > B, cut in this order:
  best-of-2 -> second review -> premium media -> stronger director
  -> SINGLE with fewer scenes, after asking the user
never cut: validators, one repair, the fallback template
```

- Parallelise only when it saves time after overhead. [SquidAgent](https://arxiv.org/abs/2610.08647) compares predicted serial tokens with the longest branch plus re-reading and alignment costs, and reports a 2.6x mean speed-up over Claude Code [M; not video].
- Show the choice and reason in the UI, with an override: "Swarm: 38 scenes, about $0.60".
- Log every input and result so measured data can replace the thresholds.

## 7. What to benchmark

Use strategies S1-S5 from [deep-evaluation.md](./deep-evaluation.md). Give every arm the same validators and templates unless they are the variable, and report **quality at equal spend**, not only raw quality.

| # | Hypothesis | Test | Drop the idea if |
|---|---|---|---|
| H1 | Strong director + cheap workers matches one strong model at 3 and 5 min for less money | S4 against S2 | It loses blind pairs, or saves under 30% |
| H2 | Templates help cheap models more than adding agents does | S1 and S4, each with and without templates | The agent effect is larger |
| H3 | At 30-60 s, single beats swarm on time with equal quality | S2 against S4 | Swarm wins both |
| H4 | Cheap-only swarms lose to a strong director | S3 against S4 | S3 ties |
| H5 | Code checks plus one repair remove most layout errors | Validators on and off | Under a 50% reduction |
| H6 | One fresh-context review improves the film | Reviewer on, off, or given the director's context | Blind pairs tie |
| H7 | Dynamic segments beat 1-minute segments | Same plan, two packers | Seam errors and time tie |
| H8 | Two candidates for hero scenes beat one | n = 1, 2, 3 | n=2 ties n=1 |
| H9 | Sliced context beats the full Bible for cheap workers | Same prefix; full or sliced tail | Consistency drops |

**Run H2 and H5 first.** They are cheap and decide whether the swarm rests on solid ground.

### How a swarm loses to one strong model

1. **A weak plan is copied everywhere.** Workers cannot rescue a dull script.
2. **It looks like a slide deck.** Every scene is valid, but there is no build, contrast or callback.
3. **Repetition.** Workers pick the same template, opening or phrase. Check across scenes in code.
4. **Bad seams.** Energy, position or object state jumps between segments.
5. **Lost intent.** The user's nuance disappears between brief, Bible and scene spec. Pass their exact words in `must_show`.
6. **Reviewer churn.** A judge with mediocre taste makes good scenes average.
7. **Overhead.** On short videos, planning and waiting cost more than the work.
8. **Unfair wins.** A swarm that spent far more tokens did not prove that agents help.
9. **Template ceiling.** Templates raise the floor and may cap the best result. Let a strong model write custom hero scenes.
10. **Better models.** The multi-agent advantage shrinks over time, so keep single mode first-class and rerun H1 with each model generation.

## 8. Not verified

- No equal-budget test of single against swarm for template-based video was found.
- Numbers come from paper text and tables. I ran no system and generated no video.
- Google's [co-director post](https://research.google/blog/coherent-long-form-video-generation) covers CANVAS and three related systems. I opened only the CANVAS paper.
- HeyGen's statement that harnesses "reliably beat the base model" has no published numbers that I found [C].
- OpenMontage's retention figures cite secondary sources and were not checked, so they are not used here.
- Segment limits, the 40-scene chapter threshold, the 25% pause rule and all cost-table token counts are starting guesses.
