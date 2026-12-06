import { describe, expect, it } from 'vitest';
import { isPublicAddress, pickPinnedAddress, pinnedLookup } from '../../src/main/skills/address-guard';

describe('isPublicAddress (IPv4)', () => {
  it.each(['8.8.8.8', '140.82.112.3', '1.1.1.1', '172.15.255.255', '172.32.0.0', '100.63.255.255', '100.128.0.0', '192.0.1.1', '223.255.255.255'])('%s is public', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
  it.each([
    '0.0.0.0', '0.255.255.255', '10.0.0.1', '10.255.255.255', '100.64.0.0', '100.127.255.255', '127.0.0.1', '127.255.255.255', '169.254.169.254',
    '172.16.0.0', '172.31.255.255', '192.0.0.1', '192.0.2.5', '192.88.99.1', '192.168.1.1', '198.18.0.1', '198.19.255.255', '198.51.100.7',
    '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
  ])('%s is refused', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe('isPublicAddress (IPv6)', () => {
  it.each(['2606:4700::1111', '2a00:1450:4001::1', '64:ff9b::808:808', '::ffff:8.8.8.8', '::ffff:808:808', '2002:808:808::', '2A00:1450:4001::1'])('%s is public', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
  it.each([
    '::', '::1', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12::1', 'fec0::1', 'ff02::1', '2001:db8::1', '2001::1', '2001:1::1', '100::1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::FFFF:10.0.0.1', '::ffff:192.168.1.1', '::127.0.0.1', '2002:7f00:1::', '3fff::1', '1::1',
  ])('%s is refused', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  it.each(['', 'localhost', 'example.com', '1.2.3', '256.1.1.1', '1.2.3.4.5', ':::', '1::2::3', 'gggg::1', '2001:db8::1::', '8.8.8.8%eth0', ' 8.8.8.8'])('garbage %j is refused', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe('pickPinnedAddress', () => {
  it('refuses an empty list', () => expect(pickPinnedAddress([])).toEqual({ ok: false }));
  it('pins the first of all-public answers', () => {
    expect(pickPinnedAddress([{ address: '8.8.8.8', family: 4 }, { address: '2606:4700::1111', family: 6 }])).toEqual({ ok: true, address: '8.8.8.8', family: 4 });
    expect(pickPinnedAddress([{ address: '2606:4700::1111', family: 6 }])).toEqual({ ok: true, address: '2606:4700::1111', family: 6 });
  });
  it('refuses a mix of public and private answers, in either order', () => {
    expect(pickPinnedAddress([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }])).toEqual({ ok: false });
    expect(pickPinnedAddress([{ address: '10.0.0.5', family: 4 }, { address: '8.8.8.8', family: 4 }])).toEqual({ ok: false });
  });
  it('refuses a single mapped private answer', () => {
    expect(pickPinnedAddress([{ address: '::ffff:10.0.0.1', family: 6 }])).toEqual({ ok: false });
  });
});

describe('pinnedLookup', () => {
  it('answers with the pinned address in both callback forms, whatever the host', () => {
    const lookup = pinnedLookup('8.8.8.8', 4);
    let single: unknown[] = [];
    lookup('anything.example', {}, (...a) => (single = a));
    expect(single).toEqual([null, '8.8.8.8', 4]);
    let all: unknown[] = [];
    lookup('other.example', { all: true }, (...a) => (all = a));
    expect(all).toEqual([null, [{ address: '8.8.8.8', family: 4 }]]);
  });
});
