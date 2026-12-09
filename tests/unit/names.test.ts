import { describe, expect, it } from 'vitest';
import { modelNames } from '../../src/lib/names';

describe('modelNames', () => {
  it('names the two Bedrock readers as people say them', () => {
    expect(modelNames('moonshotai.kimi-k2.5 + qwen.qwen3-vl-235b-a22b-instruct')).toBe('Kimi K2.5 and Qwen3-VL');
  });

  it('keeps an unknown model id as it is, without its provider prefix', () => {
    expect(modelNames('mistral.pixtral-large')).toBe('pixtral-large');
  });
});
