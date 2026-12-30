// USAspending compares agency names letter by letter: "department of defense",
// "Dept. of Defense" and "DOD" all find nothing. This file turns what people write
// into the official name.
//
// Names are from the USAspending API, as answered on 2026-12-26 and 27:
//   TOPTIER  /api/v2/references/toptier_agencies/   (111 agencies)
//   DEFENSE  /api/v2/agency/097/sub_agency/          (23 parts of the Department of Defense)
//   PARTS    the same address for 12 other departments (contracts of fiscal year 2026)
// Veterans Affairs, Education and Housing are not in PARTS: the API lists all their contracts
// under the name of the department. Their well-known parts are in NOT_LISTED.
//   PAYERS   the same address with agency_type=funding, for 10 departments. For Defense only
//            definitive contracts could be read (type D), 30 of 32 names
//
// A contract has an awarding agency, which signs it, and a funding agency, which pays for it.
// Every name above can be either. The names in PAYERS only pay.

const TOPTIER = `
AAHC|400 Years of African-American History Commission
USAB|Access Board
ACUS|Administrative Conference of the U.S.
ACHP|Advisory Council on Historic Preservation
USADF|African Development Foundation
USAID|Agency for International Development
ABMC|American Battle Monuments Commission
ARC|Appalachian Regional Commission
AFRH|Armed Forces Retirement Home
GOLDWATER|Barry Goldwater Scholarship and Excellence In Education Foundation
HERITAGEABROAD|Commission for the Preservation of America's Heritage Abroad
CFA|Commission of Fine Arts
USCCR|Commission on Civil Rights
ABILITYONE|Committee for Purchase from People Who Are Blind or Severely Disabled
CFTC|Commodity Futures Trading Commission
CFPB|Consumer Financial Protection Bureau
CPSC|Consumer Product Safety Commission
CNCS|Corporation for National and Community Service
USACE|Corps of Engineers - Civil Works
CIGIE|Council of the Inspectors General on Integrity and Efficiency
CSOSA|Court Services and Offender Supervision Agency
DNFSB|Defense Nuclear Facilities Safety Board
DRA|Delta Regional Authority
DENALI|Denali Commission
USDA|Department of Agriculture
DOC|Department of Commerce
DOD|Department of Defense
ED|Department of Education
DOE|Department of Energy
HHS|Department of Health and Human Services
DHS|Department of Homeland Security
HUD|Department of Housing and Urban Development
DOJ|Department of Justice
DOL|Department of Labor
DOS|Department of State
DOT|Department of Transportation
VA|Department of Veterans Affairs
DOI|Department of the Interior
TREAS|Department of the Treasury
DC COURTS|District of Columbia Courts
EAC|Election Assistance Commission
EPA|Environmental Protection Agency
EEOC|Equal Employment Opportunity Commission
EOP|Executive Office of the President
EXIM|Export-Import Bank of the United States
FCSIC|Farm Credit System Insurance Corporation
FCC|Federal Communications Commission
FDIC|Federal Deposit Insurance Corporation
FEC|Federal Election Commission
FFIEC|Federal Financial Institutions Examination Council
FLRA|Federal Labor Relations Authority
FMC|Federal Maritime Commission
FMCS|Federal Mediation and Conciliation Service
FMSHRC|Federal Mine Safety and Health Review Commission
FPISC|Federal Permitting Improvement Steering Council
FTC|Federal Trade Commission
GSA|General Services Administration
GAO|Government Accountability Office
GCERC|Gulf Coast Ecosystem Restoration Council
TRUMAN|Harry S Truman Scholarship Foundation
IMLS|Institute of Museum and Library Services
IAF|Inter-American Foundation
USITC|International Trade Commission
MADISON|James Madison Memorial Fellowship Foundation
JUSFC|Japan-United States Friendship Commission
KENNEDY CENTER|John F. Kennedy Center for the Performing Arts
MMC|Marine Mammal Commission
MSPB|Merit Systems Protection Board
MCC|Millennium Challenge Corporation
UDALL|Morris K. Udall and Stewart L. Udall Foundation
NASA|National Aeronautics and Space Administration
NARA|National Archives and Records Administration
NCPC|National Capital Planning Commission
NCD|National Council on Disability
NCUA|National Credit Union Administration
NEA|National Endowment for the Arts
NEH|National Endowment for the Humanities
NLRB|National Labor Relations Board
NMB|National Mediation Board
NSF|National Science Foundation
NTSB|National Transportation Safety Board
NBRC|Northern Border Regional Commission
NRC|Nuclear Regulatory Commission
NWTRB|Nuclear Waste Technical Review Board
OSHRC|Occupational Safety and Health Review Commission
OGE|Office of Government Ethics
ONHIR|Office of Navajo and Hopi Indian Relocation
OPM|Office of Personnel Management
OSC|Office of Special Counsel
OPIC|Overseas Private Investment Corporation
PCORTF|Patient-Centered Outcomes Research Trust Fund
PC|Peace Corps
PBGC|Pension Benefit Guaranty Corporation
PRESIDIO|Presidio Trust
PCLOB|Privacy and Civil Liberties Oversight Board
PBRB|Public Buildings Reform Board
RRB|Railroad Retirement Board
SEC|Securities and Exchange Commission
SSS|Selective Service System
SBA|Small Business Administration
SSA|Social Security Administration
SCRC|Southeast Crescent Regional Commission
SBRC|Southwest Border Regional Commission
STB|Surface Transportation Board
USAGM|U.S. Agency for Global Media
USICH|U.S. Interagency Council on Homelessness
DFC|U.S. International Development Finance Corporation
CSB|United States Chemical Safety Board
CAVC|United States Court of Appeals for Veterans Claims
USTDA|United States Trade and Development Agency
VEF|Vietnam Education Foundation`;

