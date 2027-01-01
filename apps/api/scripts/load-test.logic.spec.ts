import {
  DELAY_BUCKETS,
  addCounts,
  isLocalUrl,
  loadVehicle,
  newDelayCounts,
  percentile,
  recordDelay,
  type RunFacts,
  startOffsets,
  summarize,
  verdict,
} from './load-test.logic.js';

function countsOf(values: number[]) {
  const counts = newDelayCounts();
  for (const v of values) recordDelay(counts, v);
  return counts;
}

describe('percentile', () => {
  it('is null when nothing was counted', () => {
    expect(percentile(newDelayCounts(), 95)).toBeNull();
  });

  it('returns the only value for every percentile', () => {
    const counts = countsOf([42]);
    expect([percentile(counts, 50), percentile(counts, 99), percentile(counts, 100)]).toEqual([
      42, 42, 42,
    ]);
  });

  it('uses the nearest rank on odd and even lists', () => {
    expect(percentile(countsOf([1, 2, 3, 4, 5]), 50)).toBe(3);
    expect(percentile(countsOf([1, 2, 3, 4]), 50)).toBe(2);
    expect(percentile(countsOf([1, 2, 3, 4]), 75)).toBe(3);
  });

  it('puts p95 at the 95th of 100 values', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(countsOf(values), 95)).toBe(95);
  });
});

describe('recordDelay', () => {
  it('rounds, counts negatives as 0 and caps very slow ones in the last bucket', () => {
    const counts = countsOf([-3, 1.4, 1.6, 999_999]);
    expect(counts[0]).toBe(1);
    expect(counts[1]).toBe(1);
    expect(counts[2]).toBe(1);
    expect(counts[DELAY_BUCKETS - 1]).toBe(1);
  });
});

describe('summarize and addCounts', () => {
  it('merges the counts of two workers', () => {
    const total = countsOf([10, 20]);
    addCounts(total, countsOf([30]));
    expect(summarize(total)).toEqual({ count: 3, p50: 20, p95: 30, p99: 30, max: 30 });
  });
});

describe('verdict', () => {
  const good: RunFacts = {
    p95Ms: 120,
    posts: 1000,
    failedPosts: 0,
    expectedMessages: 500_000,
    receivedMessages: 500_000,
    generatorLagP99Ms: 20,
  };

  it('passes a healthy run', () => {
    expect(verdict(good).verdict).toBe('pass');
  });

  it('passes at exactly 5 s and fails just above', () => {
    expect(verdict({ ...good, p95Ms: 5_000 }).verdict).toBe('pass');
    expect(verdict({ ...good, p95Ms: 5_001 }).verdict).toBe('fail');
  });

  it('allows 1 % failed POSTs but not more', () => {
    expect(verdict({ ...good, failedPosts: 10 }).verdict).toBe('pass');
    expect(verdict({ ...good, failedPosts: 11 }).verdict).toBe('fail');
  });

  it('allows 1 % missing messages but not more', () => {
    expect(verdict({ ...good, receivedMessages: 495_000 }).verdict).toBe('pass');
    expect(verdict({ ...good, receivedMessages: 494_999 }).verdict).toBe('fail');
  });

  it('fails when no reading reached a viewer', () => {
    expect(verdict({ ...good, p95Ms: null }).verdict).toBe('fail');
    expect(verdict({ ...good, posts: 0 }).verdict).toBe('fail');
  });

  it('calls a lagging generator invalid before judging the API', () => {
    expect(verdict({ ...good, p95Ms: 9_000, generatorLagP99Ms: 101 }).verdict).toBe('invalid');
    expect(verdict({ ...good, generatorLagP99Ms: 100 }).verdict).toBe('pass');
  });
});

describe('startOffsets', () => {
  it('spreads vehicles evenly inside one interval', () => {
    expect(startOffsets(4, 3000)).toEqual([0, 750, 1500, 2250]);
    const offsets = startOffsets(7, 1000);
    expect(offsets.every((o) => o >= 0 && o < 1000)).toBe(true);
    expect(new Set(offsets).size).toBe(7);
  });
});

describe('isLocalUrl', () => {
  it('accepts this machine', () => {
    expect(isLocalUrl('http://localhost:3000')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:3000')).toBe(true);
    expect(isLocalUrl('redis://[::1]:6379')).toBe(true);
    expect(isLocalUrl('postgresql://transit:transit@localhost:5434/transit')).toBe(true);
  });

  it('refuses other hosts and nonsense', () => {
    expect(isLocalUrl('https://transit.example.com')).toBe(false);
    expect(isLocalUrl('postgresql://u:p@db.internal:5432/transit')).toBe(false);
    expect(isLocalUrl('http://localhost.example.com')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
});

describe('loadVehicle', () => {
  it('numbers test vehicles from 0001 with unique label, plate and tracker', () => {
    expect(loadVehicle(0)).toEqual({
      label: 'LOAD-0001',
      plateNumber: 'LOAD 0001',
      trackerId: 'LOAD-GPS-0001',
      capacity: 100,
    });
    expect(loadVehicle(199).trackerId).toBe('LOAD-GPS-0200');
  });
});
