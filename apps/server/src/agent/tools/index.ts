import type { Services } from "../../services.ts";
import { mayFilmPages } from "../../shots/film.ts";
import { addMedia, text } from "./adding.ts";
import { arrange, changeClips, transitions } from "./clips.ts";
import { cleanUpSpeech, cut, setLength } from "./cutting.ts";
import { captions, markers, projectSettings, sound, undo } from "./finishing.ts";
import { graphic, graphicTemplates } from "./graphics.ts";
import { videoFromLink } from "./links.ts";
import { exportVideo, generateMedia, look, progress, transcribe } from "./making.ts";
import { makeClips } from "./many-clips.ts";
import { showPlan } from "./plan.ts";
import { readProject, readTranscript } from "./reading.ts";
import { filmScene, scene, sceneKit, sceneLook, sceneVoices } from "./scenes.ts";
import { filmWebShots, shotGuide, shotLook, webShots } from "./shots.ts";
import { cleanVoice, reframe } from "./smart.ts";
import { librarySound } from "./sounds.ts";
import { speakDrawings } from "./speaking.ts";
import { studyFile } from "./study.ts";
import type { AgentTool } from "./tool.ts";

/** What helpers can do on this server. The order is fixed, because prompt caches depend on it. */
export function agentTools({ config }: Services): AgentTool[] {
  return [
    readProject,
    readTranscript,
    transcribe,
    look,
    studyFile,
    cut,
    cleanUpSpeech,
    setLength,
    changeClips,
    arrange,
    addMedia,
    videoFromLink,
    librarySound,
    text,
    graphicTemplates,
    graphic,
    speakDrawings,
    captions,
    transitions,
    sound,
    cleanVoice,
    projectSettings,
    reframe,
    markers,
    showPlan,
    sceneKit,
    scene,
    sceneVoices,
    sceneLook,
    filmScene,
    ...(mayFilmPages(config) ? [shotGuide, webShots, shotLook, filmWebShots] : []),
    generateMedia,
    makeClips,
    progress,
    exportVideo,
    undo,
  ];
}

export { type AgentTool, type ToolResult, withRevision } from "./tool.ts";
