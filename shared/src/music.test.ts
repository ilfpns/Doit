import { describe, expect, it } from 'vitest';
import { DEFAULT_BACKUPS, DEFAULT_STATION, PLAZA_ROOM, isMusicRoom, parseYouTubeId, queueOrder, skipsNeeded } from './index';

const ID = 'dQw4w9WgXcQ';

describe('parseYouTubeId', () => {
  it('reads common link shapes', () => {
    for (const url of [
      ID,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=abc&t=42`,
      `youtu.be/${ID}`,
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?feature=share&v=${ID}&list=PL123`,
      `http://m.youtube.com/watch?v=${ID}`,
      `www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/embed/${ID}?autoplay=1`,
      `https://www.youtube.com/live/${ID}`,
      `https://music.youtube.com/watch?v=${ID}&feature=share`,
      `  https://youtu.be/${ID}  `,
    ])
      expect(parseYouTubeId(url), url).toBe(ID);
  });

  it('rejects other things', () => {
    for (const bad of [
      '',
      'hello',
      'dQw4w9WgXc',
      'dQw4w9WgXcQQ',
      'https://example.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/channel/UCabcdefghijk',
      'https://youtu.be/',
      'javascript:alert(1)',
      'ftp://youtu.be/dQw4w9WgXcQ',
      null,
      42,
    ])
      expect(parseYouTubeId(bad), String(bad)).toBeNull();
  });

  it('default station is a valid id', () => {
    for (const id of [DEFAULT_STATION, ...DEFAULT_BACKUPS]) expect(parseYouTubeId(id)).toBe(id);
  });
});

describe('music rooms and votes', () => {
  it('cafes and the plaza can play music', () => {
    expect(isMusicRoom('cafe-2-1')).toBe(true);
    expect(isMusicRoom(PLAZA_ROOM)).toBe(true);
    expect(isMusicRoom('cafe-9-9')).toBe(false);
    expect(isMusicRoom('../x')).toBe(false);
  });

  it('half the room (rounded up) skips', () => {
    expect(skipsNeeded(0)).toBe(1);
    expect(skipsNeeded(1)).toBe(1);
    expect(skipsNeeded(2)).toBe(1);
    expect(skipsNeeded(3)).toBe(2);
    expect(skipsNeeded(6)).toBe(3);
  });

  it('queue keeps request order', () => {
    const item = (id: string) => ({ id, title: id, by: 'u', byName: 'n', at: 0 });
    expect(queueOrder({ '-Nb': item('b'), '-Na': item('a'), '-Nc': item('c') }).map(([, v]) => v.id)).toEqual(['a', 'b', 'c']);
    expect(queueOrder(null)).toEqual([]);
  });
});