// The API also gives "USA" for the Army. It is left out: people mean the country.
const DEFENSE = `
|Department of the Army
USN|Department of the Navy
USAF|Department of the Air Force
DLA|Defense Logistics Agency
DHA|Defense Health Agency
MDA|Missile Defense Agency
DISA|Defense Information Systems Agency
USSOCOM|U.S. Special Operations Command
|USTRANSCOM
WHS|Washington Headquarters Services
DARPA|Defense Advanced Research Projects Agency
DMEA|Defense Microelectronics Activity
DCSA|Defense Counterintelligence and Security Agency
DTRA|Defense Threat Reduction Agency
SECDEF|Immediate Office of the Secretary of Defense
DFAS|Defense Finance and Accounting Service
DECA|Defense Commissary Agency
DODEA|Department of Defense Education Activity
USCYBERCOM|U.S. Cyber Command
DCMA|Defense Contract Management Agency
|Defense Human Resources Activity
DMA|Defense Media Activity
USUHS|Uniformed Services University of the Health Sciences`;

// Parts of other departments that sign their own contracts: names people use | official name.
// Left out on purpose:
//   - names that several departments have, see SHARED
//   - the parts of Commerce and Energy that are called like the department itself
//   - general offices ("Office of the Secretary"). Their full name still works, see findAgency.
const PARTS = {
  '012 Department of Agriculture': `
USFS|Forest Service
AMS|Agricultural Marketing Service
ARS|Agricultural Research Service
APHIS|Animal and Plant Health Inspection Service
RHS|Rural Housing Service
FNS|Food and Nutrition Service
FSIS|Food Safety and Inspection Service
|Under Secretary for Farm and Foreign Agricultural Services`,
  '013 Department of Commerce': `
NOAA|National Oceanic and Atmospheric Administration
USPTO,PTO,Patent Office|U.S. Patent and Trademark Office
Census,Bureau of the Census|U.S. Census Bureau
NIST|National Institute of Standards and Technology
NTIA|National Telecommunications and Information Administration`,
  '014 Department of the Interior': `
NPS|National Park Service
BOR,USBR|Bureau of Reclamation
BLM|Bureau of Land Management
USGS|U.S. Geological Survey
BIA,BIE,Bureau of Indian Affairs,Bureau of Indian Education|Bureau of Indian Affairs and Bureau of Indian Education
USFWS,FWS|U.S. Fish and Wildlife Service
BSEE|Bureau of Safety and Environmental Enforcement
BOEM|Bureau of Ocean Energy Management
OSMRE|Office of Surface Mining, Reclamation and Enforcement`,
  '015 Department of Justice': `
BOP,FBOP,Bureau of Prisons,Federal Bureau of Prisons,Federal Prison System|Federal Prison System / Bureau of Prisons
FBI|Federal Bureau of Investigation
USMS,US Marshals|U.S. Marshals Service
DEA|Drug Enforcement Administration
ATF,BATFE,Bureau of Alcohol Tobacco Firearms and Explosives|Bureau of Alcohol, Tobacco, Firearms and Explosives Acquisition and Property Management Division
UNICOR,Federal Prison Industries|Federal Prison Industries / Unicor
OJP|Office of Justice Programs
|Offices, Boards and Divisions`,
  '020 Department of the Treasury': `
IRS|Internal Revenue Service
USMINT|United States Mint
BEP|Bureau of Engraving and Printing
Fiscal Service|Bureau of the Fiscal Service
OCC|Office of the Comptroller of the Currency
|Treasury Common Services Center`,
  '047 General Services Administration': `
PBS|Public Buildings Service
|Federal Acquisition Service`,
  '069 Department of Transportation': `
FAA|Federal Aviation Administration
MARAD|Maritime Administration
FHWA|Federal Highway Administration
NHTSA|National Highway Traffic Safety Administration
|Immediate Office of the Secretary of Transportation
FTA|Federal Transit Administration
FMCSA|Federal Motor Carrier Safety Administration
FRA|Federal Railroad Administration
PHMSA|Pipeline and Hazardous Materials Safety Administration
SLSDC|Saint Lawrence Seaway Development Corporation`,
  '070 Department of Homeland Security': `
CBP|U.S. Customs and Border Protection
USCG|U.S. Coast Guard
ICE|U.S. Immigration and Customs Enforcement
|Office of Procurement Operations
TSA|Transportation Security Administration
USCIS|U.S. Citizenship and Immigration Services
FEMA|Federal Emergency Management Agency
USSS|U.S. Secret Service
FLETC|Federal Law Enforcement Training Center`,
  '019 Department of State': `
IBWC,USIBWC,International Boundary and Water Commission|International Boundary and Water Commission: U.S.-Mexico`,
  '075 Department of Health and Human Services': `
CMS|Centers for Medicare and Medicaid Services
NIH|National Institutes of Health
ASPR|Office of Assistant Secretary for Preparedness and Response
ASFR|Office of the Assistant Secretary for Financial Resources
CDC|Centers for Disease Control and Prevention
FDA|Food and Drug Administration
IHS|Indian Health Service
HRSA|Health Resources and Services Administration
SAMHSA|Substance Abuse and Mental Health Services Administration
|Office of the Assistant Secretary for Administration
AHRQ|Agency for Healthcare Research and Quality
ACF|Administration for Children and Families`,
  '089 Department of Energy': `
FERC|Federal Energy Regulatory Commission`,
  '1601 Department of Labor': `
OASAM|Office of the Assistant Secretary for Administration and Management`,
};

