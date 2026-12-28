import { describe, expect, it } from 'vitest';
import { OPEN_BY_DEFAULT } from '../../catalog/index.ts';
import { parseOpenSections, serializeOpenSections, toggleSection } from './catalog-open.ts';

describe('open catalog sections', () => {
  it('opens the most used sections when nothing is stored', () => {
    expect([...parseOpenSections(null)]).toEqual([...OPEN_BY_DEFAULT]);
    expect([...OPEN_BY_DEFAULT]).toEqual(['passive', 'semi']);
  });

  it('falls back to the default on an unreadable value', () => {
    for (const raw of ['{', '"semi"', '{"a":1}', 'null'])
      expect([...parseOpenSections(raw)], raw).toEqual([...OPEN_BY_DEFAULT]);
  });

  it('keeps an empty set: everything folded stays folded', () => {
    expect(parseOpenSections('[]').size).toBe(0);
  });

  it('drops unknown sections', () => {
    expect([...parseOpenSections('["module","gone",3]')]).toEqual(['module']);
  });

  it('toggles and stores in palette order', () => {
    let open = parseOpenSections('[]');
    open = toggleSection(open, 'module');
    open = toggleSection(open, 'passive');
    expect(serializeOpenSections(open)).toBe('["passive","module"]');
    open = toggleSection(open, 'passive');
    expect(serializeOpenSections(open)).toBe('["module"]');
    expect([...parseOpenSections(serializeOpenSections(open))]).toEqual(['module']);
  });
});
