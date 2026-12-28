import { describe, expect, it } from 'vitest';
import { getErrorCodeInfo, TWILIO_ERROR_CODES } from '../../src/utils/errorCodes';

describe('TWILIO_ERROR_CODES', () => {
  it('maps 30882 to Twilio current invalid Terms and Conditions URL definition', () => {
    expect(getErrorCodeInfo('30882')).toEqual({
      code: '30882',
      category: 'Invalid Terms and Conditions URL',
      description: "Terms and Conditions link doesn't open a Terms and Conditions page",
      remediable: true,
    });
    expect(TWILIO_ERROR_CODES['30882']?.description).not.toMatch(/general Terms/i);
  });

  it('returns undefined for unknown error codes', () => {
    expect(getErrorCodeInfo('99999')).toBeUndefined();
  });
});
