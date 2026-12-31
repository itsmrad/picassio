/** Openings after which a viewer knows that nothing has happened yet. */
export const EMPTY_OPENING =
  /^(hi|hey|hello|welcome|greetings|namaste|namaskar|नमस्ते|नमस्कार|hello doston|doston|in (this|today's) (video|reel|short|clip)|today,? (we|i|you)('re|'ll|'m| are| will| am|'ve)?\b|this is (a|the) story|let me tell you|here (are|is) (\w+|\d+) \w*\s?(facts|things|reasons|tips|ways)|did you know|have you ever|ever wonder|ever wondered|do you ever|imagine|picture this|what if i told you|you won't believe|looking for|tired of|introducing|meet the|once upon a time|so,? this happened)(?![\p{L}\p{M}])/iu;

/** A sentence of a talk that hangs on the one before it, or fills time. */
export const LEANING =
  /^(and|but|so|um|uh|yeah|well|because|which|or|also|exactly|right|okay|ok|like)(?![\p{L}\p{M}'’])/iu;

/** A first word that means somebody or something said before. */
export const POINTING =
  /^(he|she|they|it|that|this|these|those|him|her|them|there)(['’]\p{L}+)?(?![\p{L}\p{M}])/iu;

/** Phrases that everybody has heard in a hundred videos. The user's own words may have them. */
export const WORN: RegExp[] = [
  /did you know/iu,
  /great question/iu,
  /\bintroducing\b/iu,
  /(^|[.!?] )worth it\b/iu,
  /(let's|let us) (dive|jump|get) (in|into|started|right in)\b/iu,
  /buckle up/iu,
  /game[- ]chang(er|ing)/iu,
  /\b(unlock|unleash|elevate|supercharge|revolutioni[sz]e)\b/iu,
  /say goodbye to/iu,
  /look no further/iu,
  /here's (the thing|the kicker|the twist|where it gets|the crazy part|the wild part)/iu,
  /(it|this|things?) (gets?|got) (even )?(weird|wild|weirder|wilder|crazy|crazier|interesting)/iu,
  /that's when (it hit me|everything changed|i knew|i realized)/iu,
  /mind[- ]blow(n|ing)|blow(s|n)? your mind/iu,
  /plot twist/iu,
  /wait for it/iu,
  /little did (i|we|he|she|they) know/iu,
  /(is|are) a testament to/iu,
  /hidden gem/iu,
  /you won't believe/iu,
  /what if i told you/iu,
  /in today's (world|fast)/iu,
  /at the end of the day/iu,
  /so (the )?next time (you|someone)/iu,
  /the rest is history/iu,
  /but that's not all/iu,
  /(like and subscribe|follow (me |us )?for more|thanks for watching|stay tuned|smash that)/iu,
  /mak(e|ing) memories|memories (that|to) last|unforgettable|wanderlust|paradise found|good (vibes|times)( only)?\b/iu,
  /made with love|crafted with|treat yourself|you deserve|perfect (gift|addition|for any)/iu,
  /not (just|only|merely) [^.!?]{2,50}[,;—–-] ?(it's|it is|they're|but)\b/iu,
  /\b(isn't|aren't|is not|are not) just [^.!?]{2,50}[.,;—–-] ?(it's|it is|they're)\b/iu,
  /\bno [^.,!?]{2,25}[.,] ?no [^.,!?]{2,25}[.,]/iu,
  /(^|[.!?]\s+)(the (result|best part|catch|twist|problem|reason|truth|secret|kicker|craziest part|wildest part)|and honestly|honestly)\?/iu,
];

/** What a buyer could ask proof for. Each is a promise of the user, so it has to come from them. */
export const CLAIMS: RegExp[] = [
  /best[- ]sell(er|ing)/iu,
  /award[- ]winning/iu,
  /\b(organic|natural|vegan|eco|eco-friendly|sustainable|non-toxic|chemical-free|recycled|soy|beeswax|pure)\b/iu,
  /\b(certified|tested|proven|guaranteed?|warranty|refunds?)\b/iu,
  /\b(premium|luxury|luxurious|finest|highest quality|top quality|number one|the best)\b/iu,
  /\b(free|fast|same-day|next-day|worldwide|home) (delivery|shipping)\b/iu,
  /\b(discount|sale|offer|deal|half price|% off|percent off)\b/iu,
  /\b(limited|only a few|while stocks? lasts?|almost gone|selling fast|small batch(es)?|today only|last chance)\b/iu,
  /\b(everyone|everybody|customers|people|thousands|hundreds)( \w+)? (love|loves|loved|trust|trusted|recommend|swear)/iu,
  /\b(reviews?|five[- ]stars?|5[- ]stars?|rated)\b/iu,
  /\b(link in (the )?bio|our website|our shop|app store|play store|whatsapp)\b/iu,
  /\b(scent|scented|smells?|fragrance|long-lasting|lasts? (for )?hours|burns? (for )?hours)\b/iu,
];
