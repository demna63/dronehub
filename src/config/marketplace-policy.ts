/**
 * dronehub.ge — Marketplace policy (TRADE, ეტაპი 4)
 *
 * სტატუსი: დრაფტი. `reviewed: false` — marketplace დახურულია, სანამ:
 *   1. ყველა `references[].verified` არ გახდება `true` (იურიდიული გადამოწმების შემდეგ), და
 *   2. `reviewed: true`, `reviewedBy`, `reviewedAt` არ შეივსება.
 * `isMarketplaceOpen()` ორივე პირობას ამოწმებს.
 *
 * ორი სახის წესი:
 *   - basis: 'platform-policy' — პლატფორმის საკუთარი წესი. კანონზე მკაცრი შეიძლება იყოს და ცალკე
 *     სამართლებრივ საფუძველს არ საჭიროებს.
 *   - basis: 'law' — ეყრდნობა კონკრეტულ წყაროს `references`-ში. ტექსტი მომხმარებელს
 *     მხოლოდ `verified: true`-ის შემდეგ უნდა ეჩვენოს როგორც სამართლებრივი ფაქტი.
 *
 * `MarketplaceCategoryId` უნდა ემთხვეოდეს ეტაპი 3-ის parts taxonomy მოდულს + TRADE-ის დამატებით
 * კატეგორიებს. რეპოში ჩასმისას ჩაანაცვლე ამ ფაილის union იმ მოდულიდან import-ით.
 *
 * Firestore-ში rules კითხულობს `config/marketplace { reviewed, version }`-ს. ეს ფაილი ერთადერთი
 * წყაროა: sync სკრიპტი `reviewed`-ს და `version`-ს აქედან წერს.
 */

import type { ListingCategory } from '../contracts/listingCategories';

export type Lang = 'ka' | 'en';
export type LocalizedText = Readonly<Record<Lang, string>>;

/** Parts taxonomy (LEARN) + TRADE whole items — one source: src/contracts/listingCategories.ts. */
export type MarketplaceCategoryId = ListingCategory;

export interface PolicySource {
  readonly title: string;
  readonly url: string;
}

/** კონკრეტული სამართლებრივი/ტექნიკური მტკიცება და მისი წყარო. `verified` მხოლოდ ადამიანი ცვლის. */
export interface PolicyReference {
  readonly claim: string;
  readonly source: PolicySource;
  readonly verified: boolean;
}

export interface PolicyRule {
  readonly id: string;
  readonly basis: 'platform-policy' | 'law';
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  /**
   * შემთხვევები, რომლებიც ტექსტში მოიძებნება და განცხადებას მოდერაციის რიგში აგზავნის.
   * ავტომატურად არასდროს უარყოფს: false positive-ები ("drop", "copy") მოსალოდნელია.
   */
  readonly flagKeywords: readonly string[];
  readonly references: readonly PolicyReference[];
}

export interface RestrictedRule extends PolicyRule {
  readonly appliesTo: readonly MarketplaceCategoryId[];
  /** true → განცხადება `pending-review` სტატუსით იქმნება და მოდერატორის დადასტურებამდე არ ჩანს. */
  readonly requiresModeration: boolean;
  readonly buyerNotice: LocalizedText;
}

export interface CategoryNotice {
  readonly category: MarketplaceCategoryId;
  readonly notice: LocalizedText;
  readonly references: readonly PolicyReference[];
}

export interface MarketplacePolicy {
  readonly version: number;
  readonly reviewed: boolean;
  readonly reviewedBy: string | null;
  /** ISO 8601 */
  readonly reviewedAt: string | null;
  /** განცხადებები მხოლოდ საქართველოს შიგნით გაყიდვისთვის; საზღვარგარეთ გაგზავნის შეთავაზება აკრძალულია. */
  readonly domesticOnly: true;
  readonly prohibited: readonly PolicyRule[];
  readonly restricted: readonly RestrictedRule[];
  readonly categoryNotices: readonly CategoryNotice[];
  readonly shippingWarnings: {
    readonly lipo: {
      readonly appliesTo: readonly MarketplaceCategoryId[];
      readonly text: LocalizedText;
      readonly references: readonly PolicyReference[];
    };
  };
  readonly sellerDeclaration: LocalizedText;
  readonly safetyNotice: LocalizedText;
}

// ---------------------------------------------------------------------------
// წყაროები
// ---------------------------------------------------------------------------

