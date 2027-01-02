/**
 * Runtime Deterministic Prose Sanitizer and Positive Voice Framing
 *
 * Enforces pre-2020 systems-engineering prose at runtime for LLM-generated
 * summaries and explanations. Combines positive instruction framing (avoiding
 * negative-blacklist attention priming) with deterministic post-sanitization
 * and domain-aware exemptions for CAD/GD&T engineering terminology.
 */

export const POSITIVE_ENGINEERING_VOICE_DIRECTIVE =
  'Write in direct active voice (Actor + Verb + Target) using short, concrete engineering sentences. ' +
  'Lead with exact dimensions, tolerances, materials, capacities, and failure modes. ' +
  'Connect clauses with periods, commas, colons, or parentheses, and stop after the last concrete fact.';

const PREAMBLE_PATTERNS: Array<[RegExp, string]> = [
  [/\bin order to ensure that\b/gi, 'to ensure that'],
  [/\bin order to ensure\b/gi, 'to ensure'],
  [/\bin order to be able to\b/gi, 'to'],
  [/\bis designed to facilitate\b/gi, 'enables'],
  [/\bserves to facilitate\b/gi, 'facilitates'],
  [/\bserves to provide\b/gi, 'provides'],
  [/\bserves to enable\b/gi, 'enables'],
  [/\bstands as a testament to\b/gi, 'demonstrates'],
  [/\bplays a (?:pivotal|crucial|vital|key) role in\b/gi, 'is essential to'],
  [/\ba plethora of\b|\ba myriad of\b/gi, 'multiple'],
  [/\bit is (?:important|crucial|imperative|essential|worth noting) to (?:note|remember|keep in mind|highlight) that\s*/gi, ''],
  [/\bit is worth mentioning that\s*/gi, ''],
  [/\bit should be noted that\s*/gi, ''],
  [/\bplease note that\s*/gi, ''],
  [/\bat its core,?\s*/gi, ''],
  [/\bwithout further ado,?\s*/gi, ''],
  [/\bcertainly!\s*/gi, ''],
  [/\bgreat question!\s*/gi, ''],
  [/\bof course!\s*/gi, ''],
  [/\brest assured,?\s*/gi, ''],
  [/\bthat being said,?\s*/gi, ''],
  [/\bmore importantly,?\s*/gi, ''],
  [/\bneedless to say,?\s*/gi, ''],
  [/\bas you can see,?\s*/gi, ''],
];

const LEXICAL_REPLACEMENTS: Record<string, string> = {
  delve: 'examine',
  delves: 'examines',
  delved: 'examined',
  delving: 'examining',
  leverage: 'use',
  leverages: 'uses',
  leveraged: 'used',
  leveraging: 'using',
  utilize: 'use',
  utilizes: 'uses',
  utilized: 'used',
  utilizing: 'using',
  streamline: 'simplify',
  streamlines: 'simplifies',
  streamlined: 'simplified',
  streamlining: 'simplifying',
  bolster: 'strengthen',
  bolsters: 'strengthens',
  bolstered: 'strengthened',
  bolstering: 'strengthening',
  foster: 'support',
  fosters: 'supports',
  fostered: 'supported',
  fostering: 'supporting',
  spearhead: 'lead',
  spearheads: 'leads',
  spearheaded: 'led',
  spearheading: 'leading',
  underscore: 'show',
  underscores: 'shows',
  underscored: 'showed',
  underscoring: 'showing',
  empower: 'enable',
  empowers: 'enables',
  empowered: 'enabled',
  empowering: 'enabling',
  showcase: 'show',
  showcases: 'shows',
  showcased: 'showed',
  showcasing: 'showing',
  orchestrate: 'coordinate',
  orchestrates: 'coordinates',
  orchestrated: 'coordinated',
  orchestrating: 'coordinating',
  comprehensive: 'full',
  comprehensively: 'fully',
  robust: 'reliable',
  robustly: 'reliably',
  seamless: 'smooth',
  seamlessly: 'directly',
  effortless: 'simple',
  effortlessly: 'directly',
  meticulous: 'exact',
  meticulously: 'carefully',
  crucial: 'key',
  crucially: 'mainly',
  pivotal: 'central',
  paramount: 'primary',
  vital: 'essential',
  furthermore: 'also',
  moreover: 'also',
  plethora: 'set',
  myriad: 'many',
  actionable: 'direct',
  frictionless: 'direct',
  holistic: 'full',
  holistically: 'fully',
};

