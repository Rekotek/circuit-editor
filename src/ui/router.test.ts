import { describe, expect, it } from 'vitest';
import { docPath, routeOf, viewPath } from './router.ts';

describe('addresses', () => {
  it('own schematic, another user’s schematic, the lists', () => {
    expect(routeOf('/', '?q=1')).toEqual({ page: 'library', search: '?q=1' });
    expect(routeOf('/d/abc', '')).toEqual({ page: 'editor', id: 'abc' });
    expect(routeOf('/v/abc/', '')).toEqual({ page: 'viewer', id: 'abc' });
    expect(routeOf('/shared', '')).toEqual({ page: 'shared' });
    expect(routeOf('/users', '')).toEqual({ page: 'users' });
    expect(routeOf('/lab', '')).toEqual({ page: 'lab' });
  });

  it('ids round-trip through the paths', () => {
    const id = 'a b/ц';
    expect(routeOf(docPath(id), '')).toEqual({ page: 'editor', id });
    expect(routeOf(viewPath(id), '')).toEqual({ page: 'viewer', id });
  });
});
