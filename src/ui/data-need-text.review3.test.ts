import { describe, expect, it } from 'vitest';
import { dataNeedText } from './data-need-text';

describe('texto de mais pesagens (revisão 3)', () => {
  it('pede pesagens na mesma condição', () => {
    expect(dataNeedText({ kind: 'more_weigh_ins', remaining: 1 })).toMatch(/falta 1 pesagem na mesma condição/i);
    expect(dataNeedText({ kind: 'more_weigh_ins', remaining: 3 })).toMatch(/faltam 3 pesagens na mesma condição/i);
    expect(dataNeedText({ kind: 'spread_weigh_ins', daysRemaining: 5 })).toMatch(/mesma condição/i);
  });
});
