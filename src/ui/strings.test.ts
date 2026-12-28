import { describe, expect, it } from 'vitest';
import { ui } from './strings.ts';

describe('symbol update hint', () => {
  it('names a symbol once when both elements of a chip are old (the author, 2026-11-27)', () => {
    const text = ui.editor.symbolsOutdated(['D-триггер CD4013', 'D-триггер CD4013', 'Резистор']);
    expect(text).toContain('символов: D-триггер CD4013, Резистор.');
    const kept = ui.editor.symbolsKept(['Таймер NE556', 'Таймер NE556']);
    expect(kept).toContain('выводах): Таймер NE556.');
  });
});
