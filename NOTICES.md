# Notices

Parts of Picassio made by others, where the licence asks us to say more than the package itself does.

- **libvips**, LGPL 3.0 or later. `sharp` (Apache 2.0) brings it as its own shared library, which
  `@huggingface/transformers` installs. We do not change it, and it can be replaced: install another
  `@img/sharp-libvips-*` package. Source: https://github.com/libvips/libvips and
  https://github.com/lovell/sharp-libvips
- **Whisper base** by OpenAI, Apache 2.0, in the ONNX format from `onnx-community/whisper-base_timestamped`
  on Hugging Face. It is not in this repository: a server downloads it when somebody first needs it.
- **MODNet** by Zhanghan Ke and others, Apache 2.0, weights included, in the ONNX format from
  `Xenova/modnet` on Hugging Face. It finds people when a background is removed. It is not in this
  repository: a server downloads it when somebody first needs it. Source: https://github.com/ZHKKKe/MODNet
- **Guides for films** by iart.ai, MIT, changed a little for our renderer. They are in
  `apps/server/films/guide/copied/`, with their licence:
  - `short-form.md` from https://github.com/iart-ai/tiktok-video-skills (51e1a78c4b9d)
  - `ad.md` from https://github.com/iart-ai/ad-video-skills (b4375b43d573)
  - `text.md` from https://github.com/iart-ai/kinetic-typography-skills (d87bc83a5f14)
  - `chart.md` from https://github.com/iart-ai/data-animation-skills (49b0d47ab086)
- **HyperFrames**, Apache 2.0, **anime.js**, MIT, and **three.js**, MIT, are in the container image that
  `scripts/install-films` builds on the user's own computer. We leave out the editor of HyperFrames and the
  copies of GSAP inside it, because the licence of GSAP does not let us hand it on in a program like this one.
  Sources: https://github.com/heygen-com/hyperframes, https://github.com/juliangarnier/anime and
  https://github.com/mrdoob/three.js
- **Fonts**: their licences are in `packages/render/fonts/licenses/`.

## Music