// Parts that never sign a contract themselves: another office does it for them, in Labor always
// the one of the Assistant Secretary. That office has no number per customer, so the start of
// an award number does not help. The funding agency does.
// Left out on purpose:
//   - general offices ("Office of the Solicitor"). Their full name still works
//   - Justice and Transportation: all their parts that pay also sign
//   - OIA for Insular Affairs, because it can also mean an office of international affairs
const PAYERS = {
  '1601 Department of Labor': `
OSHA|Occupational Safety and Health Administration
BLS|Bureau of Labor Statistics
MSHA|Mine Safety and Health Administration
ETA|Employment and Training Administration
Job Corps|Office of Job Corps
OWCP,Office of Workers' Compensation Programs|Office of Workers Compensation Program
VETS,Veterans' Employment and Training Service|Veterans Employment and Training Services
EBSA|Employee Benefits Security Administration
WHD|Wage and Hour Division
ILAB|Bureau of International Labor Affairs
OFCCP,Office of Federal Contract Compliance Programs|Office of Federal Contract Compliance Program
OLMS|Office of Labor-Management Standards
|Women's Bureau`,
  '012 Department of Agriculture': `
NRCS|Natural Resources Conservation Service
|Farm Service Agency
RMA|Risk Management Agency
|Foreign Agricultural Service
CCC|Commodity Credit Corporation
NASS|National Agricultural Statistics Service
ERS|Economic Research Service
NIFA|National Institute of Food and Agriculture
RBS,RBCS,Rural Business-Cooperative Service|Rural Business Cooperative Service
GIPSA|Grain Inspection, Packers and Stockyards Administration`,
  '013 Department of Commerce': `
ITA|International Trade Administration
BIS|Bureau of Industry and Security
BEA|Bureau of Economic Analysis
EDA|Economic Development Administration
NTIS|National Technical Information Service
MBDA|Minority Business Development Agency`,
  '014 Department of the Interior': `
NIGC|National Indian Gaming Commission
Office of Insular Affairs|Insular Affairs
CUPCAO|Central Utah Project Completion Act Office`,
  '020 Department of the Treasury': `
FinCEN,Financial Crimes Enforcement Network|Financial Crime Enforcement Network
TTB|Alcohol and Tobacco Tax and Trade Bureau
TIGTA,Treasury Inspector General for Tax Administration|Office of the Inspector General for Tax Administration
CDFI Fund|Community Development Financial Institutions Fund`,
  '070 Department of Homeland Security': `
CISA|Cybersecurity and Infrastructure Security Agency
S&T,DHS S&T,Science and Technology Directorate|Office of the Under Secretary for Science and Technology
CWMD,Countering Weapons of Mass Destruction Office|Countering Weapons of Mass Destruction
I&A|Office of Intelligence and Analysis
DHS Management Directorate|Office of the Under Secretary for Management`,
  '075 Department of Health and Human Services': `
ACL|Administration for Community Living
ASPE,Office of the Assistant Secretary for Planning and Evaluation|Office of Assistant Secretary for Planning and Evaluation
OMHA|Office of Medicare Hearings and Appeals`,
  '097 Department of Defense': `
DCAA|Defense Contract Audit Agency
DSCA|Defense Security Cooperation Agency
PFPA|Pentagon Force Protection Agency
DPAA,DPMO,Defense POW/MIA Accounting Agency|Defense Prisoner of War/Missing Personnel Office
JCS,Joint Chiefs of Staff,Joint Staff|Organization of the Joint Chiefs of Staff
AAFES,Army and Air Force Exchange Service|Army/Air Force Exchange Service
OLDCC|Office of Local Defense Community Cooperation
CAAF|U.S. Court of Appeals for the Armed Forces`,
};

