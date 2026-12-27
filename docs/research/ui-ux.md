# Picassio UI and UX

Status: design decisions, 27 December 2026. Build from this.
Mock: [mock/editor.html](mock/editor.html), static, drawn for 1440x900. It also adapts to 1280 and 1920. Add `?theme=light` for light.

## 1. Direction

**Picassio is an edit bench where the agent leaves marks.** Chat sits on the left at full height. The picture is in the middle, and the timeline runs under everything except chat. The interface is neutral grey, because people judge colour next to it.

One colour, grease-pencil yellow, means "marked": what you selected, and what the agent changed and you have not looked at yet. Editors marked film workprint with grease pencil, and this is the same idea.

The signature is the **run number**. Every agent request that changes the project gets a number (1, 2, 3...). It appears in chat beside the summary, and as a small tab on each clip the run touched. Click one side to find the other. Undo works per run.

Four rules settle most arguments:

1. **One timeline, two ways in.** An agent edit and a hand edit create the same command, land in the same history, and are adjusted with the same controls.
2. **Show the edit where it happened.** Chat summarises. The timeline is the proof.
3. **State the price before spending.** Every control that costs credits shows the number on the control.
4. **Panels stay put.** Nothing floats over the picture. Selecting something never moves the layout.

## 2. What other tools do, and what we take

Sources marked † blocked direct reading, so those rows rest on search excerpts. Check them before quoting. Everything else was read on the linked page.

### AI-first tools