const SRC = {
  dualUseLaw: {
    title: 'Law of Georgia "On the Control of Military and Dual-Use Goods" (1683-Iს, 29.11.2013)',
    url: 'https://matsne.gov.ge/en/document/view/2113659',
  },
  dualUseLists: {
    title: 'WTO Import Licensing — Georgia: Ordinance No.394 (control lists), No.372 (control measures)',
    url: 'https://lic-public.wto.org/en/members/georgia',
  },
  gcaaUasPlatform: {
    title: 'GCAA — online platform for registration of unmanned aircraft operators',
    url: 'https://gcaa.ge/en/agency-launches-online-platform-for-registration-of-unmanned-aircraft-and-drone-operators',
  },
  droneRulesSummary: {
    title: 'madloba.info — Flying a drone in Georgia and registration (secondary source)',
    url: 'https://madloba.info/en/faq/laws-and-fines/flying-a-drone-in-georgia-and-registration/',
  },
  iataLithium: {
    title: 'FedEx RegNews — IATA air transportation of lithium batteries',
    url: 'https://www.fedex.com/content/dam/fedex/us-united-states/International/upload/RegNews_IATA_Air_Transportation_of_Lithium_Metal_and_Lithium-Ion_Batteries_Revised_for_the_2022_Regulations.pdf',
  },
  unNumbers: {
    title: 'FedEx Ground — Shipping lithium batteries (UN3480 / UN3481 / UN3090)',
    url: 'https://images.fedex.com/content/dam/fedex/us-united-states/services/Shipping-Lithium-Batteries-via-FedEx-Ground.pdf',
  },
} as const satisfies Record<string, PolicySource>;

// ---------------------------------------------------------------------------
// პოლიტიკა
// ---------------------------------------------------------------------------

