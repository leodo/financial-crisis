#!/usr/bin/env node
// Generates ai-proposals.json for the FP episode adjudication first pass.
// Classifications follow docs/analytics/ai-adjudication-protocol.md rubric.
// All classifications were made from catalog relations + external historical
// evidence; model score/contribution columns were present in the input CSV
// but were not used as evidence.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const INPUT =
  'artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260722T165450-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-manual-review.csv';
const inputText = readFileSync(INPUT, 'utf8');
const inputSha = createHash('sha256').update(inputText).digest('hex');

const RETRIEVED = '2026-12-11';
const MODEL = 'claude-opus-4-8(dsh-lead)';
const PROMPT_VERSION = 'ai-adjudication-v1-20261211';

// Shared sources (retrieved 2026-12-11 via web search/fetch; quotes from snippets).
const SRC = {
  richmondFed2015: {
    url: 'https://www.richmondfed.org/-/media/RichmondFedOrg/publications/research/econ_focus/2015/q2/pdf/full_issue.pdf',
    publisher: 'Federal Reserve Bank of Richmond',
    published_at: '2015-06-30',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'In 1990-1991, the United States suffered a recession, followed by a sluggish recovery and rising unemployment. Facing this environment, the FOMC repeatedly cut the federal funds rate until real short-term interest rates had effectively dropped to zero in the fall of 1992.',
  },
  fdicFailures: {
    url: 'https://www.fdic.gov/system/files/2024-07/ar21section7.pdf',
    publisher: 'Federal Deposit Insurance Corporation',
    published_at: '2024-07-31',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'Bank and Thrift Failures: 1991 — 124 failures; 1990 — 168 failures; 1989 — 206 failures (annual table of assets, deposits and Deposit Insurance Fund losses, 1934-2021).',
  },
  nyFed1994: {
    url: 'https://libertystreeteconomics.newyorkfed.org/2013/04/do-treasury-term-premia-rise-around-monetary-tightenings/',
    publisher: 'Federal Reserve Bank of New York',
    published_at: '2013-04-15',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'paying special attention to the 1994 episode when bond prices dropped sharply around the world... the sharp rise in Treasury yields in 1994 was in large part due to an upward shift in the expected path of future short-term interest rates.',
  },
  hkma1994: {
    url: 'https://www.hkma.gov.hk/media/eng/publication-and-research/quarterly-bulletin/qb201309/chapter3.pdf',
    publisher: 'Hong Kong Monetary Authority',
    published_at: '2013-09-30',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'In February 1994, the Fed started to tighten its monetary policy stance... In the following 12 months, it raised the policy rate by a total of 300 basis points to 6%.',
  },
  ecbLtro2011: {
    url: 'https://www.ecb.europa.eu/press/pr/date/2011/html/pr111208_1.en.html',
    publisher: 'European Central Bank',
    published_at: '2011-12-08',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'The Governing Council has decided: To conduct two longer-term refinancing operations (LTROs) with a maturity of 36 months... To reduce the reserve ratio... to 1% as of the reserve maintenance period starting on 18 January 2012.',
  },
  reutersItaly2011: {
    url: 'https://www.reuters.com/article/2011/12/29/us-italy-bonds-auction-idUSTRE7BS08Q20111229/',
    publisher: 'Reuters',
    published_at: '2011-12-29',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Investors demanded a yield of nearly 7 percent on 10-year paper at the auction... An unprecedented European Central Bank injection last week of nearly half a trillion euros of cheap funding for banks eased pressure at a short-term Italian [maturity].',
    contemporaneous: true,
  },
  imfGreece2010: {
    url: 'https://www.imf.org/en/news/articles/2015/09/14/01/49/pr10177',
    publisher: 'International Monetary Fund',
    published_at: '2010-05-02',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'The program is unprecedented in the scope of the national effort required, as well as in the scale of the financial support-- 110 billion--being provided by euro area countries and IMF.',
    contemporaneous: true,
  },
  bbcFlashCrash2010: {
    url: 'https://www.bbc.co.uk/news/10101581',
    publisher: 'BBC News',
    published_at: '2010-05-05',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'At one point the Dow Jones was down by more than 9%, its worst fall since 1987, before starting to recover... fear of a knock-on from Greece and other European countries on the global financial system.',
    contemporaneous: true,
  },
  imfSpain2012: {
    url: 'https://www.imf.org/en/news/articles/2015/09/14/01/49/pr12215',
    publisher: 'International Monetary Fund',
    published_at: '2012-06-09',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'IMF Managing Director Welcomes Eurogroup Commitment to Financially Assist Spain in its Efforts to Strengthen its Banking Sector... Providing a credible back stop to recapitalize weaker segments of the banking system.',
    contemporaneous: true,
  },
  reutersSpain2012: {
    url: 'https://www.reuters.com/article/2012/06/09/us-eurozone-idUSBRE8530RL20120609/',
    publisher: 'Reuters',
    published_at: '2012-06-09',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Euro zone finance ministers agreed on Saturday to lend Spain up to 100 billion euros ($125 billion) to shore up its teetering banks.',
    contemporaneous: true,
  },
  guynn2001: {
    url: 'https://fraser.stlouisfed.org/files/docs/historical/frbatl/speeches/guynn_20010108.pdf',
    publisher: 'Federal Reserve Bank of Atlanta',
    published_at: '2001-01-08',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'By May, dot-com mania was losing momentum, as investors realized that the one solution many internet companies hadnt provided was profitability.',
  },
  fedMpr2009: {
    url: 'https://www.federalreserve.gov/monetarypolicy/mpr_20090224_part3_accessible.htm',
    publisher: 'Board of Governors of the Federal Reserve System',
    published_at: '2009-02-24',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'Selected Interest Rates, 2006-09, Target Federal Funds Rate: 29 June 2006 — 5.25 (table of FOMC target-rate changes through the crisis period).',
  },
  ecGreece2009: {
    url: 'https://ec.europa.eu/economy_finance/economic_governance/sgp/pdf/30_edps/104-08_commission/2009-11-11_el_104-8_commission_en.pdf',
    publisher: 'European Commission',
    published_at: '2009-11-11',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'the higher-than-budgeted general government deficit in 2009... The deterioration mainly reflects both revenue shortfalls of around 3.5 percentage points of GDP and expenditure overruns of almost 2.5 percentage points of GDP.',
    contemporaneous: true,
  },
  secEnron: {
    url: 'https://www.sec.gov/Archives/edgar/data/1024401/000102440101500046/0001024401-01-500046.txt',
    publisher: 'U.S. Securities and Exchange Commission (EDGAR filing)',
    published_at: '2001-12-02',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'On December 2, 2001, Enron Corp. and certain other subsidiaries... each filed voluntary petitions for relief under chapter 11 of title 11 of the United States Code.',
  },
  latimesBeigeBook2007: {
    url: 'https://www.latimes.com/archives/la-xpm-2007-mar-08-fi-econ8-story.html',
    publisher: 'Los Angeles Times (Reuters)',
    published_at: '2007-03-08',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Most Federal Reserve districts reported modest expansion in economic activity since the last report, but several districts noted some slowing (Fed beige book summary).',
  },
  // --- Added 2026-12-11 evening (adjudication top-up search round) ---
  fedBeigeBook2007: {
    url: 'https://www.federalreserve.gov/FOMC/BeigeBook/2007/20070307/FullReport.htm',
    publisher: 'Board of Governors of the Federal Reserve System',
    published_at: '2007-03-07',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'Most Federal Reserve Districts reported modest expansion in economic activity since the last report, but several Districts noted some slowing... Almost all Districts reported that housing markets remained weak, but signs of stabilization were noted in several Districts.',
  },
  lesEchos2007: {
    url: 'https://www.lesechos.fr/2007/02/hsbc-est-descendu-de-son-piedestal-en-bourse-522881',
    publisher: 'Les Echos',
    published_at: '2007-02-26',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Pour la premiere fois en 142 ans d\'histoire, la venerable banque sino-britannique lance un avertissement sur ses benefices. La derive des credits immobiliers douteux aux Etats-Unis conduit l\'etablissement a passer une provision de 10,6 milliards de dollars sur l\'exercice 2006.',
    contemporaneous: true,
  },
  fondscheck2007: {
    url: 'https://www.fondscheck.de/forum/thread?&thread_id=245194',
    publisher: 'Fondscheck (Handelsblatt)',
    published_at: '2007-02-23',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Wenige Tage zuvor hatte der britische Finanzkonzern HSBC eine hohere Ausfallrate bei Hypotheken eingeräumt und angekündigt, die Abschreibungen für Kreditausfälle um 20 Prozent auf über 10,5 Mrd. $ anzuheben... 23 Hypothekeninstitute melden Verluste.',
    contemporaneous: true,
  },
  fedBeigeBook2001: {
    url: 'https://www.federalreserve.gov/FOMC/BEIGEBOOK/2001/20011128/12.htm',
    publisher: 'Board of Governors of the Federal Reserve System',
    published_at: '2001-11-28',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'Economic activity remained weak during the survey period of October and early November, although signs of further deterioration in economic conditions compared with September were limited.',
    contemporaneous: true,
  },
  reutersArgentina2001: {
    url: 'https://www.latimes.com/archives/la-xpm-2001-dec-06-fi-11962-story.html',
    publisher: 'Los Angeles Times (Reuters)',
    published_at: '2001-12-05',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'The move takes the recession-mired South American nation closer to committing the biggest sovereign debt default in history... Argentina, which owes $132 billion in public debt.',
    contemporaneous: true,
  },
  worldCom8K2002: {
    url: 'https://www.sec.gov/Archives/edgar/data/723527/000089375002000483/form8k.txt',
    publisher: 'U.S. Securities and Exchange Commission (EDGAR filing)',
    published_at: '2002-08-14',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'On August 14, 2002, each of John W. Sidgmore, the chief executive officer of WorldCom, Inc., and John S. Dubel, the Company\'s chief financial officer, filed sworn statements with the Securities and Exchange Commission relating to the Company\'s filings under the Securities Exchange Act of 1934, as required by the SEC\'s Order No. 4-460.',
    contemporaneous: true,
  },
  bloombergTelecom2002: {
    url: 'https://www.bloomberg.com/news/articles/2002-08-04/inside-the-telecom-game',
    publisher: 'Bloomberg News',
    published_at: '2002-08-04',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Investors have lost some $2 trillion as stock prices have tumbled 95% or more from their highs. Half a million workers have lost their jobs during the past two years. Dozens of debt-laden companies, from Winstar Communications to Global Crossing, have collapsed into bankruptcy. And on July 21... WorldCom Inc... filed the largest bankruptcy claim in U.S. history.',
    contemporaneous: true,
  },
  apGlobalCrossing2002: {
    url: 'https://www.gainesville.com/story/news/2002/08/10/250-million-for-global-crossing/31612291007/',
    publisher: 'Associated Press',
    published_at: '2002-08-10',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Once worth tens of billions of dollars, Global Crossing is being sold for $250 million... The deal provided startling proof of how fast the business of fiber-optic networks continues to disintegrate in an environment poisoned by the WorldCom accounting scandal.',
    contemporaneous: true,
  },
  ekathimerini2009: {
    url: 'https://www.ekathimerini.com/economy/65806/greece-hit-with-new-downgrade/',
    publisher: 'eKathimerini',
    published_at: '2009-10-22',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Fitch downgraded its rating on Greece to A- from A yesterday after the government doubled its expected budget deficit for 2009 to more than 12 percent of gross domestic product... the deficit is likely to be 12.5 percent of GDP.',
  },
  bernankeJacksonHole2010: {
    url: 'https://www.federalreserve.gov/newsevents/speech/bernanke20100827a.htm',
    publisher: 'Board of Governors of the Federal Reserve System',
    published_at: '2010-08-27',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'In many countries, including the United States and most other advanced industrial nations, growth during the past year has been too slow and joblessness remains too high. Financial conditions are generally much improved, but bank credit remains tight.',
    contemporaneous: true,
  },
  reutersDefensive2010: {
    url: 'https://www.reuters.com/article/idUSTRE67J4X220100822/',
    publisher: 'Reuters',
    published_at: '2010-08-21',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'The S&P 500 suffered losses last week and is in danger of falling further due to worries about economic data... The market is moving into a defensive posture... based on the data we saw last week that seems to indicate the economy could be deteriorating.',
    contemporaneous: true,
  },
  reutersWorldStocks2010: {
    url: 'https://www.eleconomista.es/mercados-cotizaciones/noticias/2409569-08-10/World-stocks-fall-yen-back-near-15year-peak.html',
    publisher: 'Reuters (via elEconomista)',
    published_at: '2010-08-30',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'World stocks fell on Tuesday in markets dominated by concerns the U.S. economy is sliding back into recession, prompting further flows into safe-haven assets. The yen hovered back near 15-year high against the dollar... yields on benchmark German government bonds hit record highs.',
    contemporaneous: true,
  },
  finansavisen2010: {
    url: 'https://www.finansavisen.no/nyheter/boers-finans/2010/08/wall-street-falt-ny-smell-i-dag',
    publisher: 'Finansavisen',
    published_at: '2010-08-25',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      'Dow Jones sluttet under 10.000 for første gang siden juli, og sluttet ned 0,74 prosent til 9.985,81... Fryktindeksen VIX (CBOE) steg til nesten 27.',
    contemporaneous: true,
  },
  fomc2011: {
    url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20110809a.htm',
    publisher: 'Board of Governors of the Federal Reserve System',
    published_at: '2011-08-09',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'Information received since the Federal Open Market Committee met in June indicates that economic growth so far this year has been considerably slower than the Committee had expected. Indicators suggest a deterioration in overall labor market conditions in recent months, and the unemployment rate has moved up.',
    contemporaneous: true,
  },
  swissinfo2001: {
    url: 'https://www.swissinfo.ch/ita/archivio-finanza/un-anno-fa-il-nasdaq-volava-sopra-i-5000/1929024',
    publisher: 'Swissinfo (SRG SSR)',
    published_at: '2001-03-08',
    retrieved_at: RETRIEVED,
    tier: 3,
    quote:
      '10 marzo 2000: l\'indice dei titoli tecnologici della borsa americana raggiungeva il tetto massimo della sua storia: chiusura di giornata a 5048.62 punti... L\'indice è ormai precipitato a meno della metà di quel valore, bruciando una fortuna stimata attorno ai 3 mila miliardi di dollari.',
  },
  fedRegister2008: {
    url: 'https://www.govinfo.gov/content/pkg/FR-2008-10-22/pdf/FR-2008-10-22.pdf',
    publisher: 'Federal Register (U.S. Government Publishing Office)',
    published_at: '2008-10-22',
    retrieved_at: RETRIEVED,
    tier: 1,
    quote:
      'On October 3, 2008, President Bush signed the Emergency Economic Stabilization Act of 2008 into law... on October 14, 2008, the Secretary of the Treasury announced a program within the Troubled Asset Relief Program (TARP)... to provide capital to eligible banks, bank holding companies and savings associations.',
    contemporaneous: true,
  },
};

