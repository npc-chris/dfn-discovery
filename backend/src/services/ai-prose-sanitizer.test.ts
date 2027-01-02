import { describe, it, expect } from 'vitest';
import {
  appendPositiveVoiceInstructions,
  sanitizeEngineeringProse,
} from './ai-prose-sanitizer';

describe('AI Runtime Engineering Prose Sanitizer', () => {
  it('strips preambles, decorative emojis, em-dashes, and AI buzzwords deterministically', () => {
    const raw =
      'Certainly! It should be noted that this facility seamlessly leverages 5-axis CNC milling — delivering comprehensive inspection 🚀.';
    const cleaned = sanitizeEngineeringProse(raw);

    expect(cleaned).not.toMatch(/certainly|should be noted|seamlessly|leverages|comprehensive/i);
    expect(cleaned).not.toContain('—');
    expect(cleaned).not.toContain('🚀');
    expect(cleaned).toContain('5-axis CNC milling');
    expect(cleaned).toContain('full inspection');
  });

  it('preserves valid engineering terminology and numeric tolerances', () => {
    const engineering =
      'Specify seamless steel tubing with ±0.01 mm bore concentricity and robust geometric validation.';
    const cleaned = sanitizeEngineeringProse(engineering);

    expect(cleaned).toBe(engineering);
  });

  it('appends positive pre-2020 voice framing without duplicate blocks', () => {
    const first = appendPositiveVoiceInstructions('Summarize factory capacity in 3 bullets.');
    expect(first).toContain('Actor + Verb + Target');
    expect(appendPositiveVoiceInstructions(first)).toBe(first);
  });
});