// Parts that do sign, but only a small share of what they pay for. Contracts of fiscal year
// 2026, signed and paid: Food and Nutrition Service 115 and 3,330, NTIA 24 and 360, Children
// and Families 83 and 626, Healthcare Research and Quality 26 and 94. The search stays as it
// was asked for; the customer is told how to get the rest.
const MOSTLY_PAY = [
  'Food and Nutrition Service',
  'National Telecommunications and Information Administration',
  'Administration for Children and Families',
  'Agency for Healthcare Research and Quality',
];

// Well-known parts that are missing in the answers above: none of their contracts of 2026
// is under their own name. The search is not moved to the whole department, because that
// would return, and charge for, contracts of other parts. The customer is told instead.
// Names people use | official name | department | start of the award numbers.
// The first six characters of an award number are the code of the contracting office
// (FAR 4.1603), and a keyword finds award numbers by their start. The codes are the ones the
// API gave for the offices of the department. Without a code, the office signs for others too.
// The funding agency is no help here: it is the department itself for almost all of them.
const NOT_LISTED = `
NNSA|National Nuclear Security Administration|Department of Energy|89233
VHA|Veterans Health Administration|Department of Veterans Affairs|36C24,36C25,36C26
VBA|Veterans Benefits Administration|Department of Veterans Affairs|36C10D,36C10E
NCA|National Cemetery Administration|Department of Veterans Affairs|36C786
|Technology Acquisition Center|Department of Veterans Affairs|36C10A,36C10B
Office of Federal Student Aid|Federal Student Aid|Department of Education|910031
NAGB|National Assessment Governing Board|Department of Education|919959
IES|Institute of Education Sciences|Department of Education|
NCES|National Center for Education Statistics|Department of Education|
FHA|Federal Housing Administration|Department of Housing and Urban Development|866156
GNMA,Ginnie Mae|Government National Mortgage Association|Department of Housing and Urban Development|866155
INL|Bureau of International Narcotics and Law Enforcement Affairs|Department of State|191NLE
FSI|Foreign Service Institute|Department of State|19FS1A
OBO|Bureau of Overseas Buildings Operations|Department of State|
Diplomatic Security Service|Bureau of Diplomatic Security|Department of State|`;