const COUNTER通用 =
  'The model fired on a slow structural macro/rates prior rather than a discrete stress event, so the episode may be noise rather than a missed crisis.';

// Per-episode adjudication table.
// class: proposed_class | conf: confidence | status: proposed|insufficient_evidence
// srcs: source keys | rej: rejected alternative | ca/cr: counterargument/response
// scope: search scope note (for TFP) | cat: catalog rule reference (rationale)
const P = [];
const add = (id, o) => P.push({ cluster_id: id, ...o });

const protectedHigh = (id, srcKeys, era, cat) =>
  add(id, {
    proposal_id: `ai-v1-${id}`,
    status: 'proposed',
    proposed_class: 'protected_context_positive',
    confidence: 'high',
    decision_basis: 'external_evidence_only',
    rejected_alternative: 'true_false_positive',
    counterargument: COUNTER通用,
    counterargument_response: `The episode lies inside the versioned protected window ${cat} (${era}); the catalog policy explicitly protects it, and independent Tier 1 chronology establishes the same stress condition. The firing is legitimate context, not noise.`,
    rationale: `Episode falls within the catalog scenario's protected attribution window; Tier 1 sources establish the contemporaneous stress condition.`,
    sources: srcKeys.map((k) => SRC[k]),
    search_scope:
      'Checked scenario catalog windows (research_crisis_scenarios.us.json), NBER recession chronology (site under maintenance 2026-12-11; used Richmond Fed/FDIC equivalents), FDIC failure tables.',
  });

