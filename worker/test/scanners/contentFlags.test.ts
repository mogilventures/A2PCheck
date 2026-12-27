import { describe, it, expect } from 'vitest';
import { scanContentFlags } from '../../src/scanners/contentFlags';
import { ScanRequest } from '../../src/types';

const base: ScanRequest = {
  useCaseType: 'MARKETING',
  campaignDescription: 'A sufficiently long campaign description that explains what this campaign does in detail for testing purposes here.',
  sampleMessages: ['Test message'],
  messageFlow: 'Test flow',
};

describe('scanContentFlags', () => {
  it('should return RED for very short descriptions', () => {
    const result = scanContentFlags({ ...base, campaignDescription: 'Marketing texts' });
    expect(result.tier).toBe('RED');
    expect(result.issues.some((i) => i.twilioErrorCode === '30886')).toBe(true);
  });

  it('should return YELLOW for descriptions under 100 chars', () => {
    const result = scanContentFlags({
      ...base,
      campaignDescription: 'We send promotional offers to customers who signed up on our website.',
    });
    expect(result.tier).toBe('YELLOW');
  });

  it('should return GREEN for adequate descriptions', () => {
    const result = scanContentFlags(base);
    expect(result.tier).toBe('GREEN');
  });

  it('returns the same warnings when an identical campaign is scanned again', () => {
    const campaign = {
      ...base,
      sampleMessages: ['Visit https://example.com or call 555-555-0100'],
      embeddedLinks: false,
      embeddedPhoneNumbers: false,
    };
    const first = scanContentFlags(campaign);
    expect(first.issues).toHaveLength(2);
    expect(scanContentFlags(campaign)).toEqual(first);
  });

  it('should warn when links present but flag is false', () => {
    const result = scanContentFlags({
      ...base,
      sampleMessages: ['Visit https://example.com for deals'],
      embeddedLinks: false,
    });
    expect(result.issues.some((i) => i.message.includes('URLs'))).toBe(true);
  });

  it('should warn when phone numbers present but flag is false', () => {
    const result = scanContentFlags({
      ...base,
      sampleMessages: ['Call us at 555-123-4567 for info'],
      embeddedPhoneNumbers: false,
    });
    expect(result.issues.some((i) => i.message.includes('phone numbers'))).toBe(true);
  });

  const linkWarnings = (message: string, embeddedLinks = false) => scanContentFlags({
    ...base, sampleMessages: [message], embeddedLinks,
  }).issues.filter((issue) => issue.message.includes('URLs'));

  it.each([
    'Shop at https://example.com/spring-sale today',
    'Shop at www.example.com/spring-sale today',
    'Shop at example.com/spring-sale today',
    'Shop at www.example.com.',
    'Shop at example.com today',
    'Shop at EXAMPLE.COM/SALE',
    'Shop at Example.com!',
    'Shop at shop.example.co.uk',
    'Shop at example.co.uk/sale',
    'Shop at my-store.example.org, open late',
    'Shop now -example.com/sale',
    'Shop now...example.com/sale',
    'Sale (example.com/sale) ends soon',
    'Sale:example.com/sale',
    'Track it at example.us/t/8842',
    'Browse example.shop/new',
    'Follow tiktok.com/@example',
    'Follow https://example.com/@example',
    'Pay at t.co/abc123',
    'Email help@example.com or visit example.com/help',
    'Your page: example.com/[code]',
    'Visit www.example.us',
    'Visit example.com.Reply STOP to unsubscribe',
    'Use code SAVE-20 at bl.ink/sale',
    'Visit café.com today',
    'BROWSE EXAMPLE.US/SALE',
  ])('warns about an undeclared link in "%s"', (message) => {
    expect(linkWarnings(message)).toHaveLength(1);
  });

  it.each([
    'Open 9 a.m.to 5 p.m. daily',
    'Open 9a.m.to 5p.m. daily',
    'Live at 7 p.m.ET/4 p.m.PT',
    'Biggest Sale.Now on',
    'Ends today.Shop now',
    'ENDS TODAY.SHOP NOW',
    'Questions?Contact.Us today',
    'Reply STOP to opt out.Msg/data rates may apply',
    'Are you coming today.Yes/No',
    'Save 10.5% on orders over $49.99',
    'Only $4.99/month or 24.99/yr',
    'Rated 4.8/5 by 1.2k shoppers',
    'Offer valid 12.26/12.27',
    'Email help@example.com for help',
    'Email first.last@mail.example.com for help',
    'Email first.last@my-store.example.com/billing for help',
    'Email sales.com@example.net for help',
    'Contact help@xn--caf-dma.com for support.',
    'Email help@my--store.com for returns.',
    'Email www.sales@example.com for help.',
    'Email sales.com+vip@example.net for help',
    'Email josé.com@example.net for help',
    'Offer ends today.US/Canada only.',
    'Reply STOP to opt out.Ts/Cs apply.',
    'U.S./Canada only, e.g. Boston',
    'Hi [Name], your code is 482913...',
    'Visit our website to learn more',
  ])('does not treat "%s" as a link', (message) => {
    expect(linkWarnings(message)).toEqual([]);
  });

  it('does not warn about a bare link when the flag is on or not specified', () => {
    expect(linkWarnings('Shop at example.com/sale', true)).toEqual([]);
    expect(scanContentFlags({ ...base, sampleMessages: ['Shop at example.com/sale'] }).issues).toEqual([]);
  });

  it('checks very long messages quickly', () => {
    const startedAt = performance.now();
    for (const unit of ['a', 'ab.', 'a-', 'www', 'x@', '-a.', 'a--b.', '--', '..', 'a.com@']) linkWarnings(unit.repeat(100_000));
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});