// Official names that more than one of the departments above has.
const SHARED = ['Office of the Inspector General', 'Office of Inspector General', 'Departmental Offices'];

// One abbreviation, two agencies. Guessing would charge for the wrong contracts.
const TWO_MEANINGS = {
  FAS: ['Federal Acquisition Service', 'Foreign Agricultural Service'],
  FSA: ['Federal Student Aid', 'Farm Service Agency'],
};

// Upper and lower case, dots, "the", "&", "Dept." and a leading "U.S." make no difference.
const plain = (text) => String(text).toLowerCase()
  .replace(/\./g, '')
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\bdept\b/g, 'department')
  .replace(/\bthe\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/^(us|united states) (?=.)/, '')
  .replace(/^(.+) department$/, 'department of $1');

const byName = new Map(); // official name, plain
const byAlias = new Map(); // abbreviation or short form, plain
const add = (list, tier, isDefense) => {
  for (const line of list.trim().split('\n')) {
    const [abbreviation, name] = line.split('|');
    const agency = { name, tier, isDefense: isDefense || abbreviation === 'DOD' };
    const key = plain(name);
    byName.set(key, agency);
    if (abbreviation) byAlias.set(plain(abbreviation), agency);
    // "Energy", "Army"
    const short = key.match(/^department of (.+)$/)?.[1];
    if (short && !byAlias.has(short)) byAlias.set(short, agency);
  }
};
add(TOPTIER, 'toptier', false);
add(DEFENSE, 'subtier', true);
const addPart = (names, agency) => {
  byName.set(plain(agency.name), agency);
  for (const n of names.split(',').filter(Boolean)) byAlias.set(plain(n), agency);
};
for (const [department, list] of Object.entries(PARTS)) {
  const [, code, parent] = department.match(/^(\d+) (.+)$/);
  for (const line of list.trim().split('\n')) {
    const [names, name] = line.split('|');
    addPart(names, { name, tier: 'subtier', isDefense: false, code, parent });
  }
}
// Second name of the Department of Defense since September 2025. USAspending uses the first.
byAlias.set('department of war', byName.get('department of defense'));
// This one has a name of its own but no contracts: USAspending returned 0 parts with
// contracts for it, and lists the engineer districts under the Department of the Army.
const corps = byAlias.get('usace');
corps.remark = 'USAspending lists contracts of the Corps of Engineers under "Department of the Army". Use that name together with a keyword.';
byAlias.set('corps of engineers', corps);
byAlias.set('army corps of engineers', corps);
export const AGENCIES = [...byName.values()];
// Keywords are alternatives. With a keyword of their own next to the code, customers would
// get, and pay for, awards of the whole department.
const whereToLook = (parent, starts) => {
  if (!starts.length) return `Use "${parent}" together with a keyword.`;
  const list = starts.map((s) => `"${s}"`).join(', ').replace(/, (?=[^,]*$)/, ' and ');
  return starts.length > 1
    ? `Use "${parent}" with the keywords ${list}: the award numbers of its main contracting offices start with them. Add no other keywords, an award has to match only one.`
    : `Use "${parent}" with the keyword ${list}: the award numbers of its main contracting office start with it. Add no other keywords, an award has to match only one.`;
};
for (const line of NOT_LISTED.trim().split('\n')) {
  const [names, name, parent, starts] = line.split('|');
  const look = whereToLook(parent, starts.split(',').filter(Boolean));
  addPart(names, {
    name, tier: 'subtier', isDefense: false,
    remark: `USAspending does not list recent contracts under the name "${name}". ${look}`,
    payerRemark: `USAspending lists few or no contracts with "${name}" as the funding agency. Leave funding_agency out. ${look.replace('Use ', 'Set agency to ')}`,
  });
}
export const PAYER_NAMES = [];
for (const [department, list] of Object.entries(PAYERS)) {
  const [, code, parent] = department.match(/^(\d+) (.+)$/);
  for (const line of list.trim().split('\n')) {
    const [names, name] = line.split('|');
    PAYER_NAMES.push({ name, code, parent });
    addPart(names, {
      name, tier: 'subtier', isDefense: code === '097',
      remark: `USAspending does not list recent contracts under the name "${name}": other offices sign them. Leave agency out and set funding_agency to "${name}" to get the contracts it pays for.`,
    });
  }
}
for (const name of MOSTLY_PAY) {
  byName.get(plain(name)).hint = `"${name}" signs only a small part of the contracts it pays for. For the others too, leave agency out and set funding_agency to "${name}".`;
}