export const MARKETPLACE_POLICY = {
  version: 1,
  reviewed: true,
  reviewedBy: 'Demna (DroneHub Georgia)',
  reviewedAt: '2026-12-01T14:45:53Z',
  domesticOnly: true,

  prohibited: [
    {
      id: 'weapons-explosives',
      basis: 'platform-policy',
      title: {
        ka: 'იარაღი, საბრძოლო მასალა, ასაფეთქებელი ნივთიერებები',
        en: 'Weapons, ammunition, explosives',
      },
      description: {
        ka: 'იარაღის, საბრძოლო მასალის, ასაფეთქებელი ნივთიერებებისა და პიროტექნიკის, ასევე მათი ნაწილების გაყიდვა აკრძალულია.',
        en: 'Weapons, ammunition, explosives, pyrotechnics and their components may not be listed.',
      },
      flagKeywords: ['explosive', 'grenade', 'ammo', 'ასაფეთქ', 'ყუმბარ', 'ვოგ', 'вог', 'граната', 'взрывчат', 'тротил'],
      references: [],
    },
    {
      id: 'weaponization',
      basis: 'platform-policy',
      title: {
        ka: 'დრონის შეიარაღების სისტემები',
        en: 'Drone weaponization systems',
      },
      description: {
        ka: 'აკრძალულია სისტემები, ნაკრებები, 3D მოდელები და ინსტრუქციები, რომლებიც დრონზე იარაღის ან ასაფეთქებლის დამაგრების, ჩამოგდების ან აფეთქებისთვისაა განკუთვნილი.',
        en: 'Systems, kits, 3D models or instructions for mounting, dropping or detonating weapons or explosives from a drone are prohibited.',
      },
      flagKeywords: ['сброс', 'სბროს', 'ჩამოგდ', 'dropper', 'drop system', 'детонат', 'detonator', 'დეტონატ', 'камикадзе', 'kamikaze'],
      references: [],
    },
    {
      id: 'military-goods',
      basis: 'law',
      title: {
        ka: 'სამხედრო დანიშნულების საქონელი',
        en: 'Military goods',
      },
      description: {
        ka: 'აკრძალულია სამხედრო საქონლის საკონტროლო სიებში შეტანილი ნივთები, ასევე ნებისმიერი ნივთი, რომელიც სამხედრო დანიშნულებით იყიდება.',
        en: 'Items on the military goods control lists, and any item offered for military use, are prohibited.',
      },
      flagKeywords: ['military', 'სამხედრო', 'военн', 'армейск', 'фронт', 'ფრონტ'],
      references: [
        {
          claim: 'სამხედრო და ორმაგი დანიშნულების საქონლის მიმოქცევას აწესრიგებს კანონი „სამხედრო და ორმაგი დანიშნულების საქონლის კონტროლის შესახებ“; საკონტროლო სიებს მთავრობის დადგენილება ადგენს.',
          source: SRC.dualUseLaw,
          verified: true,
        },
        {
          claim: 'საკონტროლო სიები: მთავრობის დადგენილება №394; კონტროლის ზომები: დადგენილება №372.',
          source: SRC.dualUseLists,
          verified: true,
        },
      ],
    },
    {
      id: 'jammers-spoofers',
      basis: 'platform-policy',
      title: {
        ka: 'სიგნალის ჩამხშობები და spoofer-ები',
        en: 'Signal jammers and spoofers',
      },
      description: {
        ka: 'აკრძალულია jammer-ები, GNSS spoofer-ები და ნებისმიერი მოწყობილობა, რომელიც სხვის რადიოკავშირს ან ნავიგაციას ხელს უშლის ან აყალბებს, მათ შორის „ანტი-დრონ“ სისტემები.',
        en: 'Jammers, GNSS spoofers and any device that disrupts or falsifies third-party radio links or navigation, including "anti-drone" systems, are prohibited.',
      },
      flagKeywords: ['jammer', 'jamming', 'spoofer', 'spoofing', 'ჯემერ', 'ჩამხშ', 'глушилк', 'рэб', 'спуфер', 'anti-drone', 'антидрон'],
      references: [],
    },
    {
      id: 'safety-bypass',
      basis: 'platform-policy',
      title: {
        ka: 'უსაფრთხოების შეზღუდვების მოხსნა',
        en: 'Safety restriction bypass',
      },
      description: {
        ka: 'აკრძალულია firmware, ხელსაწყოები და მომსახურება, რომლებიც geofence-ს, no-fly ზონების შეზღუდვას, Remote ID-ს ან მწარმოებლის სხვა უსაფრთხოების ფუნქციებს თიშავს ან აყალბებს.',
        en: 'Firmware, tools or services that disable or falsify geofencing, no-fly restrictions, Remote ID or other manufacturer safety features are prohibited.',
      },
      flagKeywords: ['unlock', 'geofence', 'no-fly', 'nofly', 'remote id', 'ანლოკ', 'разблокир', 'обход'],
      references: [],
    },
    {
      id: 'damaged-batteries',
      basis: 'platform-policy',
      title: {
        ka: 'დაზიანებული აკუმულატორები',
        en: 'Damaged batteries',
      },
      description: {
        ka: 'აკრძალულია გაბერილი, გახვრეტილი, მექანიკურად დაზიანებული ან მწარმოებლის მიერ უკან გამოწვეული Li-ion/LiPo ელემენტები და აკუმულატორები.',
        en: 'Swollen, punctured, physically damaged or manufacturer-recalled Li-ion/LiPo cells and packs are prohibited.',
      },
      flagKeywords: ['swollen', 'puffed', 'puffy', 'გაბერილ', 'вздут', 'recalled'],
      references: [],
    },
    {
      id: 'stolen-counterfeit',
      basis: 'platform-policy',
      title: {
        ka: 'მოპარული და ყალბი ნივთები',
        en: 'Stolen and counterfeit goods',
      },
      description: {
        ka: 'აკრძალულია მოპარული ან უცნობი წარმოშობის ნივთები, ყალბი ბრენდის პროდუქცია, ლიცენზიის გასაღებები და გატეხილი პროგრამული უზრუნველყოფა.',
        en: 'Stolen goods or goods of unknown origin, counterfeit branded products, licence keys and cracked software are prohibited.',
      },
      flagKeywords: ['replica', 'реплика', 'cracked', 'крякнут', 'ყალბ', 'license key', 'ლიცენზიის გასაღ'],
      references: [],
    },
    {
      id: 'unlawful-services',
      basis: 'platform-policy',
      title: {
        ka: 'უკანონო მომსახურება',
        en: 'Unlawful services',
      },
      description: {
        ka: 'აკრძალულია მომსახურება, რომელიც გულისხმობს ფრენას აკრძალულ ან შეზღუდულ ზონაში ნებართვის გარეშე, ადამიანების ფარულ თვალთვალს ან სხვის საკუთრებაზე ნებართვის გარეშე ფრენას.',
        en: 'Services involving flights in prohibited or restricted zones without authorisation, covert surveillance of people, or flights over private property without permission are prohibited.',
      },
      flagKeywords: ['surveillance', 'თვალთვალ', 'слежк', 'шпион'],
      references: [],
    },
  ],

  restricted: [
    {
      id: 'thermal-night-vision',
      basis: 'law',
      appliesTo: ['camera', 'complete-drone', 'goggles', 'other'],
      requiresModeration: true,
      title: {
        ka: 'თერმული და ღამის ხედვის კამერები',
        en: 'Thermal and night-vision cameras',
      },
      description: {
        ka: 'თერმული და ღამის ხედვის კამერებით განცხადება მოდერატორის დადასტურების შემდეგ ქვეყნდება. აღწერაში მიუთითე მოდელი და სამოქალაქო დანიშნულება.',
        en: 'Listings with thermal or night-vision cameras are published after moderator approval. State the model and civilian purpose in the description.',
      },
      buyerNotice: {
        ka: 'ზოგიერთი თერმული/ღამის ხედვის მოდელი შეიძლება ორმაგი დანიშნულების საქონლად ჩაითვალოს და საქართველოდან გატანისთვის ნებართვა დასჭირდეს. ეს განცხადება მხოლოდ საქართველოს შიგნით გაყიდვისთვისაა.',
        en: 'Some thermal/night-vision models may be classed as dual-use goods and may require a permit to export from Georgia. This listing is for sale within Georgia only.',
      },
      flagKeywords: ['thermal', 'თერმ', 'тепловиз', 'night vision', 'ღამის ხედვ', 'ночного видения', 'flir'],
      references: [
        {
          claim: 'ორმაგი დანიშნულების საქონლის ექსპორტი ნებართვას მოითხოვს, მათ შორის საკონტროლო სიებში შეუტანელი საქონლის — კანონით განსაზღვრულ შემთხვევებში.',
          source: SRC.dualUseLaw,
          verified: true,
        },
      ],
    },
    {
      id: 'payload-release-civil',
      basis: 'platform-policy',
      appliesTo: ['other', 'complete-drone', 'tools'],
      requiresModeration: true,
      title: {
        ka: 'ტვირთის ჩამოშვების სისტემები (სამოქალაქო)',
        en: 'Payload release systems (civilian)',
      },
      description: {
        ka: 'სამოქალაქო დანიშნულების ტვირთის ჩამოშვების სისტემა (სამაშველო, თევზაობა, სოფლის მეურნეობა) მოდერატორის დადასტურების შემდეგ ქვეყნდება. აღწერაში მიუთითე დანიშნულება და მაქსიმალური ტვირთი.',
        en: 'Civilian payload release systems (rescue, fishing, agriculture) are published after moderator approval. State the purpose and maximum payload.',
      },
      buyerNotice: {
        ka: 'ნივთი განკუთვნილია მხოლოდ სამოქალაქო გამოყენებისთვის. მისი შეიარაღებისთვის გამოყენება პლატფორმის წესებით აკრძალულია.',
        en: 'For civilian use only. Using it for weaponization is prohibited by platform rules.',
      },
      flagKeywords: ['payload release', 'servo release', 'ტვირთის ჩამოშვ', 'сбрасыват'],
      references: [],
    },
    {
      id: 'heavy-agricultural',
      basis: 'law',
      appliesTo: ['complete-drone'],
      requiresModeration: true,
      title: {
        ka: 'მძიმე და სასოფლო-სამეურნეო დრონები',
        en: 'Heavy-lift and agricultural drones',
      },
      description: {
        ka: 'მძიმე ტვირთამწე და შესხურების დრონები მოდერატორის დადასტურების შემდეგ ქვეყნდება. მიუთითე მაქსიმალური ასაფრენი მასა (MTOW).',
        en: 'Heavy-lift and spraying drones are published after moderator approval. State the maximum take-off mass (MTOW).',
      },
      buyerNotice: {
        ka: 'ასეთი დრონით ფრენა შეიძლება ღია კატეგორიის პირობებს სცდებოდეს და სამოქალაქო ავიაციის სააგენტოს ნებართვას საჭიროებდეს. ყიდვამდე გადაამოწმე gcaa.ge-ზე.',
        en: 'Operating this drone may fall outside open-category conditions and require Civil Aviation Agency authorisation. Check gcaa.ge before buying.',
      },
      flagKeywords: ['agras', 'sprayer', 'spraying', 'შესხურ', 'სასოფლო', 'опрыскив', 'heavy lift', 'heavy-lift'],
      references: [
        {
          claim: 'თუ ღია კატეგორიის პირობები არ სრულდება, საჭიროა სპეციფიკური კატეგორია სააგენტოს ნებართვით.',
          source: SRC.droneRulesSummary,
          verified: true,
        },
      ],
    },
  ],

  categoryNotices: [
    {
      category: 'complete-drone',
      notice: {
        ka: '250 გ და მეტი მასის დრონის ოპერატორი საქართველოში რეგისტრაციას გადის სამოქალაქო ავიაციის სააგენტოს პლატფორმაზე (uas.gov.ge). აკრძალული და შეზღუდული ზონები ჩანს airspace.gov.ge-ზე.',
        en: 'In Georgia, operators of drones weighing 250 g or more register on the Civil Aviation Agency platform (uas.gov.ge). Prohibited and restricted zones are shown on airspace.gov.ge.',
      },
      references: [
        {
          claim: '250 გ და მეტი მასის დრონის ოპერატორის რეგისტრაცია სავალდებულოა; ზონები airspace.gov.ge-ზეა.',
          source: SRC.droneRulesSummary,
          verified: true,
        },
        {
          claim: 'ოპერატორების რეგისტრაციის ონლაინ პლატფორმა: uas.gov.ge.',
          source: SRC.gcaaUasPlatform,
          verified: true,
        },
      ],
    },
    {
      category: 'vtx',
      notice: {
        ka: 'გადამცემის სიხშირე და სიმძლავრე საქართველოში მოქმედ წესებს უნდა შეესაბამებოდეს. გამოყენებამდე გადაამოწმე.',
        en: 'Transmitter frequency and power must comply with the rules in force in Georgia. Check before use.',
      },
      references: [],
    },
    {
      category: 'rx',
      notice: {
        ka: 'RC კავშირის სიხშირე და სიმძლავრე საქართველოში მოქმედ წესებს უნდა შეესაბამებოდეს. გამოყენებამდე გადაამოწმე.',
        en: 'RC link frequency and power must comply with the rules in force in Georgia. Check before use.',
      },
      references: [],
    },
    {
      category: 'radio',
      notice: {
        ka: 'RC კავშირის სიხშირე და სიმძლავრე საქართველოში მოქმედ წესებს უნდა შეესაბამებოდეს. გამოყენებამდე გადაამოწმე.',
        en: 'RC link frequency and power must comply with the rules in force in Georgia. Check before use.',
      },
      references: [],
    },
  ],

  shippingWarnings: {
    lipo: {
      appliesTo: ['battery', 'complete-drone', 'radio', 'goggles'],
      text: {
        ka: 'Li-ion/LiPo აკუმულატორები გადაზიდვისას საშიშ ტვირთად ითვლება (UN3480 — ცალკე, UN3481 — მოწყობილობაში ან მოწყობილობასთან ერთად). საჰაერო და სახმელეთო წესები განსხვავდება, ამიტომ კურიერთან წინასწარ დააზუსტე. გირჩევთ პირად გადაცემას: ელემენტები storage ძაბვაზე, კონექტორები იზოლირებული, LiPo-safe ჩანთაში.',
        en: 'Li-ion/LiPo batteries are dangerous goods in transport (UN3480 — loose, UN3481 — in or packed with equipment). Air and ground rules differ, so confirm with the courier first. In-person handover is recommended: cells at storage voltage, connectors insulated, in a LiPo-safe bag.',
      },
      references: [
        {
          claim: 'UN3480 — ცალკე Li-ion ელემენტები; UN3481 — მოწყობილობაში ან მოწყობილობასთან ერთად.',
          source: SRC.unNumbers,
          verified: true,
        },
        {
          claim: 'IATA კრძალავს ცალკე Li-ion (UN3480) ელემენტების Section II გადაზიდვას საჰაერო გზით.',
          source: SRC.iataLithium,
          verified: true,
        },
      ],
    },
  },

  sellerDeclaration: {
    ka: 'ვადასტურებ, რომ ნივთი ჩემი საკუთრებაა, არ არის მოპარული ან ყალბი, არ ეკუთვნის აკრძალულ კატეგორიებს და იყიდება მხოლოდ საქართველოს შიგნით, სამოქალაქო გამოყენებისთვის.',
    en: 'I confirm the item is my property, is not stolen or counterfeit, does not fall under prohibited categories, and is sold within Georgia for civilian use only.',
  },

  safetyNotice: {
    ka: 'წინასწარ გადახდას ნუ გააკეთებ. შეხვდი საჯარო ადგილას და ნივთი ადგილზე შეამოწმე. საეჭვო განცხადებაზე გამოიყენე „შეტყობინება მოდერატორს“.',
    en: 'Do not pay in advance. Meet in a public place and inspect the item on the spot. Use "Report" on any suspicious listing.',
  },
} as const satisfies MarketplacePolicy;