The music in `apps/server/library` is in the public domain under CC0 1.0
(https://creativecommons.org/publicdomain/zero/1.0/), as the page of each piece said in December 2026.
Nobody has to be named for it. We cut the pieces so that they repeat, and made them equally loud.

- `all-alone`: "All The Way Sad" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/all-the-way-sad/
- `alley-cats`: "Gang of alley cats" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_17_Gang_of_alley_cats/
- `beach-party`: "Funky House" by Of Far Different Nature, https://opengameart.org/content/funky-house
- `big-hug`: "Hug Convoy" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_02_Hug_Convoy/
- `bright-keys`: "Variation 1 of the Goldberg Variations, played by Kimiko Ishizaka" by Open Goldberg Variations, https://archive.org/details/The_Open_Goldberg_Variations-11823
- `bright-lights`: "Happy Dance" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/happy-dance-2/
- `bubbles`: "Bubbles ( Lofi , Bright , Relaxed )" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/bubbles-lofi-bright-relaxed/
- `card-table`: "A good bass for gambling" by Komiku, https://freemusicarchive.org/music/Komiku/Its_time_for_adventure__vol_3/Komiku_-_Its_time_for_adventure_vol_3_-_06_A_good_bass_for_gambling/
- `city-evening`: "Tokyo Sunset ( Lofi , Peaceful , Soft )" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/tokyo-sunset-lofi-peaceful-soft/
- `city-lights`: "Pop City" by Komiku, https://freemusicarchive.org/music/Komiku/Helice_Awesome_Dance_Adventure_/pop-city/
- `clock-runs`: "Action Time Attack Research" by Komiku, https://freemusicarchive.org/music/Komiku/The_Binge_Watchers__Score_1/Komiku_-_The_Binge_Watchers_-_Score_1_-_02_Action_Time_Attack_Research/
- `cosy-kitchen`: "Apple Cider" by Zane Little Music, https://opengameart.org/content/apple-cider
- `creaky-stairs`: "Creepy Piano 1" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/background-music/creepy-piano-1/
- `cup-of-tea`: "A cup of tea (lofi Compilation)" by TAD, https://opengameart.org/content/lofi-compilation
- `day-out`: "Day Dreams" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/day-dreams/
- `easy-stroll`: by Komiku, https://freemusicarchive.org/music/Komiku/Helice_Awesome_Dance_Adventure_/cliff-road-chill/
- `field-of-dreams`: "The Field of Dreams" by pauliuw, https://opengameart.org/content/the-field-of-dreams
- `full-speed`: "Run against the universe" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_07_Run_against_the_universe/
- `good-news`: by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_03_Love_Train/
- `ice-cream`: "Ice Cream with you" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_05_Ice_Cream_with_you/
- `last-row`: "Projector Screen ( LoFi , Happy ).mp3" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/projector-screen-lofi-happy-mp3/
- `little-steps`: "One Cool Minute" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_MINIMAL_AMBIENT_BOUNCE_-_02_One_Cool_Minute/
- `long-look-back`: "Canon Event ( Lofi , Sad , Reflection )" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/canon-event-lofi-sad-reflection/
- `looking-back`: by Komiku, https://freemusicarchive.org/music/Komiku/Tale_on_the_Late/Komiku_-_Tale_on_the_Late_-_02_Remember_the_time_we_use_to_play/
- `low-lights`: "Insistent: background loop" by yd, https://opengameart.org/content/insistent-background-loop
- `monster-parade`: "Monster Parade" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/WITCHY_BATTY_SPOOKY_HALLOWEEN_IN_SEPTEMBER_/Monster_Parade/
- `morning-coffee`: "Morning Coffee" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/morning-coffee/
- `morning-walk`: by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_03_Time_for_the_walk_of_the_day/
- `moving-on`: "Moving Forward" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/city-slacker/moving-forward/
- `neon-night`: "Back In The 80s" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/back-in-the-80s/
- `new-idea`: "Spring On The Horizon" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/background-music/spring-on-the-horizon/
- `new-laces`: "Shoepop" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/MELODIES_WITH_A_BEAT/Loyalty_Freak_Music_-_MELODIES_WITH_A_BEAT_-_09_Shoepop/
- `night-skate`: by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/ROLLER_DISCO_DANCE_DANCE/Loyalty_Freak_Music_-_ROLLER_DISCO_DANCE_DANCE_-_01_Roller_Fever/
- `old-arcade`: "Retro Synths" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/retro-synths/
- `old-key`: "Old Key" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_MINIMAL_AMBIENT_BOUNCE_-_03_Old_Key/
- `old-tape`: "Retro Soundtrack" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/retro-soundtrack/
- `on-foot`: "On Foot" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/city-slacker/on-foot/
- `on-the-move`: by Komiku, https://freemusicarchive.org/music/Komiku/The_Binge_Watchers__Score_1/Komiku_-_The_Binge_Watchers_-_Score_1_-_01_Action_Introduction/
- `once-more`: "Once more with you" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_MINIMAL_AMBIENT_BOUNCE_-_01_Once_more_with_you/
- `open-question`: by Komiku, https://freemusicarchive.org/music/Komiku/The_Binge_Watchers__Score_1/Komiku_-_The_Binge_Watchers_-_Score_1_-_05_Ambiant_Shock/
- `open-road`: "Road 2 Chill" by Komiku, https://freemusicarchive.org/music/Komiku/Helice_Awesome_Dance_Adventure_/road-2-chill/
- `over-the-limit`: "50 Over The Speed Limit" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/power-pop/50-over-the-speed-limit/
- `puzzle-time`: "Intensive puzzle resolution" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_36_Intensive_puzzle_resolution/
- `quiet-temple`: "Serenity Temple" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_34_Serenity_Temple/
- `rainy-walk`: "Sad walk with sad melodica" by Komiku, https://freemusicarchive.org/music/Komiku/Its_time_for_adventure__vol_2/Komiku_-_Its_time_for_adventure_vol_2_-_14_Sad_walk_with_sad_melodica/
- `robot-dance`: by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/ROLLER_DISCO_DANCE_DANCE/Loyalty_Freak_Music_-_ROLLER_DISCO_DANCE_DANCE_-_02_Dance_Robot_ACTIVATE/
- `skate-park`: "Skate" by Komiku, https://freemusicarchive.org/music/Komiku/Captain_Glouglous_Incredible_Week_Soundtrack/Skate/
- `slow-goodbye`: "Drifting Piano" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/background-music/drifting-piano/
- `small-fair`: by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_04_The_weekly_fair/
- `small-sketch`: "Doodles ( LoFi , Happy ).mp3" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/doodles-lofi-happy-mp3/
- `soft-hope`: "Ambiant Hope" by Komiku, https://freemusicarchive.org/music/Komiku/The_Binge_Watchers__Score_1/Komiku_-_The_Binge_Watchers_-_Score_1_-_10_Ambiant_Hope/
- `sunny-side`: by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/POSITIVE_ATTITUDE_/Loyalty_Freak_Music_-_POSITIVE_ATTITUDE__-_04_Sweet_Sun/
- `sweet-tooth`: "Sweet Me" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/MELODIES_WITH_A_BEAT/Loyalty_Freak_Music_-_MELODIES_WITH_A_BEAT_-_07_Sweet_Me/
- `sweet-treat`: "Shoe shop" by Komiku, https://freemusicarchive.org/music/Komiku/Helice_Awesome_Dance_Adventure_/shoe-shop/
- `tick-along`: "Time Flute's place" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_53_Time_Flutes_place/
- `to-the-horizon`: "Travel to the Horizon" by Komiku, https://freemusicarchive.org/music/Komiku/Poupis_incredible_adventures_/Komiku_-_Poupis_incredible_adventures__-_43_Travel_to_the_Horizon/
- `under-cover`: "Action Investigation" by Komiku, https://freemusicarchive.org/music/Komiku/The_Binge_Watchers__Score_1/Komiku_-_The_Binge_Watchers_-_Score_1_-_06_Action_Investigation/
- `waiting-room`: "In the Lobby" by Umplix, https://opengameart.org/content/in-the-lobby
- `walking-shoes`: "Walking Shoes" by Loyalty Freak Music, https://freemusicarchive.org/music/Loyalty_Freak_Music/INSTRUMENTAL_RB_BEATS_TO_SING_OR_RAP_ON/Loyalty_Freak_Music_-_INSTRUMENTAL_RB_BEATS_TO_SING_OR_RAP_ON_-_15_Walking_Shoes/
- `warm-strings`: by Monplaisir, https://freemusicarchive.org/music/Monplaisir/Relaxing_Ukulele/Monplaisir_-_Relaxing_Ukulele_-_02_Sincere_Love/
- `with-purpose`: "Sense Of Purpose" by HoliznaCC0, https://freemusicarchive.org/music/holiznacc0/spring-at-last-lofi-tape/sense-of-purpose/

## Sound effects

The recorded effects in `apps/server/library` are CC0 1.0 or in the public domain, as their pages said in
December 2026. Nobody has to be named for them. We cut them and made them equally loud.

- From Impact Sounds 1.0 by Kenney, https://www.kenney.nl, taken from
  https://github.com/mge372585-png/kenney-audio-packs: `punch`, `fall`, `clatter`, `stone-tap`, `metal-tap`,
  `glass-tap`, `steps-stone`, `steps-wood`, `steps-grass`, `steps-snow`, and a part of `splash-big`
- From RPG Audio by Kenney, taken from https://github.com/Boyquotes/kenney-rpg-audio-for-godot: `slam`,
  `lock-click`, `cloth`, and parts of `fall` and `dig`
- From PDsounds.org, as Wikimedia Commons keeps them:
  - `splash`, `splash-big`, `steps-water`: gradha, https://commons.wikimedia.org/wiki/File:Bathtub_water_splashes.ogg
  - `knock`: stephan, https://commons.wikimedia.org/wiki/File:Knocking_on_wood_or_door.ogg
  - `creak`: stephan, https://commons.wikimedia.org/wiki/File:Door_handle_creaking.ogg
  - `crunch`: chocoholic, https://commons.wikimedia.org/wiki/File:Cereal_raisin_bran.ogg
  - `gulp`: gregoryweir, https://commons.wikimedia.org/wiki/File:Swallowing_gulp.ogg
  - `dig`: stephan, https://commons.wikimedia.org/wiki/File:Assorted_gravel_rock_and_stones.ogg; earthcalling, https://commons.wikimedia.org/wiki/File:Small_pebbles_on_concrete.ogg
  - `clatter`: stephan, https://commons.wikimedia.org/wiki/File:Clonk_debris_falling_off_table.ogg
  - `clap`: starlite, https://commons.wikimedia.org/wiki/File:Clapping_hurray.ogg
  - `spring`: stephan, https://commons.wikimedia.org/wiki/File:Deep_twang_of_loose_bow_string.ogg
  - `clear-ting`: thore, https://commons.wikimedia.org/wiki/File:Ting.ogg
  - `switch`: stephan, https://commons.wikimedia.org/wiki/File:Clickick_switch.ogg
  - `lighter`: stephan, https://commons.wikimedia.org/wiki/File:Cheap_cigarette_lighter.ogg
- From the sound map of Radio Aporee, as the Internet Archive keeps them:
  - `sea`: Felix BLUME, https://archive.org/details/aporee_37577_43022
  - `forest`: Kristijonas Lučinskas, https://archive.org/details/aporee_49373_56277; maciej janasik, https://archive.org/details/aporee_18579_21581
  - `park-birds`: liorpinsky, https://archive.org/details/aporee_44292_50370
  - `street`: meir.daniel, https://archive.org/details/aporee_31555_36249
  - `fire`: Piotrek Zyla, https://archive.org/details/aporee_60408_69385
  - `crowd`: Frank Schulte, https://archive.org/details/aporee_15493_18042
  - `playground`: floortje, https://archive.org/details/aporee_19823_23031; adoyle, https://archive.org/details/aporee_33443_38470
- Made for this library: `boom`, `swish`, `shimmer`, `heartbeat`, `bubbles-rise`, `water-rush`, `dive`, `under-water`