| Tool | Behaviour | Decision |
|---|---|---|
| InVideo | The agent works on the same timeline as hand edits, from a chat on the left. Its brief asks for length, clips and what to preserve. ([agents](https://help.invideo.io/ai-agents/how-to-ask-ai-agents-to-edit-your-timeline)) | Same placement. We attach the selected clip to the message automatically, so the user types less. |
| InVideo | Agent jobs run in the cloud and continue after the tab closes, but uploads must finish first. ([jobs](https://help.invideo.io/ai-agents/will-an-assigned-agent-job-continue-if-i-close-the-browser-tab)) | Same. Warn on close only while an upload is running. |
| InVideo | The agent can ask before it generates. The generator shows its credit cost at the button. ([credits](https://help.invideo.io/credits-and-plans/where-can-i-see-the-credits-calculated-for-my-video-media-before-creating-it)) | Cost on every generate control, plus a credit limit per message. |
| InVideo | Simple and Professional layouts are a choice inside Settings. ([layouts](https://help.invideo.io/editor/how-do-i-switch-between-simple-and-professional-layouts-in-invideo-editor)) | No modes. One layout that reveals more as it is used (section 8). |
| Descript | Saves a checkpoint before the agent edits. **Revert** can also wipe later manual edits, and the help page warns about it. ([undo](https://help.descript.com/ai-assistant/revert.md)) | The gap we fill: undo one run and keep later work (section 6.2). |
| Descript | The model picker sits in the chat box with **Auto** first. Chats are listed per project. ([Underlord](https://help.descript.com/getting-started/underlord-beta-your-ai-co-editor-in-descript.md)) | Same, including Auto as default. |
| Descript | Scenes show in both the script and the timeline, each with its own layers. ([scenes](https://help.descript.com/getting-started/scenes.md)) | Scenes appear as a list and as a band on the timeline. Both edit the same object. |
| Descript | A layout that does not fit is disabled with the reason "Window is too narrow". ([layout](https://help.descript.com/descript-tour/customize-the-editor.md)) | Unavailable controls always give the reason. |
| Descript | A project holds several compositions, for example one per social clip. ([projects](https://help.descript.com/getting-started/new-project-composition.md)) | We call these **versions** (Reel, Square, 15 s cut). |
| Runway † | Chat mode refines an output from what should stay and what should change. ([chat mode](https://help.runwayml.com/hc/en-us/articles/42290974553875)) | A new take starts from the old prompt and settings, not from blank. |
| Higgsfield | Perfect the still first, then animate. Explore variations as a 2x2 to 4x4 grid. Camera, lens and movement are direct controls. ([guide](https://higgsfield.ai/blog/cinema-studio-guide)) | Offer a cheap still before expensive video. Camera options sit under **More**. |

### Editors

| Tool | Behaviour | Decision |
|---|---|---|
| Final Cut | `N` toggles snapping, even mid-drag. Holding it flips snapping until release. ([snapping](https://support.apple.com/guide/final-cut-pro/ver9f7888dc3/mac)) | Copy exactly. |
| Final Cut | A clip edge turns red when the source has no more frames. Typing a duration moves the end and ripples the rest. ([trim](https://support.apple.com/guide/final-cut-pro/ver9847ec25/mac)) | Copy both. Add words to the red edge so colour is not the only signal. |
| DaVinci Resolve | The trim tool is chosen by pointer position, and the cursor shows which one. Trimming opens a film-strip view in the viewer. ([cut page](https://www.blackmagicdesign.com/products/davinciresolve/cut)) | No ripple, roll or slip tools in the toolbar. Position and one modifier decide. |
| DaVinci Resolve | Two timelines: the whole programme and a zoomed area. Smart Insert uses the edit point nearest the playhead. (same page) | Skip the second timeline: Reels fit on screen. Copy nearest-cut insert. |
| CapCut | Main Track Magnet (`P`) is on by default and closes gaps. `N` is snapping, `Ctrl/Cmd+B` splits. In split mode (`B`) every stray click cuts a clip. ([desktop guide](https://www.capcut.com/resource/capcut-desktop-tutorial)) | Same keys. Our split tool returns to Select after one cut. `Shift`-click keeps it. |
| CapCut web | States that its preview is "a best-effort approximation, not pixel-perfect WYSIWYG". ([help](https://www.capcut.com/help/editing-not-match-displayed)) | Preview and export must share one renderer. Label any frame that is a proxy. |
| Premiere † | `Q` and `W` ripple-trim to the playhead. ([shortcuts](https://helpx.adobe.com/premiere-pro/using/default-keyboard-shortcuts-cc.html)) Ripple and regular trims have different pointer colours. ([tutorial](https://www.adobe.com/learn/premiere-pro/web/trim-video-clips)) | Same keys. Our cursors differ by shape, not only colour. |

### Workspaces

| Tool | Behaviour | Decision |
|---|---|---|
| Figma | Shipped floating panels, then docked them again: they cramped the canvas and distracted. ([UI3](https://www.figma.com/blog/our-approach-to-designing-ui3/)) | Docked and resizable from day one. |
| Figma | Hiding blend mode behind an icon slowed people down. Visible labels match `aria-label`. (same post) | Text labels in the inspector. Icon-only is limited to the list in section 4.5. |
| Linear | "Don't compete for attention you haven't earned": dimmer navigation, fewer and smaller icons, softer separators. ([refresh](https://linear.app/now/behind-the-latest-design-refresh.md)) | One primary button per screen. Panels separate by a 1px gap, not boxes. |
| T3 Code | Change models in the middle of a thread. Start at a desk, approve from a phone. ([readme](https://github.com/pingdotgg/t3code)) | Model can change per message. Phone is for chat, review and approval first. |

## 3. Layout

```
+--------------------------------------------------------------+ 44
| top bar                                                      |
+----------+---------+-------------------------+---------------+
| chat     | scenes  | preview                 | dock          |
| 344      | 216     | flexible                | 300           |
|          |         +-------------------------+ Inspect       |
|          |         | transport 40            | Library       |
|          +---------+-------------------------+ Generate      |
|          | timeline 320                                      |
+----------+---------------------------------------------------+
```

| Panel | Default | Min | Max | Collapse |
|---|---:|---:|---:|---|
| Top bar | 44 high | fixed | fixed | Never |
| Chat | 344 | 288 | 520 | `Mod+J`, or drag below 200 |
| Scenes | 216 | 184 | 320 | `Shift+S` |
| Preview | rest | 360 | none | Never |
| Transport | 40 high | fixed | fixed | Never |
| Dock | 300 | 264 | 420 | `Mod+I` |
| Timeline | 320 high | 176 | 60% of window | `Shift+T`. Leaves the 36px toolbar |
| Track headers | 96 | fixed | fixed | Never |

Resizing:

- The 1px gap between panels is the splitter. Its hit area is 8px, centred, above the content. Double-click resets the default.
- Splitters use `role="separator"` with `aria-valuenow/min/max`. Arrows move 8px, `Shift`+arrows 32px.
- Sizes are saved per user, not per project. **View > Reset layout** restores defaults.
- If the window shrinks, panels give way in this order: Scenes, Dock, Chat. The preview keeps its 360 minimum.

| Window | What changes |
|---|---|
| **1280** | Chat 320, dock 280, scenes closed (the scene band stays on the timeline). At 1280x800 the preview area is 677x434 and a 9:16 frame is 208x370. |
| **1440** | Defaults. At 1440x900 the preview area is 577x534 and a 9:16 frame is 264x470. |
| **1920** | Chat 400, scenes 256, dock 340, timeline 336. At 1920x1080 a 9:16 frame is 356x634. |
| **1024 to 1279** (tablet, landscape) | Chat 320, then preview over timeline. Dock slides over the preview from the right, 320 wide. |
| **768 to 1023** (tablet, portrait) | Preview on top, timeline 280 high below. Chat and dock are bottom sheets at 50% height, one at a time. |
| **Under 768** (phone) | Preview up to 45% of the height, then one pane, with bottom tabs Chat, Scenes, Timeline. |

- Scenes is open by default for 9:16 and 1:1, where the preview has spare width, and closed for 16:9.
- Phone supports chat, approvals, playback, reorder, split, trim, delete, caption text and export. It does not support keyframes, multi-select or mixing. Those rows say "Edit this on a larger screen".
- Touch: 44px targets, a 24px trim handle outside the clip, long-press for the clip menu.

The 1280, 1440 and 1920 numbers were measured in the mock. Tablet and phone are specified but not drawn.

## 4. Tokens

### 4.1 Colour

```css
:root {
  color-scheme: dark;
  --bg-0: #0F0F0F;  /* preview surround, gaps between panels */
  --bg-1: #181818;  /* panels, track lanes */
  --bg-2: #222222;  /* fields, own messages, composer */
  --bg-3: #2E2E2E;  /* hover, pressed, selected row, secondary button */
  --line: #2A2A2A;  /* decorative divider only */
  --line-control: #757575; /* composer, slider track, focusable outlines */

  --text-1: #EDEDED;
  --text-2: #B0B0B0;
  --text-3: #919191; /* never on --bg-3 */

  --primary: #EDEDED;  --on-primary: #0F0F0F;
  --mark: #F2C14E;       /* selection, snap line, trim handles */
  --mark-fill: #F2C14E;  --on-mark: #1A1A1A; /* run number */
  --playhead: #FFFFFF;   --playhead-case: #000000;
  --focus: #EDEDED;
  --ok: #74C08A;  --warn: #F08F4F;  --danger: #F27D74;

  --on-clip: #F2F2F2;
  --clip-video: #2B4256;  --clip-video-edge: #7C9BB5;
  --clip-image: #27494A;  --clip-image-edge: #6AA09D;
  --clip-text:  #5E4431;  --clip-text-edge:  #BC9172;
  --clip-voice: #374F35;  --clip-voice-edge: #85AA7C;
  --clip-music: #54394B;  --clip-music-edge: #B088A1;
  --clip-sfx:   #4B472C;  --clip-sfx-edge:   #A49B66;
}

[data-theme="light"] {
  color-scheme: light;
  --bg-0: #DEDEDE;  --bg-1: #F6F6F6;  --bg-2: #FFFFFF;  --bg-3: #E8E8E8;
  --line: #D9D9D9;  --line-control: #7C7C7C;
  --text-1: #1A1A1A;  --text-2: #4D4D4D;  --text-3: #626262;
  --primary: #1A1A1A;  --on-primary: #FFFFFF;
  --mark: #7A5600;  /* yellow fails as a line on light; the fill stays yellow */
  --playhead: #1A1A1A;  --playhead-case: #FFFFFF;  --focus: #1A1A1A;
  --ok: #1C6B38;  --warn: #964300;  --danger: #B0261D;
  --on-clip: #1A1A1A;
  --clip-video: #C9DAEA;  --clip-video-edge: #3F6E99;
  --clip-image: #C5E0DE;  --clip-image-edge: #2C7A76;
  --clip-text:  #F0D9C8;  --clip-text-edge:  #A05F32;
  --clip-voice: #D3E5CE;  --clip-voice-edge: #4D7A44;
  --clip-music: #EBD3E2;  --clip-music-edge: #91557C;
  --clip-sfx:   #E6E1C2;  --clip-sfx-edge:   #756C2B;
}
```

Greys have zero chroma on purpose. A tinted surround changes how a grade looks.

Contrast, computed with the WCAG 2.x formula. AA needs 4.5 for text and 3 for control edges.

| Pair | Dark | Light |
|---|---:|---:|
| `text-1` on `bg-1` | 15.2 | 16.1 |
| `text-2` on `bg-1` / `bg-3` | 8.2 / 6.3 | 7.8 / 6.9 |
| `text-3` on `bg-1` / `bg-2` | 5.6 / 5.0 | 5.6 / 6.1 |
| `text-3` on `bg-3` | **4.3, not allowed** | 5.0 |
| `mark` on `bg-1` | 10.6 | 6.2 |
| `on-mark` on `mark-fill` | 10.4 | 10.4 |
| `on-primary` on `primary` | 16.4 | 17.4 |
| `ok` / `warn` / `danger` on `bg-1` | 8.2 / 7.4 / 6.7 | 6.1 / 6.3 / 6.2 |
| `line-control` on `bg-1` / `bg-2` | 3.9 / 3.5 | 3.9 / 4.2 |
| `on-clip` on clip bodies | 8.0 to 9.3 | 12.2 to 13.2 |
| Clip edge on lane | 5.8 to 6.8 | 4.6 to 5.1 |
| Clip edge (and waveform) on its body | 3.2 to 3.6 | 3.6 to 4.0 |
| `mark` on clip bodies | 5.3 to 6.2 | 4.7 to 5.0 |

A check of every visible text node in the mock found a minimum of 5.05 dark and 5.64 light, excluding the caption burned into the picture.

`mark` is never a button colour, a chart colour or decoration. Media type is never shown by colour alone: tracks are named, and thumbnails, waveforms and text differ.

### 4.2 Type

**Hanken Grotesk** variable, OFL-1.1, bundled from `@fontsource-variable/hanken-grotesk` (latin subset 34 KB). Fallback `system-ui, sans-serif`. It beat Geist and Instrument Sans in a test at 11 to 13px: figures align with `tabular-nums` and spacing stays even at 11px. No second typeface, and no monospace for timecode.

| Token | Size / line | Weight | Use |
|---|---|---:|---|
| `--type-xs` | 11 / 14 | 500 | Clip labels, ruler, run number (700) |
| `--type-sm` | 12 / 16 | 400 | Inspector, steps, scene text, metadata |
| `--type-md` | 13 / 18 | 400 | Default, chat, buttons (500), panel titles (600) |
| `--type-tc` | 14 / 18 | 600 | Transport timecode |
| `--type-lg` | 16 / 22 | 600 | Dialog titles |
| `--type-xl` | 20 / 26 | 600 | Page titles. The largest text in the app |

- Set `font-variant-numeric: tabular-nums` on `body`. Sentence case everywhere. Nothing under 11px.
- Durations read `5:15` (seconds:frames). Playhead reads `00:14:06` (minutes:seconds:frames).
- Captions placed on the video use the project's own fonts, never the interface font by default.

### 4.3 Space, shape, depth

- Space: 2, 4, 6, 8, 12, 16, 24, 32. Panel padding 16. Chat blocks 16 apart.
- Heights: control 28, inspector field 24, panel header 36, tree row 24.
- Radius: 3 clips and thumbnails, 5 controls and rows, 6 messages, 8 composer and dialogs. Nothing is fully round except slider thumbs.
- Depth is a surface step, not a shadow. Only menus, dialogs and a dragged clip cast one: `0 8px 24px rgb(0 0 0 / .4)` dark, `.16` light.

### 4.4 Motion

| Token | Value | Use |
|---|---|---|
| `--dur-1` | 80 ms | Hover, press |
| `--dur-2` | 140 ms, `cubic-bezier(.2,0,0,1)` | Menus, tabs, clips closing a gap |
| `--dur-3` | 220 ms, same curve | Sheets, dialogs |
| `--dur-mark` | 600 ms, once | Outline on clips when you click a run number |

- Dragging, trimming, scrubbing and zooming have no easing. They track the pointer.
- While the video plays, no other panel animates except progress bars.
- With `prefers-reduced-motion`, all durations become 0 and the spinner becomes a static ring with its percentage.

### 4.5 Icons

Lucide (ISC licence), 16px, 1.5 stroke; 14px in track headers and steps. Icon-only is allowed for: back, undo, redo, play, previous and next cut, full screen, select, split, delete, zoom, hide, mute, attach, send, add, chat history, close. Everything else is a word. Every icon button has a tooltip with its shortcut after 400 ms.

## 5. Timeline

### 5.1 Rows, top to bottom

| Row | Height | Contents |
|---|---:|---|
| Toolbar | 36 | Select, Split, Delete / Snap, Close gaps / Storyboard or Tracks, zoom, Fit |
| Ruler | 22 | Labels every 80px or more, on 1, 2, 5, 10, 30, 60 s steps. Frame ticks above 8px per frame |
| Scenes | 20 | Number and name. Drag to reorder everything in the scene |
| Captions | 26 | One block per caption |
| Overlay | 32 | Video or image above the main picture. Up to 8 tracks |
| Main | 60 | The spine |
| Voice | 38 | Waveform |
| Music | 36 | Waveform |
| Effects | 24 | Waveform, or a label |

Tracks are 3px apart. An empty track is not drawn. Dragging media above or below the stack creates one. More tracks than fit scroll vertically, with the ruler, scenes and Main pinned.

### 5.2 Clips

- Radius 3, 1px inner edge in the type's edge colour, 1px gap between touching clips.
- **Video and image:** 16px label strip in the type colour, thumbnails below at the media's own aspect. Load a thumbnail for each visible slot only.
- **Audio:** bars 2px wide with 1px gaps, mirrored, showing the peak per bar. The label sits over the wave. Hide it below 48px width.
- **Captions:** the caption's words, one line, truncated.
- **Below 24px wide:** colour and edge only. The name moves to the tooltip.
- **Selected:** 2px `mark` outline with 8px `mark` handles at both ends.
- **Hover:** edge becomes `on-clip`. Handles do not appear until the pointer is within 12px of an end.
- **Muted or hidden:** 45% opacity, with the icon crossed out in the header.
- **Rendering:** dashed `line-control` outline, `bg-2` body, name and percent, 3px progress bar at the bottom. It is a real clip: it can be moved, trimmed and deleted before it finishes.
- **Failed:** dashed `danger` outline and the text "Did not render". Selecting it shows the reason and **Try again** in the dock.
- **Missing file:** solid `danger` edge and the text "File missing".
- **Changed by a run:** a 16px tab at the top right with the run number. Yellow until you play through the clip or choose **Mark all seen**. Then grey. Selecting it is not enough. Only the latest run shows.

### 5.3 Selection and trimming

- Click selects. `Shift`-click extends along the track. `Mod`-click toggles. Dragging on an empty lane draws a marquee.
- Selecting a clip does not move the playhead. Clicking the ruler does.
- **Trim hit area:** 12px at each end, 8 inside and 4 outside. At a cut between two clips, the side the pointer is on decides which clip is trimmed. Inside hit areas never exceed a quarter of the clip's width.
- **Trim** drags one edge. **Alt+drag on a cut** rolls it: one clip shortens as the other lengthens. **Alt+drag on a clip body** slips the source inside the clip. The cursor shape names each: bracket, double bracket, film strip.
- While trimming, the preview shows the frame at the moving edge, and a label by the pointer shows the change and new length: `-0:12  5:03`.
- At the end of the source, the edge turns `danger` and the label says "No more footage". For a generated clip it adds **Extend, 12 credits**. That action is offered, never automatic.
- `Escape` during any drag restores the starting state. One drag is one undo step.

### 5.4 Close gaps (ripple)

On by default, `P` toggles it.

- **On:** Main has no gaps. Deleting, trimming or inserting moves everything after it. Clips on other tracks belong to the main clip they start over and move with it. Music and any clip longer than two scenes belong to the project start and stay still.
- **Off:** edits leave gaps, drawn as empty lane.
- `Shift+Delete` does the opposite of the current setting, once.
- Locked tracks never move. If that breaks sync, show: "Music is locked, so it stayed in place. 3 clips moved."

Store the relationship as an explicit `anchor` on each clip (a clip ID or the project). Do not infer it from position at edit time.

### 5.5 Snapping, playhead, zoom

- Snap distance is 8 screen pixels at every zoom. Release at 12, so it does not flicker.
- Targets, nearest first. Ties go to: playhead, clip edge, scene edge, marker, beat.
- A 1px `mark` line runs the full track height at the snap point, with the timecode at the top.
- Playhead: 1px white with a 1px black case, so it reads over any thumbnail. Its head is 13x15 with a 24px hit area. It snaps only while `Shift` is held.
- During playback the view pages forward when the playhead reaches 90% of the width. Manual scrolling stops following until the next play.
- Zoom runs from whole project to 24px per frame. `Mod`+wheel and pinch zoom at the pointer. The buttons zoom at the playhead. Plain wheel scrolls tracks and `Shift`+wheel scrolls time.

### 5.6 Storyboard

A toggle that replaces the tracks with scene cards at the same panel height: frame, name, spoken line, length. Same selection, order and undo. Dragging cards reorders scenes. It is the easier view for beginners and the default on phones.

### 5.7 Building it

Use DOM for clips, handles and labels, so focus and screen readers work. Use canvas for thumbnails and waveforms inside them. Draw only clips in view plus one screen each side. Target 60 frames per second while dragging with 300 clips. During a drag, update transforms only and commit to the project on release.

## 6. Chat

### 6.1 Messages

- **Yours:** `bg-2` block, radius 6, inset 32 from the left.
- **Agent:** plain text on the panel, no bubble, no avatar, no name.
- **Tool steps:** 18px rows with state icon, plain-language result, and time. Write the result, not the function: "Found 5 pauses longer than 0.4 s", not `detect_silence()`. Click a row for inputs and raw output.
- Steps stay open while running. When the run ends, more than 4 steps collapse to "6 steps, 14 s".
- Autoscroll only if the user is already at the bottom. Otherwise show **Jump to latest**.

### 6.2 Edit summary and undo

A 1px rule, then: run number, count, length before and after, one line per track in words, and two buttons.

```
[6] 10 changes  28:12 to 26:00
V1  Dark roast trays replaces Beans, wide
A1  Cut 5 pauses, 2.4 s in total
T1  Moved 4 captions to match
[Undo these]  [Compare]
```

- Hovering a line outlines its clips. Clicking selects them and scrolls the timeline there.
- **Compare** holds the previous version in the preview while pressed (or toggles with `Enter`). It uses the frame at the same scene position, not the same timecode.
- **Undo these** reverses only this run. The summary stays, with "Undone" and a **Redo** button.
- If later work touched the same clips, ask first:

> **You edited 2 of these clips after run 6**
> Slow pour, take 1 and Dark roast trays
> **[Undo the rest, keep those 2]** [Go back to before run 6] [Cancel]

Rule for engineers: a change is reversible on its own only if every property it wrote still holds the value it wrote. Otherwise it is one of "those". "Go back" restores the snapshot from before the run and is itself one undo step.

`Mod+Z` treats a whole run as one step.

**Editing while the agent works.** The user is never locked out. Each agent edit names the version it was based on. If the user changed that clip since, the agent's change is skipped and reported: "Left Slow pour alone because you were editing it."

### 6.3 Work in progress (swarm)

One block per request: a stage tree, two levels at most, 24px rows.

```
[7] Working on 3 things                    1:12
 v  Plan the shots                          6 s
 |- v  Slow pour, 3 takes                  48 s
 |- v  Music, 92 bpm                       21 s
 '- o  Steam overlay        [======    ]    62%
 o  Place steam and check the cut       Waiting
52 credits used, limit 60               [Stop]
```

- Name the work, not the agent. No personas, avatars or "Agent 3".
- Show a bar only with a real percentage. Otherwise show elapsed time.
- Over 6 siblings, show running and failed ones, then "4 done".
- A failed row says why and offers **Try again** without stopping the others.
- **Stop** keeps finished work and says so: "Stopped. 3 takes and the music are in your library."
- The same job shows as a rendering clip on the timeline and in **1 rendering** in the top bar.

### 6.4 Composer

- `bg-2`, 1px `line-control` border, radius 8. Grows from 2 to 8 lines, then scrolls.
- **Context line:** the current selection, one item, removable: "Slow pour, take 1", "3 clips", "Scene 4". Nothing selected means the whole video, with no line shown.
- `@` inserts a clip, scene, asset or style. Paste and drop accept files.
- `Enter` sends, `Shift+Enter` adds a line. During a run, sending queues the message: "Will start after run 7."

**Mode** (left button):

| Mode | Behaviour |
|---|---|
| **Edit** (default) | Changes the project. Asks before going over the credit limit. |
| **Plan** | Lists steps and total cost. Nothing changes until **Start, 52 credits**. |
| **Ask** | Answers only. Cannot change the project or spend on generation. |

**Model** (second button): **Auto** first, then models with a one-line strength and price per second. Auto reports what it used in the step row. The menu footer holds "Ask before spending more than 25 credits".

## 7. Other surfaces

### 7.1 Top bar

Back, project name (click to rename), save state, undo, redo, History, then renders, credits, Share, **Export**. Export is the only primary button in the editor. History is a list of runs, hand edits grouped by minute, and named versions, with preview and **Restore**.

### 7.2 Dock

Three tabs: **Inspect, Library, Generate**. Selecting a clip never switches tabs. Double-click or `Enter` opens Inspect.

**Inspect** order: name and place, Takes, Timing, Frame, Sound, Look, Captions, Prompt. Show only sections that apply. Rows are label 76, control, value.

- Number fields: type, arrows by 1, `Shift`+arrows by 10, drag the label to scrub, `Mod`-click to reset. Fields accept `+0:10` and `110%`.
- Multiple values show "Mixed". Editing sets all of them.
- Nothing selected shows project settings: format, frame rate, length, style.
- A changed section gets a **Reset** button at its right.
- Look, Captions animation and keyframes start collapsed. Open state is remembered per user.

**Library** has search, one type filter, and a two-column grid of thumbnails with name and length. Filters: All, Video, Images, Audio, Generated. Hover scrubs video. `Enter` inserts at the cut nearest the playhead. Assets already in the project say "Used 2 times". Generated items keep prompt, model and cost.

### 7.3 Generate

Fields, in order: type (Video, Image, Voice, Music, Effect), prompt, reference (start frame, end frame, or library item), length, takes (1 to 4), then **More**: model, camera movement, lens, resolution, seed. Format comes from the project and is not asked.

- Button: **Generate, 36 credits**. The number updates with each setting.
- For video over 20 credits, offer **Try a still first, 1 credit** beside it.
- The result goes to the playhead as a rendering clip if there is room on Overlay, otherwise to the library. The label under the button says which: "Will go on Overlay at 0:14".
- Takes are stored on one clip. Switching takes keeps trim, position and effects.
- Unavailable options stay visible with the reason: "Kling 4.5 does not take reference images".

### 7.4 Export

Dialog, 560 wide, one column.

1. **Where:** Instagram Reels, TikTok, YouTube Shorts, YouTube, File. Picks sensible settings and shows them as one line: "1080 x 1920, 30 fps, H.264, about 38 MB".
2. **Change settings:** resolution, frame rate, format, quality, captions (in the picture, separate SRT, or none).
3. **Check:** only problems, each with an action. "Steam overlay is still rendering. **Wait for it** or **Export without it**." "Caption 4 sits under the Reels buttons. **Move it up**."
4. **Export.** The dialog closes at once. Progress moves to the top bar.

Done: a notification with **Download** and **Copy link**, plus an entry in the project's exports. Never block editing during export: it uses the version from the moment you pressed the button.

### 7.5 Projects home

- A 13px composer at the top, 640 wide: "What are you making?", with format (9:16 default), style and attach. Sending opens the editor at once with the run already in progress. There is no separate generating screen.
- Beside it: **Upload footage** and **Blank project**.
- Below, a grid of projects: 200px cells, real frame at its own aspect, name, length, last edited. Sort by last edited. Search appears after 12 projects.
- Click opens. Menu: Rename, Duplicate, Move to bin. The bin keeps projects for 30 days.

### 7.6 Style profile

A page, not a wizard: the user's saved taste, used by the agent. Left: sections. Right: live 9:16 preview using a recent project.

- Sections: Captions, Fonts and colours, Pace (average shot length, pause length), Music, Voice, Always and never (plain sentences).
- **Learn from a video** takes up to 5 uploads or projects and proposes values. Each is shown as "Average shot 1.8 s, from 3 videos" with **Use** or **Skip**. Nothing is saved silently.
- When the agent uses a style rule, the summary says so: "Captions follow your Nandi Road style."
- A project uses one style. Changing it asks: "Apply to this project" or "Only to new edits".

## 8. First use and gradual depth

No tour, no modal, no beginner mode.

1. Sign in lands on home with the composer focused, and one sample project, "Three pour-over mistakes", that can be freely edited.
2. The first project opens with Chat, Preview and Storyboard. The dock is closed.
3. Selecting a clip for the first time opens the dock. It then stays as the user left it.
4. Tracks view replaces Storyboard the first time the user has an overlay or a second audio track, or picks it. The choice is remembered.
5. After a user makes the same edit by chat three times, the summary adds one line: "You can also press Q to trim to the playhead." Once per shortcut, never repeated.

## 9. Keyboard

`Mod` is Command on macOS and Control elsewhere. Single letters work whenever focus is outside a text field. All can be remapped or turned off (WCAG 2.1.4).

| Action | Key | Action | Key |
|---|---|---|---|
| Play, pause | `Space` | Split at playhead | `Mod+B` |
| Reverse, stop, forward | `J` `K` `L` | Split tool | `B` |
| One frame | `Left` `Right` | Select tool | `V` |
| Ten frames | `Shift+Left/Right` | Trim start to playhead | `Q` |
| Previous, next cut | `Up` `Down` | Trim end to playhead | `W` |
| Start, end | `Home` `End` | Delete | `Delete` |
| Mark in, out | `I` `O` | Delete, opposite gap rule | `Shift+Delete` |
| Snap (hold to flip) | `N` | Duplicate | `Mod+D` |
| Close gaps | `P` | Undo, redo | `Mod+Z`, `Mod+Shift+Z` |
| Marker | `M` | Copy, cut, paste | `Mod+C/X/V` |
| Zoom in, out | `=` `-` | Paste attributes | `Mod+Shift+V` |
| Zoom to fit | `Shift+Z` | Mute or hide clip | `Shift+M` |
| Focus chat | `/` | Command menu | `Mod+K` |
| Stop the run | `Mod+.` | Export | `Mod+E` |
| Next, previous unseen change | `]` `[` | Show, hide chat | `Mod+J` |
| Next, previous panel | `F6`, `Shift+F6` | Show, hide dock | `Mod+I` |
| Full-screen preview | `F` | Shortcut list | `?` |

Do not use `Mod+N/T/W`, `Mod+1..9` or `Mod+plus/minus`: browsers own them.

## 10. States and copy

Errors say what happened, what is safe, and what to do. No apology, no "Oops", no error codes in the sentence (codes go under **Details**).

| Where | Copy | Action |
|---|---|---|
| Home, no projects | "Describe a video, or start from your own footage." | Composer, Upload footage |
| Timeline, empty | "Drop footage here, or ask for a first cut in chat." | Upload, Blank scene |
| Preview, empty | Format outline only | None |
| Library, empty | "Nothing here yet. Files you upload and clips you generate both land here." | Upload |
| Library, no match | "No media matches 'kettle'." | Clear search, Generate "kettle" |
| Chat, empty | "Ask for a cut, a shot, captions or music." and 3 requests based on the project | Tap to fill, not send |
| Opening a project | Real layout with grey clip blocks from saved timings, thumbnails as they arrive | None |
| Media preparing | "Preparing Beans, macro. You can edit it now, playback may be rough." | None |
| Render, queued | "Waiting for a free machine, usually under 2 min" | Cancel |
| Render, failed | "The pour shot did not render. You were not charged." | Try again, Edit prompt |
| Render, blocked | "This prompt was refused because it names a real person. You were not charged." | Edit prompt |
| Credits short | "This needs 36 credits and you have 20." | Make 1 take for 12, Add credits |
| Limit reached | "Paused at your 60 credit limit. Steam overlay needs 12 more." | Allow 12 more, Stop here |
| Agent unsure | "Two clips match 'the beans shot'. Which one?" with both frames | Pick one |
| Agent cannot | "I can't remove the reflection from this clip. I can crop it or make a new take for 12 credits." | Crop, New take |
| Upload failed | "Voiceover.wav stopped at 60%. The rest of your upload is fine." | Resume |
| File not supported | "Picassio can't read .braw files. Export it as MP4 or MOV and upload that." | Choose another |
| Export failed | "Export stopped at 0:14, on Slow pour. Your project is safe." | Try again, Show clip |
| Offline | Top bar: "Offline. Changes are saved on this device." | None |
| Offline, chat | "Chat and generation need a connection." Composer keeps the draft | None |
| Back online | "Back online. 14 changes saved." for 4 s | None |
| Two tabs | "This project is open in another tab." | Edit here instead |
| Save failing | "Not saved for 2 min. Keep this tab open." | Try now, Download a copy |

Loading rules: show nothing for the first 300 ms, then the real layout with grey blocks. Use no full-page spinners. Announce a failure in the place it happened, not only in a notification. Notifications carry finished exports and undoable deletes only.

## 11. Accessibility

Target WCAG 2.2 AA. [Dragging movements 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) and [target size 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) matter most here.

**Timeline structure.** The timeline is one tab stop with `role="grid"`. Tracks are rows, clips are cells, focus moves with a roving `tabindex`. `Left/Right` step frames when focus is on the ruler or preview, and move between clips when focus is in the grid.

| In the grid | Keys |
|---|---|
| Previous, next clip | `Left` `Right` |
| Clip above, below at that time | `Up` `Down` |
| Select, add to selection | `Space`, `Shift+Space` |
| Open in Inspect | `Enter` |
| Move clip mode | `G`, arrows by frame, `Shift`+arrows by 10, `Enter` keeps, `Escape` cancels |
| Trim mode | `T`, `Tab` swaps start and end, then as above |
| Clip menu | `Shift+F10` or Menu key |
| Leave | `F6`, or `Tab` |

In the grid, `Space` selects. Play stays available on `K` and `L`.

- **Clip name for screen readers:** "Slow pour, take 1. Video, scene 4. Starts at 11 seconds 27 frames, 5 seconds 15 frames long. Changed by run 7, not seen."
- **Playhead:** `role="slider"` with `aria-valuetext` "14 seconds 6 frames, scene 4". Silent during playback.
- **Announcements** use one polite live region and wait for 500 ms without input: "Trimmed. 5 seconds 3 frames." "Snapped to scene 5." Runs announce start, questions, failure and finish, not each step.
- **No drag is required.** Keyboard access alone does not satisfy 2.5.7, which is about pointers. So the clip menu has Move earlier, Move later, Move to playhead, Trim start to playhead and Trim end to playhead. Inspect has Start and End fields.
- **Targets** are at least 24x24. Trim handles are narrower, which 2.5.8 permits because the menu and fields do the same job at full size.
- **Focus:** 2px `focus` outline, 2px offset. On clips it is drawn outside the yellow selection, so both can be seen. Never remove it.
- **Colour:** each state also has text, an icon, a shape or a pattern.
- **Zoom:** at 200% browser zoom, use the smaller-window layouts above. At 400%, use the phone layout.
- **Contrast preference:** with `prefers-contrast: more`, `text-3` becomes `text-2`, `line` becomes `line-control`, and fields get a 1px `line-control` border.
- **Flashing:** warn before export if generated footage flashes more than 3 times a second.

## 12. Do not ship

- Gradients on interface surfaces, glows, glass, or purple as an "AI" colour. No sparkle icons and no "magic" in copy.
- Cards inside cards. A run in chat is a rule and text. An inspector section is a rule and text.
- Any interface text over 20px. No hero on the home page.
- Pill rows. One context item in the composer, and one filter control in the library.
- Icons that repeat the word next to them, or icons in coloured squares.
- Yellow for anything except marks.
- Fake progress, invented percentages, or rotating "thinking" phrases.
- Avatars or personas for agents.
- Toasts for things already visible on screen.
- Panels that open, close or switch by themselves after first use.

## 13. Build order and risk

1. Project model with commands, anchors and run IDs. Everything else depends on it.
2. Preview and timeline: select, trim, close gaps, snap, undo.
3. Chat with steps, summary and per-run undo.
4. Generation as clips with takes. Then export.
5. Storyboard, style profile, phone.

**Riskiest: undoing one run after later edits, while another run may be writing.** It crosses the project model, close-gaps movement and chat. A run that trims a main clip also shifts dozens of others, so store shifts as a result of the anchor rules, not as edits owned by the run. Otherwise nearly every undo reports a conflict. Prototype this first, with property tests: run, then random hand edits, then undo the run, must keep every hand edit and leave Main without gaps. If it proves unreliable, ship only "Go back to before run 6" and state plainly what will be lost.

Second: trim feel. Test it with real footage on a mid-range laptop before styling anything.

**Not yet verified:** no user testing. Tablet and phone layouts are not drawn. The dialog, home, generate and style pages are specified in words only. The font subset covers Latin; Indic and other scripts need matching Noto Sans files, bundled the same way.

## 14. Mock credits

Photos are CC0, listed as such by Openverse, from Flickr: [Chemex brewers](https://live.staticflickr.com/1684/24670648926_47e00a4610_b.jpg), [carafe](https://live.staticflickr.com/585/22604544581_fcc6fd4183.jpg), [beans](https://www.flickr.com/photos/151732499@N04/36656069524), [roast trays](https://www.flickr.com/photos/96541566@N06/53659011528), [green beans](https://www.flickr.com/photos/96541566@N06/53657880397). "Nandi Road Coffee" is invented.