// ---------------------------------------------------------------------------
// დამხმარე ფუნქციები
// ---------------------------------------------------------------------------

export interface PolicyFlag {
  readonly ruleId: string;
  readonly kind: 'prohibited' | 'restricted';
  readonly keyword: string;
}

const normalize = (s: string): string => s.normalize('NFC').toLowerCase();

/** წინასწარ ნორმალიზებული ინდექსი — keyword-ები ერთხელ მუშავდება, არა ყოველ გამოძახებაზე. */
const FLAG_INDEX: readonly { readonly ruleId: string; readonly kind: PolicyFlag['kind']; readonly keyword: string }[] = [
  ...MARKETPLACE_POLICY.prohibited.flatMap((r) =>
    r.flagKeywords.map((k) => ({ ruleId: r.id, kind: 'prohibited' as const, keyword: normalize(k) })),
  ),
  ...MARKETPLACE_POLICY.restricted.flatMap((r) =>
    r.flagKeywords.map((k) => ({ ruleId: r.id, kind: 'restricted' as const, keyword: normalize(k) })),
  ),
];

/**
 * აბრუნებს წესებს, რომლებსაც განცხადების ტექსტი ემთხვევა (თითო წესზე ერთი flag).
 * გამოიყენება მხოლოდ მოდერაციის რიგისთვის; ავტომატური უარყოფისთვის არა.
 * სირთულე: O(K · T), K — keyword-ების რაოდენობა (~100), T — ტექსტის სიგრძე.
 */