// Number of letters to change, add or remove to get from a to b.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}
const closest = (key) => {
  const two = TWO_MEANINGS[key.toUpperCase()];
  if (two) return two.join('" or "');
  if (key.length < 8) return null;
  const [best] = [...byName].map(([k, agency]) => [distance(key, k), agency.name]).sort((x, y) => x[0] - y[0]);
  return best[0] <= 2 ? best[1] : null;
};

const SMALL = new Set(['of', 'the', 'and', 'for', 'to', 'in', 'on', 'from', 'at']);
const title = (text) => text.toLowerCase().split(/\s+/)
  .map((w, i) => (i && SMALL.has(w) ? w : w.replace(/(^|-)[a-z]/g, (c) => c.toUpperCase()))).join(' ');

// type is "awarding" for the agency that signs or "funding" for the one that pays.
// Returns
//   filters    for filters.agencies of the search. Several entries of one type mean "or",
//              awarding and funding entries together mean "and".
//   known      true when the name is in the lists above
//   isDefense  its contracts are published about 90 days late
//   notice     set when an abbreviation or another name was replaced, or the name has no contracts
//              or belongs to parts of several departments
//   hint       set when most of its contracts are signed by others, see MOSTLY_PAY
//   suggestion for an unknown name: an official name that is spelled almost the same,
//              or the two names that an abbreviation can stand for
export function findAgency(text, type = 'awarding') {
  const typed = String(text).trim() || String(text);
  const key = plain(typed);
  const entry = (tier, name) => ({ type, tier, name });
  const named = byName.get(key);
  const agency = named ?? byAlias.get(key);
  if (agency) {
    const remark = type === 'funding' ? agency.payerRemark : agency.remark;
    return {
      filters: [entry(agency.tier, agency.name)],
      known: true,
      isDefense: agency.isDefense,
      notice: remark ?? (named ? null : `Agency "${typed}" was read as "${agency.name}".`),
      hint: (type === 'awarding' && agency.hint) || null,
      suggestion: null,
    };
  }
  // Small and former parts of departments are not in the lists. Their official name
  // works in the tier below. A name that does not
  // exist matches nothing, so asking for both tiers and the usual spelling is safe.
  const base = title(typed.replace(/^(the\s+)?(u\.?\s?s\.?|united states)\s+/i, ''));
  const names = [...new Set([typed, base, `U.S. ${base}`])];
  return {
    filters: names.flatMap((name) => [entry('toptier', name), entry('subtier', name)]),
    known: false,
    isDefense: false,
    notice: SHARED.some((name) => plain(name) === key) ? `Several departments have a part called "${typed}". ${type === 'awarding' ? 'See awarding_agency in each result.' : 'Open the url of a result to see which one pays.'}` : null,
    hint: null,
    suggestion: closest(key),
  };
}