const DECORATIVE_EMOJI_RE =
  /[\u2728\u{1F680}\u{1F3AF}\u{1F6E1}\u{1F4CA}\u{1F916}\u{1F4A1}\u{1F525}\u26A1\u2705\u274C\u26A0\u{1F7E2}\u{1F7E1}\u{1F534}\u{1F4CB}\u{1F389}\u{1F31F}\u{1F4AA}\u{1F447}\u{1F449}]/gu;

const SEAMLESS_EXEMPT_NEIGHBORS = new Set(['pipe', 'piping', 'tubing', 'tube', 'tubes', 'weld', 'welded', 'steel', 'extrusion']);
const ROBUST_EXEMPT_NEIGHBORS = new Set(['geometric', 'estimation', 'regression', 'statistics', 'control']);

function matchCase(original: string, replacement: string): string {
  if (!original || !replacement) return replacement;
  if (original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function isExemptInWindow(wordLower: string, lineLower: string, matchStart: number): boolean {
  const before = lineLower.slice(Math.max(0, matchStart - 28), matchStart);
  const after = lineLower.slice(matchStart, matchStart + 36);
  const windowTokens = `${before} ${after}`.match(/[a-z0-9_-]+/g) ?? [];
  if (wordLower === 'seamless') {
    return windowTokens.some((tok) => SEAMLESS_EXEMPT_NEIGHBORS.has(tok));
  }
  if (wordLower === 'robust') {
    return windowTokens.some((tok) => ROBUST_EXEMPT_NEIGHBORS.has(tok));
  }
  if (wordLower === 'comprehensive') {
    return lineLower.includes('comprehensive import supervision scheme');
  }
  return false;
}

/**
 * Append positive pre-2020 engineering-voice instructions to an AI request without
 * priming the model's attention with a negative word blacklist.
 */
export function appendPositiveVoiceInstructions(existing?: string): string {
  const trimmed = (existing ?? '').trim();
  if (!trimmed) return POSITIVE_ENGINEERING_VOICE_DIRECTIVE;
  if (trimmed.includes('Actor + Verb + Target')) return trimmed;
  return `${trimmed}\n\n${POSITIVE_ENGINEERING_VOICE_DIRECTIVE}`;
}

/**
 * Deterministically removes AI preambles, decorative emojis, prose em-dashes,
 * and unexempted buzzwords from model-generated summaries and explanations.
 */
export function sanitizeEngineeringProse(input: string): string {
  if (!input || !input.trim()) return input;

  let text = input;

  for (const [pattern, replacement] of PREAMBLE_PATTERNS) {
    text = text.replace(pattern, (match) => matchCase(match, replacement));
  }

  text = text.replace(DECORATIVE_EMOJI_RE, '');

  // Replace prose em-dashes and spaced en-dashes while leaving bare table placeholders alone
  text = text
    .split('\n')
    .map((line) => {
      const stripped = line.trim();
      if (stripped === '\u2014' || stripped === '\u2013') return line;
      let updated = line.replace(/\s*\u2014\s*/g, ', ');
      updated = updated.replace(/(?<=\S)\s+\u2013\s+(?=\S)/g, ', ');
      updated = updated.replace(/(?<=\w)\s+--\s+(?=\w)/g, ', ');
      const lineLower = updated.toLowerCase();
      updated = updated.replace(/\b[A-Za-z]+\b/g, (word, offset: number) => {
        const low = word.toLowerCase();
        const repl = LEXICAL_REPLACEMENTS[low];
        if (!repl) return word;
        if (isExemptInWindow(low, lineLower, offset)) return word;
        return matchCase(word, repl);
      });
      return updated.replace(/ {2,}/g, ' ').trimEnd();
    })
    .join('\n');

  return text.trim();
}