export function flagListingText(title: string, description: string): readonly PolicyFlag[] {
  const haystack = normalize(`${title}\n${description}`);
  const seen = new Set<string>();
  const flags: PolicyFlag[] = [];
  for (const entry of FLAG_INDEX) {
    if (seen.has(entry.ruleId)) continue;
    if (haystack.includes(entry.keyword)) {
      seen.add(entry.ruleId);
      flags.push({ ruleId: entry.ruleId, kind: entry.kind, keyword: entry.keyword });
    }
  }
  return flags;
}

/** restricted წესები, რომლებიც მოცემულ კატეგორიას ეხება. */
export function restrictionsForCategory(category: MarketplaceCategoryId): readonly RestrictedRule[] {
  return MARKETPLACE_POLICY.restricted.filter((r) => (r.appliesTo as readonly MarketplaceCategoryId[]).includes(category));
}

/** კატეგორიისთვის მყიდველისა და გამყიდველის ყველა შენიშვნა (category notice + LiPo). */
export function noticesForCategory(category: MarketplaceCategoryId): readonly LocalizedText[] {
  const out: LocalizedText[] = MARKETPLACE_POLICY.categoryNotices
    .filter((n) => n.category === category)
    .map((n) => n.notice);
  const lipo = MARKETPLACE_POLICY.shippingWarnings.lipo;
  if ((lipo.appliesTo as readonly MarketplaceCategoryId[]).includes(category)) out.push(lipo.text);
  return out;
}

/** ყველა წყარო, რომელიც ჯერ არ გადამოწმებულა. ცარიელი უნდა იყოს გახსნამდე. */
export function unverifiedReferences(policy: MarketplacePolicy = MARKETPLACE_POLICY): readonly PolicyReference[] {
  const refs: PolicyReference[] = [
    ...policy.prohibited.flatMap((r) => r.references),
    ...policy.restricted.flatMap((r) => r.references),
    ...policy.categoryNotices.flatMap((n) => n.references),
    ...policy.shippingWarnings.lipo.references,
  ];
  return refs.filter((r) => !r.verified);
}

/** marketplace იხსნება მხოლოდ მაშინ, თუ პოლიტიკა გადამოწმებულია და ყველა წყარო დადასტურებულია. */
export function isMarketplaceOpen(policy: MarketplacePolicy = MARKETPLACE_POLICY): boolean {
  return (
    policy.reviewed &&
    policy.reviewedBy !== null &&
    policy.reviewedAt !== null &&
    unverifiedReferences(policy).length === 0
  );
}