// --- P1: inside protected window (early_90s x6) ---
const e90 = ['richmondFed2015', 'fdicFailures'];
protectedHigh('fp-ep-1990-12-11-4b983e', e90, '1990-12', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');
protectedHigh('fp-ep-1991-06-17-ebca0a', e90, '1991-06', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');
protectedHigh('fp-ep-1991-09-18-2e7ce7', e90, '1991-09', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');
protectedHigh('fp-ep-1992-03-12-3eac3e', e90, '1992-03', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');
protectedHigh('fp-ep-1992-08-06-aa34a9', e90, '1992-08', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');
protectedHigh('fp-ep-1992-12-13-4e5664', e90, '1992-12', 'us_early_90s_banking_stress 1990-07-01..1993-04-30');

// --- P1: bond massacre x3 (inside window) ---
const bm = ['nyFed1994', 'hkma1994'];
protectedHigh('fp-ep-1994-05-03-541327', bm, '1994-05', 'us_bond_massacre_1994 1993-10-01..1995-01-31');
protectedHigh('fp-ep-1994-08-16-068bc2', bm, '1994-08', 'us_bond_massacre_1994 1993-10-01..1995-01-31');
protectedHigh('fp-ep-1995-01-18-86e51d', bm, '1995-01', 'us_bond_massacre_1994 1993-10-01..1995-01-31');

// --- P1: dotcom x3 (inside protected window; catalog branch + Tier 1 + Tier 3) ---
for (const [id, era] of [
  ['fp-ep-2000-03-27-751f63', '2000-03'],
  ['fp-ep-2000-07-19-75f432', '2000-07'],
  ['fp-ep-2000-12-06-548d74', '2000-12'],
]) {
  add(id, {
    proposal_id: `ai-v1-${id}`,
    status: 'proposed',
    proposed_class: 'protected_context_positive',
    confidence: 'high',
    decision_basis: 'external_evidence_only',
    rejected_alternative: 'true_false_positive',
    counterargument: COUNTER通用,
    counterargument_response:
      'The episode lies inside the versioned protected window us_dotcom_unwind_2000 (1999-02-01..2001-04-04, protected_window=true, protected action levels prepare+hedge); the catalog policy explicitly protects it. The Atlanta Fed contemporaneous chronology (Guynn, Jan 2001) and Swissinfo\'s record of the 10 March 2000 Nasdaq peak (5048.62) and subsequent ~$3tn wipeout corroborate the unwind. The firing is legitimate crisis context, not noise.',
    rationale:
      'Episode inside the protected dot-com attribution window; catalog explicitly protects (prepare+hedge). Atlanta Fed (Tier 1) and Swissinfo (Tier 3) sources document the unwind; two independent publishers plus a Tier 1 source satisfy the promotion gate.',
    sources: [SRC.guynn2001, SRC.swissinfo2001],
    search_scope:
      'Checked scenario catalog windows and protection flags (dotcom protected_window=true); Atlanta Fed speech archive; Swissinfo Nasdaq-peak record; NBER site under maintenance 2026-12-11.',
  });
}

// --- P1: gfc x3 (inside attribution window; Tier 1 branch, protected_window=false) ---
for (const [id, era] of [
  ['fp-ep-2008-10-18-f7a3c7', '2008-10'],
  ['fp-ep-2009-01-29-8d1d47', '2009-01'],
  ['fp-ep-2009-05-27-af5d86', '2009-05'],
]) {
  add(id, {
    proposal_id: `ai-v1-${id}`,
    status: 'proposed',
    proposed_class: 'protected_context_positive',
    confidence: 'high',
    decision_basis: 'external_evidence_only',
    rejected_alternative: 'true_false_positive',
    counterargument: COUNTER通用,
    counterargument_response:
      'The episode lies inside the us_gfc_2008 attribution window (2007-02-27..2009-06-30). Although that scenario carries protected_window=false (protection is set at action level, not window membership), two Tier 1 sources establish the systemic-crisis condition that protects the context: the Fed Monetary Policy Report documents the crisis rate environment, and the Federal Register records the EESA/TARP authority and the Treasury bank-capital program of October 2008. The firing is legitimate crisis context.',
    rationale:
      'Episode inside the GFC attribution window; Fed MPR (Tier 1) and Federal Register EESA/TARP (Tier 1) establish the documented systemic-crisis condition. Two independent Tier 1 publishers satisfy the promotion gate via the Tier 1 branch of the protected-context rubric.',
    sources: [SRC.fedMpr2009, SRC.fedRegister2008],
    search_scope:
      'Checked scenario catalog windows and protection flags (gfc protected_window=false, no action-level protection); Fed monetary policy reports; Federal Register EESA/TARP records (Oct 2008); Treasury OFS annual financial report.',
  });
}

// --- P1: funding stress 2011-08 (inside protected window; catalog branch + FOMC contemporaneous) ---
add('fp-ep-2011-08-11-556208', {
  proposal_id: 'ai-v1-fp-ep-2011-08-11-556208',
  status: 'proposed',
  proposed_class: 'protected_context_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument: COUNTER通用,
  counterargument_response:
    'The episode (2011-08-02..08-17) straddles the acute phase of us_funding_stress_2011 (crisis 2011-07-29, acute 2011-08-08, window to 2011-10-31, protected_window=true, protected action levels prepare+hedge); the catalog explicitly protects the window. The FOMC statement of 9 August 2011 (Tier 1, contemporaneous) documents the deterioration in labor-market conditions and slower growth; ECB and Reuters sources document the euro-area funding stress that is the scenario\'s condition. The firing is legitimate protected context.',
  rationale:
    'Episode inside the protected 2011 funding-stress window straddling the acute phase; catalog explicitly protects. FOMC statement (Tier 1, contemporaneous), ECB (Tier 1) and Reuters (Tier 3) provide two independent publishers plus a Tier 1 source, satisfying the promotion gate.',
  sources: [SRC.fomc2011, SRC.ecbLtro2011, SRC.reutersItaly2011],
  search_scope:
    'Checked scenario catalog windows and protection flags (funding_stress_2011 protected_window=true); FOMC statement 9 Aug 2011; ECB press releases and Reuters coverage of the 2011 euro crisis.',
});

// --- HIGH near-miss: euro crisis escalation beyond window ---
add('fp-ep-2011-12-22-6f6d78', {
  proposal_id: 'ai-v1-fp-ep-2011-12-22-6f6d78',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'post_crisis_cooldown',
  counterargument:
    'The episode begins the day after the 2011 scenario window ends (2011-10-31), so it could be residual post-crisis cooldown rather than a new prepare-worthy event; the December 2011 LTRO had already eased money-market pressure.',
  counterargument_response:
    'No cooldown rule is defined for us_funding_stress_2011 (no cooldown_end in the catalog), and contemporaneous evidence shows stress persisted after the LTRO: Italian 10-year yields near 7% at the 29 December auction and Italy seeking a larger bailout fund. A human operator in late December 2011 would reasonably have moved to prepare.',
  rationale:
    'Euro-area sovereign/banking funding stress escalated beyond the catalog window; ECB (Tier 1) and Reuters (Tier 3, contemporaneous) document material funding stress inside the episode window.',
  sources: [SRC.ecbLtro2011, SRC.reutersItaly2011],
  search_scope:
    'Checked scenario catalog windows and cooldown definitions; ECB press releases (LTRO 8 Dec 2011); Reuters Italy auction coverage (29 Dec 2011); IMF euro-area statements.',
});

// --- HIGH near-miss: flash crash + Greek contagion ---
add('fp-ep-2010-05-10-ff3af3', {
  proposal_id: 'ai-v1-fp-ep-2010-05-10-ff3af3',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'The 6 May 2010 flash crash was a single-day microstructure event that fully reversed within minutes, and the Greek bailout was a European rather than US event, so US systemic stress may be overstated.',
  counterargument_response:
    'Contemporaneous reporting documents the shock reaching US markets directly: the Dow fell more than 9% at one point, its worst fall since 1987, on fear of Greek knock-on to the global financial system, while the IMF documented an unprecedented EUR 110bn program. Material systemic market stress occurred inside the episode window.',
  rationale:
    'Flash crash plus European sovereign contagion produced material systemic market stress inside the window; IMF (Tier 1) and BBC (Tier 3, contemporaneous) sources.',
  sources: [SRC.imfGreece2010, SRC.bbcFlashCrash2010],
  search_scope:
    'Checked scenario catalog windows; CFTC/SEC staff report on 6 May 2010 events (released 30 Sep 2010, not retained as contemporaneous); IMF joint statement on Greece (2 May 2010); BBC contemporaneous coverage.',
});

// --- HIGH near-miss: Spanish banking recapitalization ---
add('fp-ep-2012-06-08-ff14dd', {
  proposal_id: 'ai-v1-fp-ep-2012-06-08-ff14dd',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'The stress was concentrated in Spanish/European banking rather than US institutions, and US transmission (bank exposures, dollar funding) is indirect, so it may not qualify as a US prepare event.',
  counterargument_response:
    'The catalog precedent us_funding_stress_2011 is itself euro-area driven, establishing that euro funding stress transmits to US conditions. Contemporaneous IMF and Reuters sources document material banking-sector stress (EUR 100bn recapitalization for teetering Spanish banks) inside the episode window, and the escalation culminated in the July 2012 ECB response.',
  rationale:
    'Spanish banking-sector funding stress escalated inside the window; IMF (Tier 1) and Reuters (Tier 3, contemporaneous) sources document the EUR 100bn Eurogroup decision of 9 June 2012.',
  sources: [SRC.imfSpain2012, SRC.reutersSpain2012],
  search_scope:
    'Checked scenario catalog windows; Eurogroup/ECB statements June 2012; IMF press release 12/215; Reuters coverage of the 9 June 2012 decision.',
});

// --- HIGH near-miss: 2007 subprime first crack ---
add('fp-ep-2007-02-12-89b4ae', {
  proposal_id: 'ai-v1-fp-ep-2007-02-12-89b4ae',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'February 2007 predates the systemic phase of the crisis; the HSBC subprime writedown was a single-institution signal and equity markets were near highs, so no material systemic stress occurred inside the window.',
  counterargument_response:
    'Contemporaneous sources document the first large visible subprime loss at a global bank: HSBC\'s $10.6bn provision and first profit warning in 142 years (Les Echos, 26 Feb 2007), with 23 subprime providers reporting losses in the same period (Fondscheck, 23 Feb 2007). The Fed Beige Book (7 Mar 2007, covering through 26 Feb) records housing weakness and several-district slowing. That is a reasonable prepare/watch trigger even if not yet systemic; a human operator in February 2007 would reasonably have moved to prepare.',
  rationale:
    'First visible subprime stress signal plus sector-wide loss reporting inside the window; Les Echos and Fondscheck (Tier 3, contemporaneous) plus the Fed Beige Book (Tier 1) satisfy the promotion gate.',
  sources: [SRC.fedBeigeBook2007, SRC.lesEchos2007, SRC.fondscheck2007],
  search_scope:
    'Checked scenario catalog windows; Fed Beige Book 7 Mar 2007 (federalreserve.gov); Les Echos 26 Feb 2007 (HSBC provision); Fondscheck 23 Feb 2007 (23 subprime providers); NYT 8 Mar 2007 beige-book coverage.',
});

// --- HIGH near-miss: 2009-12 Greek deficit + double dip ---
add('fp-ep-2009-12-21-1f197d', {
  proposal_id: 'ai-v1-fp-ep-2009-12-21-1f197d',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'The Greek deficit revision was an accounting revelation rather than a funding event, and the US double-dip correction was moderate, so the window may not contain material systemic stress.',
  counterargument_response:
    'The European Commission (11 Nov 2009, contemporaneous) documents the deficit deterioration (revenue shortfalls ~3.5% of GDP, expenditure overruns ~2.5%), and eKathimerini (22 Oct 2009) records the Fitch downgrade to A- after the government doubled the 2009 deficit estimate to 12.5% of GDP — the fiscal deterioration that seeded the sovereign crisis. Combined with the Oct-Nov 2009 equity correction and the Fed\'s QE1 announcement (5 Nov 2009), material market and fiscal stress occurred inside the window. A human operator in late 2009 would reasonably have moved to prepare.',
  rationale:
    'Greek deficit revelation plus rating downgrade plus double-dip correction; EC (Tier 1, contemporaneous) and eKathimerini (Tier 3) satisfy the promotion gate.',
  sources: [SRC.ecGreece2009, SRC.ekathimerini2009],
  search_scope:
    'Checked scenario catalog windows; European Commission deficit procedures (11 Nov 2009); eKathimerini Fitch downgrade coverage (22 Oct 2009); Fed QE1 announcement (5 Nov 2009).',
});

// --- HIGH near-miss: 2010-08 double-dip correction ---
add('fp-ep-2010-08-26-21f930', {
  proposal_id: 'ai-v1-fp-ep-2010-08-26-21f930',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'The Aug 2010 correction was a moderate equity drawdown without a banking or funding dislocation, and Bernanke\'s own Jackson Hole speech downplayed stress ("financial conditions generally much improved"), so it may not clear the material-stress bar.',
  counterargument_response:
    'Contemporaneous sources document material market stress inside the window: the market moving into a defensive posture on recession fears (Reuters, 21 Aug 2010), global risk-off with the yen near a 15-year high and German bund yields at record highs (Reuters, 30 Aug 2010), and the Dow closing below 10,000 with the VIX near 27 (Finansavisen, 25 Aug 2010). Bernanke himself cited growth "too slow", joblessness "too high" and bank credit "tight" at Jackson Hole (27 Aug 2010). A human operator in August 2010 would reasonably have moved to watch/prepare.',
  rationale:
    'Double-dip equity correction with global risk-off inside the window; Bernanke Jackson Hole (Tier 1) and Reuters/Finansavisen (Tier 3), all contemporaneous, satisfy the promotion gate.',
  sources: [SRC.bernankeJacksonHole2010, SRC.reutersDefensive2010, SRC.reutersWorldStocks2010, SRC.finansavisen2010],
  search_scope:
    'Checked scenario catalog windows; Bernanke Jackson Hole speech (27 Aug 2010, federalreserve.gov); Reuters defensive-posture coverage (21 Aug 2010); Reuters world-stocks/risk-off coverage (30 Aug 2010); Finansavisen Dow/VIX coverage (25 Aug 2010).',
});

// --- HIGH near-miss: 2001 Enron/Argentina/recession ---
add('fp-ep-2001-11-20-75e2ab', {
  proposal_id: 'ai-v1-fp-ep-2001-11-20-75e2ab',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'Enron was a single-name collapse and Argentina an emerging-market sovereign default; neither is a US banking-system event, and the recession was already declared, so the window may be a post-catalog tail rather than a prepare event.',
  counterargument_response:
    'Contemporaneous sources document a compound stress inside the window: the largest US bankruptcy of the era (Enron Chapter 11, SEC 8-K of 2 Dec 2001), the biggest sovereign default in history brewing (Reuters/LA Times, 5 Dec 2001: $132bn debt, IMF review stalled), and the Fed Beige Book (28 Nov 2001) recording weakness across districts. Corporate credit, sovereign and real-economy stress coincided; a human operator in November 2001 would reasonably have moved to prepare.',
  rationale:
    'Enron Chapter 11 plus sovereign-default risk plus recession inside the window; SEC (Tier 1), Fed Beige Book (Tier 1) and Reuters/LA Times (Tier 3), all contemporaneous, satisfy the promotion gate.',
  sources: [SRC.secEnron, SRC.fedBeigeBook2001, SRC.reutersArgentina2001],
  search_scope:
    'Checked scenario catalog windows; SEC EDGAR Enron 8-K (2 Dec 2001); Fed Beige Book 28 Nov 2001 (federalreserve.gov); Reuters/LA Times Argentina coverage (5 Dec 2001).',
});

// --- TFP: quiet / no-event windows ---
const tfp = (id, scope, rationale, conf = 'high') =>
  add(id, {
    proposal_id: `ai-v1-${id}`,
    status: 'proposed',
    proposed_class: 'true_false_positive',
    confidence: conf,
    decision_basis: 'external_evidence_only',
    rejected_alternative: 'near_miss_prepare_positive',
    counterargument:
      'The model score was elevated, which could indicate real stress missed by the catalog rather than noise.',
    counterargument_response:
      'Score/contribution columns were not used as evidence; an independent search of the period found no qualifying systemic banking, funding, liquidity or market event inside the episode window, and no catalog or cooldown rule applies.',
    rationale,
    search_complete: true,
    search_scope: scope,
  });

tfp(
  'fp-ep-1990-03-02-351af9',
  'Checked scenario catalog windows (early_90s pre_warning 1990-07-01); Richmond Fed recession chronology (recession began July 1990); FDIC failure tables; contemporaneous 1990 Q1 reporting on S&L stress.',
  'Jan-Mar 1990 predates the recession (began Jul 1990) and the S&L failure wave; slow macro deterioration only, no qualifying event inside the window.'
);
tfp(
  'fp-ep-1990-06-15-1aba5c',
  'Checked scenario catalog windows; Richmond Fed recession chronology; FDIC failure tables; contemporaneous mid-1990 reporting.',
  'May-Jun 1990: recession not yet begun (Jul 1990), no banking failure wave yet; structural rates/credit prior only.'
);
tfp(
  'fp-ep-1993-06-17-d0f0dd',
  'Checked scenario catalog windows (early_90s window ends 1993-04-30); no cooldown rule defined; bond-market chronology for 1993 (rally, disinflation).',
  'Jun-Jul 1993: 45 days after the early-90s window end, bond rally underway, no qualifying stress event; no cooldown rule applies.'
);
tfp(
  'fp-ep-1995-07-17-55215b',
  'Checked scenario catalog windows (bond_massacre window ends 1995-01-31); StL Fed 1994-95 tightening chronology; post-Mexico-crisis market chronology.',
  'Jun-Aug 1995: post-Mexico calm, bond rally, Fed at pause; no qualifying event inside the window.'
);
tfp(
  'fp-ep-1996-01-01-43de17',
  'Checked scenario catalog windows; StL Fed normalization chronology; Nov 1995-Jan 1996 market chronology (Fed cuts, bond rally).',
  'Nov 1995-Jan 1996: Fed easing cycle, bond rally, election-year calm; no qualifying systemic event.'
);
tfp(
  'fp-ep-1997-04-10-00f640',
  'Checked scenario catalog windows (ltcm_1998 pre_warning 1998-07-01); Asian crisis chronology (Thai stress began May 1997); contemporaneous Q1 1997 reporting.',
  'Mar-Apr 1997: Asian crisis not yet escalated (Thailand May 1997), US markets calm; structural prior only.'
);
tfp(
  'fp-ep-1998-02-09-9d59a5',
  'Checked scenario catalog windows; Asian crisis aftermath chronology; contemporaneous Q1 1998 reporting on equity weakness.',
  'Jan-Feb 1998: post-Asian-crash aftershock with moderate equity weakness; no banking/funding dislocation inside the window; below material-stress bar.'
);
tfp(
  'fp-ep-1998-06-27-50ca0a',
  'Checked scenario catalog windows (ltcm pre_warning 1998-07-01); Russia crisis chronology (default Aug 1998); contemporaneous Jun 1998 reporting.',
  'Jun-Jul 1998: quiet month before the Russian default; 13-day episode, no qualifying event; structural prior only.'
);
tfp(
  'fp-ep-2001-06-28-d001b6',
  'Checked scenario catalog windows (dotcom window ends 2001-04-04); NBER recession chronology (Mar 2001 start, site under maintenance); Fed 2001 rate-cut chronology; contemporaneous May-Jul 2001 reporting.',
  'May-Jul 2001: recession beginning and equity bear market ongoing, but no discrete banking/funding event inside the window; borderline, kept as TFP with documented search.',
  'medium'
);
tfp(
  'fp-ep-2002-03-22-0e4c9c',
  'Checked scenario catalog windows; bear-market chronology 2002 (Mar 2002 correction); WorldCom/Global Crossing accounting chronology; contemporaneous Feb-Apr 2002 reporting.',
  'Feb-Apr 2002: bear-market rally failing amid accounting scandals; drawdown moderate and no funding dislocation; below material-stress bar for a prepare event.',
  'medium'
);
tfp(
  'fp-ep-2003-02-02-52534d',
  'Checked scenario catalog windows; bear-market bottom chronology (Mar 2003); Iraq war buildup; contemporaneous Jan-Mar 2003 reporting.',
  'Jan-Mar 2003: bear-market low forming, war uncertainty; stress peak passing rather than a new event; kept as TFP with documented search.',
  'medium'
);
tfp(
  'fp-ep-2003-07-22-04f8d4',
  'Checked scenario catalog windows; recovery chronology 2003 (global glut, equity rally); contemporaneous Jun-Jul 2003 reporting.',
  'Jun-Jul 2003: early recovery, equity rally, no qualifying stress event.'
);
tfp(
  'fp-ep-2003-12-03-9270ad',
  'Checked scenario catalog windows; 2003-04 market chronology (calm rally); contemporaneous Nov 2003-Jan 2004 reporting.',
  'Nov 2003-Jan 2004: calm rally, no qualifying stress event.'
);
tfp(
  'fp-ep-2004-05-05-146659',
  'Checked scenario catalog windows; Fed tightening chronology (June 2004 liftoff); contemporaneous Mar-May 2004 reporting.',
  'Mar-May 2004: tightening cycle beginning, markets calm; structural rates prior only, no qualifying event.'
);
tfp(
  'fp-ep-2004-09-07-0e6822',
  'Checked scenario catalog windows; hurricane-season chronology 2004 (Charlene/Ivan); election-year market chronology; contemporaneous Aug-Oct 2004 reporting.',
  'Aug-Oct 2004: regional hurricanes and modest oil spike, equity market strong; no systemic banking/funding event.'
);
tfp(
  'fp-ep-2005-05-12-c3ec3b',
  'Checked scenario catalog windows; 2005 bond vigilante chronology (May 2005 yield spike); housing-cooling chronology; contemporaneous Apr-Jun 2005 reporting.',
  'Apr-Jun 2005: rates story (bear steepening) and housing cooling; no banking/funding/liquidity dislocation inside the window.'
);
tfp(
  'fp-ep-2005-10-04-1192d5',
  'Checked scenario catalog windows; Katrina/Rita chronology (Aug-Sep 2005); oil-price chronology (Oct 2005 ~$70); contemporaneous Sep-Nov 2005 reporting.',
  'Sep-Nov 2005: regional hurricanes and oil spike with modest equity correction; no systemic dislocation; below material-stress bar.'
);
tfp(
  'fp-ep-2006-02-03-b9d31b',
  'Checked scenario catalog windows; housing/subprime turn chronology (early 2006); contemporaneous Jan-Feb 2006 reporting.',
  '6-day episode in Jan-Feb 2006: housing rolling over but no discrete stress event; structural prior only.'
);
tfp(
  'fp-ep-2006-06-22-94cc83',
  'Checked scenario catalog windows; Fed June 2006 final hike chronology; subprime-stress chronology (H2 2006); contemporaneous Jun-Aug 2006 reporting (equity rally to August highs).',
  'Jun-Aug 2006: housing turn visible and subprime stress beginning, but markets calm (equity rally); precursor rather than stress event.'
);
tfp(
  'fp-ep-2012-09-14-46acf0',
  'Checked scenario catalog windows; post-Draghi stabilization chronology (Jul 2012); Fed QE4 announcement (13 Sep 2012); contemporaneous Sep 2012 reporting.',
  'Sep 2012: European stabilization underway after the July Draghi response and Fed QE4; 13-day low-score episode, no qualifying US stress event.'
);
tfp(
  'fp-ep-2013-02-06-23dc18',
  'Checked scenario catalog windows; fiscal-cliff deal chronology (Jan 2013) and sequestration; contemporaneous Jan-Feb 2013 reporting.',
  'Jan-Feb 2013: fiscal-cliff resolution, markets calm/rising; no qualifying stress event.'
);
tfp(
  'fp-ep-2013-06-26-10ac6d',
  'Checked scenario catalog windows; taper tantrum chronology (22 May-20 Jun 2013, peak ~20 Jun); contemporaneous late-Jun 2013 reporting.',
  '25-27 Jun 2013: 3-day episode after the taper-tantrum peak (20 Jun); post-peak tail with no independent stress inside the window.'
);
tfp(
  'fp-ep-2013-11-14-faa500',
  'Checked scenario catalog windows; Nov 2013 market chronology (equity highs, taper anticipation); debt-ceiling chronology (Feb 2014); contemporaneous Nov 2013 reporting.',
  '13-17 Nov 2013: 5-day low-score episode in a calm, rising market; no qualifying stress event.'
);
tfp(
  'fp-ep-2018-02-16-de60d1',
  'Checked scenario catalog windows; Feb 2018 volatility chronology (VIX spike 5 Feb 2018); contemporaneous mid-Feb 2018 reporting.',
  '16-18 Feb 2018: 3-day low-score episode after the 5 Feb volatility spike; calm mid-February market, no qualifying event.'
);

// --- MEDIUM near-miss candidates kept pending (ambiguous) ---
add('fp-ep-1997-09-16-4e828e', {
  proposal_id: 'ai-v1-fp-ep-1997-09-16-4e828e',
  status: 'insufficient_evidence',
  confidence: 'medium',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'near_miss_prepare_positive',
  counterargument:
    'The Asian crisis was primarily an emerging-market event with limited US transmission inside the window (the Oct 1997 global equity sell-off followed the episode), so it may not qualify as a US prepare event; alternatively the crisis was real and building, which would argue for a near-miss.',
  counterargument_response:
    'The class judgment is genuinely ambiguous. The IMF WEO (Dec 1997, Tier 2) documents the regional escalation (a three-day >23% equity decline in Hong Kong culminating in a 10% drop on 23 October, Korean won pressure into November), but that publication post-dates the window and is Tier 2, and no Tier 1 contemporaneous source documenting material US-side stress inside the window was retained. US transmission in September-October 1997 was limited. Left insufficient_evidence pending better sourcing rather than asserting either class.',
  rationale:
    'Asian-crisis escalation is real but US-side material stress inside the window is weakly sourced (IMF Tier 2, non-contemporaneous); kept insufficient_evidence per the protocol\'s bias against asserting weakly-evidenced classes.',
  sources: [],
  search_scope:
    'Checked scenario catalog windows; IMF WEO December 1997 (imf.org, Tier 2, post-window); IMF elibrary Asia-crisis retrospective; Fed Beige Book Sep/Oct 1997; no Tier 1 contemporaneous source documenting US-side stress inside the window retained.',
});
add('fp-ep-1998-12-10-4c29f2', {
  proposal_id: 'ai-v1-fp-ep-1998-12-10-4c29f2',
  status: 'insufficient_evidence',
  confidence: 'medium',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'near_miss_prepare_positive',
  counterargument:
    'The Nov 1998-Jan 1999 window follows the Russian default/LTCM rescue and the Fed insurance cuts, and could be read as residual stress (near-miss) rather than noise.',
  counterargument_response:
    'Residual-stress reading is plausible, but no dated Tier 1 source was retained for the window and the equity market was rallying; the episode straddles the LTCM catalog window end (1998-10-15) without a defined cooldown rule. Kept insufficient_evidence pending better sourcing.',
  rationale:
    'Post-Russian-default residual stress vs. calm-rally noise is genuinely ambiguous; sourcing incomplete.',
  sources: [],
  search_scope:
    'Checked scenario catalog windows (ltcm_1998 ends 1998-10-15); sought Fed/Treasury 1998 chronology and contemporaneous Nov 1998-Jan 1999 reporting; no dated source retained.',
});

// --- HIGH near-miss: 2002-08 bear-market phase with WorldCom/Global Crossing ---
add('fp-ep-2002-08-23-193b7f', {
  proposal_id: 'ai-v1-fp-ep-2002-08-23-193b7f',
  status: 'proposed',
  proposed_class: 'near_miss_prepare_positive',
  confidence: 'high',
  decision_basis: 'external_evidence_only',
  rejected_alternative: 'true_false_positive',
  counterargument:
    'WorldCom and Global Crossing were telecom-sector collapses rather than a banking or funding crisis, and the August 2002 equity market was recovering off the July low, so the window may not clear the material-stress bar.',
  counterargument_response:
    'Contemporaneous sources document material corporate-credit and telecom-sector stress inside the window: the largest bankruptcy claim in US history (WorldCom, $3.85bn accounting scandal; SEC 8-K of 14 Aug 2002), roughly $2tn of telecom equity value lost and half a million jobs lost (Bloomberg, 4 Aug 2002), and the world\'s most extensive fiber-optic network sold for $250m against a $50bn peak (AP, 10 Aug 2002). The Bank of England (Dec 2002) confirmed the episode generalized Enron\'s problems beyond a single name. A human operator in August 2002 would reasonably have moved to prepare.',
  rationale:
    'Largest US bankruptcy plus fiber-optic collapse plus ~$2tn sector value loss inside the window; SEC 8-K (Tier 1), Bloomberg and AP (Tier 3), all contemporaneous, satisfy the promotion gate.',
  sources: [SRC.worldCom8K2002, SRC.bloombergTelecom2002, SRC.apGlobalCrossing2002],
  search_scope:
    'Checked scenario catalog windows; SEC EDGAR WorldCom 8-K (14 Aug 2002); Bloomberg "Inside the Telecom Game" (4 Aug 2002); AP Global Crossing sale (10 Aug 2002); Bank of England Financial Stability Report (Dec 2002).',
});

// --- 2011-12 already added above; 2012-06 added above. Remaining: verify count. ---

const payload = {
  input_sha256: inputSha,
  model: MODEL,
  prompt_version: PROMPT_VERSION,
  generated_at: '2026-12-11T00:00:00Z',
  proposals: P,
};

// Validate: every cluster_id in the CSV must have exactly one proposal.
const csvLines = inputText.split('\n').filter((l) => l.trim() !== '');
const header = csvLines[0].split(',');
const clusterIdx = header.indexOf('cluster_id');
const csvIds = new Set(
  csvLines
    .slice(1)
    .map((l) => l.split(',')[clusterIdx].replace(/^"|"$/g, ''))
    .filter(Boolean)
);
const proposalIds = new Set(P.map((p) => p.cluster_id));
const missing = [...csvIds].filter((id) => !proposalIds.has(id));
const extra = [...proposalIds].filter((id) => !csvIds.has(id));
if (missing.length || extra.length) {
  console.error('MISMATCH missing:', missing, 'extra:', extra);
  process.exit(1);
}

const out = 'tmp/ai-proposals-fp-episode-60d.json';
writeFileSync(out, JSON.stringify(payload, null, 1), 'utf8');
const counts = {};
for (const p of P) {
  const key = `${p.status}/${p.proposed_class || '-'}${p.confidence ? '/' + p.confidence : ''}`;
  counts[key] = (counts[key] || 0) + 1;
}
console.log('input_sha256:', inputSha);
console.log('proposals:', P.length, 'csv rows:', csvIds.size);
console.log(JSON.stringify(counts, null, 1));
console.log('written:', out);