export interface Voice {
  id: string;
  name: string;
  /** Language codes such as "hi". Missing: many languages. */
  languages?: string[];
  description: string;
  /** Can be heard for free: `GET /api/generate/voices/:id/sample`. */
  sample: boolean;
}

const eleven = (list: string): Voice[] =>
  list
    .trim()
    .split("\n")
    .map((line) => {
      const [id, name, description] = line.trim().split("|") as [string, string, string];
      return { id, name, description, sample: true };
    });

/** Of those whom Sarvam calls a man or a woman. Of the others its documents do not say it. */
const WOMEN = ["simran", "ishita", "aparna", "sanchita"];
const MEN = ["shubh", "sunny", "ratan"];

/** Sarvam names a voice after its speaker, language, and style: `shubh_en_narration`. */
const sarvam = (list: string): Voice[] =>
  list
    .trim()
    .split(/\s+/)
    .map((id) => {
      const [speaker, language, ...style] = id.split("_") as [string, string, ...string[]];
      return {
        id,
        name: speaker[0]!.toUpperCase() + speaker.slice(1),
        languages: language === "enhi" ? ["hi", "en"] : [language],
        description: [
          WOMEN.includes(speaker) && "woman",
          MEN.includes(speaker) && "man",
          style.join(" "),
        ]
          .filter(Boolean)
          .join(", "),
        // Their API has none, and a new recording would cost money.
        sample: false,
      };
    });

// Checked against both services on 2026-12-27. The first voice is the default.
export const VOICES = {
  elevenlabs: eleven(`
    JBFqnCBsd6RMkjVDRZzb|George|Middle-aged man, warm storyteller, British
    EXAVITQu4vr4xnSDxMaL|Sarah|Young woman, mature and confident, American
    nPczCjzI2devNBz1zQrb|Brian|Middle-aged man, deep and comforting, American
    onwK4e9ZLuTAKqWW03F9|Daniel|Middle-aged man, steady broadcaster, British
    Xb7hH8MSUJpSbSDYk0k2|Alice|Middle-aged woman, clear educator, British
    XrExE9yKIg1WjnnlVkGX|Matilda|Middle-aged woman, knowledgeable and professional, American
    TX3LPaxmHKxFdv7VOQHJ|Liam|Young man, energetic, for social media, American
    cgSgspJ2msm6clMCkdW9|Jessica|Young woman, playful and bright, American
    hpp4J3VqNfWAUOO0d1Us|Bella|Middle-aged woman, professional and warm, American
    cjVigY5qzO86Huf0OWal|Eric|Middle-aged man, smooth and trustworthy, American
    iP95p4xoKVk53GoZ742B|Chris|Middle-aged man, charming and down to earth, American
    CwhRBWXzGAHq8TQ4Fs17|Roger|Middle-aged man, laid back and resonant, American
    FGY2WhTYpPnrIDTdsKH5|Laura|Young woman, enthusiastic and quirky, American
    IKne3meq5aSn9XLyUdCD|Charlie|Young man, deep and energetic, Australian
    bIHbv24MWmeRgasZH58o|Will|Young man, relaxed optimist, American
    pFZP5JQG7iQjIQuC4Bku|Lily|Middle-aged woman, velvety actress, British
    pNInz6obpgDQGcFmaJgB|Adam|Middle-aged man, dominant and firm, American
    pqHfZKP75CvOlQylNhV4|Bill|Old man, wise and mature, American
    N2lVS1w4EtoT3dr4eOWO|Callum|Middle-aged man, husky trickster, American
    SAz9YHcvj6GT2YYXdXww|River|Middle-aged, neither man nor woman, relaxed and neutral, American
    SOYHLrjzK2X1ezoPC6cr|Harry|Young man, fierce warrior, American
  `),
  sarvam: sarvam(`
    shubh_en_narration simran_en_narration sarang_en_narration shubh_en_narration_gentle
    chandrika_en_stories aditi_en_stories girish_en_documentary rustom_en_suspense varun_en_suspense
    ojas_en_social ritu_en_reels sunny_en_social nachiket_en_ads varun_en_ads simran_en_ads
    kalpit_en_edtech aparna_en_edtech ashwin_en_sports nupur_en_kids dev_en_conversational
    sanchita_en_companion ishita_en_customer
    roopa_hi_narration simran_hi_narration shilpa_hi_narration tanya_hi_narration
    anand_hi_documentary mahesh_hi_documentary shubh_hi_stories_dramatic shubh_hi_stories_mixed
    mukul_hi_suspense ritu_hi_reels sunny_hi_reels ishita_hi_social suhani_hi_social
    chirag_hi_social simran_hi_social_energetic ratan_hi_social ishita_hi_ads shubh_hi_ads
    aryaman_hi_ads ritu_hi_ads_formal simran_hi_news shreya_hi_news shruti_hi_edtech
    ritu_hi_edtech chhavi_hi_kids ishita_hi_devotional ratan_hi_sports mohit_hi_conversational
    ishita_enhi_companion shubh_enhi_ads shubh_enhi_companion simran_enhi_companion
    arnab_bn_conversation roopa_bn_conversational bimal_bn_suspense
    bhavik_gu_conversation pooja_gu_conversational
    chaitra_kn_narration suchitra_kn_narration hamsa_kn_narration prajwal_kn_narration
    anagha_ml_companion nimisha_ml_companion midhun_ml_companion sreejith_ml_customer
    mrunal_mr_narration neha_mr_narration ritu_mr_narration soham_mr_narration rupali_mr_stories
    debasish_or_narration soumya_or_stories prasanta_or_documentary
    harpreet_pa_narration anand_pa_conversation
    gokul_ta_narration vijay_ta_narration meenakshi_ta_narration senthil_ta_documentary aravind_ta_ads
    kavitha_te_narration tarun_te_narration lavanya_te_narration raviteja_te_narration
    chiranjeevi_te_stories
  `),
};
