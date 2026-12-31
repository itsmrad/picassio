import type { SaidIn } from "./number-words.ts";
import { ENGLISH_WORDS, HINGLISH_WORDS } from "./said-words.ts";

/**
 * The small words of many languages. "Se" is Hindi, Spanish, French, and Czech, so one word alone
 * shows nothing: a text is in the language that has more of its words than any other.
 */

const list = (words: string) => new Set(words.normalize("NFC").trim().split(/\s+/));

const HINDI = list(`
  है हैं था थी थे हो हूँ का की के को से में पर और यह ये वह वे नहीं सिर्फ़ सिर्फ क्या कैसे क्यों कब कहाँ आप हम
  तुम मैं मेरा मेरी आपका आपके आपकी अपना अपनी अपने अब आज कल तक लिए साथ बहुत कुछ कोई करें करो करना
  देखो देखिए भी तो ही एक सब वाला वाली वाले रुपये रुपए दिन साल घंटे लोग गया गई गए रहा रही रहे मिलेगा चाहिए`);

const OTHERS = [
  // Marathi, Nepali
  `आहे आहेत होता होती होते आणि मी आम्ही तुम्ही आपण मला तुला हा ही हे तो ती ते मध्ये वर नाही काय कसे का कधी
   कुठे माझा माझी माझे आपला आपली आपले आता आज काल पर्यंत साठी खूप काही करा करतो करते बघा पण तर एक सर्व
   फक्त रुपये दिवस वर्षे वर्ष तास लोक झाला झाली झाले गेला गेली केला केली केले पाहिजे मिळेल की`,
  `छ छन् छौं छौ छु हो हुन् थियो र मा को का की के ले लाई बाट म हामी तपाईं तिमी यो त्यो यी ती यहाँ छैन होइन मात्र
   कसरी किन कहिले कहाँ मेरो हाम्रो आफ्नो अब आज भोलि हिजो सम्म लागि सँग धेरै केही कोही गर्छ गर्ने पनि त एक
   सबै रुपैयाँ दिन वर्ष घण्टा जना भयो भएको गरेको`,
  // The same two, Gujarati, Punjabi, and Bengali in Latin letters
  `ahe aahe ahet aahet ani aani mi tumhi amhi aamhi ha hi he nahi madhye fakt kay kaay sathi saathi divas
   varsha ek aaj kal bas koi ka kar`,
  `cha chha chhan ho ra ma ko ka ki ke lai le hami tapai ek din aaja bhayo garne pani matra barsa`,
  `che chhe ane nathi ma mate thi aa tame ame hu ek aaje nu ni no na ne pan have koi bas tha mane aap divas`,
  `da di de nu ne hai han te vich naal ik ek hun asi tusi ki nahi kar wala wali tak din saal bahut`,
  `ami tumi apni ache ar na ki ei je kore theke jonno din ek aaj kal er ta te shudhu bochor`,
  // Spanish, French, Italian, Portuguese, Romanian
  `el la los las de que y a en un una es se del por con para su al lo como más pero sus le ya o este esta
   sí si porque entre cuando muy sin sobre me hasta hay desde todo todos nos les mi tu te has son fue
   años euros días horas solo sólo hoy cada ke ka no gratis millones hola tha`,
  `le la les de des du un une et est il elle en se ne pas que qui pour dans sur au aux ce cette avec son
   sa ses par plus tout nous vous je tu on ou où mais bas ab sans très deux trois ans jours heures euros
   aujourd hui mon a à y leur sont ont are sale has seulement`,
  `il lo la i gli le di a da in con su per tra un uno una e è non che si se ma ho hai ha sono sei del della
   dei al alla nel più come quando anche solo ogni anni giorni ore euro oggi questo questa mio tuo ci ne
   vi sale are me more`,
  `o a os as de do da dos das em no na um uma e é que se por para com não mais como mas foi ao ele ela
   seu sua ou quando muito nos já eu também só até entre for dias anos horas reais euros hoje você cada`,
  `și si în in de la a al ai ale cu pe pentru că ca nu este e un o din se mai sunt care sau dar are fost
   ani zile ore lei doar acum aur ab lui noi le ne te`,
  // German, Dutch, Afrikaans, Danish and Norwegian, Swedish
  `der die das und ist in zu den mit von für auf ein eine einen nicht sich des dem im es er sie wir ihr
   ich du an als auch bis nach bei aus um nur noch wie oder aber wenn man am so ab mein meine dein hier
   jetzt mehr hum bas wo was war hat haben hain tage tagen jahre stunden euro alle heute zum zur ek under`,
  `de het een en van ik te dat die in is niet zijn op aan met als voor er maar om dan of wat mijn dit zo
   door over ze bij ook tot je uit daar naar heb hoe heeft deze u nog nu geen veel meer kan onder hier
   we was had per dagen jaar uur euro vandaag alleen open best aap bas ab se wo it no`,
  `die en van is het nie in te om vir met sy op wat hy dit ek sal was as by na ons maar oor kan se ook
   net my jy uit nou dae jaar uur rand her over`,
  `og i jeg det at en den til er som på de med han af av for ikke der var sig men et har om vi min hun nu
   over da fra du ud ut sin op opp man hvor eller hva hvad skal her alle vil under have to tre dage dager
   år timer kun bare by be up is has kr`,
  `och det att i en jag hon som han på den med var sig för så till är men ett om hade de av du nu har
   inte där min man vid från ut när efter upp vi vad över kan här ha alla under eller se ka bara dagar
   timmar år kr by be is over`,
  // Finnish and Estonian, Hungarian, Turkish, Albanian
  `ja on ei se että oli hän mutta ovat kuin tai jos niin vain nyt kun ka koi me te he ne ole ma sa ta see
   ning aga kas mis kuni päivää vuotta euroa tuntia ab kal is by`,
  `a az és egy hogy nem is ez azt van meg de csak már el volt mint vagy nap év óra forint ki ha be le fel
   most ab at`,
  `ve bir bu da de için ile çok ne o daha gibi var yok mi mı kadar ama en her ki ise sadece gün yıl saat
   bin lira sen ben biz at on ya ye kar kal hain are`,
  `të e në i dhe me për një që nuk së është ka se si nga do ke tha u vetëm ditë vjet lekë by more`,
  // Polish, Czech and Slovak, Croatian, Serbian, and Slovenian
  `i w we z ze na do to nie się jest o od po za przez dla ale czy jak co tak tylko już ten ta te tu ma by
   są lat dni godzin zł mi ci be kar`,
  `a v ve se s z na to je že o i do k ke ko ze za po pro jak ale by si už tak jen od co ten ta jsou nebo
   když při má dní let hodin kč sa ako pre len aj ki`,
  `i u je se na da za od su ne s to a o iz do ili kao sam što ali samo po koji ka ko kad ako ima dana
   godina sati in by be tha`,
  // Indonesian and Malay, Filipino, Vietnamese, Swahili
  `yang di dan dari ini itu ke pada untuk dengan tidak akan ada juga atau saya kami kita anda dia mereka
   bisa sudah hari tahun jam orang lebih hanya satu dua tiga dalam oleh jika per ka kal tak hum bas koi se
   pergi rupiah`,
  `ang ng sa na ay at mga ko ka ki mo siya ito ba hindi para kung may lang po niya ako ikaw kami tayo din
   araw taon oras piso`,
  `và của là có không được cho một hai ba người trong với này các những để khi đã đến tại chỉ năm ngày giờ
   to be tha`,
  `ya wa na kwa ni la za katika cha hii ka ki si huu siku mwaka saa tu kama lakini hiyo yake wake`,
];

export const SMALL_WORDS: { language?: SaidIn; words: Set<string> }[] = [
  { language: "en", words: ENGLISH_WORDS },
  { language: "hi", words: HINDI },
  { language: "hi-Latn", words: HINGLISH_WORDS },
  ...OTHERS.map((words) => ({ words: list(words) })),
];
